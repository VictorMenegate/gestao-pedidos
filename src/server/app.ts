import { Hono, type Context } from 'hono'
import { z } from 'zod'
import { diaLocal } from '../core/datas.ts'
import { STATUS } from '../core/modelo.ts'
import { detalhar, exportar, Filtros, listar, repetidos } from './consulta.ts'
import type { Db } from './db.ts'
import { ErroDeRegra, tratarErros } from './erros.ts'
import { anotar, criarPedido, estornar, juntar, lerCanal, lerPedido, mudarStatus, separar } from './pedidos.ts'
import { rotasDeCadastro } from './rotas-cadastro.ts'

const Id = z.coerce.number().int().positive()
const centavos = z.int().nonnegative().max(100_000_000)
const versao = z.int().positive()
const opcional = z.string().trim().max(120).transform((t) => t || null)

const Manual = z.object({
  cliente: z.object({ nome: z.string().trim().min(1, 'informe o nome').max(120), documento: opcional, email: z.union([z.literal('').transform(() => null), z.email('e-mail inválido')]), telefone: opcional }),
  destino: z.object({ cep: z.string().transform((t) => t.replace(/\D/g, '')).pipe(z.string().length(8, 'CEP precisa de 8 dígitos')), rua: z.string().trim().min(1, 'informe a rua'), numero: z.string().trim().min(1, 'informe o número'), cidade: z.string().trim().min(1, 'informe a cidade'), uf: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, 'UF inválida') }),
  itens: z.array(z.object({ produto_id: Id, quantidade: z.int().positive().max(9999), preco: centavos })).min(1, 'inclua ao menos um item'),
  desconto: centavos, freteRecebido: centavos, freteCusto: centavos, pago: z.boolean(),
})
const Itens = z.array(z.object({ id: Id, quantidade: z.int().positive(), volta: z.boolean().default(true) })).min(1, 'escolha ao menos uma unidade')

export function createApp(db: Db, opcoes: { agora?: () => string } = {}) {
  const agora = opcoes.agora ?? (() => new Date().toISOString())
  const app = new Hono()
  tratarErros(app)
  const id = (c: Context) => Id.parse(c.req.param('id'))
  const detalhe = (c: Context, n: number, status: 200 | 201 = 200) => c.json(detalhar(db, n, agora()), status)

  app.get('/api/avisos', (c) => c.json(db.get(`SELECT
    (SELECT COUNT(*) FROM falha) AS falhas,
    (SELECT COUNT(*) FROM (SELECT 1 FROM pedido_item i JOIN pedido p ON p.id = i.pedido_id WHERE i.produto_id IS NULL GROUP BY p.canal, i.sku)) AS vinculos,
    (SELECT COUNT(*) FROM (SELECT 1 FROM pedido WHERE status IN ('aguardando', 'pago', 'separacao') GROUP BY cliente_id HAVING COUNT(*) > 1)) AS repetidos`)))

  app.get('/api/pedidos', (c) => c.json(listar(db, Filtros.parse(c.req.query()), agora())))
  app.get('/api/pedidos.csv', (c) => c.body(exportar(db, Filtros.parse(c.req.query()), agora()), 200, {
    'content-type': 'text/csv; charset=utf-8', 'content-disposition': `attachment; filename="pedidos-${diaLocal(agora())}.csv"`,
  }))
  app.get('/api/pedidos/:id', (c) => detalhe(c, id(c)))
  app.post('/api/pedidos', async (c) => {
    const m = Manual.parse(await c.req.json())
    const em = agora()
    const novo = db.tx(() => {
      const ultimo = db.get<{ n: number }>(`SELECT COALESCE(MAX(CAST(SUBSTR(externo, 3) AS INTEGER)), 0) AS n FROM pedido WHERE canal = 'manual'`)!.n
      const linhas = m.itens.map((i) => {
        const p = db.get<{ sku: string; nome: string }>('SELECT sku, nome FROM produto WHERE id = ?', i.produto_id)
        if (!p) throw new ErroDeRegra('Produto não encontrado', 404)
        return { sku: p.sku, titulo: p.nome, quantidade: i.quantidade, preco: i.preco, desconto: 0, devolvida: 0 }
      })
      return criarPedido(db, lerCanal(db, 'manual'), {
        id: `M-${String(ultimo + 1).padStart(4, '0')}`, criadoEm: em, pagoEm: m.pago ? em : null, enviadoEm: null, entregueEm: null, atualizadoEm: em, status: m.pago ? 'pago' : 'aguardando',
        cliente: m.cliente, destino: m.destino, linhas, descontoLoja: m.desconto, descontoCanal: 0, freteRecebido: m.freteRecebido, freteCusto: m.freteCusto, comissao: null, enviarAte: null, rastreio: null,
      }, null)
    })
    return detalhe(c, novo, 201)
  })

  app.post('/api/pedidos/:id/status', async (c) => {
    const b = z.object({ para: z.enum(STATUS), versao, rastreio: opcional.optional() }).parse(await c.req.json())
    mudarStatus(db, id(c), b.versao, b.para, b.rastreio ?? null, agora())
    return detalhe(c, id(c))
  })
  const motivo = z.string().trim().min(1, 'informe o motivo').max(200)
  app.post('/api/pedidos/:id/cancelar', async (c) => {
    const b = z.object({ versao, itens: Itens, motivo }).parse(await c.req.json())
    estornar(db, id(c), b.versao, 'cancelar', { ...b, freteReverso: 0 }, agora())
    return detalhe(c, id(c))
  })
  app.post('/api/pedidos/:id/devolver', async (c) => {
    const b = z.object({ versao, itens: Itens, motivo, freteReverso: centavos }).parse(await c.req.json())
    estornar(db, id(c), b.versao, 'devolver', b, agora())
    return detalhe(c, id(c))
  })
  app.post('/api/pedidos/:id/notas', async (c) => {
    const { texto } = z.object({ texto: z.string().trim().min(1, 'escreva a nota').max(500) }).parse(await c.req.json())
    anotar(db, lerPedido(db, id(c)).id, agora(), 'equipe', 'nota', texto)
    return detalhe(c, id(c), 201)
  })

  app.get('/api/repetidos', (c) => c.json(repetidos(db)))
  app.post('/api/repetidos/ignorar', async (c) => {
    const { a, b } = z.object({ a: Id, b: Id }).parse(await c.req.json())
    if (a === b) throw new ErroDeRegra('Informe dois pedidos diferentes')
    lerPedido(db, a)
    lerPedido(db, b)
    db.run('INSERT INTO nao_duplicado (a, b) VALUES (?, ?) ON CONFLICT DO NOTHING', Math.min(a, b), Math.max(a, b))
    return c.body(null, 204)
  })
  app.post('/api/pacotes', async (c) => {
    const b = z.object({ pedidos: z.array(Id).min(2, 'escolha ao menos dois pedidos').max(50), frete: centavos }).parse(await c.req.json())
    return c.json({ id: juntar(db, b.pedidos, b.frete, agora()) }, 201)
  })
  app.delete('/api/pacotes/:id', (c) => { separar(db, id(c), agora()); return c.body(null, 204) })

  rotasDeCadastro(app, db, agora)
  return app
}
