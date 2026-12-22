import { ErroDeRegra } from './erro.ts'
import type { Status } from './modelo.ts'

/** A operação fica em Brasília, que não tem horário de verão desde 2019: deslocamento fixo. */
const FUSO_MS = 3 * 3_600_000
const DIA_MS = 86_400_000

const local = (iso: string) => new Date(Date.parse(iso) - FUSO_MS).toISOString()
export const diaLocal = (iso: string) => local(iso).slice(0, 10)
export const minutoLocal = (iso: string) => Number(local(iso).slice(11, 13)) * 60 + Number(local(iso).slice(14, 16))
export const isoComFuso = (iso: string) => `${local(iso).slice(0, 19)}-03:00`
export const fimDoDia = (dia: string) => new Date(`${dia}T23:59:59.000-03:00`).toISOString()
export const somarDias = (dia: string, n: number) => new Date(Date.parse(`${dia}T00:00:00Z`) + n * DIA_MS).toISOString().slice(0, 10)

/** "22/12/2026 14:05" (horário de Brasília) para ISO em UTC. Recusa dia que não existe. */
export function deDataBr(texto: string): string {
  const m = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})$/.exec(texto.trim())
  const iso = m && `${m[3]}-${m[2]}-${m[1]}T${m[4]}:${m[5]}:00.000`
  const ms = iso ? Date.parse(`${iso}Z`) : NaN
  if (!iso || Number.isNaN(ms) || new Date(ms).toISOString() !== `${iso}Z`) throw new ErroDeRegra(`Data inválida: “${texto}”`)
  return new Date(ms + FUSO_MS).toISOString()
}
export const paraDataBr = (iso: string) => {
  const l = local(iso)
  return `${l.slice(8, 10)}/${l.slice(5, 7)}/${l.slice(0, 4)} ${l.slice(11, 16)}`
}

function pascoa(ano: number): string {
  const a = ano % 19, b = Math.trunc(ano / 100), c = ano % 100
  const d = (19 * a + b - Math.trunc(b / 4) - Math.trunc((b - Math.trunc((b + 8) / 25) + 1) / 3) + 15) % 30
  const e = (32 + 2 * (b % 4) + 2 * Math.trunc(c / 4) - d - (c % 4)) % 7
  const f = d + e - 7 * Math.trunc((a + 11 * d + 22 * e) / 451) + 114
  return `${ano}-${String(Math.trunc(f / 31)).padStart(2, '0')}-${String((f % 31) + 1).padStart(2, '0')}`
}
const FIXOS = ['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25']

/** Dia útil: de segunda a sexta, fora dos feriados nacionais. */
export function diaUtil(dia: string): boolean {
  const semana = new Date(`${dia}T00:00:00Z`).getUTCDay()
  if (semana === 0 || semana === 6 || FIXOS.includes(dia.slice(5))) return false
  return dia !== somarDias(pascoa(Number(dia.slice(0, 4))), -2)
}
export function proximoDiaUtil(dia: string): string {
  let d = dia
  while (!diaUtil(d)) d = somarDias(d, 1)
  return d
}

export interface RegraDePrazo { corteMin: number; prazoDias: number }

/**
 * Último instante para despachar. Pagamento depois do corte, ou em dia sem expediente,
 * conta como se tivesse entrado no dia útil seguinte.
 */
export function prazoDeEnvio(pagoEm: string, r: RegraDePrazo): string {
  let dia = diaLocal(pagoEm)
  if (diaUtil(dia) && minutoLocal(pagoEm) >= r.corteMin) dia = somarDias(dia, 1)
  dia = proximoDiaUtil(dia)
  for (let n = 0; n < r.prazoDias; n++) dia = proximoDiaUtil(somarDias(dia, 1))
  return fimDoDia(dia)
}

export type Prazo = 'sem' | 'folga' | 'hoje' | 'atrasado' | 'cumprido' | 'perdido'
export function situacaoDoPrazo(p: { status: Status; enviarAte: string | null; enviadoEm: string | null }, agora: string): Prazo {
  if (!p.enviarAte || p.status === 'cancelado' || p.status === 'aguardando') return 'sem'
  if (p.enviadoEm) return p.enviadoEm <= p.enviarAte ? 'cumprido' : 'perdido'
  if (agora > p.enviarAte) return 'atrasado'
  return diaLocal(agora) === diaLocal(p.enviarAte) ? 'hoje' : 'folga'
}
