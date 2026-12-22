import { Fragment, useState } from 'react'
import type { Status } from '../../core/modelo.ts'
import { podeCancelar, podeDevolver, proximos } from '../../core/status.ts'
import { BarraMargem, CANAL, comSinal, Dinheiro, margemPct, PARTES, SeloPrazo, SeloStatus, Sigla } from '../comum.tsx'
import { api, useDados } from '../kit/api.ts'
import { dataHora, dinheiro } from '../kit/formato.ts'
import { Botao, Campo, Dialogo, Estado, tentar } from '../kit/ui.tsx'
import type { Detalhe } from '../tipos.ts'

const ACAO: Partial<Record<Status, string>> = { pago: 'Confirmar pagamento', separacao: 'Separar', enviado: 'Enviar', entregue: 'Marcar entregue' }
const fone = (t: string) => t.replace(/^(\d{2})(\d{4,5})(\d{4})$/, '($1) $2-$3')
const cep = (t: string) => t.replace(/^(\d{5})(\d{3})$/, '$1-$2')

export function Painel(p: { id: string; aoMudar: () => void; link: (pedido: string | null) => string }) {
  const { dados: d, erro, carregando, recarregar } = useDados<Detalhe>(`/api/pedidos/${p.id}`)
  const [aberto, setAberto] = useState<'enviar' | 'estornar' | null>(null)
  const [nota, setNota] = useState('')
  const mudar = async (fn: () => Promise<unknown>, ok?: string) => {
    const deu = await tentar(fn, ok)
    await recarregar()
    p.aoMudar()
    return deu
  }
  const passar = (para: Status, rastreio = '') => mudar(() => api(`/api/pedidos/${p.id}/status`, 'POST', { para, versao: d!.versao, rastreio }))
  return (
    <aside className="painel" aria-label="Pedido">
      <a className="painel-volta" href={p.link(null)}>Voltar à lista</a>
      <Estado carregando={carregando} erro={erro}>{d && <>
        <header>
          <div className="linha-flex"><Sigla canal={d.canal} /><span className="mudo">{CANAL[d.canal]!.nome} {d.externo}</span><span className="cresce" /><SeloPrazo prazo={d.prazo} ate={d.enviar_ate} /><SeloStatus status={d.status} /></div>
          <h2>{d.cliente.nome}</h2>
          <p className="mudo">{d.rua}, {d.numero}, {d.cidade}/{d.uf}, {cep(d.cep)}<br />{[d.cliente.telefone && fone(d.cliente.telefone), d.cliente.email].filter(Boolean).join(' · ')}</p>
          {d.alerta && <p className="erro">{d.alerta}</p>}
          <div className="linha-flex">
            {proximos(d.status).filter((s) => !(d.status === 'separacao' && s === 'pago')).map((s, i, todos) => (
              <Botao key={s} pequeno tipo={i === todos.length - 1 ? 'primario' : 'comum'} onClick={() => (s === 'enviado' ? setAberto('enviar') : passar(s))}>{ACAO[s]}</Botao>
            ))}
            {d.status === 'separacao' && <Botao pequeno tipo="fantasma" onClick={() => passar('pago')}>Voltar para pago</Botao>}
            {(podeCancelar(d.status) || podeDevolver(d.status)) && <Botao pequeno tipo="perigo" onClick={() => setAberto('estornar')}>{podeCancelar(d.status) ? 'Cancelar' : 'Devolver'}</Botao>}
          </div>
        </header>

        <ContaDoPedido d={d} />
        <Itens d={d} />

        {d.pacote.length > 0 && <section><h3>Mesmo pacote</h3><p>{d.pacote.map((x, i) => <Fragment key={x.id}>{i > 0 && ', '}<a href={p.link(String(x.id))}>{x.externo}</a></Fragment>)}</p>
          {!d.enviado_em && <Botao pequeno onClick={() => mudar(() => api(`/api/pacotes/${d.grupo_id}`, 'DELETE'), 'Pacote separado')}>Separar pacote</Botao>}</section>}

        <section>
          <h3>Linha do tempo</h3>
          <form className="nota" onSubmit={async (e) => { e.preventDefault(); if (nota.trim() && await mudar(() => api(`/api/pedidos/${p.id}/notas`, 'POST', { texto: nota }))) setNota('') }}>
            <input aria-label="Nota" placeholder="Escrever nota" maxLength={500} value={nota} onChange={(e) => setNota(e.target.value)} /><Botao type="submit" pequeno disabled={!nota.trim()}>Anotar</Botao>
          </form>
          <ol className="tempo">{d.eventos.map((e) => <li key={e.id} className={`te-${e.tipo}`}><span>{e.texto}</span><small>{dataHora(e.em).replace(',', '')} · {{ canal: CANAL[d.canal]!.nome, equipe: 'Equipe', sistema: 'Sistema' }[e.origem]}</small></li>)}</ol>
        </section>

        {d.outros.length > 0 && <section><h3>Outros pedidos do cliente</h3><ul className="outros">{d.outros.map((o) => <li key={o.id}><a href={p.link(String(o.id))}><Sigla canal={o.canal} />{o.externo}</a><SeloStatus status={o.status} /><span className="num">{dinheiro(o.m_receita)}</span></li>)}</ul></section>}
        {d.original && <details><summary>Como veio do canal</summary><pre>{d.original}</pre></details>}

        {aberto === 'enviar' && <Enviar d={d} aoFechar={() => setAberto(null)} aoEnviar={async (r) => { if (await passar('enviado', r)) setAberto(null) }} />}
        {aberto === 'estornar' && <Estornar d={d} aoFechar={() => setAberto(null)} aoConfirmar={async (rota, corpo) => { if (await mudar(() => api(`/api/pedidos/${d.id}/${rota}`, 'POST', corpo))) setAberto(null) }} />}
      </>}</Estado>
    </aside>
  )
}

function ContaDoPedido({ d }: { d: Detalhe }) {
  const m = d.margem
  const parte = (v: number) => (m.receita > 0 ? margemPct((v / m.receita) * 10_000) : '')
  const nota = { custo: '', comissao: d.comissao_informada ? '' : 'pela tabela', frete: d.grupo_id ? 'dividido no pacote' : d.frete_reverso ? 'ida e volta' : '', imposto: '' }
  const produtos = d.itens.reduce((s, i) => s + i.preco * i.quantidade, 0)
  const descontos = d.desconto + d.itens.reduce((s, i) => s + i.desconto, 0)
  return (
    <section className="conta">
      <BarraMargem conta={m} pendencia={m.pendencia} alta />
      <table><tbody>
        <tr><th>Produtos</th><td /><td>{dinheiro(produtos)}</td></tr>
        {descontos > 0 && <tr><th>Desconto da loja</th><td /><td>−{dinheiro(descontos)}</td></tr>}
        {d.frete_recebido > 0 && <tr><th>Frete cobrado</th><td /><td>{dinheiro(d.frete_recebido)}</td></tr>}
        {m.estornado > 0 && <tr><th>{d.status === 'cancelado' ? 'Cancelado' : 'Estornado'}</th><td /><td>−{dinheiro(m.estornado)}</td></tr>}
        <tr className="total"><th>Receita</th><td /><td>{dinheiro(m.receita)}</td></tr>
        {PARTES.map(([k, nome]) => <tr key={k}><th><i className={`bm-${k}`} />{nome}{nota[k] && <small>{nota[k]}</small>}</th><td>{parte(m[k])}</td><td>{m.pendencia && k === 'custo' ? 'falta' : comSinal(-m[k])}</td></tr>)}
        <tr className={`total ${m.lucro < 0 && !m.pendencia ? 'tom-ruim' : ''}`}><th><i className={m.pendencia ? 'bm-falta' : m.lucro < 0 ? 'bm-ruim' : 'bm-lucro'} />Lucro</th><td>{!m.pendencia && parte(m.lucro)}</td><td>{m.pendencia ? '?' : comSinal(m.lucro)}</td></tr>
      </tbody></table>
      {d.desconto_canal > 0 && <small className="mudo">{CANAL[d.canal]!.nome} bancou {dinheiro(d.desconto_canal)} de desconto ao cliente</small>}
      {m.pendencia && <a href="#/produtos">{m.pendencia === 'sku' ? 'Ligar o SKU a um produto' : 'Informar o custo na data da venda'}</a>}
    </section>
  )
}

function Itens({ d }: { d: Detalhe }) {
  return (
    <section>
      <h3>Itens</h3>
      <ul className="itens">{d.itens.map((i) => {
        const kit = i.conta.componentes.length > 1 || (i.conta.componentes[0]?.unidades ?? i.quantidade) !== i.quantidade
        const tags = [i.cancelada && `${i.cancelada} cancelada${i.cancelada > 1 ? 's' : ''}`, i.devolvida && `${i.devolvida} devolvida${i.devolvida > 1 ? 's' : ''}`, i.perdida && `${i.perdida} sem volta ao estoque`].filter(Boolean)
        return (
          <li key={i.id}>
            <div><span>{i.quantidade}× {i.titulo}</span><span>{dinheiro(i.preco * i.quantidade - i.desconto)}</span></div>
            <small><span>{i.sku}{tags.length > 0 && <em> · {tags.join(', ')}</em>}</span>{!d.margem.pendencia && <span className={i.conta.lucro < 0 ? 'tom-ruim' : ''}>lucro {comSinal(i.conta.lucro)}</span>}</small>
            {kit && <ul>{i.conta.componentes.map((c) => <li key={c.nome}><span>{c.unidades}× {c.nome}</span><span>{dinheiro(c.receita)}</span></li>)}</ul>}
          </li>
        )
      })}</ul>
    </section>
  )
}

function Enviar(p: { d: Detalhe; aoFechar: () => void; aoEnviar: (rastreio: string) => void }) {
  const [rastreio, setRastreio] = useState(p.d.rastreio ?? '')
  return (
    <Dialogo titulo={`Enviar ${p.d.externo}`} aoFechar={p.aoFechar} pe={<Botao tipo="primario" onClick={() => p.aoEnviar(rastreio)}>Enviar</Botao>}>
      {p.d.pacote.length > 0 && <p>Vai junto: {p.d.pacote.map((x) => x.externo).join(', ')}.</p>}
      <Campo rotulo="Rastreio" dica="Opcional">{(id) => <input id={id} autoFocus maxLength={120} value={rastreio} onChange={(e) => setRastreio(e.target.value)} />}</Campo>
    </Dialogo>
  )
}

function Estornar({ d, ...p }: { d: Detalhe; aoFechar: () => void; aoConfirmar: (rota: 'cancelar' | 'devolver', corpo: unknown) => void }) {
  const rota = podeCancelar(d.status) ? 'cancelar' : 'devolver'
  const livres = d.itens.map((i) => ({ ...i, livre: i.quantidade - i.cancelada - i.devolvida })).filter((i) => i.livre > 0)
  const [qtd, setQtd] = useState<Record<number, number>>(() => Object.fromEntries(livres.map((i) => [i.id, rota === 'cancelar' ? i.livre : 0])))
  const [perda, setPerda] = useState<Record<number, boolean>>({})
  const [motivo, setMotivo] = useState('')
  const [frete, setFrete] = useState<number | null>(0)
  const itens = livres.filter((i) => qtd[i.id]).map((i) => ({ id: i.id, quantidade: qtd[i.id], volta: !perda[i.id] }))
  return (
    <Dialogo titulo={rota === 'cancelar' ? `Cancelar ${d.externo}` : `Devolver ${d.externo}`} aoFechar={p.aoFechar} pe={
      <Botao tipo="primario" disabled={!itens.length || !motivo.trim() || frete === null} onClick={() => p.aoConfirmar(rota, { versao: d.versao, itens, motivo, ...(rota === 'devolver' ? { freteReverso: frete } : {}) })}>{rota === 'cancelar' ? 'Cancelar unidades' : 'Registrar devolução'}</Botao>
    }>
      <ul className="estorno">{livres.map((i) => (
        <li key={i.id}>
          <span className="cresce">{i.titulo}</span>
          {rota === 'devolver' && <label><input type="checkbox" checked={!!perda[i.id]} onChange={(e) => setPerda({ ...perda, [i.id]: e.target.checked })} /> Perdido</label>}
          <select aria-label={`Quantidade de ${i.titulo}`} value={qtd[i.id]} onChange={(e) => setQtd({ ...qtd, [i.id]: Number(e.target.value) })}>{Array.from({ length: i.livre + 1 }, (_, n) => <option key={n} value={n}>{n} de {i.livre}</option>)}</select>
        </li>
      ))}</ul>
      <Campo rotulo="Motivo">{(id) => <input id={id} maxLength={200} value={motivo} onChange={(e) => setMotivo(e.target.value)} />}</Campo>
      {rota === 'devolver' && <Campo rotulo="Frete da volta">{(id) => <Dinheiro id={id} valor={0} aoMudar={setFrete} />}</Campo>}
    </Dialogo>
  )
}
