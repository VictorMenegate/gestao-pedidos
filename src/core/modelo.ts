export const STATUS = ['aguardando', 'pago', 'separacao', 'enviado', 'entregue', 'cancelado', 'devolvido'] as const
export type Status = (typeof STATUS)[number]
export const CANAIS = ['mercadao', 'vitrine', 'loja', 'manual'] as const
export type IdCanal = (typeof CANAIS)[number]
/** Canais que têm de onde importar. */
export const IMPORTAVEIS = ['mercadao', 'vitrine', 'loja'] as const
export type CanalImportavel = (typeof IMPORTAVEIS)[number]

export interface Contato { nome: string; documento: string | null; email: string | null; telefone: string | null }
export interface Destino { cep: string; rua: string; numero: string; cidade: string; uf: string }
export interface LinhaUnificada {
  sku: string
  titulo: string
  quantidade: number
  preco: number
  /** Desconto só desta linha, já somado para todas as unidades. */
  desconto: number
  devolvida: number
}
/** O formato único: todo canal é traduzido para isto antes de tocar no banco. */
export interface PedidoUnificado {
  id: string
  criadoEm: string
  pagoEm: string | null
  enviadoEm: string | null
  entregueEm: string | null
  atualizadoEm: string
  status: Exclude<Status, 'separacao' | 'devolvido'>
  cliente: Contato
  destino: Destino
  linhas: LinhaUnificada[]
  /** Pago por nós: reduz a receita. */
  descontoLoja: number
  /** Pago pelo canal: o cliente paga menos e a receita não muda. */
  descontoCanal: number
  freteRecebido: number
  freteCusto: number
  /** null quando o canal não informa; aí vale a tabela do canal. */
  comissao: number | null
  enviarAte: string | null
  rastreio: string | null
}
