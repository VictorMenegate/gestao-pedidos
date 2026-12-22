import { createContext, useContext, useState } from 'react'
import type { Prazo } from '../core/datas.ts'
import type { Conta } from '../core/margem.ts'
import type { Status } from '../core/modelo.ts'
import { centavos, dinheiro, pct } from './kit/formato.ts'
import { Selo, type Tom } from './kit/ui.tsx'

/** Avisa a barra lateral que as contagens podem ter mudado. */
export const Atualizar = createContext<() => void>(() => undefined)
export const useAtualizar = () => useContext(Atualizar)

export const CANAL: Record<string, { nome: string; sigla: string }> = {
  mercadao: { nome: 'Mercadão', sigla: 'MC' }, vitrine: { nome: 'Vitrine', sigla: 'VT' }, loja: { nome: 'Loja própria', sigla: 'LJ' }, manual: { nome: 'Manual', sigla: 'MN' },
}
export const Sigla = (p: { canal: string }) => <abbr className={`sigla sigla-${p.canal}`} title={CANAL[p.canal]?.nome}>{CANAL[p.canal]?.sigla}</abbr>

const STATUS: Record<Status, [string, Tom]> = {
  aguardando: ['Aguardando', 'neutro'], pago: ['Pago', 'destaque'], separacao: ['Separação', 'destaque'], enviado: ['Enviado', 'neutro'], entregue: ['Entregue', 'bom'], cancelado: ['Cancelado', 'neutro'], devolvido: ['Devolvido', 'ruim'],
}
export const SeloStatus = (p: { status: string }) => { const [nome, tom] = STATUS[p.status as Status]; return <Selo tom={tom}>{nome}</Selo> }
export const nomeStatus = (s: Status) => STATUS[s][0]

const dia = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
export function SeloPrazo(p: { prazo: Prazo; ate: string | null }) {
  if (p.prazo === 'atrasado') return <Selo tom="ruim">Atrasado {dia(p.ate!)}</Selo>
  if (p.prazo === 'hoje') return <Selo tom="aviso">Enviar hoje</Selo>
  if (p.prazo === 'folga') return <Selo>Até {dia(p.ate!)}</Selo>
  return p.prazo === 'perdido' ? <Selo tom="aviso">Saiu tarde</Selo> : null
}

export const PARTES = [['custo', 'Produto'], ['comissao', 'Comissão'], ['frete', 'Frete'], ['imposto', 'Imposto']] as const
/** Na lista, toda barra vai até 115% da receita, para a marca de 100% ficar alinhada entre as linhas. */
const ALCANCE = 1.15

/** Cada real da receita: o que foi embora e o que sobrou. A marca fica em 100% da receita. */
export function BarraMargem(p: { conta: Conta; pendencia?: 'sku' | 'custo' | null; alta?: boolean }) {
  const { receita } = p.conta
  const saiu = p.conta.custo + p.conta.comissao + p.conta.frete + p.conta.imposto
  if (receita <= 0) return <div className={`bm ${p.alta ? 'bm-alta' : ''} bm-vazia`}>{saiu > 0 && <i className="bm-ruim" style={{ width: '100%' }} />}</div>
  const alcance = p.alta ? Math.min(2, Math.max(1, saiu / receita)) : ALCANCE
  const larg = (v: number) => `${(Math.max(0, v) / receita / alcance) * 100}%`
  const lucro = receita - saiu
  const texto = [...PARTES.map(([k, n]) => `${n} ${pct(p.conta[k] / receita, 0)}`), p.pendencia ? 'lucro desconhecido' : `lucro ${pct(lucro / receita, 0)}`].join(', ')
  return (
    <div className={`bm ${p.alta ? 'bm-alta' : ''}`} role="img" aria-label={texto} title={texto}>
      {PARTES.map(([k]) => <i key={k} className={`bm-${k}`} style={{ width: larg(p.conta[k]) }} />)}
      {lucro > 0 && <i className={p.pendencia ? 'bm-falta' : 'bm-lucro'} style={{ width: larg(lucro) }} />}
      {lucro < 0 && !p.pendencia && <b style={{ left: `${100 / alcance}%` }} />}
      <u style={{ left: `${100 / alcance}%` }} />
    </div>
  )
}

/** Campo de dinheiro: guarda o texto e entrega centavos, ou null enquanto não for um valor. */
export function Dinheiro(p: { id?: string; valor: number; aoMudar: (c: number | null) => void; rotulo?: string }) {
  const paraTexto = (c: number) => (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 })
  const [texto, setTexto] = useState(() => paraTexto(p.valor))
  const lido = centavos(texto)
  const valido = lido !== null && lido >= 0
  return <input id={p.id} className="dinheiro" inputMode="decimal" aria-label={p.rotulo} aria-invalid={!valido} value={texto}
    onChange={(e) => { setTexto(e.target.value); const c = centavos(e.target.value); p.aoMudar(c !== null && c >= 0 ? c : null) }}
    onBlur={() => { if (valido) setTexto(paraTexto(lido)) }} />
}
export const margemPct = (bp: number) => pct(bp / 10_000).replace('-', '−')
export const comSinal = (c: number) => (c < 0 ? `−${dinheiro(-c)}` : dinheiro(c || 0))
