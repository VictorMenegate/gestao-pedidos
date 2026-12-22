import { chavesDeContato } from '../core/cliente.ts'
import { diaLocal, prazoDeEnvio } from '../core/datas.ts'
import { ratear } from '../core/dinheiro.ts'
import { calcularMargem, comissaoDeTabela, custoNoDia, type Margem } from '../core/margem.ts'
import type { Contato, IdCanal, PedidoUnificado, Status } from '../core/modelo.ts'
import { depoisDeEstornar, podeCancelar, podeDevolver, proximos } from '../core/status.ts'
import type { Db } from './db.ts'
import { ErroDeRegra } from './erros.ts'

export interface Canal {
  id: IdCanal; nome: string; comissao_bp: number; tarifa: number; imposto_bp: number; meta_bp: number
  devolve_comissao: number; permite_juntar: number; corte_min: number; prazo_dias: number; cursor: string
}
export interface Pedido {
  id: number; canal: IdCanal; externo: string; cliente_id: number; status: Status
  criado_em: string; pago_em: string | null; enviado_em: string | null; entregue_em: string | null; enviar_ate: string | null; rastreio: string | null
  cep: string; rua: string; numero: string; cidade: string; uf: string
  desconto: number; desconto_canal: number; frete_recebido: number; frete_custo: number; frete_sozinho: number | null; frete_reverso: number
  comissao: number; comissao_informada: number; imposto_bp: number; devolve_comissao: number
  grupo_id: number | null; alerta: string | null; versao: number; canal_atualizado_em: string | null; original: string | null
  m_receita: number; m_custo: number; m_comissao: number; m_frete: number; m_imposto: number; m_lucro: number | null; m_margem_bp: number | null; pendencia: 'sku' | 'custo' | null
}
export interface Item {
  id: number; pedido_id: number; produto_id: number | null; sku: string; titulo: string; quantidade: number; preco: number; desconto: number
  cancelada: number; devolvida: number; perdida: number
}
export type Origem = 'canal' | 'equipe' | 'sistema'

export const NOME_STATUS: Record<Status, string> = {
  aguardando: 'Aguardando', pago: 'Pago', separacao: 'Em separação', enviado: 'Enviado', entregue: 'Entregue', cancelado: 'Cancelado', devolvido: 'Devolvido',
}

export function lerCanal(db: Db, id: string): Canal {
  const c = db.get<Canal>('SELECT * FROM canal WHERE id = ?', id)
  if (!c) throw new ErroDeRegra('Canal não encontrado', 404)
  return c
}
export function lerPedido(db: Db, id: number, versao?: number): Pedido {
  const p = db.get<Pedido>('SELECT * FROM pedido WHERE id = ?', id)
  if (!p) throw new ErroDeRegra('Pedido não encontrado', 404)
  if (versao !== undefined && versao !== p.versao) throw new ErroDeRegra('O pedido mudou enquanto você olhava. Confira e tente de novo.', 409)
  return p
}
export const itensDe = (db: Db, pedido: number) => db.all<Item>('SELECT * FROM pedido_item WHERE pedido_id = ? ORDER BY id', pedido)
export const anotar = (db: Db, pedido: number, em: string, origem: Origem, tipo: string, texto: string) =>
  db.run('INSERT INTO evento (pedido_id, em, origem, tipo, texto) VALUES (?, ?, ?, ?, ?)', pedido, em, origem, tipo, texto)
const tocar = (db: Db, id: number) => db.run('UPDATE pedido SET versao = versao + 1 WHERE id = ?', id)

/** Acha a pessoa por qualquer contato em comum. Se o pedido liga dois cadastros, eles viram um só. */
export function resolverCliente(db: Db, c: Contato): number {
  const chaves = chavesDeContato(c)
  const achados = [...new Set(chaves.map((k) => db.get<{ cliente_id: number }>('SELECT cliente_id FROM contato WHERE chave = ?', k)?.cliente_id).filter((i) => i !== undefined))].sort((a, b) => a - b)
  const id = achados[0] ?? db.run('INSERT INTO cliente (nome) VALUES (?)', c.nome).id
  for (const outro of achados.slice(1)) {
    const o = db.get<Contato>('SELECT nome, documento, email, telefone FROM cliente WHERE id = ?', outro)!
    db.run('UPDATE pedido SET cliente_id = ? WHERE cliente_id = ?', id, outro)
    db.run('UPDATE contato SET cliente_id = ? WHERE cliente_id = ?', id, outro)
    db.run('DELETE FROM cliente WHERE id = ?', outro)
    completar(db, id, o)
  }
  completar(db, id, c)
  for (const k of chaves) db.run('INSERT INTO contato (chave, cliente_id) VALUES (?, ?) ON CONFLICT DO NOTHING', k, id)
  return id
}
const completar = (db: Db, id: number, c: Contato) =>
  db.run('UPDATE cliente SET documento = COALESCE(documento, ?), email = COALESCE(email, ?), telefone = COALESCE(telefone, ?) WHERE id = ?', c.documento, c.email, c.telefone, id)

/** Grava no item a composição de hoje: mudar o kit depois não mexe em venda antiga. */
export function ligarProduto(db: Db, item: number, produto: number) {
  db.run('UPDATE pedido_item SET produto_id = ? WHERE id = ?', produto, item)
  db.run('DELETE FROM item_componente WHERE item_id = ?', item)
  db.run(`INSERT INTO item_componente (item_id, produto_id, quantidade, preco, peso)
    SELECT ?, p.id, 1, p.preco, p.peso FROM produto p WHERE p.id = ? AND p.kit = 0
    UNION ALL SELECT ?, p.id, k.quantidade, p.preco, p.peso FROM kit_item k JOIN produto p ON p.id = k.produto_id WHERE k.kit_id = ?`, item, produto, item, produto)
}
export const produtoDoSku = (db: Db, canal: string, sku: string) =>
  db.get<{ id: number }>('SELECT produto_id AS id FROM vinculo WHERE canal = ? AND sku = ? UNION ALL SELECT id FROM produto WHERE sku = ? LIMIT 1', canal, sku, sku)?.id ?? null

export function margemDe(db: Db, p: Pedido): Margem & { itens: Item[] } {
  const dia = diaLocal(p.criado_em)
  const itens = itensDe(db, p.id)
  const linhas = itens.map((i) => ({
    ...i,
    componentes: db.all<{ produto_id: number; nome: string; quantidade: number; preco: number; peso: number }>(
      'SELECT c.*, p.nome FROM item_componente c JOIN produto p ON p.id = c.produto_id WHERE c.item_id = ? ORDER BY c.rowid', i.id,
    ).map((c) => ({
      nome: c.nome, quantidade: c.quantidade, precoAvulso: c.preco, peso: c.peso,
      custo: custoNoDia(db.all<{ desde: string; centavos: number }>('SELECT desde, centavos FROM custo WHERE produto_id = ?', c.produto_id), dia),
    })),
  }))
  return {
    ...calcularMargem({
      linhas, desconto: p.desconto, freteRecebido: p.frete_recebido, freteCusto: p.frete_custo, freteReverso: p.frete_reverso,
      comissao: p.comissao, devolveComissao: !!p.devolve_comissao, impostoBp: p.imposto_bp,
    }),
    itens,
  }
}

const pct = (bp: number | null) => (bp === null ? 'sem margem' : `${(bp / 100).toFixed(1).replace('.', ',')}%`)

/** O resultado fica gravado no pedido para a lista filtrar, ordenar e somar no SQL. */
export function recalcular(db: Db, id: number, motivo?: { em: string; texto: string }): boolean {
  const p = lerPedido(db, id)
  const m = margemDe(db, p)
  const lucro = m.pendencia ? null : m.lucro
  const margem = m.pendencia ? null : m.margemBp
  db.run('UPDATE pedido SET m_receita = ?, m_custo = ?, m_comissao = ?, m_frete = ?, m_imposto = ?, m_lucro = ?, m_margem_bp = ?, pendencia = ? WHERE id = ?',
    m.receita, m.custo, m.comissao, m.frete, m.imposto, lucro, margem, m.pendencia, id)
  const mudou = p.m_lucro !== lucro || p.pendencia !== m.pendencia
  if (motivo && mudou) {
    anotar(db, id, motivo.em, 'sistema', 'margem', `${motivo.texto}: margem de ${pct(p.m_margem_bp)} para ${pct(margem)}`)
    tocar(db, id)
  }
  return mudou
}

export function criarPedido(db: Db, canal: Canal, u: PedidoUnificado, original: string | null): number {
  const base = u.linhas.reduce((s, l) => s + l.preco * l.quantidade - l.desconto, 0) - u.descontoLoja
  const comissao = u.comissao ?? comissaoDeTabela(base, { comissaoBp: canal.comissao_bp, tarifa: canal.tarifa })
  const cancelado = u.status === 'cancelado'
  const enviarAte = u.pagoEm && (u.enviarAte ?? prazoDeEnvio(u.pagoEm, { corteMin: canal.corte_min, prazoDias: canal.prazo_dias }))
  const { id } = db.run(`INSERT INTO pedido (canal, externo, cliente_id, status, criado_em, pago_em, enviado_em, entregue_em, enviar_ate, rastreio, cep, rua, numero, cidade, uf,
      desconto, desconto_canal, frete_recebido, frete_custo, comissao, comissao_informada, imposto_bp, devolve_comissao, canal_atualizado_em, original)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  canal.id, u.id, resolverCliente(db, u.cliente), u.status, u.criadoEm, u.pagoEm, u.enviadoEm, u.entregueEm, enviarAte, u.rastreio,
  u.destino.cep, u.destino.rua, u.destino.numero, u.destino.cidade, u.destino.uf,
  u.descontoLoja, u.descontoCanal, u.freteRecebido, u.freteCusto, comissao, u.comissao === null ? 0 : 1, canal.imposto_bp, canal.devolve_comissao, original && u.atualizadoEm, original)
  for (const l of u.linhas) {
    const item = db.run('INSERT INTO pedido_item (pedido_id, sku, titulo, quantidade, preco, desconto, cancelada, devolvida) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      id, l.sku, l.titulo, l.quantidade, l.preco, l.desconto, cancelado ? l.quantidade : 0, cancelado ? 0 : l.devolvida).id
    const produto = produtoDoSku(db, canal.id, l.sku)
    if (produto) ligarProduto(db, item, produto)
  }
  const origem: Origem = original ? 'canal' : 'equipe'
  anotar(db, id, u.criadoEm, origem, 'criado', original ? `Pedido feito em ${canal.nome}` : 'Pedido incluído à mão')
  if (u.pagoEm) anotar(db, id, u.pagoEm, origem, 'pago', 'Pagamento confirmado')
  if (u.enviadoEm) anotar(db, id, u.enviadoEm, origem, 'enviado', textoDeEnvio(u.rastreio))
  if (u.entregueEm) anotar(db, id, u.entregueEm, origem, 'entregue', 'Entregue ao cliente')
  if (cancelado) anotar(db, id, u.atualizadoEm, origem, 'cancelado', 'Cancelado pelo canal')
  const devolvidas = u.linhas.reduce((s, l) => s + l.devolvida, 0)
  if (devolvidas && !cancelado) {
    db.run('UPDATE pedido SET status = ? WHERE id = ?', depoisDeEstornar(u.status, itensDe(db, id)), id)
    anotar(db, id, u.atualizadoEm, origem, 'devolvido', textoDeDevolucao(devolvidas))
  }
  recalcular(db, id)
  return id
}
export const textoDeEnvio = (rastreio: string | null) => (rastreio ? `Enviado, rastreio ${rastreio}` : 'Enviado')
export const textoDeDevolucao = (n: number) => (n === 1 ? '1 unidade devolvida' : `${n} unidades devolvidas`)

export function mudarStatus(db: Db, id: number, versao: number, para: Status, rastreio: string | null, agora: string) {
  db.tx(() => {
    const p = lerPedido(db, id, versao)
    if (!proximos(p.status).includes(para)) throw new ErroDeRegra(`Pedido ${NOME_STATUS[p.status].toLowerCase()} não pode ir para ${NOME_STATUS[para].toLowerCase()}`, 409)
    // Pacote único: quem está no mesmo grupo sai junto.
    const juntos = para === 'enviado' && p.grupo_id ? db.all<Pedido>('SELECT * FROM pedido WHERE grupo_id = ?', p.grupo_id) : [p]
    for (const j of juntos) {
      if (!proximos(j.status).includes(para)) throw new ErroDeRegra(`O pedido ${j.externo}, do mesmo pacote, está ${NOME_STATUS[j.status].toLowerCase()}`, 409)
      db.run('UPDATE pedido SET status = ?, rastreio = COALESCE(?, rastreio) WHERE id = ?', para, rastreio, j.id)
      if (para === 'pago' && !j.pago_em) {
        const c = lerCanal(db, j.canal)
        db.run('UPDATE pedido SET pago_em = ?, enviar_ate = ? WHERE id = ?', agora, prazoDeEnvio(agora, { corteMin: c.corte_min, prazoDias: c.prazo_dias }), j.id)
      }
      if (para === 'enviado') db.run('UPDATE pedido SET enviado_em = ? WHERE id = ?', agora, j.id)
      if (para === 'entregue') db.run('UPDATE pedido SET entregue_em = ? WHERE id = ?', agora, j.id)
      const texto = { pago: j.status === 'separacao' ? 'Voltou da separação' : 'Pagamento confirmado', separacao: 'Separação iniciada', enviado: textoDeEnvio(rastreio), entregue: 'Entregue ao cliente' }[para as 'pago']
      anotar(db, j.id, agora, 'equipe', para, texto)
      tocar(db, j.id)
    }
  })
}

export interface Estorno { itens: { id: number; quantidade: number; volta: boolean }[]; motivo: string; freteReverso: number }

export function estornar(db: Db, id: number, versao: number, tipo: 'cancelar' | 'devolver', e: Estorno, agora: string) {
  db.tx(() => {
    const p = lerPedido(db, id, versao)
    const cancela = tipo === 'cancelar'
    if (cancela ? !podeCancelar(p.status) : !podeDevolver(p.status)) {
      throw new ErroDeRegra(cancela ? 'Só dá para cancelar antes do envio' : 'Só dá para devolver depois do envio', 409)
    }
    if (new Set(e.itens.map((i) => i.id)).size !== e.itens.length) throw new ErroDeRegra('Item repetido')
    const antes = itensDe(db, id)
    for (const i of e.itens) {
      const item = antes.find((x) => x.id === i.id)
      if (!item) throw new ErroDeRegra('Item não é deste pedido')
      if (i.quantidade > item.quantidade - item.cancelada - item.devolvida) throw new ErroDeRegra(`Quantidade maior que a disponível em “${item.titulo}”`)
      if (cancela) db.run('UPDATE pedido_item SET cancelada = cancelada + ? WHERE id = ?', i.quantidade, i.id)
      else db.run('UPDATE pedido_item SET devolvida = devolvida + ?, perdida = perdida + ? WHERE id = ?', i.quantidade, i.volta ? 0 : i.quantidade, i.id)
    }
    const status = depoisDeEstornar(p.status, itensDe(db, id))
    if (status === 'cancelado' && p.grupo_id) throw new ErroDeRegra('Separe o pacote antes de cancelar o pedido', 409)
    db.run('UPDATE pedido SET status = ?, frete_reverso = frete_reverso + ? WHERE id = ?', status, cancela ? 0 : e.freteReverso, id)
    const n = e.itens.reduce((s, i) => s + i.quantidade, 0)
    const oQue = cancela ? (status === 'cancelado' ? 'Pedido cancelado' : n === 1 ? '1 unidade cancelada' : `${n} unidades canceladas`) : textoDeDevolucao(n)
    anotar(db, id, agora, 'equipe', cancela ? 'cancelado' : 'devolvido', `${oQue}: ${e.motivo}`)
    recalcular(db, id)
    tocar(db, id)
  })
}

export function juntar(db: Db, ids: number[], frete: number, agora: string): number {
  return db.tx(() => {
    const ps = ids.map((i) => lerPedido(db, i))
    if (new Set(ids).size < 2 || new Set(ids).size !== ids.length) throw new ErroDeRegra('Escolha ao menos dois pedidos')
    if (ps.some((p) => p.grupo_id)) throw new ErroDeRegra('Um dos pedidos já está em outro pacote', 409)
    if (ps.some((p) => p.status !== 'pago' && p.status !== 'separacao')) throw new ErroDeRegra('Só pedido pago e ainda não enviado entra no pacote', 409)
    if (new Set(ps.map((p) => p.cliente_id)).size > 1 || new Set(ps.map((p) => `${p.cep}/${p.numero.toLowerCase()}`)).size > 1) throw new ErroDeRegra('Os pedidos precisam ter o mesmo cliente e o mesmo endereço')
    const fechado = ps.map((p) => lerCanal(db, p.canal)).find((c) => !c.permite_juntar)
    if (fechado) throw new ErroDeRegra(`${fechado.nome} exige uma etiqueta por pedido`)
    const grupo = db.run('INSERT INTO grupo (criado_em, frete) VALUES (?, ?)', agora, frete).id
    const pesos = ps.map((p) => db.get<{ g: number }>('SELECT COALESCE(SUM(i.quantidade * c.quantidade * c.peso), 0) AS g FROM pedido_item i JOIN item_componente c ON c.item_id = i.id WHERE i.pedido_id = ?', p.id)!.g)
    const fretes = ratear(frete, pesos)
    ps.forEach((p, i) => {
      db.run('UPDATE pedido SET grupo_id = ?, frete_sozinho = frete_custo, frete_custo = ? WHERE id = ?', grupo, fretes[i]!, p.id)
      anotar(db, p.id, agora, 'equipe', 'grupo', `Vai no mesmo pacote de ${ps.filter((o) => o !== p).map((o) => o.externo).join(', ')}`)
      recalcular(db, p.id, { em: agora, texto: 'Frete dividido' })
      tocar(db, p.id)
    })
    return grupo
  })
}

export function separar(db: Db, grupo: number, agora: string, origem: Origem = 'equipe') {
  db.tx(() => {
    const ps = db.all<Pedido>('SELECT * FROM pedido WHERE grupo_id = ?', grupo)
    if (!ps.length) throw new ErroDeRegra('Pacote não encontrado', 404)
    if (ps.some((p) => p.enviado_em)) throw new ErroDeRegra('O pacote já foi enviado', 409)
    for (const p of ps) {
      db.run('UPDATE pedido SET grupo_id = NULL, frete_custo = frete_sozinho, frete_sozinho = NULL WHERE id = ?', p.id)
      anotar(db, p.id, agora, origem, 'grupo', 'Pacote separado')
      recalcular(db, p.id, { em: agora, texto: 'Frete de volta ao original' })
      tocar(db, p.id)
    }
    db.run('DELETE FROM grupo WHERE id = ?', grupo)
  })
}

/** Refaz os pedidos com o produto vendidos a partir da data e diz quantos mudaram. */
export function recalcularProduto(db: Db, produto: number, desde: string, em: string): number {
  const ids = db.all<{ id: number; criado_em: string }>('SELECT DISTINCT p.id, p.criado_em FROM pedido p JOIN pedido_item i ON i.pedido_id = p.id JOIN item_componente c ON c.item_id = i.id WHERE c.produto_id = ?', produto)
    .filter((p) => diaLocal(p.criado_em) >= desde)
  return ids.filter(({ id }) => recalcular(db, id, { em, texto: 'Custo atualizado' })).length
}
