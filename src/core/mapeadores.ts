import { z } from 'zod'
import { telefoneNacional } from './cliente.ts'
import { lerCsvComCabecalho } from './csv.ts'
import { deDataBr } from './datas.ts'
import { deDecimal, deReal, paraReal } from './dinheiro.ts'
import { ErroDeRegra } from './erro.ts'
import type { CanalImportavel, LinhaUnificada, PedidoUnificado } from './modelo.ts'

const digitos = (t: string | null | undefined) => t?.replace(/\D/g, '') || null
const texto = z.string().trim().min(1)
const soma = (ns: number[]) => ns.reduce((s, n) => s + n, 0)

function json(corpo: string): unknown {
  try { return JSON.parse(corpo) } catch { throw new ErroDeRegra('O corpo não é um JSON válido') }
}

/** Confere o que nenhum formato garante: total, desconto e devolução dentro do possível. */
function conferir(p: PedidoUnificado, total: number, totalComFrete = false): PedidoUnificado {
  const produtos = soma(p.linhas.map((l) => l.preco * l.quantidade - l.desconto))
  if (p.linhas.some((l) => l.desconto > l.preco * l.quantidade) || p.descontoLoja + p.descontoCanal > produtos) {
    throw new ErroDeRegra('Desconto maior que o valor dos produtos')
  }
  const esperado = produtos - p.descontoLoja - p.descontoCanal + (totalComFrete ? p.freteRecebido : 0)
  if (esperado !== total) throw new ErroDeRegra(`Total não fecha: itens dão R$ ${paraReal(esperado)}, canal informou R$ ${paraReal(total)}`)
  if (p.linhas.some((l) => l.devolvida > l.quantidade)) throw new ErroDeRegra('Devolução maior que a quantidade vendida')
  if (p.pagoEm === null && !['aguardando', 'cancelado'].includes(p.status)) throw new ErroDeRegra('Pedido pago sem data de pagamento')
  if (p.enviadoEm === null && ['enviado', 'entregue'].includes(p.status)) throw new ErroDeRegra('Pedido enviado sem data de envio')
  return p
}

const instante = z.iso.datetime({ offset: true }).transform((t) => new Date(t).toISOString())
const decimal = z.string().transform(deDecimal)
const Mercadao = z.object({
  id: texto,
  status: z.enum(['payment_required', 'paid', 'shipped', 'delivered', 'cancelled']),
  date_created: instante,
  date_paid: instante.nullable(),
  last_updated: instante,
  total_amount: decimal,
  buyer: z.object({ name: texto, doc_number: z.string().nullable(), email: z.string().nullable(), phone: z.string().nullable() }),
  shipping: z.object({
    zip_code: texto, street: texto, number: texto, city: texto, state: z.string().length(2),
    seller_cost: decimal, ship_by: instante.nullable(), shipped_at: instante.nullable(), delivered_at: instante.nullable(), tracking: z.string().nullable(),
  }),
  order_items: z.array(z.object({ seller_sku: texto, title: texto, quantity: z.int().positive(), unit_price: decimal, sale_fee: decimal })).min(1),
  coupons: z.array(z.object({ amount: decimal, funded_by: z.enum(['seller', 'marketplace']) })),
  refunds: z.array(z.object({ seller_sku: texto, quantity: z.int().positive() })),
})
const STATUS_MERCADAO = { payment_required: 'aguardando', paid: 'pago', shipped: 'enviado', delivered: 'entregue', cancelled: 'cancelado' } as const

/** JSON aninhado, dinheiro em texto decimal, datas com fuso, devolução por SKU. */
export function mapearMercadao(corpo: string): PedidoUnificado {
  const o = Mercadao.parse(json(corpo))
  const linhas: LinhaUnificada[] = o.order_items.map((i) => ({ sku: i.seller_sku, titulo: i.title, quantidade: i.quantity, preco: i.unit_price, desconto: 0, devolvida: 0 }))
  for (const r of o.refunds) {
    // O mesmo SKU pode estar em duas linhas: a devolução enche uma antes de passar à outra.
    let falta = r.quantity
    for (const l of linhas.filter((x) => x.sku === r.seller_sku)) {
      const cabe = Math.min(falta, l.quantidade - l.devolvida)
      l.devolvida += cabe
      falta -= cabe
    }
    if (falta) throw new ErroDeRegra(`Devolução de ${r.seller_sku} não cabe no pedido`)
  }
  const cupom = (quem: string) => soma(o.coupons.filter((c) => c.funded_by === quem).map((c) => c.amount))
  return conferir({
    id: o.id, criadoEm: o.date_created, pagoEm: o.date_paid, atualizadoEm: o.last_updated,
    enviadoEm: o.shipping.shipped_at, entregueEm: o.shipping.delivered_at, status: STATUS_MERCADAO[o.status],
    cliente: { nome: o.buyer.name, documento: digitos(o.buyer.doc_number), email: o.buyer.email, telefone: telefoneNacional(o.buyer.phone) },
    destino: { cep: digitos(o.shipping.zip_code) ?? '', rua: o.shipping.street, numero: o.shipping.number, cidade: o.shipping.city, uf: o.shipping.state },
    linhas, descontoLoja: cupom('seller'), descontoCanal: cupom('marketplace'),
    freteRecebido: 0, freteCusto: o.shipping.seller_cost, comissao: soma(o.order_items.map((i) => i.sale_fee)),
    enviarAte: o.shipping.ship_by, rastreio: o.shipping.tracking,
  }, o.total_amount)
}

const epoca = z.int().positive().transform((s) => new Date(s * 1000).toISOString())
const inteiro = z.int().nonnegative()
const Vitrine = z.object({
  pedido_sn: texto,
  situacao: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4), z.literal(9)]),
  criado: epoca, pago: epoca.nullable(), enviado: epoca.nullable(), entregue: epoca.nullable(), atualizado: epoca,
  comprador: texto, fone: z.string().nullable(),
  endereco: z.string().transform((t, ctx) => {
    const m = /^(.+), (\S+) - (.+)\/([A-Z]{2}) - (\d{5}-?\d{3})$/.exec(t)
    if (!m) { ctx.addIssue('endereço fora do padrão'); return z.NEVER }
    return { rua: m[1]!, numero: m[2]!, cidade: m[3]!, uf: m[4]!, cep: m[5]!.replace('-', '') }
  }),
  skus: z.array(texto).min(1), titulos: z.array(texto), qtds: z.array(z.int().positive()), precos: z.array(inteiro), devolvidos: z.array(inteiro),
  voucher_loja: inteiro, voucher_plataforma: inteiro, comissao: inteiro, frete_loja: inteiro, total: inteiro, rastreio: z.string(),
})
const STATUS_VITRINE = { 1: 'aguardando', 2: 'pago', 3: 'enviado', 4: 'entregue', 9: 'cancelado' } as const

/** JSON plano com listas paralelas, centavos inteiros, datas em segundos e comprador sem documento. */
export function mapearVitrine(corpo: string): PedidoUnificado {
  const o = Vitrine.parse(json(corpo))
  if ([o.titulos, o.qtds, o.precos, o.devolvidos].some((l) => l.length !== o.skus.length)) throw new ErroDeRegra('Listas de itens com tamanhos diferentes')
  return conferir({
    id: o.pedido_sn, criadoEm: o.criado, pagoEm: o.pago, enviadoEm: o.enviado, entregueEm: o.entregue, atualizadoEm: o.atualizado,
    status: STATUS_VITRINE[o.situacao], cliente: { nome: o.comprador, documento: null, email: null, telefone: telefoneNacional(o.fone) }, destino: o.endereco,
    linhas: o.skus.map((sku, i) => ({ sku, titulo: o.titulos[i]!, quantidade: o.qtds[i]!, preco: o.precos[i]!, desconto: 0, devolvida: o.devolvidos[i]! })),
    descontoLoja: o.voucher_loja, descontoCanal: o.voucher_plataforma, freteRecebido: 0, freteCusto: o.frete_loja,
    comissao: o.comissao, enviarAte: null, rastreio: o.rastreio || null,
  }, o.total)
}

export const COLUNAS_LOJA = ['Pedido', 'Situação', 'Data', 'Pago em', 'Enviado em', 'Entregue em', 'Atualizado em', 'Nome', 'CPF', 'E-mail', 'Telefone', 'CEP', 'Rua', 'Número', 'Cidade', 'UF',
  'SKU', 'Produto', 'Qtd', 'Preço', 'Desconto do item', 'Devolvidos', 'Cupom', 'Frete cobrado', 'Frete contratado', 'Rastreio', 'Total'] as const
const real = z.string().transform(deReal)
const quando = z.string().transform(deDataBr)
const talvez = z.string().transform((t) => (t.trim() ? deDataBr(t) : null))
const contagem = z.string().regex(/^\d+$/, 'quantidade inválida').transform(Number)
const Loja = z.object({
  Pedido: texto, 'Situação': z.enum(['Aguardando pagamento', 'Pago', 'Enviado', 'Entregue', 'Cancelado']),
  Data: quando, 'Pago em': talvez, 'Enviado em': talvez, 'Entregue em': talvez, 'Atualizado em': quando,
  Nome: texto, CPF: z.string(), 'E-mail': z.string(), Telefone: z.string(), CEP: texto, Rua: texto, 'Número': texto, Cidade: texto, UF: z.string().length(2),
  SKU: texto, Produto: texto, Qtd: contagem.refine((n) => n > 0, 'quantidade inválida'), 'Preço': real, 'Desconto do item': real, Devolvidos: contagem,
  Cupom: real, 'Frete cobrado': real, 'Frete contratado': real, Rastreio: z.string(), Total: real,
})
const STATUS_LOJA = { 'Aguardando pagamento': 'aguardando', Pago: 'pago', Enviado: 'enviado', Entregue: 'entregue', Cancelado: 'cancelado' } as const
const DO_ITEM = new Set(['SKU', 'Produto', 'Qtd', 'Preço', 'Desconto do item', 'Devolvidos'])

/** CSV brasileiro, uma linha por item, com os dados do pedido repetidos em todas. */
export function mapearLoja(corpo: string): PedidoUnificado {
  const cruas = lerCsvComCabecalho(corpo)
  const linhas = cruas.map((l) => Loja.parse(l))
  const o = linhas[0]!
  const divergente = COLUNAS_LOJA.find((c) => !DO_ITEM.has(c) && cruas.some((l) => l[c] !== cruas[0]![c]))
  if (divergente) throw new ErroDeRegra(`“${divergente}” muda entre as linhas do mesmo pedido`)
  return conferir({
    id: o.Pedido, criadoEm: o.Data, pagoEm: o['Pago em'], enviadoEm: o['Enviado em'], entregueEm: o['Entregue em'], atualizadoEm: o['Atualizado em'],
    status: STATUS_LOJA[o['Situação']], cliente: { nome: o.Nome, documento: digitos(o.CPF), email: o['E-mail'].trim() || null, telefone: telefoneNacional(o.Telefone) },
    destino: { cep: digitos(o.CEP) ?? '', rua: o.Rua, numero: o['Número'], cidade: o.Cidade, uf: o.UF },
    linhas: linhas.map((l) => ({ sku: l.SKU, titulo: l.Produto, quantidade: l.Qtd, preco: l['Preço'], desconto: l['Desconto do item'], devolvida: l.Devolvidos })),
    descontoLoja: o.Cupom, descontoCanal: 0, freteRecebido: o['Frete cobrado'], freteCusto: o['Frete contratado'],
    comissao: null, enviarAte: null, rastreio: o.Rastreio || null,
  }, o.Total, true)
}

export const MAPEADORES: Record<CanalImportavel, (corpo: string) => PedidoUnificado> = { mercadao: mapearMercadao, vitrine: mapearVitrine, loja: mapearLoja }
