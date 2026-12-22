import { z } from 'zod'
import { analisarRepetidos } from '../core/cliente.ts'
import { escreverCsv, textoSeguro } from '../core/csv.ts'
import { diaLocal, fimDoDia, paraDataBr, situacaoDoPrazo, somarDias } from '../core/datas.ts'
import { paraReal } from '../core/dinheiro.ts'
import { CANAIS, STATUS } from '../core/modelo.ts'
import type { Db, Valor } from './db.ts'
import { lerPedido, margemDe, NOME_STATUS, type Pedido } from './pedidos.ts'

export const ATALHOS = ['atrasados', 'hoje', 'prejuizo', 'abaixo', 'pendentes', 'repetidos', 'devolucoes'] as const
const ORDENS = {
  recentes: 'p.criado_em DESC, p.id DESC', margem: 'p.m_lucro IS NULL OR (p.m_margem_bp IS NULL AND p.m_lucro = 0), COALESCE(p.m_margem_bp, -1000000), p.id', lucro: 'p.m_lucro IS NULL, p.m_lucro DESC, p.id',
  receita: 'p.m_receita DESC, p.id', prazo: `p.enviado_em IS NOT NULL, p.enviar_ate IS NULL, p.enviar_ate, p.id`,
}
/** Filtros vêm da URL: valor desconhecido cai no padrão em vez de quebrar um link antigo. */
export const Filtros = z.object({
  q: z.string().trim().max(80).catch('').default(''),
  canal: z.enum(CANAIS).optional().catch(undefined),
  status: z.enum(STATUS).optional().catch(undefined),
  dias: z.coerce.number().int().min(0).max(3650).catch(30).default(30),
  atalho: z.enum(ATALHOS).optional().catch(undefined),
  ordem: z.enum(['recentes', 'margem', 'lucro', 'receita', 'prazo']).catch('recentes').default('recentes'),
  pagina: z.coerce.number().int().min(1).max(100_000).catch(1).default(1),
})
export type Filtro = z.infer<typeof Filtros>
export const POR_PAGINA = 40

const ABERTO = `('aguardando', 'pago', 'separacao')`
const A_ENVIAR = `('pago', 'separacao')`

function atalhos(agora: string): Record<(typeof ATALHOS)[number], { sql: string; p: Valor[] }> {
  return {
    atrasados: { sql: `p.status IN ${A_ENVIAR} AND p.enviar_ate < ?`, p: [agora] },
    hoje: { sql: `p.status IN ${A_ENVIAR} AND p.enviar_ate BETWEEN ? AND ?`, p: [agora, fimDoDia(diaLocal(agora))] },
    prejuizo: { sql: 'p.m_lucro < 0', p: [] },
    abaixo: { sql: '(p.m_margem_bp < c.meta_bp OR (p.m_margem_bp IS NULL AND p.m_lucro < 0))', p: [] },
    pendentes: { sql: 'p.pendencia IS NOT NULL', p: [] },
    repetidos: { sql: `p.status IN ${ABERTO} AND EXISTS (SELECT 1 FROM pedido o WHERE o.cliente_id = p.cliente_id AND o.id <> p.id AND o.status IN ${ABERTO})`, p: [] },
    devolucoes: { sql: 'EXISTS (SELECT 1 FROM pedido_item i WHERE i.pedido_id = p.id AND i.devolvida > 0)', p: [] },
  }
}
function base(f: Filtro, agora: string): { sql: string; p: Valor[] } {
  const partes = ['1 = 1']
  const p: Valor[] = []
  if (f.canal) { partes.push('p.canal = ?'); p.push(f.canal) }
  if (f.status) { partes.push('p.status = ?'); p.push(f.status) }
  if (f.dias) { partes.push('p.criado_em > ?'); p.push(fimDoDia(somarDias(diaLocal(agora), -f.dias))) }
  if (f.q) {
    const t = `%${f.q.replace(/[\\%_]/g, '\\$&')}%`
    partes.push(`(p.externo LIKE ? ESCAPE '\\' OR k.nome LIKE ? ESCAPE '\\' OR p.rastreio LIKE ? ESCAPE '\\' OR EXISTS (SELECT 1 FROM pedido_item i WHERE i.pedido_id = p.id AND (i.sku LIKE ? ESCAPE '\\' OR i.titulo LIKE ? ESCAPE '\\')))`)
    p.push(t, t, t, t, t)
  }
  return { sql: partes.join(' AND '), p }
}
const DE = 'FROM pedido p JOIN cliente k ON k.id = p.cliente_id JOIN canal c ON c.id = p.canal WHERE '

function filtrar(f: Filtro, agora: string) {
  const b = base(f, agora)
  if (!f.atalho) return b
  const a = atalhos(agora)[f.atalho]
  return { sql: `${b.sql} AND ${a.sql}`, p: [...b.p, ...a.p] }
}

type Linha = Pick<Pedido, 'id' | 'canal' | 'externo' | 'status' | 'criado_em' | 'enviado_em' | 'enviar_ate' | 'grupo_id' | 'alerta' | 'pendencia' | 'm_receita' | 'm_custo' | 'm_comissao' | 'm_frete' | 'm_imposto' | 'm_lucro' | 'm_margem_bp'>
  & { cliente: string; meta_bp: number; itens: string; repetido: number }

function linhas(db: Db, f: Filtro, agora: string, limite: string) {
  const w = filtrar(f, agora)
  return db.all<Linha>(`SELECT p.id, p.canal, p.externo, p.status, p.criado_em, p.enviado_em, p.enviar_ate, p.grupo_id, p.alerta, p.pendencia,
      p.m_receita, p.m_custo, p.m_comissao, p.m_frete, p.m_imposto, p.m_lucro, p.m_margem_bp, k.nome AS cliente, c.meta_bp,
      (SELECT GROUP_CONCAT(CASE WHEN i.quantidade > 1 THEN i.quantidade || '× ' ELSE '' END || i.titulo, ' + ') FROM pedido_item i WHERE i.pedido_id = p.id) AS itens,
      ${atalhos(agora).repetidos.sql} AS repetido
    ${DE}${w.sql} ORDER BY ${ORDENS[f.ordem]} ${limite}`, ...w.p).map((l) => ({ ...l, prazo: situacaoDoPrazo({ status: l.status, enviarAte: l.enviar_ate, enviadoEm: l.enviado_em }, agora) }))
}

export function listar(db: Db, f: Filtro, agora: string) {
  const w = filtrar(f, agora)
  // Pedido sem custo conhecido fica fora do resumo: somar a receita sem o custo inflaria a margem.
  const resumo = db.get<Record<'total' | 'incompletos' | 'receita' | 'custo' | 'comissao' | 'frete' | 'imposto' | 'lucro', number>>(`SELECT COUNT(*) AS total, COALESCE(SUM(p.pendencia IS NOT NULL), 0) AS incompletos,
      ${['receita', 'custo', 'comissao', 'frete', 'imposto', 'lucro'].map((k) => `COALESCE(SUM(CASE WHEN p.pendencia IS NULL THEN p.m_${k} END), 0) AS ${k}`).join(', ')} ${DE}${w.sql}`, ...w.p)!
  const b = base(f, agora)
  const a = atalhos(agora)
  const contagens = db.get<Record<(typeof ATALHOS)[number], number>>(`SELECT ${ATALHOS.map((k) => `COALESCE(SUM(${a[k].sql}), 0) AS ${k}`).join(', ')} ${DE}${b.sql}`, ...ATALHOS.flatMap((k) => a[k].p), ...b.p)!
  return { linhas: linhas(db, f, agora, `LIMIT ${POR_PAGINA} OFFSET ${(f.pagina - 1) * POR_PAGINA}`), resumo, contagens, porPagina: POR_PAGINA }
}

export function exportar(db: Db, f: Filtro, agora: string): string {
  const canais = new Map(db.all<{ id: string; nome: string }>('SELECT id, nome FROM canal').map((c) => [c.id, c.nome]))
  return `\uFEFF${escreverCsv([
    ['Pedido', 'Canal', 'Data', 'Cliente', 'Itens', 'Status', 'Enviar até', 'Receita', 'Custo', 'Comissão', 'Frete', 'Imposto', 'Lucro', 'Margem %', 'Pendência'],
    ...linhas(db, f, agora, '').map((l) => [
      textoSeguro(l.externo), canais.get(l.canal)!, paraDataBr(l.criado_em), textoSeguro(l.cliente), textoSeguro(l.itens), NOME_STATUS[l.status], l.enviar_ate ? paraDataBr(l.enviar_ate) : '',
      paraReal(l.m_receita), paraReal(l.m_custo), paraReal(l.m_comissao), paraReal(l.m_frete), paraReal(l.m_imposto),
      l.m_lucro === null ? '' : paraReal(l.m_lucro), l.m_margem_bp === null ? '' : paraReal(l.m_margem_bp), l.pendencia === 'sku' ? 'SKU sem produto' : l.pendencia === 'custo' ? 'Sem custo' : '',
    ]),
  ])}`
}

export function detalhar(db: Db, id: number, agora: string) {
  const pedido = lerPedido(db, id)
  const { itens, linhas: contas, ...margem } = margemDe(db, pedido)
  return {
    ...pedido,
    prazo: situacaoDoPrazo({ status: pedido.status, enviarAte: pedido.enviar_ate, enviadoEm: pedido.enviado_em }, agora),
    cliente: db.get<{ nome: string; documento: string | null; email: string | null; telefone: string | null }>('SELECT nome, documento, email, telefone FROM cliente WHERE id = ?', pedido.cliente_id)!,
    margem,
    itens: itens.map((i, n) => ({ ...i, conta: contas[n]! })),
    eventos: db.all<{ id: number; em: string; origem: string; tipo: string; texto: string }>('SELECT id, em, origem, tipo, texto FROM evento WHERE pedido_id = ? ORDER BY em DESC, id DESC', id),
    outros: db.all<{ id: number; canal: string; externo: string; status: string; criado_em: string; m_receita: number }>('SELECT id, canal, externo, status, criado_em, m_receita FROM pedido WHERE cliente_id = ? AND id <> ? ORDER BY criado_em DESC LIMIT 8', pedido.cliente_id, id),
    pacote: pedido.grupo_id ? db.all<{ id: number; externo: string }>('SELECT id, externo FROM pedido WHERE grupo_id = ? AND id <> ? ORDER BY id', pedido.grupo_id, id) : [],
  }
}

export function repetidos(db: Db) {
  type P = Pick<Pedido, 'id' | 'canal' | 'externo' | 'status' | 'criado_em' | 'cep' | 'numero' | 'rua' | 'cidade' | 'uf' | 'grupo_id' | 'cliente_id' | 'frete_custo' | 'm_receita' | 'versao'> & { cliente: string; permite_juntar: number }
  const abertos = db.all<P>(`SELECT p.id, p.canal, p.externo, p.status, p.criado_em, p.cep, p.numero, p.rua, p.cidade, p.uf, p.grupo_id, p.cliente_id, p.frete_custo, p.m_receita, p.versao, k.nome AS cliente, c.permite_juntar
    ${DE}p.status IN ${ABERTO} AND EXISTS (SELECT 1 FROM pedido o WHERE o.cliente_id = p.cliente_id AND o.id <> p.id AND o.status IN ${ABERTO}) ORDER BY p.criado_em DESC, p.id`)
  const itens = db.all<{ pedido_id: number; chave: string; titulo: string; quantidade: number }>(`SELECT i.pedido_id, COALESCE('p' || i.produto_id, i.sku) AS chave, i.titulo, i.quantidade FROM pedido_item i JOIN pedido p ON p.id = i.pedido_id WHERE p.status IN ${ABERTO} ORDER BY i.id`)
  const ignorados = new Set(db.all<{ a: number; b: number }>('SELECT a, b FROM nao_duplicado').map((x) => `${x.a}-${x.b}`))
  return [...new Set(abertos.map((p) => p.cliente_id))].map((cliente) => {
    const pedidos = abertos.filter((p) => p.cliente_id === cliente).map((p) => ({ ...p, itens: itens.filter((i) => i.pedido_id === p.id) }))
    const r = analisarRepetidos(pedidos.map((p) => ({ id: p.id, criadoEm: p.criado_em, status: p.status, destino: p, permiteJuntar: !!p.permite_juntar, grupo: p.grupo_id, itens: p.itens })))
    return { cliente: { id: cliente, nome: pedidos[0]!.cliente }, pedidos, juntar: r.juntar, duplicados: r.duplicados.filter(([a, b]) => !ignorados.has(`${Math.min(a, b)}-${Math.max(a, b)}`)) }
  })
}
