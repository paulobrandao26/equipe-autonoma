// O grupo na nuvem: guarda as mensagens, mostra tudo ao vivo e acorda a equipe quando o dono fala.
import { DurableObject } from 'cloudflare:workers'

const AGENTES = ['marta', 'bento', 'lia', 'teo', 'iris', 'raul']
const TIPOS = ['fala', 'plano', 'codigo', 'aprovado', 'devolvido', 'entrega', 'ajuda']
const DIAS_LOGADO = 30
const SEM_SINAL = 12 * 60_000 // a equipe avisa a cada passo; mais que isso sem aviso, ela caiu
const ACORDANDO = 3 * 60_000
const ERROS_POR_IP = 8 // por 15 minutos
const ERROS_NO_TOTAL = 60
const FOTOS_GUARDADAS = 40

// Dizer os nomes antes ajuda o Whisper a escrevê-los certo.
const VOCABULARIO = 'Mensagem do dono para a equipe de aplicativos: Marta, Bento, Lia, Téo, Íris e Raul. Publicar, não publicar, aplicativo, app, tela, botão, lista, login, API.'

const json = (dados, status = 200, headers = {}) => Response.json(dados, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers } })
const bytes = (texto) => new TextEncoder().encode(texto)

async function assinar(texto, segredo) {
  const chave = await crypto.subtle.importKey('raw', bytes(segredo), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const assinatura = await crypto.subtle.sign('HMAC', chave, bytes(texto))
  return [...new Uint8Array(assinatura)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

async function iguais(a, b) {
  // Compara os resumos: o tempo gasto não revela quantas letras estão certas.
  const [x, y] = await Promise.all([a, b].map((t) => crypto.subtle.digest('SHA-256', bytes(t))))
  return crypto.subtle.timingSafeEqual(x, y)
}

async function resumo(texto) {
  const dados = await crypto.subtle.digest('SHA-256', bytes(texto))
  return [...new Uint8Array(dados)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const lerCookie = (request) => request.headers.get('Cookie')?.match(/(?:^|; )sessao=([0-9a-f.]+)/)?.[1] ?? ''

async function quemPede(request, env, grupo) {
  const token = request.headers.get('Authorization')?.replace(/^Bearer /, '')
  if (token) return env.TOKEN_MOTOR && (await iguais(token, env.TOKEN_MOTOR)) ? 'motor' : null
  const sessao = lerCookie(request)
  return /^[0-9a-f]{64}$/.test(sessao) && (await grupo.sessaoVale(await resumo(sessao))) ? 'dono' : null
}

// Quem já tinha entrado com o código, antes de existir o login, faz o cadastro sem digitar o código de novo.
async function entrouPeloCodigo(request, env) {
  const [, ate, assinatura] = lerCookie(request).match(/^(\d+)\.([0-9a-f]{64})$/) ?? []
  return Boolean(ate && Number(ate) > Date.now() && env.CODIGO_DONO && (await iguais(assinatura, await assinar(ate, env.CODIGO_DONO))))
}

// ---------- acesso do dono ----------
// O navegador transforma a senha em uma chave com PBKDF2 (600 mil voltas) e só a chave chega aqui.
// O banco guarda a chave assinada com o CODIGO_DONO, que fica no cofre: quem copiar o banco não consegue testar senhas.
const texto = (valor, maximo) => (typeof valor === 'string' ? valor.trim().slice(0, maximo + 1) : '')
const HEX = (tamanho) => new RegExp(`^[0-9a-f]{${tamanho}}$`)

async function acesso(rota, request, env, grupo, url) {
  if (rota === 'GET /api/acesso') {
    const conta = await grupo.conta()
    const entrou = (await quemPede(request, env, grupo)) === 'dono'
    return json({ temConta: Boolean(conta), sal: conta?.sal ?? '', entrou, nome: entrou ? conta.nome : '', semCodigo: !conta && (await entrouPeloCodigo(request, env)) })
  }
  const seguro = url.protocol === 'https:' ? ' Secure;' : ''
  const cookie = (valor, segundos) => ({ 'Set-Cookie': `sessao=${valor}; Path=/; Max-Age=${segundos}; HttpOnly;${seguro} SameSite=Strict` })
  if (rota === 'POST /api/sair') {
    await grupo.sair(await resumo(lerCookie(request)))
    return json({ ok: true }, 200, cookie('', 0))
  }

  const ip = request.headers.get('CF-Connecting-IP') ?? 'local'
  const dados = (await request.json().catch(() => null)) ?? {}
  if (!(await grupo.podeTentar(ip))) return json({ erro: 'Muitas tentativas. Espere 15 minutos.' }, 429)
  const negar = async (erro) => {
    await grupo.errou(ip)
    return json({ erro }, 401)
  }
  const codigoCerto = async () => Boolean(env.CODIGO_DONO) && (await iguais(texto(dados.codigo, 200), env.CODIGO_DONO))
  const chave = texto(dados.chave, 64)
  if (!HEX(64).test(chave) || !env.CODIGO_DONO) return json({ erro: 'Digite a senha.' }, 400)
  const segredo = await assinar(chave, env.CODIGO_DONO)
  const conta = await grupo.conta()

  if (rota === 'POST /api/entrar') {
    const login = texto(dados.login, 200).toLowerCase()
    // As duas conferências rodam sempre: a resposta não revela se o erro foi no usuário ou na senha.
    const senhaCerta = await iguais(segredo, conta?.segredo ?? '')
    if (!conta || !senhaCerta || ![conta.usuario, conta.email].includes(login)) return negar('Usuário ou senha errados.')
  } else {
    const sal = texto(dados.sal, 32)
    if (!HEX(32).test(sal)) return json({ erro: 'Pedido inválido.' }, 400)
    if (rota === 'POST /api/cadastrar') {
      if (conta) return json({ erro: 'O cadastro já foi feito. Entre com seu usuário e senha.' }, 409)
      if (!(await entrouPeloCodigo(request, env)) && !(await codigoCerto())) return negar('Código do dono errado.')
      const nova = { nome: texto(dados.nome, 60), usuario: texto(dados.usuario, 30).toLowerCase(), email: texto(dados.email, 120).toLowerCase(), sal, segredo }
      if (!nova.nome || nova.nome.length > 60) return json({ erro: 'Escreva seu nome.' }, 400)
      if (!/^[a-z0-9._-]{3,30}$/.test(nova.usuario)) return json({ erro: 'O usuário tem de 3 a 30 letras sem acento, números, ponto ou traço.' }, 400)
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(nova.email) || nova.email.length > 120) return json({ erro: 'Confira o e-mail.' }, 400)
      if (!(await grupo.cadastrar(nova))) return json({ erro: 'O cadastro já foi feito. Entre com seu usuário e senha.' }, 409)
    } else if (rota === 'POST /api/recuperar') {
      if (!conta || !(await codigoCerto())) return negar('Código do dono errado.')
      await grupo.trocarSenha(sal, segredo) // também encerra todas as sessões abertas
    } else return json({ erro: 'Não encontrado.' }, 404)
  }
  const sessao = [...crypto.getRandomValues(new Uint8Array(32))].map((b) => b.toString(16).padStart(2, '0')).join('')
  await grupo.abrirSessao(await resumo(sessao), Date.now() + DIAS_LOGADO * 86_400_000)
  return json({ nome: (await grupo.conta()).nome }, 200, cookie(sessao, DIAS_LOGADO * 86_400))
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    const origem = request.headers.get('Origin')
    if (origem && new URL(origem).host !== url.host) return json({ erro: 'Pedido de outro site.' }, 403)
    const grupo = env.GRUPO.get(env.GRUPO.idFromName('grupo'))
    const rota = `${request.method} ${url.pathname}`

    if (['/api/acesso', '/api/entrar', '/api/cadastrar', '/api/recuperar', '/api/sair'].includes(url.pathname)) return acesso(rota, request, env, grupo, url)

    const quem = await quemPede(request, env, grupo)
    if (!quem) return json({ erro: 'Entre com seu usuário e senha.' }, 401)

    if (rota === 'GET /ws') return quem === 'dono' ? grupo.fetch(request) : json({ erro: 'Só o dono.' }, 403)
    if (rota === 'GET /api/mensagens') return json(await grupo.historico(Number(url.searchParams.get('depois')) || 0))
    if (rota === 'POST /api/mensagens') {
      const m = await request.json().catch(() => null)
      const texto = typeof m?.texto === 'string' ? m.texto.trim().slice(0, 2000) : ''
      if (!texto) return json({ erro: 'Escreva uma mensagem.' }, 400)
      if (quem === 'dono') return json(await grupo.ordem(texto), 201)
      if (!AGENTES.includes(m.quem) || !TIPOS.includes(m.tipo)) return json({ erro: 'Mensagem inválida.' }, 400)
      const extra = JSON.stringify(m.extra ?? {})
      if (extra.length > 20_000) return json({ erro: 'Grande demais.' }, 413)
      return json(await grupo.anotar({ quem: m.quem, texto, tipo: m.tipo, para: m.para ?? null, extra }), 201)
    }
    if (rota === 'GET /api/projetos') return json(JSON.parse(await grupo.ler('projetos', '[]')))
    if (rota === 'POST /api/audio') {
      // O áudio chega em base64, só passa por aqui e não fica guardado.
      if (Number(request.headers.get('Content-Length')) > 3_000_000) return json({ erro: 'Áudio longo demais. Fale até 1 minuto.' }, 413)
      const audio = await request.text()
      if (!/^[A-Za-z0-9+/]{100}/.test(audio) || audio.length > 3_000_000) return json({ erro: 'Áudio inválido.' }, 400)
      try {
        const r = await env.AI.run('@cf/openai/whisper-large-v3-turbo', {
          audio, language: 'pt', task: 'transcribe', vad_filter: true, condition_on_previous_text: false, initial_prompt: VOCABULARIO,
        })
        return json({ texto: String(r.text ?? '').trim() })
      } catch (erro) {
        console.error('Transcrição falhou:', erro.message)
        return json({ erro: 'Não consegui transformar o áudio em texto. Tente de novo ou escreva.' }, 502)
      }
    }
    const [, foto] = url.pathname.match(/^\/api\/fotos\/(\d+)$/) ?? []
    if (foto && request.method === 'GET') {
      const dados = await grupo.verFoto(Number(foto))
      return dados
        ? new Response(dados, { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=31536000, immutable' } })
        : json({ erro: 'Foto não encontrada.' }, 404)
    }
    const [, arquivo] = url.pathname.match(/^\/api\/arquivos\/([a-z.]+)$/) ?? []
    if (arquivo && request.method === 'GET') {
      const projeto = JSON.parse(await grupo.ler('projeto', '{}'))
      const texto = Object.hasOwn(projeto.arquivos ?? {}, arquivo) ? projeto.arquivos[arquivo] : null
      return texto === null ? json({ erro: 'Este arquivo ainda não existe.' }, 404) : json({ texto })
    }

    if (quem === 'motor') {
      if (rota === 'PUT /api/situacao') {
        const { quem: agente, fazendo } = await request.json()
        if (agente !== null && !AGENTES.includes(agente)) return json({ erro: 'Agente desconhecido.' }, 400)
        await grupo.mudarSituacao(agente, String(fazendo ?? '').slice(0, 120))
        return json({ ok: true })
      }
      if (rota === 'POST /api/fotos') {
        const dados = await request.arrayBuffer()
        if (dados.byteLength > 1_500_000) return json({ erro: 'Foto grande demais.' }, 413)
        return json({ id: await grupo.guardarFoto(dados) }, 201)
      }
      if (rota === 'GET /api/ordens') return json(await grupo.ordens())
      if (rota === 'PUT /api/ordens') {
        await grupo.ordensLidas(Number((await request.json()).ate) || 0)
        return json({ ok: true })
      }
      if (rota === 'GET /api/projeto') return json(JSON.parse(await grupo.ler('projeto', '{}')))
      if (rota === 'PUT /api/projeto' || rota === 'PUT /api/projetos') {
        const texto = await request.text()
        if (texto.length > 500_000) return json({ erro: 'Projeto grande demais.' }, 413)
        JSON.parse(texto)
        await grupo.gravar(url.pathname.slice(5), texto)
        return json({ ok: true })
      }
    }
    return json({ erro: 'Não encontrado.' }, 404)
  },
}

export class Grupo extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    this.sql = (texto, ...valores) => ctx.storage.sql.exec(texto, ...valores).toArray()
    this.sql(`CREATE TABLE IF NOT EXISTS mensagens (
      id INTEGER PRIMARY KEY AUTOINCREMENT, quem TEXT NOT NULL, texto TEXT NOT NULL, tipo TEXT NOT NULL,
      para TEXT, extra TEXT NOT NULL DEFAULT '{}', quando INTEGER NOT NULL)`)
    this.sql('CREATE TABLE IF NOT EXISTS fotos (id INTEGER PRIMARY KEY AUTOINCREMENT, dados BLOB NOT NULL)')
    this.sql('CREATE TABLE IF NOT EXISTS guardado (chave TEXT PRIMARY KEY, valor TEXT NOT NULL)')
    this.sql('CREATE TABLE IF NOT EXISTS sessoes (resumo TEXT PRIMARY KEY, ate INTEGER NOT NULL)')
    this.sql('CREATE TABLE IF NOT EXISTS erros (ip TEXT NOT NULL, quando INTEGER NOT NULL)')
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('oi', 'oi'))
  }

  ler(chave, padrao) {
    return this.sql('SELECT valor FROM guardado WHERE chave = ?', chave)[0]?.valor ?? padrao
  }

  gravar(chave, valor) {
    this.sql('INSERT INTO guardado VALUES (?, ?) ON CONFLICT (chave) DO UPDATE SET valor = excluded.valor', chave, String(valor))
  }

  // ---------- conversa ----------
  anotar({ quem, texto, tipo, para = null, extra = '{}' }) {
    const [linha] = this.sql(
      'INSERT INTO mensagens (quem, texto, tipo, para, extra, quando) VALUES (?, ?, ?, ?, ?, ?) RETURNING *',
      quem, texto, tipo, para, extra, Date.now(),
    )
    const mensagem = { ...linha, extra: JSON.parse(linha.extra) }
    this.avisar({ mensagem })
    return mensagem
  }

  historico(depois) {
    const linhas = this.sql('SELECT * FROM (SELECT * FROM mensagens WHERE id > ? ORDER BY id DESC LIMIT 300) ORDER BY id', depois)
    return { mensagens: linhas.map((m) => ({ ...m, extra: JSON.parse(m.extra) })), situacao: this.situacao() }
  }

  async ordem(texto) {
    const mensagem = this.anotar({ quem: 'dono', texto, tipo: 'ordem' })
    await this.acordar()
    return mensagem
  }

  ordens() {
    return this.sql("SELECT id, texto FROM mensagens WHERE quem = 'dono' AND id > ? ORDER BY id", Number(this.ler('ordem_lida', 0)))
  }

  ordensLidas(ate) {
    this.gravar('ordem_lida', Math.max(ate, Number(this.ler('ordem_lida', 0))))
  }

  // ---------- quem está trabalhando ----------
  situacao() {
    const s = JSON.parse(this.ler('situacao', '{"quem":null}'))
    return s.quem && Date.now() - s.quando < SEM_SINAL ? s : { quem: null }
  }

  mudarSituacao(quem, fazendo) {
    const situacao = { quem, fazendo, quando: Date.now() }
    this.gravar('situacao', JSON.stringify(situacao))
    if (!quem) this.gravar('acordada_em', 0)
    this.avisar({ situacao })
  }

  async acordar() {
    if (!this.env.GITHUB_REPO || !this.env.GITHUB_TOKEN) return
    if (this.situacao().quem || Date.now() - Number(this.ler('acordada_em', 0)) < ACORDANDO) return
    this.gravar('acordada_em', Date.now())
    const r = await fetch(`https://api.github.com/repos/${this.env.GITHUB_REPO}/actions/workflows/equipe.yml/dispatches`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.env.GITHUB_TOKEN}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'equipe-autonoma',
      },
      body: JSON.stringify({ ref: 'main' }),
    }).catch(() => null)
    if (r?.ok) return this.avisar({ situacao: { quem: 'marta', fazendo: 'acordando a equipe. Leva cerca de um minuto' } })
    this.gravar('acordada_em', 0)
    this.anotar({ quem: 'marta', texto: `O GitHub não ligou a equipe (erro ${r?.status ?? 'de conexão'}). Confira o GITHUB_TOKEN e mande a ordem de novo.`, tipo: 'ajuda', para: 'dono' })
  }

  // ---------- fotos ----------
  guardarFoto(dados) {
    const [{ id }] = this.sql('INSERT INTO fotos (dados) VALUES (?) RETURNING id', dados)
    this.sql('DELETE FROM fotos WHERE id <= ?', id - FOTOS_GUARDADAS)
    return id
  }

  verFoto(id) {
    return this.sql('SELECT dados FROM fotos WHERE id = ?', id)[0]?.dados ?? null
  }

  // ---------- entrada ----------
  conta() {
    return JSON.parse(this.ler('conta', 'null'))
  }

  cadastrar(conta) {
    if (this.conta()) return false
    this.gravar('conta', JSON.stringify(conta))
    return true
  }

  trocarSenha(sal, segredo) {
    this.gravar('conta', JSON.stringify({ ...this.conta(), sal, segredo }))
    this.sql('DELETE FROM sessoes')
    for (const ws of this.ctx.getWebSockets()) ws.close(1008, 'A senha mudou')
  }

  abrirSessao(resumo, ate) {
    this.sql('DELETE FROM sessoes WHERE ate < ?', Date.now())
    this.sql('INSERT INTO sessoes VALUES (?, ?)', resumo, ate)
  }

  sessaoVale(resumo) {
    return this.sql('SELECT 1 FROM sessoes WHERE resumo = ? AND ate > ?', resumo, Date.now()).length > 0
  }

  sair(resumo) {
    this.sql('DELETE FROM sessoes WHERE resumo = ?', resumo)
  }

  podeTentar(ip) {
    this.sql('DELETE FROM erros WHERE quando < ?', Date.now() - 15 * 60_000)
    const [{ dele, todos }] = this.sql('SELECT COUNT(*) AS todos, COALESCE(SUM(ip = ?), 0) AS dele FROM erros', ip)
    return dele < ERROS_POR_IP && todos < ERROS_NO_TOTAL
  }

  errou(ip) {
    this.sql('INSERT INTO erros VALUES (?, ?)', ip, Date.now())
    const [{ dele }] = this.sql('SELECT COUNT(*) AS dele FROM erros WHERE ip = ?', ip)
    if (dele !== ERROS_POR_IP) return
    console.warn('Entrada bloqueada por excesso de erros')
    this.anotar({ quem: 'iris', texto: `Alguém errou a senha ou o código ${ERROS_POR_IP} vezes. Bloqueei a origem por 15 minutos. Se não foi você, troque a senha em "Esqueci a senha".`, tipo: 'ajuda', para: 'dono' })
  }

  // ---------- ao vivo ----------
  fetch(request) {
    if (request.headers.get('Upgrade') !== 'websocket') return json({ erro: 'Esperava WebSocket.' }, 426)
    const [cliente, servidor] = Object.values(new WebSocketPair())
    this.ctx.acceptWebSocket(servidor)
    return new Response(null, { status: 101, webSocket: cliente })
  }

  webSocketMessage() {}

  webSocketClose(ws) {
    try { ws.close() } catch {}
  }

  avisar(novidade) {
    const texto = JSON.stringify(novidade)
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.send(texto) } catch {}
    }
  }
}
