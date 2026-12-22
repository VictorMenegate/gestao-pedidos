import { useState } from 'react'
import { ErroDeRegra } from '../../core/erro.ts'
import { calcularMargem, comissaoDeTabela, type Margem } from '../../core/margem.ts'
import { BarraMargem, comSinal, Dinheiro, margemPct, PARTES, useAtualizar } from '../comum.tsx'
import { api, useDados } from '../kit/api.ts'
import { dinheiro } from '../kit/formato.ts'
import { ir } from '../kit/rota.ts'
import { avisar, Botao, Campo, Cartao, Estado, tentar, Topo } from '../kit/ui.tsx'
import type { CanalTela, Detalhe, Produto } from '../tipos.ts'

interface Item { chave: number; produto_id: number; quantidade: number; preco: number | null }

export function Novo() {
  const produtos = useDados<Produto[]>('/api/produtos')
  const canais = useDados<CanalTela[]>('/api/canais')
  return (
    <>
      <Topo titulo="Novo pedido" />
      <Estado carregando={produtos.carregando || canais.carregando} erro={produtos.erro ?? canais.erro}>
        {produtos.dados && canais.dados && <Formulario produtos={produtos.dados} canal={canais.dados.find((c) => c.id === 'manual')!} />}
      </Estado>
    </>
  )
}

function Formulario({ produtos, canal }: { produtos: Produto[]; canal: CanalTela }) {
  const atualizar = useAtualizar()
  const [c, setC] = useState({ nome: '', documento: '', email: '', telefone: '' })
  const [d, setD] = useState({ cep: '', rua: '', numero: '', cidade: '', uf: '' })
  const [itens, setItens] = useState<Item[]>([])
  const [desconto, setDesconto] = useState<number | null>(0)
  const [cobrado, setCobrado] = useState<number | null>(0)
  const [pago, setPago] = useState<number | null>(0)
  const [recebido, setRecebido] = useState(true)
  const [gravando, setGravando] = useState(false)

  const valores = itens.every((i) => i.preco !== null) && desconto !== null && cobrado !== null && pago !== null
  const conta = valores && itens.length ? prever(itens, produtos, canal, desconto, cobrado, pago) : null
  const cliente = (k: keyof typeof c, rotulo: string, extra = {}) => <Campo rotulo={rotulo}>{(id) => <input id={id} value={c[k]} onChange={(e) => setC({ ...c, [k]: e.target.value })} {...extra} />}</Campo>
  const destino = (k: keyof typeof d, rotulo: string, extra = {}) => <Campo rotulo={rotulo}>{(id) => <input id={id} required value={d[k]} onChange={(e) => setD({ ...d, [k]: e.target.value })} {...extra} />}</Campo>
  const mudar = (chave: number, m: Partial<Item>) => setItens(itens.map((i) => (i.chave === chave ? { ...i, ...m } : i)))

  return (
    <form className="novo" onSubmit={async (e) => {
      e.preventDefault()
      setGravando(true)
      await tentar(async () => {
        const p = await api<Detalhe>('/api/pedidos', 'POST', { cliente: c, destino: d, itens: itens.map(({ chave: _, ...i }) => i), desconto, freteRecebido: cobrado, freteCusto: pago, pago: recebido })
        avisar(`Pedido ${p.externo} criado`)
        atualizar()
        ir(`/?pedido=${p.id}`)
      })
      setGravando(false)
    }}>
      <div className="novo-campos">
        <Cartao titulo="Itens">
          <ul className="estorno itens-novos">{itens.map((i) => {
            const p = produtos.find((x) => x.id === i.produto_id)!
            return (
              <li key={i.chave}><span className="cresce">{p.nome}</span>
                <input type="number" min={1} max={9999} aria-label={`Quantidade de ${p.nome}`} value={i.quantidade} onChange={(e) => mudar(i.chave, { quantidade: Math.max(1, Math.trunc(Number(e.target.value)) || 1) })} />
                <Dinheiro rotulo={`Preço de ${p.nome}`} valor={p.preco} aoMudar={(preco) => mudar(i.chave, { preco })} />
                <Botao pequeno tipo="fantasma" aria-label={`Tirar ${p.nome}`} onClick={() => setItens(itens.filter((x) => x !== i))}>Tirar</Botao></li>
            )
          })}</ul>
          <select aria-label="Incluir produto" value="" onChange={(e) => { const p = produtos.find((x) => x.id === Number(e.target.value)); if (p) setItens([...itens, { chave: Date.now(), produto_id: p.id, quantidade: 1, preco: p.preco }]) }}>
            <option value="">Incluir produto</option>{produtos.map((p) => <option key={p.id} value={p.id}>{p.nome}, {dinheiro(p.preco)}</option>)}
          </select>
        </Cartao>
        <Cartao titulo="Cliente"><div className="grade g2">
          {cliente('nome', 'Nome', { required: true })}{cliente('telefone', 'Telefone', { type: 'tel' })}{cliente('email', 'E-mail', { type: 'email' })}{cliente('documento', 'CPF ou CNPJ')}
        </div></Cartao>
        <Cartao titulo="Entrega"><div className="entrega">
          {destino('cep', 'CEP', { inputMode: 'numeric', pattern: '\\d{5}-?\\d{3}', title: '8 dígitos' })}{destino('rua', 'Rua')}{destino('numero', 'Número')}{destino('cidade', 'Cidade')}{destino('uf', 'UF', { maxLength: 2, pattern: '[A-Za-z]{2}', title: 'Duas letras' })}
        </div></Cartao>
      </div>
      <aside className="cartao novo-conta">
        <Campo rotulo="Desconto">{(id) => <Dinheiro id={id} valor={0} aoMudar={setDesconto} />}</Campo>
        <Campo rotulo="Frete cobrado">{(id) => <Dinheiro id={id} valor={0} aoMudar={setCobrado} />}</Campo>
        <Campo rotulo="Frete pago por nós">{(id) => <Dinheiro id={id} valor={0} aoMudar={setPago} />}</Campo>
        <div className="conta">
          {typeof conta === 'string' ? <p className="tom-ruim">{conta}</p> : <>
            <BarraMargem alta conta={conta ?? { receita: 0, custo: 0, comissao: 0, frete: 0, imposto: 0, lucro: 0 }} pendencia={conta?.pendencia} />
            <table><tbody>
              <tr className="total"><th>Receita</th><td /><td>{dinheiro(conta?.receita ?? 0)}</td></tr>
              {PARTES.map(([k, nome]) => <tr key={k}><th><i className={`bm-${k}`} />{nome}</th><td /><td>{conta?.pendencia && k === 'custo' ? 'falta' : dinheiro(conta?.[k] ?? 0)}</td></tr>)}
              <tr className={`total ${conta && conta.lucro < 0 ? 'tom-ruim' : ''}`}><th><i className={conta && conta.lucro < 0 ? 'bm-ruim' : 'bm-lucro'} />Lucro</th><td>{conta?.margemBp != null && !conta.pendencia && margemPct(conta.margemBp)}</td><td>{conta?.pendencia ? '?' : comSinal(conta?.lucro ?? 0)}</td></tr>
            </tbody></table>
          </>}
        </div>
        <label><input type="checkbox" checked={recebido} onChange={(e) => setRecebido(e.target.checked)} /> Já foi pago</label>
        <Botao type="submit" tipo="primario" disabled={!conta || typeof conta === 'string' || gravando}>Criar pedido</Botao>
      </aside>
    </form>
  )
}

/** A mesma conta do servidor, feita aqui enquanto se digita. */
function prever(itens: Item[], produtos: Produto[], canal: CanalTela, desconto: number, freteRecebido: number, freteCusto: number): Margem | string {
  const de = (id: number) => produtos.find((p) => p.id === id)!
  const base = itens.reduce((s, i) => s + i.preco! * i.quantidade, 0) - desconto
  const componente = (p: Produto, quantidade: number) => ({ nome: p.nome, quantidade, precoAvulso: p.preco, peso: p.peso, custo: p.custo })
  try {
    return calcularMargem({
      linhas: itens.map((i) => {
        const p = de(i.produto_id)
        return { quantidade: i.quantidade, preco: i.preco!, desconto: 0, cancelada: 0, devolvida: 0, perdida: 0, componentes: p.kit ? p.partes.map((k) => componente(de(k.produto_id), k.quantidade)) : [componente(p, 1)] }
      }),
      desconto, freteRecebido, freteCusto, freteReverso: 0, comissao: comissaoDeTabela(base, { comissaoBp: canal.comissao_bp, tarifa: canal.tarifa }), devolveComissao: true, impostoBp: canal.imposto_bp,
    })
  } catch (e) {
    if (e instanceof ErroDeRegra) return e.message
    throw e
  }
}
