import { useState } from 'react'
import { Dinheiro, Sigla, useAtualizar } from '../comum.tsx'
import { api, useDados } from '../kit/api.ts'
import { data, dinheiro, numero, pct } from '../kit/formato.ts'
import { avisar, Botao, Campo, Cartao, Dialogo, Estado, Selo, Tabela, tentar, Topo } from '../kit/ui.tsx'
import type { Produto, Vinculo } from '../tipos.ts'

const recalculou = (n: number) => avisar(n === 1 ? '1 pedido recalculado' : `${n} pedidos recalculados`)

export function Produtos() {
  const produtos = useDados<Produto[]>('/api/produtos')
  const vinculos = useDados<Vinculo[]>('/api/vinculos')
  const atualizar = useAtualizar()
  const [aberto, setAberto] = useState<number | null>(null)
  const [novo, setNovo] = useState(false)
  const recarregar = async () => { await Promise.all([produtos.recarregar(), vinculos.recarregar()]); atualizar() }
  const p = produtos.dados?.find((x) => x.id === aberto)
  return (
    <>
      <Topo titulo="Produtos"><Botao tipo="primario" onClick={() => setNovo(true)}>Novo produto</Botao></Topo>
      <Estado {...produtos}>
        {vinculos.dados && vinculos.dados.length > 0 && (
          <Cartao titulo="SKU do canal sem produto" className="pendentes">{vinculos.dados.map((v) => <Ligar key={`${v.canal}/${v.sku}`} v={v} produtos={produtos.dados ?? []} aoLigar={recarregar} />)}</Cartao>
        )}
        <Cartao><Tabela linhas={produtos.dados ?? []} chave={(x) => x.id} aoAbrir={(x) => setAberto(x.id)} colunas={[
          { titulo: 'Produto', ver: (x) => <>{x.nome}<small>{x.sku}{x.kit ? ` · ${x.partes.map((k) => `${k.quantidade}× ${k.nome}`).join(' + ')}` : ''}</small></> },
          { titulo: 'Vendidos', num: true, ver: (x) => numero(x.vendidos) },
          { titulo: 'Preço', num: true, ver: (x) => dinheiro(x.preco) },
          { titulo: 'Custo', num: true, ver: (x) => (x.custo === null ? <Selo tom="aviso">Falta</Selo> : dinheiro(x.custo)) },
          { titulo: 'Custo no preço', largura: '22%', ver: (x) => (x.custo === null || !x.preco ? '' : <span className="peso-custo"><span><i style={{ width: `${Math.min(100, (x.custo / x.preco) * 100)}%` }} /></span>{pct(x.custo / x.preco, 0)}</span>) },
        ]} /></Cartao>
      </Estado>
      {p && <Ficha p={p} aoFechar={() => setAberto(null)} aoMudar={recarregar} />}
      {novo && <NovoProduto produtos={produtos.dados ?? []} aoFechar={() => setNovo(false)} aoCriar={recarregar} />}
    </>
  )
}

function Ligar({ v, produtos, aoLigar }: { v: Vinculo; produtos: Produto[]; aoLigar: () => Promise<void> }) {
  const [id, setId] = useState('')
  return (
    <form className="ligar" onSubmit={async (e) => {
      e.preventDefault()
      if (await tentar(async () => recalculou((await api<{ pedidos: number }>('/api/vinculos', 'POST', { canal: v.canal, sku: v.sku, produto_id: Number(id) })).pedidos))) await aoLigar()
    }}>
      <Sigla canal={v.canal} />
      <span className="cresce">{v.titulo}<small>{v.sku} · {v.pedidos === 1 ? '1 pedido' : `${v.pedidos} pedidos`}</small></span>
      <select aria-label={`Produto para ${v.sku}`} value={id} onChange={(e) => setId(e.target.value)}><option value="">Escolher produto</option>{produtos.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}</select>
      <Botao type="submit" tipo="primario" disabled={!id}>Ligar</Botao>
    </form>
  )
}

function Ficha({ p, aoFechar, aoMudar }: { p: Produto; aoFechar: () => void; aoMudar: () => Promise<void> }) {
  const hoje = new Date().toLocaleDateString('sv')
  const [desde, setDesde] = useState(hoje)
  const [valor, setValor] = useState<number | null>(p.custo ?? 0)
  return (
    <Dialogo titulo={p.nome} aoFechar={aoFechar}>
      {p.kit ? (
        <><ul className="custos">{p.partes.map((k) => <li key={k.produto_id}><span>{k.quantidade}× {k.nome}</span></li>)}</ul><p className="mudo">O custo do kit é a soma dos produtos: {p.custo === null ? 'falta o custo de algum' : dinheiro(p.custo)}.</p></>
      ) : (
        <>
          <form className="linha-flex custo-novo" onSubmit={async (e) => {
            e.preventDefault()
            if (await tentar(async () => recalculou((await api<{ recalculados: number }>(`/api/produtos/${p.id}/custos`, 'POST', { desde, centavos: valor })).recalculados))) await aoMudar()
          }}>
            <Campo rotulo="Custo">{(id) => <Dinheiro id={id} valor={p.custo ?? 0} aoMudar={setValor} />}</Campo>
            <Campo rotulo="A partir de">{(id) => <input id={id} type="date" required max={hoje} value={desde} onChange={(e) => setDesde(e.target.value)} />}</Campo>
            <Botao type="submit" tipo="primario" disabled={valor === null}>Gravar</Botao>
          </form>
          <ul className="custos">{p.custos.map((c, i) => {
            const antes = p.custos[i + 1]
            return <li key={c.desde}><span>Desde {data(c.desde)}</span><span>{antes && antes.centavos > 0 && antes.centavos !== c.centavos && <small className={c.centavos > antes.centavos ? 'tom-ruim' : 'tom-bom'}>{c.centavos > antes.centavos ? '+' : ''}{pct(c.centavos / antes.centavos - 1)}</small>}{dinheiro(c.centavos)}</span></li>
          })}</ul>
        </>
      )}
    </Dialogo>
  )
}

function NovoProduto({ produtos, aoFechar, aoCriar }: { produtos: Produto[]; aoFechar: () => void; aoCriar: () => Promise<void> }) {
  const [f, setF] = useState({ sku: '', nome: '', peso: '200' })
  const [preco, setPreco] = useState<number | null>(0)
  const [custo, setCusto] = useState<number | null>(0)
  const [kit, setKit] = useState(false)
  const [partes, setPartes] = useState<{ produto_id: number; quantidade: number }[]>([])
  const simples = produtos.filter((p) => !p.kit)
  const livres = simples.filter((s) => !partes.some((x) => x.produto_id === s.id))
  const pronto = f.sku.trim() && f.nome.trim() && preco !== null && (kit ? partes.length > 0 : custo !== null && /^\d+$/.test(f.peso))
  return (
    <Dialogo titulo="Novo produto" aoFechar={aoFechar} pe={<Botao tipo="primario" disabled={!pronto} onClick={async () => {
      if (await tentar(() => api('/api/produtos', 'POST', { ...f, preco, peso: kit ? 0 : Number(f.peso), custo: kit ? null : custo, partes: kit ? partes : [] }), 'Produto criado')) { await aoCriar(); aoFechar() }
    }}>Criar</Botao>}>
      <div className="grade g2">
        <Campo rotulo="Nome">{(id) => <input id={id} maxLength={120} value={f.nome} onChange={(e) => setF({ ...f, nome: e.target.value })} />}</Campo>
        <Campo rotulo="SKU">{(id) => <input id={id} maxLength={40} value={f.sku} onChange={(e) => setF({ ...f, sku: e.target.value })} />}</Campo>
        <Campo rotulo="Preço">{(id) => <Dinheiro id={id} valor={0} aoMudar={setPreco} />}</Campo>
        {!kit && <Campo rotulo="Custo">{(id) => <Dinheiro id={id} valor={0} aoMudar={setCusto} />}</Campo>}
        {!kit && <Campo rotulo="Peso (g)">{(id) => <input id={id} inputMode="numeric" value={f.peso} onChange={(e) => setF({ ...f, peso: e.target.value })} />}</Campo>}
      </div>
      <label><input type="checkbox" checked={kit} onChange={(e) => setKit(e.target.checked)} /> É um kit</label>
      {kit && <>
        <ul className="estorno">{partes.map((x, i) => (
          <li key={x.produto_id}><span className="cresce">{simples.find((s) => s.id === x.produto_id)?.nome}</span>
            <input type="number" min={1} max={999} aria-label="Quantidade" value={x.quantidade} onChange={(e) => setPartes(partes.map((y, n) => (n === i ? { ...y, quantidade: Math.max(1, Math.trunc(Number(e.target.value)) || 1) } : y)))} />
            <Botao pequeno tipo="fantasma" onClick={() => setPartes(partes.filter((_, n) => n !== i))}>Tirar</Botao></li>
        ))}</ul>
        <select aria-label="Incluir no kit" value="" onChange={(e) => setPartes([...partes, { produto_id: Number(e.target.value), quantidade: 1 }])}><option value="">Incluir produto</option>{livres.map((s) => <option key={s.id} value={s.id}>{s.nome}</option>)}</select>
      </>}
    </Dialogo>
  )
}
