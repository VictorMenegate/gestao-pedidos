import { useState } from 'react'
import { Dinheiro, Sigla, useAtualizar } from '../comum.tsx'
import { api, useDados } from '../kit/api.ts'
import { dataHora, dinheiro, pct } from '../kit/formato.ts'
import { avisar, Botao, Campo, Dialogo, Estado, Selo, tentar, Topo } from '../kit/ui.tsx'
import type { CanalTela } from '../tipos.ts'

const hora = (min: number) => `${String(Math.trunc(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`

export function Canais() {
  const canais = useDados<CanalTela[]>('/api/canais')
  const atualizar = useAtualizar()
  const [regras, setRegras] = useState<CanalTela | null>(null)
  const mudar = async (fn: () => Promise<unknown>) => { const deu = await tentar(fn); await canais.recarregar(); atualizar(); return deu }
  return (
    <>
      <Topo titulo="Canais" sub="Canais fictícios, cada um com o seu formato">
        <Botao onClick={() => mudar(async () => { const r = await api<{ novas: number; mudancas: number }>('/api/simular', 'POST'); avisar(`${r.novas} vendas e ${r.mudancas} mudanças nos canais`) })}>Simular vendas</Botao>
      </Topo>
      <Estado {...canais}><div className="canais">{canais.dados?.map((c) => (
        <section key={c.id} className="cartao canal">
          <header><h2><Sigla canal={c.id} />{c.nome}</h2><Botao pequeno onClick={() => setRegras(c)}>Regras</Botao></header>
          <dl>
            <div><dt>Comissão</dt><dd>{pct(c.comissao_bp / 10_000)}{c.tarifa > 0 && ` + ${dinheiro(c.tarifa)}`}</dd></div>
            <div><dt>Imposto</dt><dd>{pct(c.imposto_bp / 10_000)}</dd></div>
            <div><dt>Meta</dt><dd>{pct(c.meta_bp / 10_000, 0)}</dd></div>
            <div><dt>Envio</dt><dd>{c.prazo_dias === 0 ? 'mesmo dia' : c.prazo_dias === 1 ? '1 dia útil' : `${c.prazo_dias} dias úteis`}, corte {hora(c.corte_min)}</dd></div>
          </dl>
          {c.id !== 'manual' && <>
            <div className="canal-busca">
              <span>{c.esperando ? <Selo tom="destaque">{c.esperando} esperando</Selo> : <Selo>Em dia</Selo>}</span>
              <Botao pequeno tipo={c.esperando ? 'primario' : 'comum'} onClick={() => mudar(async () => {
                const r = await api<{ novos: number; atualizados: number; falhas: number }>(`/api/canais/${c.id}/buscar`, 'POST')
                avisar(`${r.novos} novos, ${r.atualizados} atualizados${r.falhas ? `, ${r.falhas} com falha` : ''}`)
              })}>Buscar</Botao>
            </div>
            {c.falhas.map((f) => (
              <div key={f.id} className="falha">
                <strong>{f.externo}</strong><p>{f.erro}</p>
                <details><summary>Ver o que veio</summary><pre>{f.corpo}</pre></details>
                <div className="linha-flex"><Botao pequeno onClick={() => mudar(async () => { await api(`/api/falhas/${f.id}/tentar`, 'POST'); avisar(`${f.externo} importado`) })}>Tentar de novo</Botao><Botao pequeno tipo="fantasma" onClick={() => mudar(() => api(`/api/falhas/${f.id}`, 'DELETE'))}>Descartar</Botao></div>
              </div>
            ))}
            <table className="buscas"><thead><tr><th>Última busca</th><th className="num">Novos</th><th className="num">Mudaram</th><th className="num">Iguais</th></tr></thead>
              <tbody>{c.buscas.map((b) => <tr key={b.id}><td>{dataHora(b.em).replace(',', '')}</td><td className="num">{b.novos}</td><td className="num">{b.atualizados}</td><td className="num">{b.iguais}</td></tr>)}</tbody></table>
          </>}
        </section>
      ))}</div></Estado>
      {regras && <Regras c={regras} aoFechar={() => setRegras(null)} aoGravar={async (corpo) => { if (await mudar(() => api(`/api/canais/${regras.id}`, 'PUT', corpo))) { avisar('Regras gravadas'); setRegras(null) } }} />}
    </>
  )
}

const paraBp = (t: string) => { const n = Number(t.replace(',', '.')); return t.trim() && Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 100) : null }

function Regras({ c, aoFechar, aoGravar }: { c: CanalTela; aoFechar: () => void; aoGravar: (corpo: unknown) => void }) {
  const texto = (v: number) => String(v / 100).replace('.', ',')
  const [t, setT] = useState({ comissao_bp: texto(c.comissao_bp), imposto_bp: texto(c.imposto_bp), meta_bp: texto(c.meta_bp), corte: hora(c.corte_min), dias: String(c.prazo_dias) })
  const [tarifa, setTarifa] = useState<number | null>(c.tarifa)
  const [devolve, setDevolve] = useState(!!c.devolve_comissao)
  const [junta, setJunta] = useState(!!c.permite_juntar)
  const [h, m] = t.corte.split(':').map(Number)
  const corpo = { comissao_bp: paraBp(t.comissao_bp), imposto_bp: paraBp(t.imposto_bp), meta_bp: paraBp(t.meta_bp), tarifa, devolve_comissao: devolve, permite_juntar: junta, corte_min: t.corte ? h! * 60 + m! : null, prazo_dias: /^\d{1,2}$/.test(t.dias) && Number(t.dias) <= 30 ? Number(t.dias) : null }
  const campo = (k: 'comissao_bp' | 'imposto_bp' | 'meta_bp', rotulo: string) => <Campo rotulo={rotulo}>{(id) => <input id={id} inputMode="decimal" aria-invalid={paraBp(t[k]) === null} value={t[k]} onChange={(e) => setT({ ...t, [k]: e.target.value })} />}</Campo>
  return (
    <Dialogo titulo={`Regras: ${c.nome}`} aoFechar={aoFechar} pe={<><small className="mudo cresce">Taxas e prazo valem para os próximos pedidos</small><Botao tipo="primario" disabled={Object.values(corpo).includes(null)} onClick={() => aoGravar(corpo)}>Gravar</Botao></>}>
      <div className="grade g3">
        {campo('comissao_bp', 'Comissão (%)')}
        <Campo rotulo="Tarifa por pedido">{(id) => <Dinheiro id={id} valor={c.tarifa} aoMudar={setTarifa} />}</Campo>
        {campo('imposto_bp', 'Imposto (%)')}
        {campo('meta_bp', 'Meta de margem (%)')}
        <Campo rotulo="Hora de corte">{(id) => <input id={id} type="time" value={t.corte} onChange={(e) => setT({ ...t, corte: e.target.value })} />}</Campo>
        <Campo rotulo="Dias úteis para enviar">{(id) => <input id={id} type="number" min={0} max={30} value={t.dias} onChange={(e) => setT({ ...t, dias: e.target.value })} />}</Campo>
      </div>
      <label><input type="checkbox" checked={devolve} onChange={(e) => setDevolve(e.target.checked)} /> Devolve a comissão na devolução</label>
      <label><input type="checkbox" checked={junta} onChange={(e) => setJunta(e.target.checked)} /> Aceita dois pedidos no mesmo pacote</label>
    </Dialogo>
  )
}
