import type { Status } from './modelo.ts'

const PODE: Record<Status, Status[]> = {
  aguardando: ['pago'],
  pago: ['separacao', 'enviado'],
  separacao: ['pago', 'enviado'],
  enviado: ['entregue'],
  entregue: [],
  cancelado: [],
  devolvido: [],
}
/** Cancelar e devolver não passam por aqui: são ações sobre quantidades. */
export const proximos = (s: Status) => PODE[s]
export const podeCancelar = (s: Status) => s === 'aguardando' || s === 'pago' || s === 'separacao'
export const podeDevolver = (s: Status) => s === 'enviado' || s === 'entregue'

const ORDEM: Status[] = ['aguardando', 'pago', 'separacao', 'enviado', 'entregue']

/**
 * Junta o status do canal com o nosso. O canal não sabe da separação e pode estar atrasado,
 * então nunca faz o pedido andar para trás. Cancelamento depois do envio não desfaz o envio: vira alerta.
 */
export function conciliar(nosso: Status, canal: Status): { status: Status; alerta: boolean } {
  if (nosso === 'cancelado') return { status: nosso, alerta: ORDEM.indexOf(canal) >= ORDEM.indexOf('enviado') }
  if (nosso === 'devolvido') return { status: nosso, alerta: false }
  if (canal === 'cancelado') return podeCancelar(nosso) ? { status: canal, alerta: false } : { status: nosso, alerta: true }
  return { status: ORDEM.indexOf(canal) > ORDEM.indexOf(nosso) ? canal : nosso, alerta: false }
}

/** Status depois de cancelar ou devolver quantidades. */
export function depoisDeEstornar(atual: Status, linhas: { quantidade: number; cancelada: number; devolvida: number }[]): Status {
  if (linhas.every((l) => l.cancelada === l.quantidade)) return 'cancelado'
  return linhas.every((l) => l.cancelada + l.devolvida === l.quantidade) ? 'devolvido' : atual
}
