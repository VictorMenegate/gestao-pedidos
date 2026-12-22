import { useEffect, useState } from 'react'
import type { Status } from '../../core/modelo.ts'
import { BarraMargem, CANAL, comSinal, margemPct, nomeStatus, PARTES, SeloPrazo, SeloStatus, Sigla, useAtualizar } from '../comum.tsx'
import { api, baixar, useDados } from '../kit/api.ts'
import { dataHora, dinheiro, numero, pct } from '../kit/formato.ts'
import { ir, useRota } from '../kit/rota.ts'
import { avisar, Botao, Estado, Selo, tentar, Topo, Vazio } from '../kit/ui.tsx'
import type { LinhaPedido, Lista } from '../tipos.ts'
import { Painel } from './Painel.tsx'

const ATALHOS = [['atrasados', 'Atrasados', 'com-ruim'], ['hoje', 'Enviar hoje', 'com-aviso'], ['prejuizo', 'Prejuízo', 'com-ruim'], ['abaixo', 'Abaixo da meta', 'com-aviso'], ['pendentes', 'Sem custo', 'com-aviso'], ['repetidos', 'Mesmo cliente', ''], ['devolucoes', 'Devoluções', '']] as const
const ORDENS = [['recentes', 'Mais recentes'], ['margem', 'Menor margem'], ['lucro', 'Maior lucro'], ['receita', 'Maior receita'], ['prazo', 'Prazo de envio']] as const
const PERIODOS = [['7', '7 dias'], ['30', '30 dias'], ['90', '90 dias'], ['0', 'Tudo']] as const
const STATUS: Status[] = ['aguardando', 'pago', 'separacao', 'enviado', 'entregue', 'cancelado', 'devolvido']

const larga = matchMedia('(min-width: 1080px)')
function useLarga() {
  const [v, setV] = useState(larga.matches)
  useEffect(() => { const f = () => setV(larga.matches); larga.addEventListener('change', f); return () => larga.removeEventListener('change', f) }, [])
  return v
}

export function Pedidos() {
  const { busca } = useRota()
  const comPainel = useLarga()
  const atualizar = useAtualizar()
  const [buscando, setBuscando] = useState(false)
  const com = (mudar: Record<string, string | null>) => {
    const q = new URLSearchParams(busca)
    for (const [k, v] of Object.entries(mudar)) if (v) q.set(k, v); else q.delete(k)
    return `/${q.size ? `?${q}` : ''}`
  }
  const filtrar = (mudar: Record<string, string | null>) => ir(com({ pagina: null, pedido: null, ...mudar }))
  const filtros = new URLSearchParams(busca)
  filtros.delete('pedido')
  const lista = useDados<Lista>(`/api/pedidos?${filtros}`)
  // Mantém a lista anterior à vista enquanto o filtro novo carrega.
  const [ultima, setUltima] = useState<Lista>()
  useEffect(() => { if (lista.dados) setUltima(lista.dados) }, [lista.dados])
  const l = lista.dados ?? ultima
  const escolhido = busca.get('pedido') ?? (comPainel && l?.linhas[0] ? String(l.linhas[0].id) : null)
  const pagina = Math.max(1, Number(busca.get('pagina')) || 1)
  const paginas = l ? Math.max(1, Math.ceil(l.resumo.total / l.porPagina)) : 1
  const mudou = () => { void lista.recarregar(); atualizar() }

  const buscarCanais = async () => {
    setBuscando(true)
    await tentar(async () => {
      let novos = 0, atualizados = 0, falhas = 0
      for (const c of ['mercadao', 'vitrine', 'loja']) {
        const r = await api<{ novos: number; atualizados: number; falhas: number }>(`/api/canais/${c}/buscar`, 'POST')
        novos += r.novos; atualizados += r.atualizados; falhas += r.falhas
      }
      avisar(novos + atualizados + falhas ? `${novos} novos, ${atualizados} atualizados${falhas ? `, ${falhas} com falha` : ''}` : 'Nada novo nos canais')
    })
    setBuscando(false)
    mudou()
  }

  return (
    <>
      <Topo titulo="Pedidos">
        <Botao onClick={() => tentar(() => baixar(`/api/pedidos.csv?${filtros}`))}>Baixar CSV</Botao>
        <Botao onClick={() => ir('/novo')}>Novo pedido</Botao>
        <Botao tipo="primario" disabled={buscando} onClick={buscarCanais}>{buscando ? 'Buscando…' : 'Buscar nos canais'}</Botao>
      </Topo>

      <div className="filtros">
        <Busca valor={busca.get('q') ?? ''} aoMudar={(q) => location.replace(`#${com({ q: q || null, pagina: null, pedido: null })}`)} />
        <select aria-label="Canal" value={busca.get('canal') ?? ''} onChange={(e) => filtrar({ canal: e.target.value })}>
          <option value="">Todos os canais</option>{Object.entries(CANAL).map(([id, c]) => <option key={id} value={id}>{c.nome}</option>)}
        </select>
        <select aria-label="Status" value={busca.get('status') ?? ''} onChange={(e) => filtrar({ status: e.target.value })}>
          <option value="">Todo status</option>{STATUS.map((s) => <option key={s} value={s}>{nomeStatus(s)}</option>)}
        </select>
        <select aria-label="Período" value={busca.get('dias') ?? '30'} onChange={(e) => filtrar({ dias: e.target.value === '30' ? null : e.target.value })}>
          {PERIODOS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
        </select>
        <select aria-label="Ordem" value={busca.get('ordem') ?? 'recentes'} onChange={(e) => filtrar({ ordem: e.target.value === 'recentes' ? null : e.target.value })}>
          {ORDENS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
        </select>
      </div>
      <div className="atalhos">
        {ATALHOS.map(([id, nome, tom]) => {
          const ativo = busca.get('atalho') === id
          const n = l?.contagens[id] ?? 0
          return <button type="button" key={id} aria-pressed={ativo} disabled={!n && !ativo} className={n ? tom : ''} onClick={() => filtrar({ atalho: ativo ? null : id })}>{nome}<b>{n}</b></button>
        })}
      </div>

      <Estado carregando={!l} erro={lista.erro}>
        {l && <>
          <Resumo r={l.resumo} />
          {l.linhas.length ? (
            <div className="divisao">
              <section className="lista" aria-label="Pedidos" aria-busy={lista.carregando}>
                {l.linhas.map((p) => <Linha key={p.id} p={p} para={`#${com({ pedido: String(p.id) })}`} atual={String(p.id) === escolhido} />)}
                {paginas > 1 && (
                  <nav className="paginas" aria-label="Páginas">
                    <Botao pequeno disabled={pagina <= 1} onClick={() => filtrar({ pagina: pagina > 2 ? String(pagina - 1) : null })}>Anterior</Botao>
                    <span>{pagina} de {paginas}</span>
                    <Botao pequeno disabled={pagina >= paginas} onClick={() => filtrar({ pagina: String(pagina + 1) })}>Próxima</Botao>
                  </nav>
                )}
              </section>
              {escolhido && <Painel key={escolhido} id={escolhido} aoMudar={mudou} link={(id) => `#${com({ pedido: id })}`} />}
            </div>
          ) : <Vazio>Nenhum pedido com esses filtros. <a href="#/">Limpar</a></Vazio>}
        </>}
      </Estado>
    </>
  )
}

function Busca(p: { valor: string; aoMudar: (v: string) => void }) {
  const [texto, setTexto] = useState(p.valor)
  useEffect(() => setTexto(p.valor), [p.valor])
  const { aoMudar, valor } = p
  useEffect(() => {
    if (texto.trim() === valor) return
    const t = setTimeout(() => aoMudar(texto.trim()), 250)
    return () => clearTimeout(t)
    // Só o texto dispara: aoMudar é recriada a cada desenho.
  }, [texto])
  return <input type="search" aria-label="Buscar" placeholder="Pedido, cliente, produto ou rastreio" value={texto} onChange={(e) => setTexto(e.target.value)} />
}

function Resumo({ r }: { r: Lista['resumo'] }) {
  const parte = (v: number) => (r.receita > 0 ? pct(v / r.receita, 0) : '0%')
  return (
    <section className="resumo" aria-label="Resumo">
      <dl>
        <div><dt>{numero(r.total)} pedidos</dt><dd>{dinheiro(r.receita)}</dd></div>
        {PARTES.map(([k, nome]) => <div key={k}><dt><i className={`bm-${k}`} />{nome}</dt><dd>{parte(r[k])}</dd></div>)}
        <div className={r.lucro < 0 ? 'tom-ruim' : ''}><dt><i className={r.lucro < 0 ? 'bm-ruim' : 'bm-lucro'} />Lucro</dt><dd>{comSinal(r.lucro)} <small>{r.receita > 0 && margemPct((r.lucro / r.receita) * 10_000)}</small></dd></div>
      </dl>
      <BarraMargem conta={r} alta />
      {r.incompletos > 0 && <small className="mudo">{r.incompletos} sem custo conhecido, fora da soma</small>}
    </section>
  )
}

function Linha({ p, para, atual }: { p: LinhaPedido; para: string; atual: boolean }) {
  const receita = p.m_receita
  return (
    <a className="linha-pedido" href={para} aria-current={atual ? 'true' : undefined}>
      <Sigla canal={p.canal} />
      <span className="lp-quem"><strong>{p.cliente}</strong><small>{p.externo} · {dataHora(p.criado_em).replace(',', '')}</small></span>
      <span className="lp-status">
        {['atrasado', 'hoje', 'folga'].includes(p.prazo) ? <SeloPrazo prazo={p.prazo} ate={p.enviar_ate} /> : <SeloStatus status={p.status} />}
        {p.alerta ? <Selo tom="ruim">Alerta</Selo> : p.grupo_id ? <Selo>Pacote</Selo> : p.repetido ? <Selo tom="aviso">Repetido</Selo> : null}
      </span>
      <BarraMargem conta={{ receita, custo: p.m_custo, comissao: p.m_comissao, frete: p.m_frete, imposto: p.m_imposto, lucro: p.m_lucro ?? 0 }} pendencia={p.pendencia} />
      <span className="lp-valor">{dinheiro(receita)}</span>
      <span className={`lp-margem ${p.m_lucro !== null && p.m_lucro < 0 ? 'tom-ruim' : p.m_margem_bp !== null && p.m_margem_bp < p.meta_bp ? 'tom-aviso' : ''}`}>
        {p.pendencia ? <small>{p.pendencia === 'sku' ? 'Sem produto' : 'Sem custo'}</small> : <><strong>{p.m_margem_bp === null ? (p.m_lucro ? 'Perda' : '–') : margemPct(p.m_margem_bp)}</strong>{p.m_lucro !== 0 && <small>{comSinal(p.m_lucro ?? 0)}</small>}</>}
      </span>
    </a>
  )
}
