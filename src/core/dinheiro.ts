import { ErroDeRegra } from './erro.ts'

/**
 * Divide um total em centavos pelos pesos, pelo método do maior resto: a soma das partes é sempre o total.
 * Empate fica com quem vem primeiro. Se todos os pesos são zero, divide por igual.
 */
export function ratear(total: number, pesos: number[]): number[] {
  if (!Number.isInteger(total)) throw new RangeError('Total precisa ser inteiro')
  if (pesos.some((p) => !Number.isInteger(p) || p < 0)) throw new RangeError('Peso precisa ser inteiro e não negativo')
  if (!pesos.length) {
    if (total) throw new RangeError('Não há entre quem ratear')
    return []
  }
  if (total < 0) return ratear(-total, pesos).map((v) => (v ? -v : 0))
  const usados = pesos.some((p) => p > 0) ? pesos : pesos.map(() => 1)
  // BigInt porque centavos vezes peso em gramas passa do inteiro seguro em lotes grandes.
  const soma = usados.reduce((s, p) => s + BigInt(p), 0n)
  const partes = usados.map((p, i) => {
    const bruto = BigInt(total) * BigInt(p)
    return { i, valor: Number(bruto / soma), resto: bruto % soma }
  })
  const falta = total - partes.reduce((s, p) => s + p.valor, 0)
  const ordem = [...partes].sort((a, b) => (a.resto === b.resto ? a.i - b.i : a.resto > b.resto ? -1 : 1))
  for (const p of ordem.slice(0, falta)) p.valor++
  return partes.map((p) => p.valor)
}

/** Percentual em pontos-base (1600 = 16%), arredondado ao centavo. */
export const pontosBase = (valor: number, bp: number) => Math.round((valor * bp) / 10_000)

/**
 * Quanto de um total corresponde às primeiras `k` de `n` unidades. É cumulativo de propósito:
 * devolver uma unidade por vez chega ao mesmo valor que devolver todas de uma vez.
 */
export const parteDeUnidades = (total: number, k: number, n: number) => Math.round((total * k) / n)

/** "129.90" para 12990, sem passar por ponto flutuante. */
export function deDecimal(texto: string): number {
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(texto)
  if (!m) throw new ErroDeRegra(`Valor inválido: “${texto}”`)
  return Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0'))
}
export const paraDecimal = (c: number) => `${Math.trunc(c / 100)}.${String(c % 100).padStart(2, '0')}`

/** "1.234,56" para 123456. */
export function deReal(texto: string): number {
  const t = texto.trim()
  if (!/^(\d{1,3}(\.\d{3})+|\d+)(,\d{1,2})?$/.test(t)) throw new ErroDeRegra(`Valor inválido: “${texto}”`)
  return deDecimal(t.replaceAll('.', '').replace(',', '.'))
}
export const paraReal = (c: number) => {
  const a = Math.abs(c)
  return `${c < 0 ? '-' : ''}${String(Math.trunc(a / 100)).replace(/\B(?=(\d{3})+$)/g, '.')},${String(a % 100).padStart(2, '0')}`
}
