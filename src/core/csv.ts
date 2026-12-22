import { ErroDeRegra } from './erro.ts'

/** Lê CSV com ponto e vírgula, aspas duplas e quebra de linha dentro do campo. */
export function lerCsv(texto: string): string[][] {
  const linhas: string[][] = []
  let linha: string[] = []
  let campo = ''
  let aspas = false
  const t = texto.replace(/^\uFEFF/, '')
  for (let i = 0; i < t.length; i++) {
    const c = t[i]!
    if (aspas) {
      if (c !== '"') campo += c
      else if (t[i + 1] === '"') { campo += '"'; i++ } else aspas = false
    } else if (c === '"' && campo === '') aspas = true
    else if (c === ';') { linha.push(campo); campo = '' }
    else if (c === '\n') { linha.push(campo); linhas.push(linha); linha = []; campo = '' }
    else if (c !== '\r') campo += c
  }
  if (aspas) throw new ErroDeRegra('CSV com aspas sem fechar')
  if (campo || linha.length) linhas.push([...linha, campo])
  return linhas
}

export function lerCsvComCabecalho(texto: string): Record<string, string>[] {
  const [cabecalho, ...linhas] = lerCsv(texto)
  if (!cabecalho || !linhas.length) throw new ErroDeRegra('CSV sem linhas')
  return linhas.map((l, n) => {
    if (l.length !== cabecalho.length) throw new ErroDeRegra(`Linha ${n + 2} tem ${l.length} colunas, esperava ${cabecalho.length}`)
    return Object.fromEntries(cabecalho.map((c, i) => [c, l[i]!]))
  })
}

const campo = (v: string) => (/[;"\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v)
export const escreverCsv = (linhas: string[][]) => linhas.map((l) => l.map(campo).join(';')).join('\r\n')

/** Texto vindo de fora que começa com =, +, - ou @ viraria fórmula na planilha. */
export const textoSeguro = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v)
