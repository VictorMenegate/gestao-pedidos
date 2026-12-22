import type { Hono } from 'hono'
import { ZodError } from 'zod'
import { ErroDeRegra } from '../core/erro.ts'

export { ErroDeRegra }

export function tratarErros(app: Hono) {
  app.notFound((c) => c.json({ erro: 'Rota não encontrada' }, 404))
  app.onError((e, c) => {
    if (e instanceof ErroDeRegra) return c.json({ erro: e.message }, e.status)
    if (e instanceof ZodError) {
      return c.json({ erro: e.issues.map((i) => [i.path.join('.'), i.message].filter(Boolean).join(': ')).join('; ') }, 400)
    }
    if (e instanceof SyntaxError) return c.json({ erro: 'JSON inválido' }, 400)
    console.error(e)
    return c.json({ erro: 'Erro interno' }, 500)
  })
}
