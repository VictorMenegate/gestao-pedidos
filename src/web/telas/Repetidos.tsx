import { useState } from 'react'
import { CANAL, comSinal, Dinheiro, SeloStatus, Sigla, useAtualizar } from '../comum.tsx'
import { api, useDados } from '../kit/api.ts'
import { dataHora, dinheiro } from '../kit/formato.ts'
import { Botao, Dialogo, Estado, Selo, tentar, Topo, Vazio } from '../kit/ui.tsx'
import type { CasoRepetido, Detalhe } from '../tipos.ts'

type P = CasoRepetido['pedidos'][number]

export function Repetidos() {
  const casos = useDados<CasoRepetido[]>('/api/repetidos')
  const atualizar = useAtualizar()
  const [cancelar, setCancelar] = useState<P | null>(null)
  const mudar = async (fn: () => Promise<unknown>, ok: string) => { await tentar(fn, ok); await casos.recarregar(); atualizar() }
  return (
    <>
      <Topo titulo="Repetidos" sub="Clientes com mais de um pedido aberto" />
      <Estado {...casos}>
        {!casos.dados?.length && <Vazio>Nenhum cliente com pedidos abertos repetidos</Vazio>}
        <div className="casos">{casos.dados?.map((c) => <Caso key={c.cliente.id} c={c} mudar={mudar} aoCancelar={setCancelar} />)}</div>
      </Estado>
      {cancelar && (
        <Dialogo titulo={`Cancelar ${cancelar.externo}?`} aoFechar={() => setCancelar(null)} pe={<><Botao onClick={() => setCancelar(null)}>Manter</Botao><Botao tipo="primario" onClick={async () => {
          await mudar(async () => {
            const d = await api<Detalhe>(`/api/pedidos/${cancelar.id}`)
            const itens = d.itens.map((i) => ({ id: i.id, quantidade: i.quantidade - i.cancelada })).filter((i) => i.quantidade)
            await api(`/api/pedidos/${d.id}/cancelar`, 'POST', { versao: d.versao, itens, motivo: 'compra dobrada' })
          }, `${cancelar.externo} cancelado`)
          setCancelar(null)
        }}>Cancelar pedido</Botao></>}>
          <p>{cancelar.cliente} fica com o outro pedido. São {dinheiro(cancelar.m_receita)} a devolver.</p>
        </Dialogo>
      )}
    </>
  )
}

function Caso({ c, mudar, aoCancelar }: { c: CasoRepetido; mudar: (fn: () => Promise<unknown>, ok: string) => Promise<void>; aoCancelar: (p: P) => void }) {
  const de = (id: number) => c.pedidos.find((p) => p.id === id)!
  const pacotes = [...new Set(c.pedidos.map((p) => p.grupo_id).filter((g) => g !== null))]
  const presos = c.pedidos.filter((p) => !p.permite_juntar)
  return (
    <section className="cartao caso">
      <header><h2>{c.cliente.nome}</h2><span className="mudo">{c.pedidos[0]!.rua}, {c.pedidos[0]!.numero}, {c.pedidos[0]!.cidade}/{c.pedidos[0]!.uf}</span></header>
      <div className="caso-corpo">
        <ul>{c.pedidos.map((p) => (
          <li key={p.id}>
            <Sigla canal={p.canal} />
            <a href={`#/?pedido=${p.id}`}>{p.externo}</a>
            <span className="caso-itens">{p.itens.map((i) => `${i.quantidade}× ${i.titulo}`).join(', ')}<small>{dataHora(p.criado_em).replace(',', '')} · frete {dinheiro(p.frete_custo)}</small></span>
            <SeloStatus status={p.status} />
          </li>
        ))}</ul>
        <div className="caso-lado">
          {c.duplicados.map(([a, b]) => (
            <div key={`${a}-${b}`} className="caixa caixa-dobrada">
              <Selo tom="ruim">Compra dobrada?</Selo>
              <p>{de(a).externo} e {de(b).externo} têm os mesmos itens.</p>
              <div className="linha-flex"><Botao pequeno tipo="perigo" onClick={() => aoCancelar(de(b))}>Cancelar {de(b).externo}</Botao><Botao pequeno onClick={() => mudar(() => api('/api/repetidos/ignorar', 'POST', { a, b }), 'Os dois seguem')}>São dois mesmo</Botao></div>
            </div>
          ))}
          {!c.duplicados.length && c.juntar.map((ids) => <Juntar key={ids.join()} pedidos={ids.map(de)} mudar={mudar} />)}
          {pacotes.map((g) => {
            const dentro = c.pedidos.filter((p) => p.grupo_id === g)
            return (
              <div key={g} className="caixa caixa-pronta">
                <Selo tom="bom">Um pacote só</Selo>
                <p>Frete de {dinheiro(dentro.reduce((s, p) => s + p.frete_custo, 0))}, dividido por peso.</p>
                <Botao pequeno onClick={() => mudar(() => api(`/api/pacotes/${g}`, 'DELETE'), 'Pacote separado')}>Separar</Botao>
              </div>
            )
          })}
          {!c.duplicados.length && !c.juntar.length && !pacotes.length && (
            <div className="caixa"><Selo>Pacotes separados</Selo><p>{presos.length ? `${CANAL[presos[0]!.canal]!.nome} exige uma etiqueta por pedido.` : 'Endereço diferente ou pagamento pendente.'}</p></div>
          )}
        </div>
      </div>
    </section>
  )
}

function Juntar({ pedidos, mudar }: { pedidos: P[]; mudar: (fn: () => Promise<unknown>, ok: string) => Promise<void> }) {
  const soma = pedidos.reduce((s, p) => s + p.frete_custo, 0)
  const maior = Math.max(...pedidos.map((p) => p.frete_custo))
  const [frete, setFrete] = useState<number | null>(maior)
  return (
    <div className="caixa">
      <Selo tom="destaque">Cabem num pacote</Selo>
      <label className="linha-flex">Frete do pacote <Dinheiro valor={maior} aoMudar={setFrete} /></label>
      <p className={frete !== null && frete > soma ? 'tom-ruim' : ''}>{frete === null ? 'Valor inválido' : frete > soma ? `Custa ${dinheiro(frete - soma)} a mais` : `Economiza ${comSinal(soma - frete)}`}</p>
      <Botao pequeno tipo="primario" disabled={frete === null} onClick={() => mudar(() => api('/api/pacotes', 'POST', { pedidos: pedidos.map((p) => p.id), frete }), 'Pedidos juntados')}>Juntar {pedidos.length} pedidos</Botao>
    </div>
  )
}
