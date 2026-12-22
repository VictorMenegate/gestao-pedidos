import type { Contato, Destino, Status } from './modelo.ts'

/** Telefone só com DDD e número, sem o 55 que alguns canais acrescentam. */
export function telefoneNacional(t: string | null | undefined): string | null {
  const d = t?.replace(/\D/g, '') ?? ''
  return (d.length >= 12 && d.startsWith('55') ? d.slice(2) : d) || null
}

const repetido = (d: string) => /^(\d)\1*$/.test(d)

/**
 * Chaves que identificam a mesma pessoa em canais diferentes. Cada canal entrega um pedaço
 * (um dá o documento, outro só o telefone), por isso basta uma chave em comum.
 */
export function chavesDeContato(c: Contato): string[] {
  const chaves: string[] = []
  const doc = c.documento?.replace(/\D/g, '') ?? ''
  if ((doc.length === 11 || doc.length === 14) && !repetido(doc)) chaves.push(`doc:${doc}`)
  const email = c.email?.trim().toLowerCase() ?? ''
  if (/^[^@\s*]+@[^@\s*]+\.[^@\s*]+$/.test(email)) chaves.push(`email:${email}`)
  const fone = telefoneNacional(c.telefone) ?? ''
  if ((fone.length === 10 || fone.length === 11) && !repetido(fone.slice(2))) chaves.push(`fone:${fone}`)
  return chaves
}

export const mesmoDestino = (d: Pick<Destino, 'cep' | 'numero'>) => `${d.cep.replace(/\D/g, '')}/${d.numero.trim().toLowerCase()}`

export interface PedidoAberto {
  id: number
  criadoEm: string
  status: Status
  destino: Pick<Destino, 'cep' | 'numero'>
  /** Canal com etiqueta própria por pedido não deixa juntar. */
  permiteJuntar: boolean
  grupo: number | null
  itens: { chave: string; quantidade: number }[]
}
const JANELA_MS = 24 * 3_600_000

export function assinatura(itens: { chave: string; quantidade: number }[]): string {
  const m = new Map<string, number>()
  for (const i of itens) m.set(i.chave, (m.get(i.chave) ?? 0) + i.quantidade)
  return [...m].map(([k, q]) => `${k}x${q}`).sort().join('+')
}

/** Entre os pedidos abertos de uma pessoa: quais cabem no mesmo pacote e quais parecem compra dobrada. */
export function analisarRepetidos(pedidos: PedidoAberto[]): { juntar: number[][]; duplicados: [number, number][] } {
  const porDestino = new Map<string, number[]>()
  for (const p of pedidos) {
    if (!p.permiteJuntar || p.grupo !== null || (p.status !== 'pago' && p.status !== 'separacao')) continue
    const k = mesmoDestino(p.destino)
    porDestino.set(k, [...(porDestino.get(k) ?? []), p.id])
  }
  const emOrdem = pedidos.filter((p) => ['aguardando', 'pago', 'separacao'].includes(p.status)).sort((a, b) => a.criadoEm.localeCompare(b.criadoEm) || a.id - b.id)
  const duplicados: [number, number][] = []
  emOrdem.forEach((a, i) => {
    for (const b of emOrdem.slice(i + 1)) {
      if (Date.parse(b.criadoEm) - Date.parse(a.criadoEm) <= JANELA_MS && assinatura(a.itens) === assinatura(b.itens)) duplicados.push([a.id, b.id])
    }
  })
  return { juntar: [...porDestino.values()].filter((g) => g.length > 1), duplicados }
}
