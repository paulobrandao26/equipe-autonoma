// Publica o app na Cloudflare: as telas saem de publico/ e a API roda junto do banco.
import { DurableObject } from 'cloudflare:workers'
import { api, criarTabelas } from './api.js'

const LIMITE_CORPO = 20_000
const PEDIDOS_POR_MINUTO = 120

export class Banco extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    this.sql = (texto, ...valores) => ctx.storage.sql.exec(texto, ...valores).toArray()
    criarTabelas(this.sql)
    this.minuto = 0
    this.pedidos = new Map()
  }

  passouDoLimite(ip) {
    const agora = Math.floor(Date.now() / 60_000)
    if (agora !== this.minuto) { this.minuto = agora; this.pedidos.clear() }
    const quantos = (this.pedidos.get(ip) ?? 0) + 1
    this.pedidos.set(ip, quantos)
    return quantos > PEDIDOS_POR_MINUTO
  }

  async pedir(pedido, ip) {
    if (this.passouDoLimite(ip)) return { status: 429, corpo: { erro: 'Muitos pedidos. Espere um minuto.' } }
    try {
      const r = await api(pedido, this.sql)
      return { status: r.status, corpo: r.corpo ?? null }
    } catch (erro) {
      console.error(erro)
      return { status: 500, corpo: { erro: 'Algo deu errado. Tente de novo.' } }
    }
  }
}

function responder(status, corpo, pedido) {
  if ([403, 413, 429].includes(status)) console.warn('pedido recusado', status, pedido.method, new URL(pedido.url).pathname)
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Strict-Transport-Security': 'max-age=31536000' }
  return status === 204 ? new Response(null, { status, headers }) : Response.json(corpo, { status, headers })
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const origem = request.headers.get('Origin')
    if (url.protocol !== 'https:' && url.hostname !== 'localhost') return responder(403, { erro: 'Use https.' }, request)
    if (origem && origem !== url.origin) return responder(403, { erro: 'Pedido de outro site.' }, request)
    let corpo = null
    if (!['GET', 'HEAD'].includes(request.method)) {
      const texto = await request.text()
      if (texto.length > LIMITE_CORPO) return responder(413, { erro: 'Pedido grande demais.' }, request)
      try { corpo = texto ? JSON.parse(texto) : null } catch { return responder(400, { erro: 'JSON inválido.' }, request) }
    }
    const banco = env.BANCO.get(env.BANCO.idFromName('app'))
    const r = await banco.pedir({ metodo: request.method, caminho: url.pathname, busca: Object.fromEntries(url.searchParams), corpo }, request.headers.get('CF-Connecting-IP') ?? '')
    return responder(r.status, r.corpo, request)
  },
}
