import type { Margem } from '../core/margem.ts'
import type { detalhar, listar, repetidos } from '../server/consulta.ts'
import type { Canal } from '../server/pedidos.ts'

export type Lista = ReturnType<typeof listar>
export type LinhaPedido = Lista['linhas'][number]
export type Detalhe = ReturnType<typeof detalhar>
export type CasoRepetido = ReturnType<typeof repetidos>[number]
export type { Margem }
export type CanalTela = Canal & {
  esperando: number
  buscas: { id: number; em: string; novos: number; atualizados: number; iguais: number; falhas: number }[]
  falhas: { id: number; externo: string; em: string; erro: string; corpo: string }[]
}
export interface Produto {
  id: number; sku: string; nome: string; kit: number; preco: number; peso: number; custo: number | null; vendidos: number
  partes: { produto_id: number; quantidade: number; nome: string }[]
  custos: { desde: string; centavos: number }[]
}
export interface Vinculo { canal: string; sku: string; titulo: string; pedidos: number }
