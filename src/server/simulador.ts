import { escreverCsv } from '../core/csv.ts'
import { isoComFuso, paraDataBr } from '../core/datas.ts'
import { paraDecimal, paraReal, ratear } from '../core/dinheiro.ts'
import { COLUNAS_LOJA } from '../core/mapeadores.ts'
import { IMPORTAVEIS, type CanalImportavel, type PedidoUnificado } from '../core/modelo.ts'
import type { Db } from './db.ts'
import type { FonteDePedidos, Registro } from './importacao.ts'
import { novaVenda, type Sorteio } from './vendas-exemplo.ts'

/** Os canais são fictícios: cada um guarda os pedidos na tabela `remoto` e responde no seu próprio formato. */
const produtos = (p: PedidoUnificado) => p.linhas.reduce((s, l) => s + l.preco * l.quantidade - l.desconto, 0) - p.descontoLoja - p.descontoCanal
const seg = (iso: string | null) => (iso ? Date.parse(iso) / 1000 : null)
const fuso = (iso: string | null) => (iso ? isoComFuso(iso) : null)

export const RENDERIZAR: Record<CanalImportavel, (p: PedidoUnificado) => string> = {
  mercadao: (p) => {
    const taxas = ratear(p.comissao ?? 0, p.linhas.map((l) => l.preco * l.quantidade))
    return JSON.stringify({
      id: p.id, status: { aguardando: 'payment_required', pago: 'paid', enviado: 'shipped', entregue: 'delivered', cancelado: 'cancelled' }[p.status],
      date_created: fuso(p.criadoEm), date_paid: fuso(p.pagoEm), last_updated: fuso(p.atualizadoEm), total_amount: paraDecimal(produtos(p)),
      buyer: { name: p.cliente.nome, doc_number: p.cliente.documento, email: p.cliente.email, phone: p.cliente.telefone },
      shipping: {
        zip_code: p.destino.cep, street: p.destino.rua, number: p.destino.numero, city: p.destino.cidade, state: p.destino.uf, seller_cost: paraDecimal(p.freteCusto),
        ship_by: fuso(p.enviarAte), shipped_at: fuso(p.enviadoEm), delivered_at: fuso(p.entregueEm), tracking: p.rastreio,
      },
      order_items: p.linhas.map((l, i) => ({ seller_sku: l.sku, title: l.titulo, quantity: l.quantidade, unit_price: paraDecimal(l.preco), sale_fee: paraDecimal(taxas[i]!) })),
      coupons: [...(p.descontoLoja ? [{ amount: paraDecimal(p.descontoLoja), funded_by: 'seller' }] : []), ...(p.descontoCanal ? [{ amount: paraDecimal(p.descontoCanal), funded_by: 'marketplace' }] : [])],
      refunds: p.linhas.filter((l) => l.devolvida).map((l) => ({ seller_sku: l.sku, quantity: l.devolvida })),
    }, null, 2)
  },
  vitrine: (p) => JSON.stringify({
    pedido_sn: p.id, situacao: { aguardando: 1, pago: 2, enviado: 3, entregue: 4, cancelado: 9 }[p.status],
    criado: seg(p.criadoEm), pago: seg(p.pagoEm), enviado: seg(p.enviadoEm), entregue: seg(p.entregueEm), atualizado: seg(p.atualizadoEm),
    comprador: p.cliente.nome, fone: p.cliente.telefone && `+55${p.cliente.telefone}`,
    endereco: `${p.destino.rua}, ${p.destino.numero} - ${p.destino.cidade}/${p.destino.uf} - ${p.destino.cep}`,
    skus: p.linhas.map((l) => l.sku), titulos: p.linhas.map((l) => l.titulo), qtds: p.linhas.map((l) => l.quantidade), precos: p.linhas.map((l) => l.preco), devolvidos: p.linhas.map((l) => l.devolvida),
    voucher_loja: p.descontoLoja, voucher_plataforma: p.descontoCanal, comissao: p.comissao ?? 0, frete_loja: p.freteCusto, total: produtos(p), rastreio: p.rastreio ?? '',
  }, null, 2),
  loja: (p) => {
    const data = (iso: string | null) => (iso ? paraDataBr(iso) : '')
    const d = p.cliente.documento
    return escreverCsv([[...COLUNAS_LOJA], ...p.linhas.map((l) => [
      p.id, { aguardando: 'Aguardando pagamento', pago: 'Pago', enviado: 'Enviado', entregue: 'Entregue', cancelado: 'Cancelado' }[p.status],
      data(p.criadoEm), data(p.pagoEm), data(p.enviadoEm), data(p.entregueEm), data(p.atualizadoEm),
      p.cliente.nome, d ? `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}` : '', p.cliente.email ?? '', p.cliente.telefone ?? '',
      p.destino.cep, p.destino.rua, p.destino.numero, p.destino.cidade, p.destino.uf,
      l.sku, l.titulo, String(l.quantidade), paraReal(l.preco), paraReal(l.desconto), String(l.devolvida),
      paraReal(p.descontoLoja), paraReal(p.freteRecebido), paraReal(p.freteCusto), p.rastreio ?? '', paraReal(produtos(p) + p.freteRecebido),
    ])])
  },
}

export function publicar(db: Db, canal: CanalImportavel, p: PedidoUnificado, defeito = false) {
  // O defeito é um total que não bate com os itens, como um arredondamento feito do outro lado.
  const corpo = RENDERIZAR[canal](p)
  const ruim = corpo.replace(/"total(?:_amount)?": "?\d+/, (t) => `${t}9`)
  db.run(`INSERT INTO remoto (canal, id, atualizado_em, corpo, modelo, defeito) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT (canal, id) DO UPDATE SET atualizado_em = excluded.atualizado_em, corpo = excluded.corpo, modelo = excluded.modelo, defeito = excluded.defeito`,
  canal, p.id, p.atualizadoEm, defeito ? ruim : corpo, JSON.stringify(p), defeito ? 1 : 0)
}

export const fonteSimulada = (db: Db, canal: CanalImportavel): FonteDePedidos => ({
  listar(cursor, limite) {
    const [em = '', id = ''] = cursor.split('|')
    return db.all<Registro>(`SELECT id, atualizado_em AS atualizadoEm, corpo FROM remoto
      WHERE canal = ? AND (atualizado_em > ? OR (atualizado_em = ? AND id > ?)) ORDER BY atualizado_em, id LIMIT ?`, canal, em, em, id, limite)
  },
  ler: (id) => db.get<Registro>('SELECT id, atualizado_em AS atualizadoEm, corpo FROM remoto WHERE canal = ? AND id = ?', canal, id),
})

/** Faz o tempo andar nos canais: vendas novas, pagamentos, entregas e correção de registro defeituoso. */
export function simularVendas(db: Db, s: Sorteio, agora: string): { novas: number; mudancas: number } {
  return db.tx(() => {
    const em = `${agora.slice(0, 16)}:00.000Z`
    let novas = 0
    let mudancas = 0
    for (const canal of IMPORTAVEIS) {
      const mudar = (filtro: string, limite: number, fn: (p: PedidoUnificado) => void) => {
        for (const r of db.all<{ modelo: string }>(`SELECT modelo FROM remoto WHERE canal = ? AND ${filtro} ORDER BY atualizado_em, id LIMIT ?`, canal, limite)) {
          const p = JSON.parse(r.modelo) as PedidoUnificado
          fn(p)
          p.atualizadoEm = em
          publicar(db, canal, p)
          mudancas++
        }
      }
      mudar('defeito = 1', 9, () => undefined)
      mudar(`json_extract(modelo, '$.status') = 'aguardando'`, 1, (p) => { p.status = 'pago'; p.pagoEm = em })
      mudar(`json_extract(modelo, '$.status') = 'enviado'`, 2, (p) => { p.status = 'entregue'; p.entregueEm = em })
      for (let n = s.entre(1, 2); n > 0; n--) {
        const total = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM remoto WHERE canal = ?', canal)!.n
        publicar(db, canal, novaVenda(s, canal, total, em))
        novas++
      }
    }
    return { novas, mudancas }
  })
}
