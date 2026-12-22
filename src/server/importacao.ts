import { ZodError } from 'zod'
import { prazoDeEnvio } from '../core/datas.ts'
import { MAPEADORES } from '../core/mapeadores.ts'
import { IMPORTAVEIS, type CanalImportavel, type PedidoUnificado } from '../core/modelo.ts'
import { conciliar, depoisDeEstornar } from '../core/status.ts'
import type { Db } from './db.ts'
import { ErroDeRegra } from './erros.ts'
import { anotar, criarPedido, itensDe, lerCanal, recalcular, separar, textoDeDevolucao, textoDeEnvio, type Pedido } from './pedidos.ts'

export interface Registro { id: string; atualizadoEm: string; corpo: string }
/** O que um canal precisa oferecer. Trocar o simulador por uma API de verdade é implementar isto. */
export interface FonteDePedidos {
  /** Registros depois do cursor "atualizadoEm|id", em ordem crescente. */
  listar(cursor: string, limite: number): Registro[]
  ler(id: string): Registro | undefined
}
export interface Resultado { novos: number; atualizados: number; iguais: number; falhas: number }

const PAGINA = 50
/** Relê alguns minutos: o canal pode publicar com atraso um registro de horário já visto. Reler não custa nada, porque importar é idempotente. */
const SOBREPOSICAO_MS = 10 * 60_000
const recuar = (cursor: string) => (cursor ? `${new Date(Date.parse(cursor.split('|')[0]!) - SOBREPOSICAO_MS).toISOString()}|` : '')

export const canalImportavel = (id: string): CanalImportavel => {
  const c = IMPORTAVEIS.find((i) => i === id)
  if (!c) throw new ErroDeRegra('Este canal não tem de onde importar')
  return c
}

export function sincronizar(db: Db, id: CanalImportavel, fonte: FonteDePedidos, agora: string): Resultado {
  const r: Resultado = { novos: 0, atualizados: 0, iguais: 0, falhas: 0 }
  const guardado = lerCanal(db, id).cursor
  let cursor = recuar(guardado)
  for (;;) {
    const pagina = fonte.listar(cursor, PAGINA)
    // Pedidos e cursor na mesma transação: se a página falha no meio, a próxima busca começa dela.
    db.tx(() => {
      for (const reg of pagina) r[importar(db, id, reg, agora)]++
      const ultimo = pagina.at(-1)
      if (ultimo) cursor = `${ultimo.atualizadoEm}|${ultimo.id}`
      if (cursor > guardado) db.run('UPDATE canal SET cursor = ? WHERE id = ?', cursor, id)
    })
    if (pagina.length < PAGINA) break
  }
  db.run('INSERT INTO busca (canal, em, novos, atualizados, iguais, falhas) VALUES (?, ?, ?, ?, ?, ?)', id, agora, r.novos, r.atualizados, r.iguais, r.falhas)
  return r
}

const explicar = (e: unknown) => {
  if (e instanceof ErroDeRegra) return e.message
  if (e instanceof ZodError) return e.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
  return null
}

/** Um registro ruim vai para a fila de falhas e não segura os outros. */
export function importar(db: Db, id: CanalImportavel, reg: Registro, agora: string): keyof Resultado {
  const atual = db.get<Pedido>('SELECT * FROM pedido WHERE canal = ? AND externo = ?', id, reg.id)
  if (atual && (atual.original === reg.corpo || reg.atualizadoEm < atual.canal_atualizado_em!)) return 'iguais'
  let u: PedidoUnificado
  try {
    u = MAPEADORES[id](reg.corpo)
    if (u.id !== reg.id) throw new ErroDeRegra('O número no corpo não é o do registro')
    if (atual) conferirItens(db, atual, u)
  } catch (e) {
    const erro = explicar(e)
    if (erro === null) throw e
    db.run(`INSERT INTO falha (canal, externo, em, erro, corpo) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (canal, externo) DO UPDATE SET em = excluded.em, erro = excluded.erro, corpo = excluded.corpo`, id, reg.id, agora, erro, reg.corpo)
    return 'falhas'
  }
  db.tx(() => {
    if (atual) atualizar(db, atual, u, reg.corpo)
    else criarPedido(db, lerCanal(db, id), u, reg.corpo)
    db.run('DELETE FROM falha WHERE canal = ? AND externo = ?', id, reg.id)
  })
  return atual ? 'atualizados' : 'novos'
}

function conferirItens(db: Db, p: Pedido, u: PedidoUnificado) {
  const chave = (l: { sku: string; quantidade: number; preco: number; desconto: number }) => `${l.sku}|${l.quantidade}|${l.preco}|${l.desconto}`
  if (itensDe(db, p.id).map(chave).join() !== u.linhas.map(chave).join()) throw new ErroDeRegra('Os itens mudaram no canal depois da importação')
}

function atualizar(db: Db, p: Pedido, u: PedidoUnificado, corpo: string) {
  const em = u.atualizadoEm
  const c = conciliar(p.status, u.status)
  const canal = lerCanal(db, p.canal)
  if (c.status === 'cancelado' && p.status !== 'cancelado' && p.grupo_id) separar(db, p.grupo_id, em, 'canal')
  const grupo = db.get<Pedido>('SELECT * FROM pedido WHERE id = ?', p.id)!.grupo_id
  db.run(`UPDATE pedido SET status = ?, pago_em = COALESCE(pago_em, ?), enviado_em = COALESCE(enviado_em, ?), entregue_em = COALESCE(entregue_em, ?), rastreio = COALESCE(?, rastreio),
      ${grupo ? 'frete_sozinho' : 'frete_custo'} = ?, frete_recebido = ?, comissao = COALESCE(?, comissao), canal_atualizado_em = ?, original = ?, versao = versao + 1 WHERE id = ?`,
  c.status, u.pagoEm, u.enviadoEm, u.entregueEm, u.rastreio, u.freteCusto, u.freteRecebido, u.comissao, em, corpo, p.id)
  if (!p.pago_em && u.pagoEm) {
    db.run('UPDATE pedido SET enviar_ate = ? WHERE id = ?', u.enviarAte ?? prazoDeEnvio(u.pagoEm, { corteMin: canal.corte_min, prazoDias: canal.prazo_dias }), p.id)
    anotar(db, p.id, u.pagoEm, 'canal', 'pago', 'Pagamento confirmado')
  }
  if (!p.enviado_em && u.enviadoEm) anotar(db, p.id, u.enviadoEm, 'canal', 'enviado', textoDeEnvio(u.rastreio))
  if (!p.entregue_em && u.entregueEm) anotar(db, p.id, u.entregueEm, 'canal', 'entregue', 'Entregue ao cliente')
  if (c.status === 'cancelado' && p.status !== 'cancelado') {
    db.run('UPDATE pedido_item SET cancelada = quantidade - devolvida WHERE pedido_id = ?', p.id)
    anotar(db, p.id, em, 'canal', 'cancelado', 'Cancelado pelo canal')
  }
  if (c.alerta && !p.alerta) {
    const texto = p.status === 'cancelado' ? 'O canal seguiu com um pedido cancelado aqui' : 'O canal cancelou depois do envio'
    db.run('UPDATE pedido SET alerta = ? WHERE id = ?', texto, p.id)
    anotar(db, p.id, em, 'canal', 'alerta', texto)
  }
  // Vale o maior entre o que o canal diz e o que já registramos: a mesma devolução pode chegar pelos dois lados.
  let novas = 0
  const itens = itensDe(db, p.id)
  itens.forEach((i, n) => {
    const devolvida = Math.min(Math.max(i.devolvida, u.linhas[n]!.devolvida), i.quantidade - i.cancelada)
    novas += devolvida - i.devolvida
    db.run('UPDATE pedido_item SET devolvida = ? WHERE id = ?', devolvida, i.id)
  })
  if (novas) {
    db.run('UPDATE pedido SET status = ? WHERE id = ?', depoisDeEstornar(c.status, itensDe(db, p.id)), p.id)
    anotar(db, p.id, em, 'canal', 'devolvido', textoDeDevolucao(novas))
  }
  recalcular(db, p.id, { em, texto: 'Valores do canal' })
}
