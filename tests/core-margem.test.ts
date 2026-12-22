import { describe, expect, test } from 'vitest'
import { deDecimal, deReal, paraDecimal, paraReal, parteDeUnidades, pontosBase, ratear } from '../src/core/dinheiro.ts'
import { calcularMargem, comissaoDeTabela, custoNoDia, type Componente, type EntradaDeMargem, type LinhaDeMargem } from '../src/core/margem.ts'
import { sorteio } from '../src/server/vendas-exemplo.ts'

const soma = (n: number[]) => n.reduce((a, b) => a + b, 0)

describe('rateio pelo maior resto', () => {
  test.each([
    [100, [1, 1, 1], [34, 33, 33]],
    [1, [1, 1, 1], [1, 0, 0]],
    [100, [1, 1, 4], [17, 17, 66]],
    [10, [0, 3, 0], [0, 10, 0]],
    [5, [0, 0], [3, 2]],
    [0, [3, 9], [0, 0]],
    [-100, [1, 1, 1], [-34, -33, -33]],
  ])('%i por %j', (total, pesos, esperado) => expect(ratear(total, pesos)).toEqual(esperado))
  test('fecha sempre e ninguém fica a mais de um centavo do exato', () => {
    const s = sorteio(7)
    for (let n = 0; n < 500; n++) {
      const pesos = Array.from({ length: s.entre(1, 9) }, () => s.entre(0, 50_000))
      const total = s.entre(0, 1_000_000)
      const r = ratear(total, pesos)
      expect(soma(r)).toBe(total)
      const t = soma(pesos)
      if (t) r.forEach((v, i) => expect(Math.abs(v - (total * pesos[i]!) / t)).toBeLessThan(1))
    }
  })
  test('não perde precisão com números grandes', () => expect(soma(ratear(9_007_199_254_740_991, [3_333_333, 7_777_777, 1]))).toBe(9_007_199_254_740_991))
  test('recusa peso negativo, fração e lista vazia com valor', () => {
    expect(() => ratear(10, [1, -1])).toThrow()
    expect(() => ratear(1.5, [1])).toThrow()
    expect(() => ratear(10, [])).toThrow()
    expect(ratear(0, [])).toEqual([])
  })
})

test('devolver uma por vez soma o mesmo que devolver tudo', () => {
  const passos = [1, 2, 3].map((k) => parteDeUnidades(1000, k, 3) - parteDeUnidades(1000, k - 1, 3))
  expect(soma(passos)).toBe(1000)
})
test('dinheiro em texto, ida e volta', () => {
  expect(deDecimal('129.9')).toBe(12990)
  expect(deDecimal('0.07')).toBe(7)
  expect(deReal('1.234,56')).toBe(123456)
  expect(deReal('12')).toBe(1200)
  for (const c of [0, 5, 99, 100, 123456, 100000000]) { expect(deReal(paraReal(c))).toBe(c); expect(deDecimal(paraDecimal(c))).toBe(c) }
  expect(paraReal(-123456)).toBe('-1.234,56')
  for (const ruim of ['', '1,234', 'abc', '-1', '1.2.3']) expect(() => deDecimal(ruim)).toThrow()
  for (const ruim of ['', '12.34', '1.23,4', '-5']) expect(() => deReal(ruim)).toThrow()
})
test('comissão de tabela não passa do valor da venda', () => {
  expect(pontosBase(12990, 1600)).toBe(2078)
  expect(comissaoDeTabela(10000, { comissaoBp: 1400, tarifa: 400 })).toBe(1800)
  expect(comissaoDeTabela(300, { comissaoBp: 1400, tarifa: 400 })).toBe(300)
  expect(comissaoDeTabela(0, { comissaoBp: 1400, tarifa: 400 })).toBe(0)
})
test('custo é o que valia no dia da venda', () => {
  const h = [{ desde: '2026-06-10', centavos: 300 }, { desde: '2026-01-01', centavos: 100 }, { desde: '2026-03-01', centavos: 200 }]
  expect(custoNoDia(h, '2025-12-31')).toBeNull()
  expect(custoNoDia(h, '2026-02-28')).toBe(100)
  expect(custoNoDia(h, '2026-03-01')).toBe(200)
  expect(custoNoDia(h, '2026-12-01')).toBe(300)
})

const comp = (p: Partial<Componente> = {}): Componente => ({ nome: 'x', quantidade: 1, precoAvulso: 1000, peso: 100, custo: 400, ...p })
const linha = (p: Partial<LinhaDeMargem> = {}): LinhaDeMargem => ({ quantidade: 1, preco: 1000, desconto: 0, cancelada: 0, devolvida: 0, perdida: 0, componentes: [comp()], ...p })
const pedido = (p: Partial<EntradaDeMargem> = {}): EntradaDeMargem => ({ linhas: [linha()], desconto: 0, freteRecebido: 0, freteCusto: 0, freteReverso: 0, comissao: 0, devolveComissao: false, impostoBp: 0, ...p })

describe('margem', () => {
  test('conta completa', () => {
    const m = calcularMargem(pedido({ linhas: [linha({ quantidade: 2, preco: 5000 })], desconto: 1000, freteRecebido: 1500, freteCusto: 2000, comissao: 900, impostoBp: 800 }))
    expect(m).toMatchObject({ receita: 10500, custo: 800, comissao: 900, frete: 2000, imposto: 840, lucro: 5960, margemBp: 5676, pendencia: null })
  })
  test('desconto vai por valor e frete vai por peso', () => {
    const m = calcularMargem(pedido({ linhas: [linha({ preco: 9000, componentes: [comp({ peso: 100 })] }), linha({ preco: 1000, componentes: [comp({ peso: 900 })] })], desconto: 1000, freteCusto: 1000 }))
    expect(m.linhas.map((l) => l.receita)).toEqual([8100, 900])
    expect(m.linhas.map((l) => l.frete)).toEqual([100, 900])
  })
  test('kit reparte a receita pelo preço avulso', () => {
    const m = calcularMargem(pedido({ linhas: [linha({ quantidade: 2, preco: 9000, componentes: [comp({ precoAvulso: 6000, custo: 2500 }), comp({ precoAvulso: 2000, quantidade: 2, custo: 700 })] })] }))
    expect(m.custo).toBe(7800)
    expect(m.linhas[0]!.componentes).toMatchObject([{ unidades: 2, receita: 10800, custo: 5000 }, { unidades: 4, receita: 7200, custo: 2800 }])
  })
  test('sem vínculo e sem custo são pendências diferentes', () => {
    expect(calcularMargem(pedido({ linhas: [linha({ componentes: [] })] })).pendencia).toBe('sku')
    expect(calcularMargem(pedido({ linhas: [linha({ componentes: [comp({ custo: null })] })] })).pendencia).toBe('custo')
    expect(calcularMargem(pedido({ linhas: [linha({ componentes: [comp({ custo: null })] }), linha({ componentes: [] })] })).pendencia).toBe('sku')
    expect(calcularMargem(pedido({ linhas: [linha({ cancelada: 1, componentes: [comp({ custo: null })] })] })).pendencia).toBeNull()
  })
  test('cancelar tudo zera a conta', () => {
    const m = calcularMargem(pedido({ linhas: [linha({ quantidade: 3, cancelada: 3 })], freteRecebido: 500, freteCusto: 900, comissao: 400, impostoBp: 800 }))
    expect(m).toMatchObject({ receita: 0, custo: 0, comissao: 0, frete: 0, imposto: 0, lucro: 0, margemBp: null, estornado: 3500 })
  })
  test('devolver tudo deixa o frete no prejuízo', () => {
    const base = pedido({ linhas: [linha({ devolvida: 1 })], freteRecebido: 500, freteCusto: 900, freteReverso: 700, comissao: 160 })
    expect(calcularMargem({ ...base, devolveComissao: true })).toMatchObject({ receita: 0, comissao: 0, frete: 1600, lucro: -1600, margemBp: null })
    expect(calcularMargem(base)).toMatchObject({ comissao: 160, lucro: -1760 })
  })
  test('devolução parcial: volta ao estoque ou vira perda', () => {
    const l = { quantidade: 2, devolvida: 1 }
    expect(calcularMargem(pedido({ linhas: [linha(l)], freteRecebido: 300 }))).toMatchObject({ receita: 1300, custo: 400 })
    expect(calcularMargem(pedido({ linhas: [linha({ ...l, perdida: 1 })] }))).toMatchObject({ receita: 1000, custo: 800 })
  })
  test('o frete de volta cai só em quem voltou', () => {
    const m = calcularMargem(pedido({ linhas: [linha(), linha({ devolvida: 1 })], freteReverso: 700 }))
    expect(m.linhas.map((l) => l.frete)).toEqual([0, 700])
  })
  test('recusa quantidade e desconto impossíveis', () => {
    expect(() => calcularMargem(pedido({ linhas: [] }))).toThrow('sem itens')
    expect(() => calcularMargem(pedido({ linhas: [linha({ cancelada: 1, devolvida: 1 })] }))).toThrow()
    expect(() => calcularMargem(pedido({ linhas: [linha({ devolvida: 0, perdida: 1 })] }))).toThrow()
    expect(() => calcularMargem(pedido({ desconto: 1001 }))).toThrow('Desconto')
  })
  test('pedido = soma das linhas = soma dos componentes, em cenários sorteados', () => {
    const s = sorteio(99)
    for (let n = 0; n < 400; n++) {
      const linhas = Array.from({ length: s.entre(1, 5) }, () => {
        const quantidade = s.entre(1, 6)
        const cancelada = s.entre(0, quantidade)
        const devolvida = s.entre(0, quantidade - cancelada)
        const preco = s.entre(0, 30_000)
        return linha({ quantidade, cancelada, devolvida, perdida: s.entre(0, devolvida), preco, desconto: s.entre(0, preco), componentes: Array.from({ length: s.entre(1, 4) }, () => comp({ quantidade: s.entre(1, 3), precoAvulso: s.entre(0, 9000), peso: s.entre(0, 900), custo: s.entre(0, 5000) })) })
      })
      const bruto = soma(linhas.map((l) => l.preco * l.quantidade - l.desconto))
      const e = pedido({ linhas, desconto: s.entre(0, bruto), freteRecebido: s.entre(0, 3000), freteCusto: s.entre(0, 4000), freteReverso: linhas.some((l) => l.devolvida) ? s.entre(0, 2000) : 0, comissao: s.entre(0, 5000), devolveComissao: s.chance(0.5), impostoBp: s.entre(0, 2000) })
      const m = calcularMargem(e)
      expect(m.receita + m.estornado).toBe(bruto - e.desconto + e.freteRecebido)
      expect(m.lucro).toBe(m.receita - m.custo - m.comissao - m.frete - m.imposto)
      expect(m.imposto).toBe(pontosBase(m.receita, e.impostoBp))
      for (const k of ['receita', 'custo', 'comissao', 'frete', 'imposto', 'lucro'] as const) {
        expect(soma(m.linhas.map((l) => l[k]))).toBe(m[k])
        for (const l of m.linhas) expect(soma(l.componentes.map((c) => c[k]))).toBe(l[k])
      }
    }
  })
})
