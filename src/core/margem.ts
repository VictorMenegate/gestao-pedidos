import { parteDeUnidades, pontosBase, ratear } from './dinheiro.ts'
import { ErroDeRegra } from './erro.ts'

export interface Componente {
  nome: string
  /** Quantas unidades deste produto há em uma unidade vendida. */
  quantidade: number
  /** Preço avulso: define a fatia da receita do kit. */
  precoAvulso: number
  peso: number
  custo: number | null
}
export interface LinhaDeMargem {
  quantidade: number
  preco: number
  desconto: number
  cancelada: number
  devolvida: number
  /** Das devolvidas, as que não voltaram a ser vendáveis. */
  perdida: number
  /** Vazio quando o SKU do canal não está ligado a um produto. */
  componentes: Componente[]
}
export interface EntradaDeMargem {
  linhas: LinhaDeMargem[]
  desconto: number
  freteRecebido: number
  freteCusto: number
  freteReverso: number
  comissao: number
  /** O canal devolve a comissão da unidade devolvida? Na cancelada, sempre devolve. */
  devolveComissao: boolean
  impostoBp: number
}
export interface Conta { receita: number; custo: number; comissao: number; frete: number; imposto: number; lucro: number }
export interface ContaDaLinha extends Conta { estornado: number; componentes: (Conta & { nome: string; unidades: number })[] }
export interface Margem extends Conta {
  /** Lucro sobre receita, em pontos-base; null sem receita. */
  margemBp: number | null
  estornado: number
  pendencia: 'sku' | 'custo' | null
  linhas: ContaDaLinha[]
}

const soma = (ns: number[]) => ns.reduce((s, n) => s + n, 0)
const fechar = (c: Omit<Conta, 'lucro'>): Conta => ({ ...c, lucro: c.receita - c.custo - c.comissao - c.frete - c.imposto })

export const comissaoDeTabela = (base: number, t: { comissaoBp: number; tarifa: number }) => (base > 0 ? Math.min(base, pontosBase(base, t.comissaoBp) + t.tarifa) : 0)

/** Custo que valia no dia da venda. Null quando a venda é anterior ao primeiro custo. */
export function custoNoDia(historico: { desde: string; centavos: number }[], dia: string): number | null {
  let achado: { desde: string; centavos: number } | null = null
  for (const c of historico) if (c.desde <= dia && (!achado || c.desde > achado.desde)) achado = c
  return achado?.centavos ?? null
}

/**
 * Margem do pedido, da linha e do componente de kit. Cada valor do pedido é rateado e a soma
 * das linhas é sempre igual ao pedido: desconto, comissão e frete cobrado por valor; frete pago por peso.
 */
export function calcularMargem(e: EntradaDeMargem): Margem {
  if (!e.linhas.length) throw new ErroDeRegra('Pedido sem itens')
  for (const l of e.linhas) {
    if (l.quantidade < 1 || l.cancelada < 0 || l.devolvida < 0 || l.perdida < 0 || l.cancelada + l.devolvida > l.quantidade || l.perdida > l.devolvida) {
      throw new ErroDeRegra('Cancelamento ou devolução maior que a quantidade vendida')
    }
  }
  const brutos = e.linhas.map((l) => l.preco * l.quantidade - l.desconto)
  if (brutos.some((b) => b < 0) || e.desconto > soma(brutos)) throw new ErroDeRegra('Desconto maior que o valor dos produtos')

  const descontos = ratear(e.desconto, brutos)
  const liquidos = brutos.map((b, i) => b - descontos[i]!)
  const pesos = e.linhas.map((l) => l.quantidade * soma(l.componentes.map((c) => c.peso * c.quantidade)))
  const tudoCancelado = e.linhas.every((l) => l.cancelada === l.quantidade)
  const nadaFicou = e.linhas.every((l) => l.cancelada + l.devolvida === l.quantidade)

  const estornos = e.linhas.map((l, i) => parteDeUnidades(liquidos[i]!, l.cancelada + l.devolvida, l.quantidade))
  // O frete cobrado só volta ao cliente quando o pedido inteiro é desfeito.
  const fretesRecebidos = ratear(e.freteRecebido, liquidos)
  const receitas = liquidos.map((v, i) => v - estornos[i]! + (nadaFicou ? 0 : fretesRecebidos[i]!))
  const comissoes = ratear(e.comissao, liquidos).map((c, i) => {
    const l = e.linhas[i]!
    return c - parteDeUnidades(c, l.cancelada + (e.devolveComissao ? l.devolvida : 0), l.quantidade)
  })
  const idas = ratear(tudoCancelado ? 0 : e.freteCusto, pesos)
  const voltas = ratear(e.freteReverso, e.linhas.map((l) => l.devolvida))
  const impostos = ratear(pontosBase(soma(receitas), e.impostoBp), receitas)

  let pendencia: Margem['pendencia'] = null
  const linhas = e.linhas.map((l, i): ContaDaLinha => {
    const consumidas = l.quantidade - l.cancelada - l.devolvida + l.perdida
    if (!l.componentes.length) pendencia = 'sku'
    else if (consumidas > 0 && l.componentes.some((c) => c.custo === null)) pendencia ??= 'custo'
    const custos = l.componentes.map((c) => (c.custo ?? 0) * c.quantidade * consumidas)
    const conta = fechar({ receita: receitas[i]!, custo: soma(custos), comissao: comissoes[i]!, frete: idas[i]! + voltas[i]!, imposto: impostos[i]! })
    const fatias = l.componentes.map((c) => c.precoAvulso * c.quantidade)
    const [r, co, f, im] = [conta.receita, conta.comissao, conta.frete, conta.imposto].map((v) => (fatias.length ? ratear(v, fatias) : []))
    return {
      ...conta,
      estornado: estornos[i]! + (nadaFicou ? fretesRecebidos[i]! : 0),
      componentes: l.componentes.map((c, n) => ({
        nome: c.nome, unidades: c.quantidade * l.quantidade,
        ...fechar({ receita: r![n]!, custo: custos[n]!, comissao: co![n]!, frete: f![n]!, imposto: im![n]! }),
      })),
    }
  })
  const de = (k: keyof Conta | 'estornado') => soma(linhas.map((l) => l[k]))
  const receita = de('receita')
  const lucro = de('lucro')
  return {
    receita, custo: de('custo'), comissao: de('comissao'), frete: de('frete'), imposto: de('imposto'), lucro,
    margemBp: receita > 0 ? Math.round((lucro / receita) * 10_000) : null, estornado: de('estornado'), pendencia, linhas,
  }
}
