import { diaLocal, fimDoDia, proximoDiaUtil, prazoDeEnvio, somarDias } from '../core/datas.ts'
import type { CanalImportavel, PedidoUnificado } from '../core/modelo.ts'
import type { Db } from './db.ts'
import { sincronizar } from './importacao.ts'
import { anotar, criarPedido, estornar, itensDe, juntar, lerCanal, mudarStatus, type Pedido } from './pedidos.ts'
import { fonteSimulada, publicar } from './simulador.ts'
import { CATALOGO, CLIENTES, linhaDe, novaVenda, SKU_SEM_VINCULO, sorteio, TAXAS, type Sorteio } from './vendas-exemplo.ts'

const MIN = 60_000
const DIA = 24 * 60 * MIN
const mais = (iso: string, ms: number) => new Date(Date.parse(iso) + ms).toISOString()

const PRAZOS = { mercadao: { corteMin: 13 * 60, prazoDias: 1 }, vitrine: { corteMin: 12 * 60, prazoDias: 2 }, loja: { corteMin: 15 * 60, prazoDias: 2 }, manual: { corteMin: 17 * 60, prazoDias: 3 } }
const CUSTOS: Record<string, number> = {
  'CAF-250': 1980, 'CAF-1KG': 7100, 'CAF-BOU': 2750, 'CAF-MIC': 4390, 'FLT-100': 890, 'SUP-CER': 3780, 'JAR-600': 5190, 'CHL-1L': 12400, 'MOE-MAN': 14150, 'BAL-TMR': 7890, 'PRE-350': 4460, 'CAN-ESM': 1470, 'XIC-90': 1190,
}
const KITS: Record<string, [string, number][]> = {
  'KIT-COADO': [['SUP-CER', 1], ['JAR-600', 1], ['FLT-100', 1]],
  'KIT-BARISTA': [['MOE-MAN', 1], ['BAL-TMR', 1], ['CAF-250', 2]],
  'KIT-TRIO': [['CAF-250', 3]],
  'KIT-PRESENTE': [['PRE-350', 1], ['CAN-ESM', 2], ['CAF-BOU', 1]],
}

function catalogo(db: Db, hoje: string) {
  const id: Record<string, number> = {}
  for (const p of [...CATALOGO, { sku: 'XIC-90', nome: 'Xícara de espresso, 90 ml', preco: 3490, peso: 180 }]) {
    id[p.sku] = db.run('INSERT INTO produto (sku, nome, kit, preco, peso) VALUES (?, ?, ?, ?, ?)', p.sku, p.nome, p.sku in KITS ? 1 : 0, p.preco, p.peso).id
  }
  for (const [kit, partes] of Object.entries(KITS)) for (const [sku, q] of partes) db.run('INSERT INTO kit_item (kit_id, produto_id, quantidade) VALUES (?, ?, ?)', id[kit]!, id[sku]!, q)
  for (const [sku, c] of Object.entries(CUSTOS)) {
    // O microlote entrou em estoque há pouco e as primeiras vendas ficaram sem custo.
    db.run('INSERT INTO custo (produto_id, desde, centavos) VALUES (?, ?, ?)', id[sku]!, somarDias(hoje, sku === 'CAF-MIC' ? -12 : -160), c)
    if (sku !== 'CAF-MIC' && sku.startsWith('CAF')) db.run('INSERT INTO custo (produto_id, desde, centavos) VALUES (?, ?, ?)', id[sku]!, somarDias(hoje, -18), Math.round(c * 1.13))
  }
}

/** Leva uma venda até onde ela estaria hoje, passando por pagamento, envio, entrega e devolução. */
function envelhecer(s: Sorteio, canal: CanalImportavel, p: PedidoUnificado, agora: string): PedidoUnificado {
  const hora = (dia: string) => mais(fimDoDia(dia), -s.entre(7 * 60, 10 * 60) * MIN - 59_000)
  const passou = (em: string) => em <= agora
  const idade = Date.parse(agora) - Date.parse(p.criadoEm)
  if (p.status === 'aguardando' && idade < 2 * DIA) return p
  if (p.status === 'aguardando' && s.chance(0.3)) return { ...p, status: 'cancelado', atualizadoEm: mais(p.criadoEm, 2 * DIA) }
  const pagoEm = mais(p.criadoEm, s.entre(1, 40) * MIN)
  if (!passou(pagoEm)) return { ...p, status: 'aguardando', pagoEm: null }
  const ate = prazoDeEnvio(pagoEm, PRAZOS[canal])
  const r: PedidoUnificado = { ...p, status: 'pago', pagoEm, atualizadoEm: pagoEm, enviarAte: canal === 'mercadao' ? ate : null }
  const limite = diaLocal(ate)
  let dia = proximoDiaUtil(somarDias(diaLocal(pagoEm), s.chance(0.4) ? 0 : 1))
  if (dia > limite) dia = limite
  if (s.chance(0.05)) dia = proximoDiaUtil(somarDias(limite, 1))
  let enviadoEm = hora(dia)
  if (enviadoEm <= pagoEm) enviadoEm = hora(proximoDiaUtil(somarDias(dia, 1)))
  if (s.chance(0.03) && passou(mais(pagoEm, 3 * 60 * MIN))) return { ...r, status: 'cancelado', atualizadoEm: mais(pagoEm, 3 * 60 * MIN) }
  if (!passou(enviadoEm)) return r
  Object.assign(r, { status: 'enviado', enviadoEm, atualizadoEm: enviadoEm, rastreio: `RS${s.entre(100_000_000, 999_999_999)}BR` })
  const entregueEm = hora(proximoDiaUtil(somarDias(diaLocal(enviadoEm), s.entre(2, 7))))
  if (!passou(entregueEm)) return r
  Object.assign(r, { status: 'entregue', entregueEm, atualizadoEm: entregueEm })
  const devolvidoEm = mais(entregueEm, s.entre(2, 5) * DIA)
  if (s.chance(0.07) && passou(devolvidoEm)) {
    r.linhas = r.linhas.map((l, i) => (i === 0 ? { ...l, devolvida: s.entre(1, l.quantidade) } : l))
    r.atualizadoEm = devolvidoEm
  }
  return r
}

/** Dados fictícios. Só entra com o banco vazio. */
export function semear(db: Db, instante = new Date().toISOString()) {
  if (db.get('SELECT 1 FROM canal LIMIT 1')) return
  const agora = `${instante.slice(0, 16)}:00.000Z`
  const hoje = diaLocal(agora)
  const s = sorteio(20_418)
  db.tx(() => {
    for (const [id, nome, meta, devolve, junta] of [['mercadao', 'Mercadão', 1200, 1, 0], ['vitrine', 'Vitrine', 1200, 0, 1], ['loja', 'Loja própria', 2000, 0, 1], ['manual', 'Manual', 2000, 1, 1]] as const) {
      db.run('INSERT INTO canal (id, nome, comissao_bp, tarifa, imposto_bp, meta_bp, devolve_comissao, permite_juntar, corte_min, prazo_dias) VALUES (?, ?, ?, ?, 800, ?, ?, ?, ?, ?)',
        id, nome, TAXAS[id].comissaoBp, TAXAS[id].tarifa, meta, devolve, junta, PRAZOS[id].corteMin, PRAZOS[id].prazoDias)
    }
    catalogo(db, hoje)

    const conta = { mercadao: 0, vitrine: 0, loja: 0 }
    const vender = (canal: CanalImportavel, em: string, fixo?: Parameters<typeof novaVenda>[4]) => novaVenda(s, canal, conta[canal]++, em, fixo)
    for (const [canal, porDia] of [['mercadao', 2.3], ['vitrine', 1.5], ['loja', 1.8]] as const) {
      const total = Math.round(porDia * 42)
      for (let n = 0; n < total; n++) {
        const criado = mais(agora, -Math.round(((total - n) * 42 * 24 * 60) / total - s.entre(0, 300)) * MIN)
        const fixo: { skus: [string, number][] } | undefined = canal === 'mercadao' && [40, 71, 88].includes(n) ? { skus: [[SKU_SEM_VINCULO, 2]] } : undefined
        publicar(db, canal, envelhecer(s, canal, vender(canal, criado > agora ? agora : criado, fixo), agora))
      }
    }
    const pago = (p: PedidoUnificado, em = mais(p.criadoEm, 3 * MIN)): PedidoUnificado => ({ ...p, status: 'pago', pagoEm: em, atualizadoEm: em, enviarAte: null, descontoLoja: 0, descontoCanal: 0 })
    const aberto = (canal: CanalImportavel, minutos: number, cliente: number, skus: [string, number][]) => {
      const p = pago(vender(canal, mais(agora, -minutos * MIN), { cliente, skus }))
      publicar(db, canal, p)
      return p.id
    }
    // Atrasados, para o prazo ter o que mostrar em qualquer dia da semana.
    aberto('loja', 6 * 1440, 5, [['PRE-350', 1], ['CAF-BOU', 2]])
    aberto('mercadao', 5 * 1440 + 200, 17, [['CAF-1KG', 1]])
    // Mesma pessoa em dois canais, mesmo endereço.
    aberto('loja', 400, 23, [['MOE-MAN', 1]])
    aberto('vitrine', 95, 23, [['CAF-250', 3], ['FLT-100', 1]])
    // Compra dobrada: mesmos itens com oito minutos de diferença.
    aberto('loja', 210, 48, [['KIT-COADO', 1]])
    aberto('loja', 202, 48, [['KIT-COADO', 1]])
    // Canal com etiqueta por pedido: aparece, mas não junta.
    aberto('mercadao', 330, 71, [['CHL-1L', 1]])
    aberto('loja', 150, 71, [['CAF-1KG', 1]])
    const pacote = [aberto('loja', 1500, 82, [['JAR-600', 1], ['FLT-100', 2]]), aberto('loja', 1380, 82, [['CAN-ESM', 2]])]
    aberto('mercadao', 45, 60, [['KIT-BARISTA', 1], ['CAF-BOU', 1]])
    publicar(db, 'mercadao', pago(vender('mercadao', mais(agora, -70 * MIN), { cliente: 90, skus: [['PRE-350', 1], ['CAN-ESM', 2]] })), true)

    for (const canal of ['mercadao', 'vitrine', 'loja'] as const) sincronizar(db, canal, fonteSimulada(db, canal), mais(agora, -12 * MIN))

    const pedido = (externo: string) => db.get<Pedido>('SELECT * FROM pedido WHERE externo = ?', externo)!
    juntar(db, pacote.map((e) => pedido(e).id), 2690, mais(agora, -40 * MIN))
    db.all<Pedido>(`SELECT * FROM pedido WHERE status = 'pago' AND criado_em < ? ORDER BY criado_em LIMIT 6`, mais(agora, -20 * 60 * MIN))
      .forEach((p) => { if (!p.grupo_id) mudarStatus(db, p.id, p.versao, 'separacao', null, mais(agora, -35 * MIN)) })
    const quebrado = db.get<Pedido>(`SELECT p.* FROM pedido p JOIN pedido_item i ON i.pedido_id = p.id WHERE p.status = 'entregue' AND i.devolvida = 0 AND i.sku = 'JAR-600' ORDER BY p.criado_em DESC LIMIT 1`)
    if (quebrado) {
      const item = itensDe(db, quebrado.id).find((i) => i.sku === 'JAR-600')!
      estornar(db, quebrado.id, quebrado.versao, 'devolver', { itens: [{ id: item.id, quantidade: 1, volta: false }], motivo: 'chegou quebrada', freteReverso: 1890 }, mais(agora, -3 * 60 * MIN))
    }
    const c = CLIENTES[33]!
    const manual: PedidoUnificado = {
      id: 'M-0001', criadoEm: mais(agora, -26 * 60 * MIN), pagoEm: mais(agora, -25 * 60 * MIN), enviadoEm: null, entregueEm: null, atualizadoEm: agora, status: 'pago', cliente: c, destino: c.destino,
      linhas: [linhaDe('CAF-1KG', 6, 12490), linhaDe('CAN-ESM', 12, 3490)], descontoLoja: 3000, descontoCanal: 0, freteRecebido: 4500, freteCusto: 6240, comissao: null, enviarAte: null, rastreio: null,
    }
    const id = criarPedido(db, lerCanal(db, 'manual'), manual, null)
    anotar(db, id, mais(agora, -24 * 60 * MIN), 'equipe', 'nota', 'Pediu nota em nome da empresa')

    // Ficam no canal, esperando a próxima busca.
    publicar(db, 'mercadao', pago(vender('mercadao', mais(agora, -4 * MIN)), agora))
    publicar(db, 'loja', pago(vender('loja', mais(agora, -6 * MIN)), agora))
  })
}
