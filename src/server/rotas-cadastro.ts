import type { Hono } from 'hono'
import { z } from 'zod'
import { diaLocal } from '../core/datas.ts'
import type { Db } from './db.ts'
import { ErroDeRegra } from './erros.ts'
import { canalImportavel, importar, sincronizar } from './importacao.ts'
import { ligarProduto, lerCanal, recalcular, recalcularProduto } from './pedidos.ts'
import { fonteSimulada, simularVendas } from './simulador.ts'
import { sorteio } from './vendas-exemplo.ts'

const Id = z.coerce.number().int().positive()
const centavos = z.int().nonnegative().max(100_000_000)
const bp = z.int().min(0).max(10_000)
const dia = z.iso.date()

export function rotasDeCadastro(app: Hono, db: Db, agora: () => string) {
  app.get('/api/canais', (c) => c.json(db.all<{ id: string; cursor: string }>('SELECT * FROM canal ORDER BY rowid').map((canal) => ({
    ...canal,
    esperando: db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM remoto r WHERE r.canal = ? AND r.atualizado_em || '|' || r.id > ?`, canal.id, canal.cursor)!.n,
    buscas: db.all('SELECT id, em, novos, atualizados, iguais, falhas FROM busca WHERE canal = ? ORDER BY id DESC LIMIT 4', canal.id),
    falhas: db.all('SELECT id, externo, em, erro, corpo FROM falha WHERE canal = ? ORDER BY em DESC', canal.id),
  }))))

  const Regras = z.object({ comissao_bp: bp, tarifa: centavos, imposto_bp: bp, meta_bp: bp, devolve_comissao: z.boolean(), permite_juntar: z.boolean(), corte_min: z.int().min(0).max(1440), prazo_dias: z.int().min(0).max(30) })
  app.put('/api/canais/:id', async (c) => {
    const { id } = lerCanal(db, c.req.param('id'))
    const r = Regras.parse(await c.req.json())
    db.run('UPDATE canal SET comissao_bp = ?, tarifa = ?, imposto_bp = ?, meta_bp = ?, devolve_comissao = ?, permite_juntar = ?, corte_min = ?, prazo_dias = ? WHERE id = ?',
      r.comissao_bp, r.tarifa, r.imposto_bp, r.meta_bp, +r.devolve_comissao, +r.permite_juntar, r.corte_min, r.prazo_dias, id)
    return c.json(lerCanal(db, id))
  })

  app.post('/api/canais/:id/buscar', (c) => {
    const id = canalImportavel(c.req.param('id'))
    return c.json(sincronizar(db, id, fonteSimulada(db, id), agora()))
  })
  app.post('/api/simular', (c) => {
    const n = db.get<{ n: number }>('SELECT COUNT(*) AS n FROM remoto')!.n
    return c.json(simularVendas(db, sorteio(n * 7919), agora()))
  })

  const falha = (id: string) => {
    const f = db.get<{ id: number; canal: string; externo: string }>('SELECT id, canal, externo FROM falha WHERE id = ?', Id.parse(id))
    if (!f) throw new ErroDeRegra('Falha não encontrada', 404)
    return f
  }
  app.post('/api/falhas/:id/tentar', (c) => {
    const f = falha(c.req.param('id'))
    const canal = canalImportavel(f.canal)
    const reg = fonteSimulada(db, canal).ler(f.externo)
    if (!reg) throw new ErroDeRegra('O canal não tem mais este pedido', 404)
    const r = importar(db, canal, reg, agora())
    if (r === 'falhas') throw new ErroDeRegra(`O canal ainda manda o mesmo erro no pedido ${f.externo}`, 409)
    db.run('DELETE FROM falha WHERE id = ?', f.id)
    return c.json({ resultado: r })
  })
  app.delete('/api/falhas/:id', (c) => { db.run('DELETE FROM falha WHERE id = ?', falha(c.req.param('id')).id); return c.body(null, 204) })

  app.get('/api/produtos', (c) => {
    const hoje = diaLocal(agora())
    const custos = db.all<{ produto_id: number; desde: string; centavos: number }>('SELECT * FROM custo ORDER BY desde DESC')
    const partes = db.all<{ kit_id: number; produto_id: number; quantidade: number; nome: string }>('SELECT k.*, p.nome FROM kit_item k JOIN produto p ON p.id = k.produto_id ORDER BY k.rowid')
    const vendidos = new Map(db.all<{ id: number; n: number }>(`SELECT c.produto_id AS id, SUM(c.quantidade * (i.quantidade - i.cancelada - i.devolvida)) AS n FROM item_componente c JOIN pedido_item i ON i.id = c.item_id GROUP BY c.produto_id`).map((v) => [v.id, v.n]))
    const kitsVendidos = new Map(db.all<{ id: number; n: number }>('SELECT produto_id AS id, SUM(quantidade - cancelada - devolvida) AS n FROM pedido_item WHERE produto_id IS NOT NULL GROUP BY produto_id').map((v) => [v.id, v.n]))
    const custoDe = (id: number) => custos.find((x) => x.produto_id === id && x.desde <= hoje)?.centavos ?? null
    return c.json(db.all<{ id: number; sku: string; nome: string; kit: number; preco: number; peso: number }>('SELECT * FROM produto ORDER BY kit, nome').map((p) => {
      const kit = partes.filter((k) => k.kit_id === p.id)
      const somaKit = kit.reduce<number | null>((s, k) => { const u = custoDe(k.produto_id); return s === null || u === null ? null : s + u * k.quantidade }, 0)
      return { ...p, custo: p.kit ? somaKit : custoDe(p.id), partes: kit, custos: custos.filter((x) => x.produto_id === p.id), vendidos: (p.kit ? kitsVendidos : vendidos).get(p.id) ?? 0 }
    }))
  })
  const Produto = z.object({
    sku: z.string().trim().min(1).max(40), nome: z.string().trim().min(1).max(120), preco: centavos, peso: z.int().nonnegative().max(1_000_000),
    custo: centavos.nullable(), partes: z.array(z.object({ produto_id: Id, quantidade: z.int().positive().max(999) })),
  })
  app.post('/api/produtos', async (c) => {
    const p = Produto.parse(await c.req.json())
    return c.json({ id: db.tx(() => {
      if (db.get('SELECT 1 FROM produto WHERE sku = ?', p.sku)) throw new ErroDeRegra(`Já existe produto com o SKU ${p.sku}`, 409)
      if (new Set(p.partes.map((x) => x.produto_id)).size !== p.partes.length) throw new ErroDeRegra('Produto repetido no kit')
      const { id } = db.run('INSERT INTO produto (sku, nome, kit, preco, peso) VALUES (?, ?, ?, ?, ?)', p.sku, p.nome, p.partes.length ? 1 : 0, p.preco, p.partes.length ? 0 : p.peso)
      for (const x of p.partes) {
        const parte = db.get<{ kit: number }>('SELECT kit FROM produto WHERE id = ?', x.produto_id)
        if (!parte || parte.kit) throw new ErroDeRegra('Kit só aceita produto simples')
        db.run('INSERT INTO kit_item (kit_id, produto_id, quantidade) VALUES (?, ?, ?)', id, x.produto_id, x.quantidade)
      }
      if (p.custo !== null && !p.partes.length) db.run('INSERT INTO custo (produto_id, desde, centavos) VALUES (?, ?, ?)', id, diaLocal(agora()), p.custo)
      return id
    }) }, 201)
  })
  app.post('/api/produtos/:id/custos', async (c) => {
    const id = Id.parse(c.req.param('id'))
    const { desde, centavos: valor } = z.object({ desde: dia, centavos }).parse(await c.req.json())
    const p = db.get<{ kit: number }>('SELECT kit FROM produto WHERE id = ?', id)
    if (!p) throw new ErroDeRegra('Produto não encontrado', 404)
    if (p.kit) throw new ErroDeRegra('O custo do kit vem dos produtos dele')
    if (desde > diaLocal(agora())) throw new ErroDeRegra('A data do custo está no futuro')
    return c.json({ recalculados: db.tx(() => {
      db.run('INSERT INTO custo (produto_id, desde, centavos) VALUES (?, ?, ?) ON CONFLICT (produto_id, desde) DO UPDATE SET centavos = excluded.centavos', id, desde, valor)
      return recalcularProduto(db, id, desde, agora())
    }) })
  })

  app.get('/api/vinculos', (c) => c.json(db.all(`SELECT p.canal, i.sku, MIN(i.titulo) AS titulo, COUNT(DISTINCT p.id) AS pedidos FROM pedido_item i JOIN pedido p ON p.id = i.pedido_id
    WHERE i.produto_id IS NULL GROUP BY p.canal, i.sku ORDER BY pedidos DESC, i.sku`)))
  app.post('/api/vinculos', async (c) => {
    const v = z.object({ canal: z.string(), sku: z.string().min(1), produto_id: Id }).parse(await c.req.json())
    lerCanal(db, v.canal)
    const produto = db.get<{ sku: string }>('SELECT sku FROM produto WHERE id = ?', v.produto_id)
    if (!produto) throw new ErroDeRegra('Produto não encontrado', 404)
    return c.json({ pedidos: db.tx(() => {
      db.run('INSERT INTO vinculo (canal, sku, produto_id) VALUES (?, ?, ?) ON CONFLICT (canal, sku) DO UPDATE SET produto_id = excluded.produto_id', v.canal, v.sku, v.produto_id)
      const itens = db.all<{ id: number; pedido_id: number }>('SELECT i.id, i.pedido_id FROM pedido_item i JOIN pedido p ON p.id = i.pedido_id WHERE p.canal = ? AND i.sku = ? AND i.produto_id IS NULL', v.canal, v.sku)
      for (const i of itens) ligarProduto(db, i.id, v.produto_id)
      const ids = [...new Set(itens.map((i) => i.pedido_id))]
      for (const id of ids) recalcular(db, id, { em: agora(), texto: `${v.sku} ligado a ${produto.sku}` })
      return ids.length
    }) }, 201)
  })
}
