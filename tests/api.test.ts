import { beforeEach, describe, expect, test } from 'vitest'
import type { PedidoUnificado } from '../src/core/modelo.ts'
import { createApp } from '../src/server/app.ts'
import { abrirNode } from '../src/server/db-node.ts'
import type { Db } from '../src/server/db.ts'
import { sincronizar } from '../src/server/importacao.ts'
import { criarTabelas, semear } from '../src/server/schema.ts'
import { fonteSimulada, publicar } from '../src/server/simulador.ts'
import { CLIENTES, linhaDe } from '../src/server/vendas-exemplo.ts'

const INICIO = '2026-12-15T15:00:00.000Z'
let db: Db
let agora: string
let app: ReturnType<typeof createApp>
beforeEach(() => {
  agora = INICIO
  db = abrirNode()
  criarTabelas(db)
  semear(db, INICIO)
  app = createApp(db, { agora: () => agora })
})
const pedir = async (url: string, metodo = 'GET', corpo?: unknown) => {
  const r = await app.request(url, { method: metodo, ...(corpo === undefined ? {} : { body: JSON.stringify(corpo), headers: { 'content-type': 'application/json' } }) })
  const texto = await r.text()
  return { status: r.status, corpo: texto && r.headers.get('content-type')?.includes('json') ? JSON.parse(texto) : texto }
}
const ok = async (url: string, metodo = 'GET', corpo?: unknown) => {
  const r = await pedir(url, metodo, corpo)
  expect(r.corpo?.erro).toBeUndefined()
  expect(r.status).toBeLessThan(300)
  return r.corpo
}
const venda = (id: string, p: Partial<PedidoUnificado> = {}): PedidoUnificado => ({
  id, criadoEm: '2026-12-15T14:50:00.000Z', pagoEm: '2026-12-15T14:51:00.000Z', enviadoEm: null, entregueEm: null, atualizadoEm: '2026-12-15T14:51:00.000Z', status: 'pago',
  cliente: { ...CLIENTES[1]! }, destino: CLIENTES[1]!.destino, linhas: [linhaDe('CAF-250', 2), linhaDe('PRE-350', 1)], descontoLoja: 0, descontoCanal: 0, freteRecebido: 0, freteCusto: 2000, comissao: 2700, enviarAte: null, rastreio: null, ...p,
})
const buscar = (canal: 'mercadao' | 'vitrine' | 'loja' = 'mercadao') => sincronizar(db, canal, fonteSimulada(db, canal), agora)
const idDe = (externo: string) => db.get<{ id: number }>('SELECT id FROM pedido WHERE externo = ?', externo)!.id
const abrir = (externo: string) => ok(`/api/pedidos/${idDe(externo)}`)
const receber = async (p: PedidoUnificado, canal: 'mercadao' | 'loja' | 'vitrine' = 'mercadao') => { publicar(db, canal, p); buscar(canal); return abrir(p.id) }
const novo = { cliente: { nome: 'Zuleica Prado', documento: '', email: 'z@example.com', telefone: '' }, destino: { cep: '01000-000', rua: 'Rua Um', numero: '1', cidade: 'São Paulo', uf: 'sp' }, desconto: 0, freteRecebido: 1000, freteCusto: 1500, pago: true }

test.each(['2026-01-01T03:10:00.000Z', '2026-03-01T14:00:00.000Z', '2026-12-28T02:59:00.000Z', '2028-02-29T20:00:00.000Z'])('a semente se sustenta em %s', (instante) => {
  const d = abrirNode()
  criarTabelas(d)
  semear(d, instante)
  expect(d.get('SELECT 1 FROM pedido WHERE criado_em > ? OR enviado_em > ? OR entregue_em > ?', instante, instante, instante)).toBeUndefined()
  expect(d.get('SELECT 1 FROM pedido WHERE enviado_em < pago_em OR entregue_em < enviado_em')).toBeUndefined()
  expect(d.get<{ n: number }>(`SELECT COUNT(*) AS n FROM pedido WHERE status IN ('pago', 'separacao') AND enviar_ate < ?`, instante)!.n).toBeGreaterThan(0)
  expect(d.all('SELECT * FROM grupo')).toHaveLength(1)
})

describe('importação', () => {
  test('buscar de novo não muda nada', async () => {
    for (const c of ['mercadao', 'vitrine', 'loja'] as const) buscar(c)
    const foto = () => JSON.stringify([db.all('SELECT * FROM pedido'), db.all('SELECT * FROM evento'), db.all('SELECT * FROM pedido_item')])
    const antes = foto()
    for (const c of ['mercadao', 'vitrine', 'loja'] as const) expect(buscar(c)).toMatchObject({ novos: 0, atualizados: 0 })
    db.run(`UPDATE canal SET cursor = ''`)
    expect(buscar('vitrine')).toMatchObject({ novos: 0, atualizados: 0 })
    expect(foto()).toBe(antes)
  })
  test('registro publicado com atraso, atrás do cursor, ainda entra', () => {
    buscar()
    publicar(db, 'mercadao', venda('ATRASADO', { atualizadoEm: '2026-12-15T14:52:00.000Z' }))
    expect(buscar()).toMatchObject({ novos: 1 })
  })
  test('pagina sem pular nem repetir quando muitos têm o mesmo horário', () => {
    buscar()
    for (let n = 0; n < 120; n++) publicar(db, 'mercadao', venda(`LOTE-${String(n).padStart(3, '0')}`, { atualizadoEm: '2026-12-15T14:59:00.000Z' }))
    expect(buscar()).toMatchObject({ novos: 120 })
  })
  test('registro defeituoso vai para a fila e os outros entram', async () => {
    const falha = (await ok('/api/canais')).find((c: any) => c.id === 'mercadao').falhas[0]
    expect(falha.erro).toContain('Total não fecha')
    expect((await pedir(`/api/falhas/${falha.id}/tentar`, 'POST')).status).toBe(409)
    await ok('/api/simular', 'POST')
    expect(await ok(`/api/falhas/${falha.id}/tentar`, 'POST')).toEqual({ resultado: 'novos' })
    expect((await ok('/api/avisos')).falhas).toBe(0)
    expect((await pedir(`/api/falhas/${falha.id}`, 'DELETE')).status).toBe(404)
  })
  test('atualização acrescenta eventos uma vez só e não volta a separação', async () => {
    const p = await receber(venda('X1'))
    await ok(`/api/pedidos/${p.id}/status`, 'POST', { para: 'separacao', versao: p.versao })
    const q = await receber(venda('X1', { freteCusto: 2500, atualizadoEm: '2026-12-15T14:55:00.000Z' }))
    expect(q.status).toBe('separacao')
    expect(q.margem.frete).toBe(2500)
    expect(q.eventos.find((e: any) => e.tipo === 'margem').texto).toMatch(/^Valores do canal: margem de .+ para/)
    const r = await receber(venda('X1', { status: 'enviado', enviadoEm: '2026-12-15T14:57:00.000Z', atualizadoEm: '2026-12-15T14:57:00.000Z', rastreio: 'RS9BR', freteCusto: 2500 }))
    expect(r).toMatchObject({ status: 'enviado', prazo: 'cumprido', rastreio: 'RS9BR' })
    expect(r.eventos.filter((e: any) => e.tipo === 'pago')).toHaveLength(1)
  })
  test('versão antiga do pedido é ignorada', async () => {
    await receber(venda('X2', { status: 'enviado', enviadoEm: '2026-12-15T14:57:00.000Z', atualizadoEm: '2026-12-15T14:57:00.000Z' }))
    expect((await receber(venda('X2'))).status).toBe('enviado')
  })
  test('cancelamento do canal depois do envio vira alerta', async () => {
    const p = await receber(venda('X3'))
    await ok(`/api/pedidos/${p.id}/status`, 'POST', { para: 'enviado', versao: p.versao, rastreio: 'RS1BR' })
    const q = await receber(venda('X3', { status: 'cancelado', atualizadoEm: '2026-12-15T14:58:00.000Z' }))
    expect(q).toMatchObject({ status: 'enviado', alerta: 'O canal cancelou depois do envio' })
    expect(q.margem.receita).toBeGreaterThan(0)
  })
  test('a mesma devolução registrada aqui e no canal conta uma vez', async () => {
    const enviado = { status: 'enviado' as const, enviadoEm: '2026-12-15T14:55:00.000Z', atualizadoEm: '2026-12-15T14:55:00.000Z' }
    const p = await receber(venda('X4', enviado))
    await ok(`/api/pedidos/${p.id}/devolver`, 'POST', { versao: p.versao, itens: [{ id: p.itens[0].id, quantidade: 1 }], motivo: 'desistiu', freteReverso: 0 })
    const linhas = [{ ...linhaDe('CAF-250', 2), devolvida: 1 }, linhaDe('PRE-350', 1)]
    const q = await receber(venda('X4', { ...enviado, linhas, atualizadoEm: '2026-12-15T14:58:00.000Z' }))
    expect(q.itens[0].devolvida).toBe(1)
    expect(q.eventos.filter((e: any) => e.tipo === 'devolvido')).toHaveLength(1)
  })
  test('itens que mudam depois da importação viram falha, sem tocar no pedido', async () => {
    const p = await receber(venda('X5'))
    const q = await receber(venda('X5', { linhas: [linhaDe('CAF-250', 9)], atualizadoEm: '2026-12-15T14:58:00.000Z' }))
    expect(q).toEqual(p)
    expect(db.get<{ erro: string }>(`SELECT erro FROM falha WHERE externo = 'X5'`)!.erro).toContain('itens mudaram')
  })
  test('dois cadastros viram um quando um pedido liga documento e telefone', async () => {
    const c = { nome: 'Rui Neves', documento: null, email: null, telefone: null }
    const a = await receber(venda('L1', { cliente: { ...c, email: 'rui@example.com' } }), 'loja')
    const b = await receber(venda('V1', { cliente: { ...c, telefone: '11900000099' } }), 'vitrine')
    expect(a.cliente_id).not.toBe(b.cliente_id)
    const j = await receber(venda('M1', { cliente: { ...c, email: 'RUI@example.com', telefone: '11900000099' } }))
    expect(j.outros.map((o: any) => o.externo).sort()).toEqual(['L1', 'V1'])
  })
})

describe('lista', () => {
  test('resumo fecha e filtros combinam', async () => {
    const l = await ok('/api/pedidos?dias=0')
    const r = l.resumo
    expect(r.lucro).toBe(r.receita - r.custo - r.comissao - r.frete - r.imposto)
    expect(l.linhas).toHaveLength(40)
    const m = await ok('/api/pedidos?dias=0&canal=mercadao&atalho=prejuizo&ordem=margem')
    expect(m.linhas.length).toBe(m.resumo.total)
    expect(m.linhas.every((x: any) => x.canal === 'mercadao' && x.m_lucro < 0)).toBe(true)
    for (const k of Object.keys(l.contagens)) expect((await ok(`/api/pedidos?dias=0&atalho=${k}`)).resumo.total).toBe(l.contagens[k])
  })
  test('as páginas não repetem pedido', async () => {
    const total = (await ok('/api/pedidos?dias=0')).resumo.total
    const ids = new Set<number>()
    for (let n = 1; n <= Math.ceil(total / 40); n++) for (const l of (await ok(`/api/pedidos?dias=0&ordem=margem&pagina=${n}`)).linhas) ids.add(l.id)
    expect(ids.size).toBe(total)
  })
  test('busca trata % como texto e filtro inválido cai no padrão', async () => {
    expect((await ok('/api/pedidos?q=%25')).resumo.total).toBe(0)
    expect((await ok('/api/pedidos?q=KIT-COADO&dias=0')).resumo.total).toBeGreaterThan(0)
    expect((await ok('/api/pedidos?canal=outro&pagina=-3&ordem=x')).linhas.length).toBe(40)
  })
  test('o prazo anda com o relógio', async () => {
    const antes = (await ok('/api/pedidos')).contagens.atrasados
    agora = '2026-12-30T15:00:00.000Z'
    expect((await ok('/api/pedidos')).contagens.atrasados).toBeGreaterThan(antes)
  })
  test('CSV segue o filtro e protege contra fórmula', async () => {
    await receber(venda('X6', { cliente: { ...CLIENTES[1]!, documento: null, email: 'formula@example.com', telefone: null, nome: '=HYPERLINK("a")' } }))
    const r = await app.request('/api/pedidos.csv?q=X6')
    expect(r.headers.get('content-type')).toContain('text/csv')
    const linhas = (await r.text()).split('\r\n')
    expect(linhas).toHaveLength(2)
    expect(linhas[1]).toContain(`"'=HYPERLINK(""a"")"`)
  })
})

describe('ações no pedido', () => {
  test('quem olha uma versão antiga recebe conflito', async () => {
    const p = await receber(venda('A1'))
    const passo = (versao: number, para: string) => pedir(`/api/pedidos/${p.id}/status`, 'POST', { para, versao })
    expect((await passo(p.versao, 'separacao')).status).toBe(200)
    expect((await passo(p.versao, 'enviado')).status).toBe(409)
    expect((await passo(p.versao + 1, 'entregue')).status).toBe(409)
    expect((await passo(p.versao + 1, 'voando')).status).toBe(400)
    expect((await pedir('/api/pedidos/999999')).status).toBe(404)
    expect((await pedir('/api/pedidos/abc')).status).toBe(400)
  })
  test('cancelar em partes até o fim', async () => {
    let p = await receber(venda('A2'))
    const cancelar = (itens: unknown) => pedir(`/api/pedidos/${p.id}/cancelar`, 'POST', { versao: p.versao, itens, motivo: 'sem estoque' })
    expect((await cancelar([{ id: p.itens[0].id, quantidade: 3 }])).status).toBe(422)
    expect((await cancelar([])).status).toBe(400)
    p = (await cancelar([{ id: p.itens[0].id, quantidade: 1 }])).corpo
    expect(p).toMatchObject({ status: 'pago', margem: { receita: 4290 + 9990, estornado: 4290 } })
    p = (await cancelar(p.itens.map((i: any) => ({ id: i.id, quantidade: 1 })))).corpo
    expect(p).toMatchObject({ status: 'cancelado', margem: { receita: 0, frete: 0, lucro: 0 } })
    expect((await cancelar([{ id: p.itens[0].id, quantidade: 1 }])).status).toBe(409)
  })
  test('um item inválido desfaz a devolução inteira', async () => {
    const p = await receber(venda('A3', { status: 'enviado', enviadoEm: '2026-12-15T14:55:00.000Z' }))
    const r = await pedir(`/api/pedidos/${p.id}/devolver`, 'POST', { versao: p.versao, motivo: 'x', freteReverso: 0, itens: [{ id: p.itens[0].id, quantidade: 1 }, { id: p.itens[1].id, quantidade: 5 }] })
    expect(r.status).toBe(422)
    expect(await abrir('A3')).toEqual(p)
  })
  test('perda mantém o custo e soma o frete de volta', async () => {
    const p = await receber(venda('A4', { status: 'enviado', enviadoEm: '2026-12-15T14:55:00.000Z' }))
    const q = await ok(`/api/pedidos/${p.id}/devolver`, 'POST', { versao: p.versao, motivo: 'quebrou', freteReverso: 900, itens: [{ id: p.itens[1].id, quantidade: 1, volta: false }] })
    expect(q.margem.custo).toBe(p.margem.custo)
    expect(q.margem.frete).toBe(2900)
  })
  test('nota entra na linha do tempo', async () => {
    const p = await receber(venda('A5'))
    expect((await ok(`/api/pedidos/${p.id}/notas`, 'POST', { texto: ' Ligar antes ' })).eventos[0]).toMatchObject({ tipo: 'nota', texto: 'Ligar antes', origem: 'equipe' })
    expect((await pedir(`/api/pedidos/${p.id}/notas`, 'POST', { texto: ' ' })).status).toBe(400)
  })
  test('pedido manual com kit, número sequencial e cliente reconhecido', async () => {
    const kit = (await ok('/api/produtos')).find((p: any) => p.sku === 'KIT-TRIO')
    const corpo = { ...novo, itens: [{ produto_id: kit.id, quantidade: 1, preco: 11990 }] }
    const a = await ok('/api/pedidos', 'POST', corpo)
    const b = await ok('/api/pedidos', 'POST', { ...corpo, pago: false })
    expect([a.externo, b.externo]).toEqual(['M-0002', 'M-0003'])
    expect(a).toMatchObject({ status: 'pago', uf: 'SP', cep: '01000000' })
    expect(a.itens[0].conta.componentes[0]).toMatchObject({ unidades: 3 })
    expect(b).toMatchObject({ status: 'aguardando', enviar_ate: null, cliente_id: a.cliente_id })
    expect((await pedir('/api/pedidos', 'POST', { ...corpo, desconto: 99999 })).status).toBe(422)
    expect((await pedir('/api/pedidos', 'POST', { ...corpo, itens: [] })).status).toBe(400)
    expect((await pedir('/api/pedidos', 'POST', { ...corpo, destino: { ...novo.destino, cep: '1' } })).corpo.erro).toContain('CEP')
  })
})

describe('pacotes e repetidos', () => {
  const dois = async () => {
    const a = await receber(venda('10901', { comissao: null, freteCusto: 2001 }), 'loja')
    const b = await receber(venda('10902', { comissao: null, linhas: [linhaDe('CHL-1L', 1)], freteCusto: 3000 }), 'loja')
    return [a, b]
  }
  test('o frete dividido fecha e separar devolve o original', async () => {
    const [a, b] = await dois()
    const { id } = await ok('/api/pacotes', 'POST', { pedidos: [a.id, b.id], frete: 3001 })
    const [a2, b2] = [await abrir('10901'), await abrir('10902')]
    expect(a2.margem.frete + b2.margem.frete).toBe(3001)
    expect(a2.pacote).toEqual([{ id: b.id, externo: '10902' }])
    expect((await pedir('/api/pacotes', 'POST', { pedidos: [a.id, b.id], frete: 1 })).status).toBe(409)
    await ok(`/api/pacotes/${id}`, 'DELETE')
    expect((await abrir('10901')).margem).toEqual(a.margem)
    expect((await pedir(`/api/pacotes/${id}`, 'DELETE')).status).toBe(404)
  })
  test('enviar um envia o pacote; depois não separa', async () => {
    const [a, b] = await dois()
    const { id } = await ok('/api/pacotes', 'POST', { pedidos: [a.id, b.id], frete: 3000 })
    const a2 = await abrir('10901')
    await ok(`/api/pedidos/${a.id}/status`, 'POST', { para: 'enviado', versao: a2.versao, rastreio: 'RS7BR' })
    expect(await abrir('10902')).toMatchObject({ status: 'enviado', rastreio: 'RS7BR' })
    expect((await pedir(`/api/pacotes/${id}`, 'DELETE')).status).toBe(409)
  })
  test('cancelamento vindo do canal desfaz o pacote', async () => {
    const [a, b] = await dois()
    await ok('/api/pacotes', 'POST', { pedidos: [a.id, b.id], frete: 3000 })
    await receber(venda('10901', { comissao: null, freteCusto: 2001, status: 'cancelado', atualizadoEm: '2026-12-15T14:58:00.000Z' }), 'loja')
    expect(await abrir('10902')).toMatchObject({ grupo_id: null, margem: { frete: 3000 } })
  })
  test('recusa cliente diferente e canal que não permite', async () => {
    const [a] = await dois()
    const m = await receber(venda('M9'))
    expect((await pedir('/api/pacotes', 'POST', { pedidos: [a.id, m.id], frete: 1 })).corpo.erro).toContain('Mercadão exige')
    const o = await receber(venda('10903', { comissao: null, cliente: { ...CLIENTES[2]! } }), 'loja')
    expect((await pedir('/api/pacotes', 'POST', { pedidos: [a.id, o.id], frete: 1 })).status).toBe(422)
  })
  test('compra dobrada aparece e pode ser descartada', async () => {
    const caso = (await ok('/api/repetidos')).find((r: any) => r.duplicados.length)
    const [a, b] = caso.duplicados[0]
    await ok('/api/repetidos/ignorar', 'POST', { a: b, b: a })
    expect((await ok('/api/repetidos')).find((r: any) => r.cliente.id === caso.cliente.id).duplicados).toEqual([])
  })
})

describe('produtos e canais', () => {
  test('ligar o SKU completa a margem dos pedidos parados e dos próximos', async () => {
    const [v] = await ok('/api/vinculos')
    const xicara = (await ok('/api/produtos')).find((p: any) => p.sku === 'XIC-90')
    const r = await ok('/api/vinculos', 'POST', { canal: v.canal, sku: v.sku, produto_id: xicara.id })
    expect(r.pedidos).toBe(v.pedidos)
    expect(await ok('/api/vinculos')).toEqual([])
    const p = await receber(venda('P1', { linhas: [linhaDe(v.sku, 1)], comissao: 100 }))
    expect(p.margem).toMatchObject({ pendencia: null, custo: 1190 })
  })
  test('custo novo só mexe nas vendas a partir da data', async () => {
    const p = await receber(venda('P2'))
    const produto = (await ok('/api/produtos')).find((x: any) => x.sku === 'PRE-350')
    const antigos = () => db.all(`SELECT id, m_lucro FROM pedido WHERE criado_em < '2026-12-10' ORDER BY id`)
    const antes = antigos()
    const { recalculados } = await ok(`/api/produtos/${produto.id}/custos`, 'POST', { desde: '2026-12-14', centavos: 5000 })
    expect(recalculados).toBeGreaterThan(0)
    expect(await ok(`/api/produtos/${produto.id}/custos`, 'POST', { desde: '2026-12-14', centavos: 5000 })).toEqual({ recalculados: 0 })
    expect((await abrir('P2')).margem.custo).toBe(p.margem.custo + 5000 - 4460)
    expect(antigos()).toEqual(antes)
    expect((await pedir(`/api/produtos/${produto.id}/custos`, 'POST', { desde: '2027-01-01', centavos: 1 })).status).toBe(422)
  })
  test('taxa nova do canal vale para os próximos pedidos', async () => {
    const a = await receber(venda('10904', { comissao: null }), 'loja')
    const canal = (await ok('/api/canais')).find((c: any) => c.id === 'loja')
    const regras = { comissao_bp: 1000, tarifa: 0, imposto_bp: 0, meta_bp: 1500, devolve_comissao: true, permite_juntar: true, corte_min: 600, prazo_dias: 5 }
    await ok(`/api/canais/${canal.id}`, 'PUT', regras)
    const b = await receber(venda('10905', { comissao: null }), 'loja')
    expect((await abrir('10904')).margem).toEqual(a.margem)
    expect(b.margem).toMatchObject({ comissao: 1857, imposto: 0 })
    expect((await pedir('/api/canais/loja', 'PUT', { ...regras, comissao_bp: 10001 })).status).toBe(400)
    expect((await pedir('/api/canais/nada', 'PUT', regras)).status).toBe(404)
    expect((await pedir('/api/canais/manual/buscar', 'POST')).status).toBe(422)
  })
  test('cadastro de kit: sem kit dentro de kit, sem SKU repetido', async () => {
    const ps = await ok('/api/produtos')
    const [simples, kit] = [ps.find((p: any) => !p.kit), ps.find((p: any) => p.kit)]
    const p = { sku: 'KIT-N', nome: 'Kit novo', preco: 1000, peso: 0, custo: null, partes: [{ produto_id: simples.id, quantidade: 2 }] }
    await ok('/api/produtos', 'POST', p)
    expect((await pedir('/api/produtos', 'POST', p)).status).toBe(409)
    expect((await pedir('/api/produtos', 'POST', { ...p, sku: 'KIT-M', partes: [{ produto_id: kit.id, quantidade: 1 }] })).status).toBe(422)
    expect(db.get(`SELECT 1 FROM produto WHERE sku = 'KIT-M'`)).toBeUndefined()
    expect((await ok('/api/produtos')).find((x: any) => x.sku === 'KIT-N').custo).toBe(simples.custo * 2)
  })
})
