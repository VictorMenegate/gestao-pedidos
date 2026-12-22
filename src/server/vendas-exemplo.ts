import { comissaoDeTabela } from '../core/margem.ts'
import type { CanalImportavel, Contato, Destino, PedidoUnificado } from '../core/modelo.ts'

export interface Sorteio { (): number; entre(a: number, b: number): number; de<T>(l: readonly T[]): T; chance(p: number): boolean }
export function sorteio(semente: number): Sorteio {
  let s = semente >>> 0
  const f = () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = Math.imul(s ^ (s >>> 15), 1 | s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  return Object.assign(f, {
    entre: (a: number, b: number) => a + Math.floor(f() * (b - a + 1)),
    de: <T>(l: readonly T[]) => l[Math.floor(f() * l.length)]!,
    chance: (p: number) => f() < p,
  })
}

/** Preço de venda e peso em gramas. O custo e a composição dos kits ficam na semente. */
export const CATALOGO = [
  { sku: 'CAF-250', nome: 'Café Serra Azul, 250 g', preco: 4290, peso: 270 },
  { sku: 'CAF-1KG', nome: 'Café Serra Azul, 1 kg', preco: 13990, peso: 1050 },
  { sku: 'CAF-BOU', nome: 'Café Bourbon Amarelo, 250 g', preco: 5490, peso: 270 },
  { sku: 'CAF-MIC', nome: 'Café microlote 14, 200 g', preco: 7990, peso: 220 },
  { sku: 'FLT-100', nome: 'Filtro de papel, 100 un.', preco: 2490, peso: 160 },
  { sku: 'SUP-CER', nome: 'Suporte de filtro em cerâmica', preco: 8990, peso: 480 },
  { sku: 'JAR-600', nome: 'Jarra de vidro, 600 ml', preco: 11990, peso: 620 },
  { sku: 'CHL-1L', nome: 'Chaleira bico de ganso, 1 L', preco: 22990, peso: 980 },
  { sku: 'MOE-MAN', nome: 'Moedor manual', preco: 24990, peso: 760 },
  { sku: 'BAL-TMR', nome: 'Balança com timer', preco: 15990, peso: 540 },
  { sku: 'PRE-350', nome: 'Prensa francesa, 350 ml', preco: 9990, peso: 590 },
  { sku: 'CAN-ESM', nome: 'Caneca esmaltada', preco: 3990, peso: 210 },
  { sku: 'KIT-COADO', nome: 'Kit café coado', preco: 20990, peso: 0 },
  { sku: 'KIT-BARISTA', nome: 'Kit barista', preco: 43990, peso: 0 },
  { sku: 'KIT-TRIO', nome: 'Trio Serra Azul', preco: 11990, peso: 0 },
  { sku: 'KIT-PRESENTE', nome: 'Kit presente', preco: 20490, peso: 0 },
] as const
type Sku = (typeof CATALOGO)[number]['sku']
export const SKU_SEM_VINCULO = 'MC-XICARA-90'
const PESO_NA_VENDA: Sku[] = ['CAF-250', 'CAF-250', 'CAF-250', 'CAF-1KG', 'CAF-1KG', 'CAF-BOU', 'CAF-BOU', 'CAF-MIC', 'FLT-100', 'FLT-100', 'SUP-CER', 'JAR-600', 'CHL-1L', 'MOE-MAN', 'MOE-MAN', 'BAL-TMR',
  'PRE-350', 'PRE-350', 'CAN-ESM', 'CAN-ESM', 'KIT-COADO', 'KIT-COADO', 'KIT-BARISTA', 'KIT-TRIO', 'KIT-TRIO', 'KIT-PRESENTE']

export const TAXAS = {
  mercadao: { comissaoBp: 1600, tarifa: 0 }, vitrine: { comissaoBp: 1400, tarifa: 400 }, loja: { comissaoBp: 390, tarifa: 40 }, manual: { comissaoBp: 100, tarifa: 0 },
}

const NOMES = ['Aline', 'Bruno', 'Camila', 'Diego', 'Elisa', 'Fábio', 'Giovana', 'Heitor', 'Íris', 'Jonas', 'Karina', 'Lauro', 'Marina', 'Nelson', 'Olívia', 'Paulo', 'Queila', 'Rafael', 'Sílvia', 'Tadeu']
const SOBRENOMES = ['Arantes', 'Bittar', 'Cordeiro', 'Dantas', 'Esteves', 'Fontoura', 'Guedes', 'Hoffer', 'Itagiba', 'Junqueira', 'Leal', 'Mourão', 'Novaes', 'Ortega', 'Pacheco', 'Queiroga', 'Rangel', 'Saldanha', 'Tavora']
const RUAS = ['Rua das Acácias', 'Avenida do Farol', 'Rua Monte Claro', 'Travessa do Porto', 'Rua Sabiá', 'Alameda dos Ipês', 'Rua da Estação', 'Avenida Boa Vista']
const CIDADES = [['São Paulo', 'SP', '01000'], ['Curitiba', 'PR', '80000'], ['Belo Horizonte', 'MG', '30000'], ['Porto Alegre', 'RS', '90000'], ['Recife', 'PE', '50000'], ['Goiânia', 'GO', '74000'], ['Campinas', 'SP', '13000'], ['Florianópolis', 'SC', '88000']] as const

function cpfDeExemplo(n: number): string {
  const base = `900000${String(n).padStart(3, '0')}`
  const digito = (t: string) => { const r = ([...t].reduce((s, d, i) => s + Number(d) * (t.length + 1 - i), 0) * 10) % 11; return r === 10 ? 0 : r }
  const a = digito(base)
  return `${base}${a}${digito(base + a)}`
}
const semAcento = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

export const CLIENTES: (Contato & { destino: Destino })[] = Array.from({ length: 95 }, (_, i) => {
  const nome = NOMES[i % NOMES.length]!
  const sobrenome = SOBRENOMES[(i * 7) % SOBRENOMES.length]!
  const [cidade, uf, cep] = CIDADES[(i * 3) % CIDADES.length]!
  return {
    nome: `${nome} ${sobrenome}`, documento: cpfDeExemplo(i + 1), email: `${semAcento(nome)}.${semAcento(sobrenome)}${i}@example.com`, telefone: `119000000${String(i).padStart(2, '0')}`,
    destino: { cep: `${cep}${String(i + 100)}`, rua: RUAS[i % RUAS.length]!, numero: String(12 + i * 17), cidade, uf },
  }
})

export const numeroExterno = (canal: CanalImportavel, n: number) =>
  canal === 'mercadao' ? `MC-${20418800 + n * 7}` : canal === 'vitrine' ? `VT-${(700_000 + n * 313).toString(36).toUpperCase()}` : String(10480 + n)

export const linhaDe = (sku: string, quantidade: number, preco?: number) => {
  const p = CATALOGO.find((c) => c.sku === sku)
  return { sku, titulo: p?.nome ?? 'Xícara de espresso, 90 ml', quantidade, preco: preco ?? p?.preco ?? 3490, desconto: 0, devolvida: 0 }
}

/** Uma venda acabada de acontecer. A semente envelhece as vendas; o simulador usa como sai daqui. */
export function novaVenda(s: Sorteio, canal: CanalImportavel, n: number, em: string, fixo: { cliente?: number; skus?: [string, number][] } = {}): PedidoUnificado {
  const pessoa = CLIENTES[fixo.cliente ?? (n * 37 + { mercadao: 0, vitrine: 31, loja: 62 }[canal]) % CLIENTES.length]!
  const skus = fixo.skus ?? [...new Set(Array.from({ length: s.de([1, 1, 1, 2, 2, 3]) }, () => s.de(PESO_NA_VENDA)))].map((sku): [string, number] => [sku, sku.startsWith('CA') ? s.de([1, 1, 2, 3]) : 1])
  // Nos marketplaces o preço sobe um pouco para absorver a comissão.
  const linhas = skus.map(([sku, q]) => linhaDe(sku, q, canal === 'loja' || sku === SKU_SEM_VINCULO ? undefined : Math.round((CATALOGO.find((c) => c.sku === sku)!.preco * 1.06) / 100) * 100 - 10))
  if (canal === 'loja' && s.chance(0.2)) linhas[0]!.desconto = Math.round(linhas[0]!.preco * linhas[0]!.quantidade * 0.1)
  const bruto = linhas.reduce((t, l) => t + l.preco * l.quantidade - l.desconto, 0)
  const descontoLoja = s.chance(0.22) ? Math.round(bruto * s.de([0.05, 0.08, 0.1, 0.15])) : 0
  const base = bruto - descontoLoja
  const pago = s.chance(0.85)
  return {
    id: numeroExterno(canal, n), criadoEm: em, pagoEm: pago ? em : null, enviadoEm: null, entregueEm: null, atualizadoEm: em, status: pago ? 'pago' : 'aguardando',
    cliente: { nome: pessoa.nome, documento: canal === 'vitrine' ? null : pessoa.documento, email: canal === 'vitrine' ? null : pessoa.email, telefone: pessoa.telefone },
    destino: pessoa.destino, linhas, descontoLoja, descontoCanal: canal !== 'loja' && s.chance(0.15) ? Math.round(base * 0.05) : 0,
    freteRecebido: canal === 'loja' && base < 19900 ? s.entre(1490, 2690) : 0,
    freteCusto: canal === 'mercadao' ? (base < 7900 ? 650 : s.entre(1790, 2690)) : canal === 'vitrine' ? s.entre(690, 1290) : s.entre(1690, 3290),
    comissao: canal === 'loja' ? null : comissaoDeTabela(base, TAXAS[canal]), enviarAte: null, rastreio: null,
  }
}
