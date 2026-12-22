import { describe, expect, test } from 'vitest'
import { escreverCsv, lerCsv, textoSeguro } from '../src/core/csv.ts'
import { MAPEADORES, mapearLoja, mapearMercadao, mapearVitrine } from '../src/core/mapeadores.ts'
import { IMPORTAVEIS, type PedidoUnificado } from '../src/core/modelo.ts'
import { RENDERIZAR } from '../src/server/simulador.ts'
import { novaVenda, sorteio } from '../src/server/vendas-exemplo.ts'

const EM = '2026-11-10T15:20:00.000Z'
const venda = (canal: (typeof IMPORTAVEIS)[number], semente = 1, p: Partial<PedidoUnificado> = {}) => ({ ...novaVenda(sorteio(semente), canal, semente, EM), ...p })
const trocar = (corpo: string, fn: (o: any) => void) => { const o = JSON.parse(corpo); fn(o); return JSON.stringify(o) }

test.each(IMPORTAVEIS)('%s: o formato do canal volta ao mesmo modelo único', (canal) => {
  for (let n = 1; n <= 80; n++) {
    const p = venda(canal, n)
    if (n % 4 === 0) Object.assign(p, { status: 'entregue', pagoEm: EM, enviadoEm: '2026-11-11T18:00:00.000Z', entregueEm: '2026-11-14T13:30:00.000Z', atualizadoEm: '2026-11-17T09:00:00.000Z', rastreio: 'RS1BR' })
    if (n % 8 === 0) p.linhas[0]!.devolvida = 1
    expect(MAPEADORES[canal](RENDERIZAR[canal](p))).toEqual(p)
  }
})

describe('Mercadão', () => {
  const corpo = RENDERIZAR.mercadao(venda('mercadao', 3, { status: 'pago', pagoEm: EM, enviarAte: '2026-11-12T02:59:59.000Z' }))
  test('lê data com fuso e comissão somada das linhas', () => {
    const p = mapearMercadao(corpo)
    expect(JSON.parse(corpo).date_created).toBe('2026-11-10T12:20:00-03:00')
    expect(p.criadoEm).toBe(EM)
    expect(p.enviarAte).toBe('2026-11-12T02:59:59.000Z')
    expect(p.comissao).toBeGreaterThan(0)
  })
  test('devolução por SKU enche uma linha antes de passar à outra', () => {
    const p = mapearMercadao(trocar(corpo, (o) => {
      const i = { seller_sku: 'A', title: 'A', quantity: 2, unit_price: '10.00', sale_fee: '1.00' }
      Object.assign(o, { order_items: [i, i], coupons: [], total_amount: '40.00', refunds: [{ seller_sku: 'A', quantity: 3 }] })
    }))
    expect(p.linhas.map((l) => l.devolvida)).toEqual([2, 1])
  })
  test('cupom do canal não reduz a nossa receita', () => {
    const p = mapearMercadao(trocar(corpo, (o) => Object.assign(o, {
      order_items: [{ seller_sku: 'A', title: 'A', quantity: 1, unit_price: '100.00', sale_fee: '16.00' }], total_amount: '85.00',
      coupons: [{ amount: '10.00', funded_by: 'seller' }, { amount: '5.00', funded_by: 'marketplace' }],
    })))
    expect(p).toMatchObject({ descontoLoja: 1000, descontoCanal: 500 })
  })
  test.each<[string, (o: any) => void, string | RegExp]>([
    ['total errado', (o) => { o.total_amount = '1.00' }, 'Total não fecha'],
    ['status novo', (o) => { o.status = 'on_hold' }, /status/],
    ['valor em número', (o) => { o.total_amount = 10 }, /total_amount/],
    ['devolução que não cabe', (o) => { o.refunds = [{ seller_sku: 'NADA', quantity: 1 }] }, 'não cabe'],
    ['enviado sem data', (o) => { o.status = 'shipped' }, 'sem data de envio'],
    ['pago sem data', (o) => { o.date_paid = null }, 'sem data de pagamento'],
  ])('recusa %s', (_n, fn, erro) => expect(() => mapearMercadao(trocar(corpo, fn))).toThrow(erro))
  test('recusa corpo que não é JSON', () => expect(() => mapearMercadao('<html>')).toThrow('JSON'))
})

describe('Vitrine', () => {
  const corpo = RENDERIZAR.vitrine(venda('vitrine', 5))
  test('quebra o endereço em partes, mesmo com vírgula na rua', () => {
    const p = mapearVitrine(trocar(corpo, (o) => { o.endereco = 'Rua A, fundos, 12B - Mogi - Mirim/SP - 13800-100' }))
    expect(p.destino).toEqual({ rua: 'Rua A, fundos', numero: '12B', cidade: 'Mogi - Mirim', uf: 'SP', cep: '13800100' })
  })
  test('recusa listas desencontradas e endereço ilegível', () => {
    expect(() => mapearVitrine(trocar(corpo, (o) => { o.qtds.push(1) }))).toThrow('tamanhos diferentes')
    expect(() => mapearVitrine(trocar(corpo, (o) => { o.endereco = 'sem número' }))).toThrow('endereço')
    expect(() => mapearVitrine(trocar(corpo, (o) => { o.devolvidos[0] = 99 }))).toThrow('Devolução')
  })
})

describe('Loja própria', () => {
  const p = venda('loja', 2, { pagoEm: EM, status: 'pago' })
  p.linhas = [{ sku: 'A', titulo: 'Filtro "duplo"; novo', quantidade: 2, preco: 123450, desconto: 0, devolvida: 0 }, { sku: 'B', titulo: 'B', quantidade: 1, preco: 1000, desconto: 100, devolvida: 0 }]
  p.descontoLoja = 0
  const corpo = RENDERIZAR.loja(p)
  test('junta as linhas do CSV e lê valor com milhar', () => {
    const r = mapearLoja(corpo)
    expect(r.linhas).toEqual(p.linhas)
    expect(r.comissao).toBeNull()
  })
  test('recusa dado do pedido diferente entre linhas, coluna faltando e data impossível', () => {
    const [cab, a, b] = corpo.split('\r\n') as [string, string, string]
    expect(() => mapearLoja([cab, a, b.replace(p.cliente.nome, 'Outra Pessoa')].join('\n'))).toThrow('“Nome” muda')
    expect(() => mapearLoja([cab, `${a};sobra`].join('\n'))).toThrow('colunas')
    expect(() => mapearLoja([cab, a.replaceAll('10/11/2026', '31/02/2026')].join('\n'))).toThrow('Data inválida')
    expect(() => mapearLoja(cab)).toThrow('sem linhas')
  })
})

test('CSV: aspas, separador, quebra de linha e BOM', () => {
  const linhas = [['a;b', 'diz "oi"', 'duas\nlinhas'], ['', 'x', '']]
  expect(lerCsv(`\uFEFF${escreverCsv(linhas)}`)).toEqual(linhas)
  expect(() => lerCsv('"aberto')).toThrow('aspas')
})
test('texto que viraria fórmula na planilha é neutralizado', () => {
  expect(['=1+1', '+55', '-x', '@a', 'normal'].map(textoSeguro)).toEqual(["'=1+1", "'+55", "'-x", "'@a", 'normal'])
})
