import { describe, expect, test } from 'vitest'
import { analisarRepetidos, assinatura, chavesDeContato, type PedidoAberto } from '../src/core/cliente.ts'
import { deDataBr, diaLocal, diaUtil, paraDataBr, prazoDeEnvio, situacaoDoPrazo, somarDias } from '../src/core/datas.ts'
import { conciliar, depoisDeEstornar } from '../src/core/status.ts'

describe('prazo de envio', () => {
  const regra = { corteMin: 14 * 60, prazoDias: 1 }
  const ate = (pago: string, r = regra) => diaLocal(prazoDeEnvio(new Date(pago).toISOString(), r))
  test.each([
    ['antes do corte', '2026-12-15T13:59:00-03:00', '2026-12-16'],
    ['no corte já é o dia seguinte', '2026-12-15T14:00:00-03:00', '2026-12-17'],
    ['sexta antes do corte', '2026-12-11T10:00:00-03:00', '2026-12-14'],
    ['sexta depois do corte', '2026-12-11T18:00:00-03:00', '2026-12-15'],
    ['sábado de noite não conta o corte', '2026-12-12T23:00:00-03:00', '2026-12-15'],
    ['véspera de Natal', '2026-12-24T10:00:00-03:00', '2026-12-28'],
    ['noite em Brasília, já amanhã em UTC', '2026-12-14T22:30:00-03:00', '2026-12-16'],
  ])('%s', (_n, pago, esperado) => expect(ate(pago)).toBe(esperado))
  test('prazo zero vence no mesmo dia', () => expect(ate('2026-12-15T09:00:00-03:00', { corteMin: 840, prazoDias: 0 })).toBe('2026-12-15'))
  test('Sexta-feira Santa muda de data todo ano', () => {
    for (const d of ['2024-03-29', '2025-04-18', '2026-04-03', '2027-03-26']) expect(diaUtil(d)).toBe(false)
    expect(diaUtil('2026-04-02')).toBe(true)
  })
  test('situação', () => {
    const p = { status: 'pago' as const, enviarAte: '2026-12-17T02:59:59.000Z', enviadoEm: null }
    expect(situacaoDoPrazo(p, '2026-12-15T12:00:00.000Z')).toBe('folga')
    expect(situacaoDoPrazo(p, '2026-12-16T12:00:00.000Z')).toBe('hoje')
    expect(situacaoDoPrazo(p, '2026-12-17T02:30:00.000Z')).toBe('hoje')
    expect(situacaoDoPrazo(p, '2026-12-17T03:00:00.000Z')).toBe('atrasado')
    expect(situacaoDoPrazo({ ...p, status: 'enviado', enviadoEm: '2026-12-16T20:00:00.000Z' }, '2026-12-30T00:00:00.000Z')).toBe('cumprido')
    expect(situacaoDoPrazo({ ...p, status: 'entregue', enviadoEm: '2026-12-18T20:00:00.000Z' }, '2026-12-30T00:00:00.000Z')).toBe('perdido')
    expect(situacaoDoPrazo({ ...p, status: 'cancelado' }, '2026-12-30T00:00:00.000Z')).toBe('sem')
    expect(situacaoDoPrazo({ ...p, status: 'aguardando' }, '2026-12-30T00:00:00.000Z')).toBe('sem')
  })
  test('datas em texto brasileiro', () => {
    expect(paraDataBr(deDataBr('31/12/2026 23:30'))).toBe('31/12/2026 23:30')
    expect(deDataBr('31/12/2026 23:30')).toBe('2027-01-01T02:30:00.000Z')
    expect(somarDias('2026-12-31', 1)).toBe('2027-01-01')
    for (const ruim of ['31/02/2026 10:00', '1/2/2026 10:00', '10/10/2026 25:00', '']) expect(() => deDataBr(ruim)).toThrow()
  })
})

describe('conciliação de status', () => {
  test.each([
    ['separacao', 'pago', 'separacao', false],
    ['pago', 'enviado', 'enviado', false],
    ['entregue', 'enviado', 'entregue', false],
    ['aguardando', 'cancelado', 'cancelado', false],
    ['separacao', 'cancelado', 'cancelado', false],
    ['enviado', 'cancelado', 'enviado', true],
    ['cancelado', 'pago', 'cancelado', false],
    ['cancelado', 'enviado', 'cancelado', true],
    ['devolvido', 'entregue', 'devolvido', false],
  ] as const)('nosso %s, canal %s', (nosso, canal, status, alerta) => expect(conciliar(nosso, canal)).toEqual({ status, alerta }))
  test('estorno parcial mantém o status; total muda', () => {
    const l = (cancelada: number, devolvida: number) => ({ quantidade: 2, cancelada, devolvida })
    expect(depoisDeEstornar('enviado', [l(0, 1)])).toBe('enviado')
    expect(depoisDeEstornar('enviado', [l(0, 2)])).toBe('devolvido')
    expect(depoisDeEstornar('pago', [l(2, 0), l(2, 0)])).toBe('cancelado')
    expect(depoisDeEstornar('entregue', [l(2, 0), l(1, 1)])).toBe('devolvido')
  })
})

describe('mesma pessoa', () => {
  test('normaliza contatos e ignora os que não identificam ninguém', () => {
    expect(chavesDeContato({ nome: 'A', documento: '900.000.001-00', email: ' Ana@Example.com ', telefone: '+55 (11) 90000-0001' })).toEqual(['doc:90000000100', 'email:ana@example.com', 'fone:11900000001'])
    expect(chavesDeContato({ nome: 'A', documento: '000.000.000-00', email: 'a***@example.com', telefone: '(11) 99999-9999' })).toEqual([])
    expect(chavesDeContato({ nome: 'A', documento: null, email: null, telefone: null })).toEqual([])
  })
  const p = (id: number, x: Partial<PedidoAberto> = {}): PedidoAberto => ({ id, criadoEm: `2026-12-10T1${id}:00:00.000Z`, status: 'pago', destino: { cep: '01000-100', numero: '10' }, permiteJuntar: true, grupo: null, itens: [{ chave: `s${id}`, quantidade: 1 }], ...x })
  test('junta só o que vai para o mesmo endereço e pode dividir etiqueta', () => {
    expect(analisarRepetidos([p(1), p(2, { destino: { cep: '01000100', numero: '10 ' } }), p(3, { destino: { cep: '01000100', numero: '11' } }), p(4, { permiteJuntar: false }), p(5, { status: 'aguardando' }), p(6, { grupo: 9 })]).juntar).toEqual([[1, 2]])
    expect(analisarRepetidos([p(1), p(2, { status: 'enviado' })]).juntar).toEqual([])
  })
  test('compra dobrada: mesmos itens em qualquer ordem, até 24 horas', () => {
    const a = [{ chave: 'x', quantidade: 1 }, { chave: 'y', quantidade: 2 }]
    const b = [{ chave: 'y', quantidade: 1 }, { chave: 'x', quantidade: 1 }, { chave: 'y', quantidade: 1 }]
    expect(assinatura(a)).toBe(assinatura(b))
    expect(analisarRepetidos([p(2, { itens: b }), p(1, { itens: a })]).duplicados).toEqual([[1, 2]])
    expect(analisarRepetidos([p(1, { itens: a }), p(2, { itens: b, criadoEm: '2026-12-11T11:00:00.001Z' })]).duplicados).toEqual([])
    expect(analisarRepetidos([p(1, { itens: a }), p(2, { itens: a.slice(1) })]).duplicados).toEqual([])
  })
})
