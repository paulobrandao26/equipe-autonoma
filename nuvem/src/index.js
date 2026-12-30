// O grupo na nuvem: guarda as mensagens, mostra tudo ao vivo e acorda a equipe quando o dono fala.
import { DurableObject } from 'cloudflare:workers'
import { conferirNome, nomear, pessoa, PESSOAS, rostos } from '../public/pessoas.js'
import { rotasDaLoja, umDia } from './loja/loja.js'

export { Loja } from './loja/loja.js'

const AGENTES = Object.keys(PESSOAS)
// Dois grupos usam o mesmo aplicativo. Cada um tem quem fala com o dono, o seu programa e o nome das conversas novas.
const GRUPOS = {
  dev: { lider: 'marta', programa: 'equipe.yml', nova: 'Novo projeto' },
  loja: { lider: 'clara', programa: 'loja.yml', nova: 'Nova conversa' },
}
const TIPOS = ['fala', 'plano', 'codigo', 'aprovado', 'devolvido', 'entrega', 'ajuda']
const DIAS_LOGADO = 30
const SEM_SINAL = 12 * 60_000 // a equipe avisa a cada passo; mais que isso sem aviso, ela caiu
const ACORDANDO = 3 * 60_000
const ERROS_POR_IP = 8 // por 15 minutos
const ERROS_NO_TOTAL = 60
const FOTOS_GUARDADAS = 120
const PASSOS_GUARDADOS = 60 // por conversa, na tela Fluxo
const CONVERSAS_MAXIMO = 200
const RETOMADAS_POR_DIA = 6 // quantas vezes a equipe tenta de novo sozinha quando a cota da IA volta

// Dizer os nomes antes ajuda o Whisper a escrevê-los certo.
const VOCABULARIO = 'Mensagem do dono para a equipe de aplicativos: Marta, Bento, Lia, Téo, Íris e Raul; e para a loja: Clara, Davi e Nina. Estoque, fornecedor, publicar, não publicar, aplicativo, app, tela, botão, lista, login, API.'

const json = (dados, status = 200, headers = {}) => Response.json(dados, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers } })
const hora = (quando) => new Date(quando).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }).replace(':', 'h')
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

    // Cada projeto tem a sua conversa. Tudo abaixo vale só para a conversa pedida.
    if (rota === 'GET /api/conversas') return json(await grupo.conversas())
    if (rota === 'POST /api/conversas') {
      if (quem !== 'dono') return json({ erro: 'Só o dono.' }, 403)
      const id = await grupo.novaConversa(url.searchParams.get('grupo') === 'loja' ? 'loja' : 'dev')
      return id ? json({ id }, 201) : json({ erro: 'Já há conversas demais.' }, 409)
    }
    const conversa = Number(url.searchParams.get('conversa') ?? 1)
    if (url.pathname !== '/ws' && !(await grupo.temConversa(conversa))) return json({ erro: 'Esta conversa não existe.' }, 404)

    if (url.pathname === '/api/loja' || url.pathname.startsWith('/api/loja/')) {
      return rotasDaLoja({ rota, url, request, quem, conversa, grupo, loja: env.LOJA.get(env.LOJA.idFromName('loja')) })
    }

    if (rota === 'GET /ws') return quem === 'dono' ? grupo.fetch(request) : json({ erro: 'Só o dono.' }, 403)
    if (rota === 'GET /api/mensagens') return json(await grupo.historico(conversa, Number(url.searchParams.get('depois')) || 0))
    if (rota === 'POST /api/mensagens') {
      const m = await request.json().catch(() => null)
      const texto = typeof m?.texto === 'string' ? m.texto.trim().slice(0, 2000) : ''
      if (!texto) return json({ erro: 'Escreva uma mensagem.' }, 400)
      if (quem === 'dono') return json(await grupo.ordem(conversa, texto), 201)
      if (!AGENTES.includes(m.quem) || !TIPOS.includes(m.tipo)) return json({ erro: 'Mensagem inválida.' }, 400)
      const extra = JSON.stringify(m.extra ?? {})
      if (extra.length > 20_000) return json({ erro: 'Grande demais.' }, 413)
      return json(await grupo.anotar({ conversa, quem: m.quem, texto, tipo: m.tipo, para: m.para ?? null, extra }), 201)
    }
    if (rota === 'GET /api/fluxo') return json(await grupo.fluxo(conversa))
    if (rota === 'GET /api/pessoas') return json(await grupo.pessoas())
    const [, alguem] = url.pathname.match(/^\/api\/pessoas\/([a-z]+)$/) ?? []
    if (alguem && ['PUT', 'DELETE'].includes(request.method)) {
      if (quem !== 'dono') return json({ erro: 'Só o dono.' }, 403)
      if (alguem !== 'dono' && !AGENTES.includes(alguem)) return json({ erro: 'Não encontrado.' }, 404)
      const erro = await grupo.mudarPessoa(alguem, request.method === 'PUT' ? ((await request.json().catch(() => null)) ?? {}) : null)
      return erro ? json({ erro }, 400) : json(await grupo.pessoas())
    }
    if (rota === 'GET /api/projetos') return json(JSON.parse(await grupo.ler('projetos', '[]')))
    if (rota === 'POST /api/audio') {
      // O áudio chega em base64, só passa por aqui e não fica guardado.
      if (Number(request.headers.get('Content-Length')) > 3_000_000) return json({ erro: 'Áudio longo demais. Fale até 1 minuto.' }, 413)
      const audio = await request.text()
      if (!/^[A-Za-z0-9+/]{100}/.test(audio) || audio.length > 3_000_000) return json({ erro: 'Áudio inválido.' }, 400)
      try {
        const r = await env.AI.run('@cf/openai/whisper-large-v3-turbo', {
          audio, language: 'pt', task: 'transcribe', vad_filter: true, condition_on_previous_text: false, initial_prompt: nomear((await grupo.pessoas()).perfis, VOCABULARIO),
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
      const projeto = JSON.parse(await grupo.ler(`projeto:${conversa}`, '{}'))
      const texto = Object.hasOwn(projeto.arquivos ?? {}, arquivo) ? projeto.arquivos[arquivo] : null
      return texto === null ? json({ erro: 'Este arquivo ainda não existe.' }, 404) : json({ texto })
    }

    if (quem === 'motor') {
      if (rota === 'PUT /api/situacao') {
        const { quem: agente, fazendo } = await request.json()
        if (agente !== null && !AGENTES.includes(agente)) return json({ erro: 'Agente desconhecido.' }, 400)
        await grupo.mudarSituacao(conversa, agente, String(fazendo ?? '').slice(0, 120))
        return json({ ok: true })
      }
      if (rota === 'PUT /api/fluxo') {
        const texto = await request.text()
        if (texto.length > 40_000) return json({ erro: 'Grande demais.' }, 413)
        const p = JSON.parse(texto)
        if (!Number.isSafeInteger(p.passo) || !AGENTES.includes(p.quem) || !Array.isArray(p.tarefas)) return json({ erro: 'Passo inválido.' }, 400)
        await grupo.anotarPasso(conversa, p)
        return json({ ok: true })
      }
      if (rota === 'POST /api/fotos') {
        const dados = await request.arrayBuffer()
        if (dados.byteLength > 1_500_000) return json({ erro: 'Foto grande demais.' }, 413)
        return json({ id: await grupo.guardarFoto(dados) }, 201)
      }
      if (rota === 'GET /api/ordens') return json(await grupo.ordens(conversa))
      if (rota === 'PUT /api/ordens') {
        await grupo.ordensLidas(conversa, Number((await request.json()).ate) || 0)
        return json({ ok: true })
      }
      if (rota === 'PUT /api/cota') {
        const { volta, ordem } = await request.json()
        if (!Number.isFinite(volta) || volta > Date.now() + 2 * 86_400_000) return json({ erro: 'Hora inválida.' }, 400)
        await grupo.esperarCota(conversa, volta, ordem)
        return json({ ok: true })
      }
      if (rota === 'GET /api/projeto') return json(JSON.parse(await grupo.ler(`projeto:${conversa}`, '{}')))
      if (rota === 'PUT /api/projetos') {
        await grupo.juntarProjetos(await request.json())
        return json({ ok: true })
      }
      if (rota === 'PUT /api/projeto') {
        const texto = await request.text()
        if (texto.length > 500_000) return json({ erro: 'Projeto grande demais.' }, 413)
        JSON.parse(texto)
        await grupo.guardarProjeto(conversa, texto)
        return json({ ok: true })
      }
    }
    return json({ erro: 'Não encontrado.' }, 404)
  },

  // Todo dia às 8h, a loja anda um dia sozinha.
  async scheduled(_, env) {
    const loja = env.LOJA.get(env.LOJA.idFromName('loja'))
    if (await loja.rotina()) await umDia(env.GRUPO.get(env.GRUPO.idFromName('grupo')), loja)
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
    this.sql('CREATE TABLE IF NOT EXISTS conversas (id INTEGER PRIMARY KEY AUTOINCREMENT, nome TEXT NOT NULL, criada_em INTEGER NOT NULL)')
    this.sql('CREATE TABLE IF NOT EXISTS fluxo (conversa INTEGER NOT NULL, passo INTEGER NOT NULL, dados TEXT NOT NULL, PRIMARY KEY (conversa, passo))')
    this.separarPorConversa()
    if (!this.sql("SELECT 1 FROM pragma_table_info('conversas') WHERE name = 'grupo'").length) this.sql("ALTER TABLE conversas ADD COLUMN grupo TEXT NOT NULL DEFAULT 'dev'")
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('oi', 'oi'))
  }

  // Antes havia uma conversa só. Ela vira a conversa 1, com tudo o que já tinha.
  separarPorConversa() {
    if (this.sql("SELECT 1 FROM pragma_table_info('mensagens') WHERE name = 'conversa'").length) return
    this.ctx.storage.transactionSync(() => {
      this.sql('ALTER TABLE mensagens ADD COLUMN conversa INTEGER NOT NULL DEFAULT 1')
      this.sql('CREATE INDEX mensagens_da_conversa ON mensagens (conversa, id)')
      const nome = JSON.parse(this.ler('projeto', '{}')).plano?.nome ?? 'Novo projeto'
      this.sql('INSERT INTO conversas (id, nome, criada_em) VALUES (1, ?, ?)', nome, Date.now())
      for (const chave of ['projeto', 'situacao', 'ordem_lida', 'acordada_em']) {
        this.sql('UPDATE guardado SET chave = ? WHERE chave = ?', `${chave}:1`, chave)
      }
    })
  }

  // ---------- conversas ----------
  temConversa(id) {
    return this.sql('SELECT 1 FROM conversas WHERE id = ?', id).length > 0
  }

  grupoDa(conversa) {
    return this.sql('SELECT grupo FROM conversas WHERE id = ?', conversa)[0]?.grupo ?? 'dev'
  }

  novaConversa(grupo) {
    // Uma conversa que ainda está vazia serve: não acumula "Novo projeto" na lista.
    const [vazia] = this.sql('SELECT id FROM conversas WHERE grupo = ? AND id <> ? AND id NOT IN (SELECT conversa FROM mensagens) LIMIT 1', grupo, Number(this.ler('rotina', 0)))
    if (vazia) return vazia.id
    if (this.sql('SELECT COUNT(*) AS n FROM conversas')[0].n >= CONVERSAS_MAXIMO) return null
    const [{ id }] = this.sql('INSERT INTO conversas (nome, criada_em, grupo) VALUES (?, ?, ?) RETURNING id', GRUPOS[grupo].nova, Date.now(), grupo)
    return id
  }

  // A conversa em que a loja conta o que aconteceu no dia. Nasce na primeira vez que é usada.
  rotina() {
    const id = Number(this.ler('rotina', 0))
    if (id) return id
    const [nova] = this.sql("INSERT INTO conversas (nome, criada_em, grupo) VALUES ('Rotina da loja', ?, 'loja') RETURNING id", Date.now())
    this.gravar('rotina', nova.id)
    return nova.id
  }

  conversas() {
    this.rotina()
    return this.sql('SELECT * FROM conversas').map((c) => this.resumir(c)).sort((a, b) => b.quando - a.quando)
  }

  resumir(c) {
    const [ultima] = this.sql('SELECT id, quem, texto, tipo, para, extra, quando FROM mensagens WHERE conversa = ? ORDER BY id DESC LIMIT 1', c.id)
    const projeto = JSON.parse(this.ler(`projeto:${c.id}`, '{}'))
    const agora = this.situacao(c.id)
    const pergunta = ultima?.quem !== 'dono' && ultima?.para === 'dono' && (ultima.tipo === 'ajuda' || JSON.parse(ultima.extra).opcoes?.length || JSON.parse(ultima.extra).pendentes)
    let estado = 'parado'
    if (!ultima) estado = 'novo'
    else if (agora.quem) estado = 'trabalhando'
    else if (this.acordando(c.id)) estado = 'acordando'
    else if (this.cotaVolta() && this.ordens(c.id).length) estado = 'na_fila'
    else if (pergunta) estado = 'esperando'
    else if (projeto.fim === 'entregue') estado = projeto.endereco ? 'no_ar' : 'pronto'
    return {
      id: c.id, grupo: c.grupo, nome: c.nome, estado, volta: this.cotaVolta(), quem: agora.quem, fazendo: agora.fazendo ?? '', apelido: projeto.plano?.apelido ?? '',
      ultima: ultima ? { id: ultima.id, quem: ultima.quem, texto: ultima.texto.slice(0, 120) } : null, quando: ultima?.quando ?? c.criada_em,
    }
  }

  guardarProjeto(conversa, texto) {
    this.gravar(`projeto:${conversa}`, texto)
    const nome = JSON.parse(texto).plano?.nome
    if (!nome) return
    this.sql('UPDATE conversas SET nome = ? WHERE id = ? AND nome <> ?', nome.slice(0, 60), conversa, nome.slice(0, 60))
    this.avisarConversa(conversa)
  }

  // Duas equipes podem terminar juntas: cada uma acrescenta o que sabe, sem apagar o que a outra mandou.
  juntarProjetos(novos) {
    const todos = new Map(JSON.parse(this.ler('projetos', '[]')).map((p) => [p.codigo || p.nome, p]))
    for (const p of novos) {
      const velho = todos.get(p.codigo || p.nome)
      todos.set(p.codigo || p.nome, { ...p, endereco: p.endereco || velho?.endereco || '' })
    }
    this.gravar('projetos', JSON.stringify([...todos.values()].sort((a, b) => String(b.criado_em).localeCompare(String(a.criado_em)))))
  }

  ler(chave, padrao) {
    return this.sql('SELECT valor FROM guardado WHERE chave = ?', chave)[0]?.valor ?? padrao
  }

  gravar(chave, valor) {
    this.sql('INSERT INTO guardado VALUES (?, ?) ON CONFLICT (chave) DO UPDATE SET valor = excluded.valor', chave, String(valor))
  }

  // ---------- pessoas ----------
  // O nome e o rosto que o dono escolheu para cada um. Tudo o mais usa o identificador, que não muda.
  pessoas() {
    const perfis = JSON.parse(this.ler('perfis', '{}'))
    return { perfis, dono: perfis.dono?.nome ?? this.conta()?.nome.split(' ')[0] ?? 'Dono' }
  }

  // Sem dados, volta ao original. Devolve o erro, se houver.
  mudarPessoa(quem, dados) {
    const { perfis, dono } = this.pessoas()
    if (dados) {
      const nome = texto(dados.nome, 40).replace(/\s+/g, ' ').normalize('NFC')
      const agora = quem === 'dono' ? dono : pessoa(perfis, quem).nome
      const erro = nome === agora ? '' : conferirNome(perfis, dono, quem, nome)
      if (erro) return erro
      if (!rostos(quem).some((r) => r.id === dados.rosto)) return 'Escolha um bonequinho da lista.'
      perfis[quem] = { nome, rosto: dados.rosto, ...(quem !== 'dono' && { trato: dados.trato === 'o' ? 'o' : 'a' }) }
    } else {
      delete perfis[quem]
      const volta = quem === 'dono' ? this.conta().nome.split(' ')[0] : PESSOAS[quem].nome
      // O nome original pode ter sido dado a outra pessoa nesse meio tempo.
      if (/^Já existe/.test(conferirNome(perfis, dono, quem, volta))) return `O nome ${volta} está com outra pessoa do grupo. Troque o dela primeiro.`
    }
    this.gravar('perfis', JSON.stringify(perfis))
    this.avisar({ pessoas: this.pessoas() })
  }

  // ---------- conversa ----------
  anotar({ conversa, quem, texto, tipo, para = null, extra = '{}' }) {
    const [linha] = this.sql(
      'INSERT INTO mensagens (conversa, quem, texto, tipo, para, extra, quando) VALUES (?, ?, ?, ?, ?, ?, ?) RETURNING *',
      conversa, quem, texto, tipo, para, extra, Date.now(),
    )
    const mensagem = { ...linha, extra: JSON.parse(linha.extra) }
    this.avisar({ mensagem })
    this.avisarConversa(conversa)
    return mensagem
  }

  historico(conversa, depois) {
    const linhas = this.sql('SELECT * FROM (SELECT * FROM mensagens WHERE conversa = ? AND id > ? ORDER BY id DESC LIMIT 300) ORDER BY id', conversa, depois)
    return { mensagens: linhas.map((m) => ({ ...m, extra: JSON.parse(m.extra) })), situacao: this.situacao(conversa) }
  }

  // O que a loja conta para a equipe. Só o que pede decisão vira ordem e acorda alguém.
  async evento(texto, acorda) {
    const conversa = this.rotina()
    this.anotar({ conversa, quem: 'loja', texto, tipo: acorda ? 'ordem' : 'evento' })
    if (acorda) await this.acordar(conversa)
    return this.cotaVolta()
  }

  // O dono tocou em aprovar ou recusar. A resposta é direta, sem gastar IA.
  resposta(conversa, escolha, texto, pendentes) {
    this.anotar({ conversa, quem: 'dono', texto: escolha, tipo: 'escolha' })
    this.anotar({ conversa, quem: 'clara', texto, tipo: 'fala', para: 'dono', extra: JSON.stringify({ pendentes }) })
  }

  async ordem(conversa, texto) {
    if (this.grupoDa(conversa) === 'loja') this.sql("UPDATE conversas SET nome = ? WHERE id = ? AND nome = 'Nova conversa'", texto.slice(0, 48), conversa)
    const mensagem = this.anotar({ conversa, quem: 'dono', texto, tipo: 'ordem' })
    await this.acordar(conversa)
    const volta = this.cotaVolta()
    if (volta) this.anotar({ conversa, quem: GRUPOS[this.grupoDa(conversa)].lider, texto: `Recebi, e já está na fila. A cota grátis da IA volta por volta das ${hora(volta)}, e aí seguimos sozinhos.`, tipo: 'fala', para: 'dono' })
    return mensagem
  }

  ordens(conversa) {
    return this.sql("SELECT id, texto, quem FROM mensagens WHERE conversa = ? AND tipo = 'ordem' AND id > ? ORDER BY id", conversa, Number(this.ler(`ordem_lida:${conversa}`, 0)))
  }

  ordensLidas(conversa, ate) {
    this.gravar(`ordem_lida:${conversa}`, Math.max(ate, Number(this.ler(`ordem_lida:${conversa}`, 0))))
  }

  // ---------- cota da IA ----------
  // Quando a cota grátis acaba, acordar a equipe só gastaria minutos do GitHub para ela parar de novo.
  cotaVolta() {
    const volta = Number(this.ler('cota_volta', 0))
    return volta > Date.now() ? volta : 0
  }

  async esperarCota(conversa, volta, ordem) {
    this.gravar('cota_volta', volta)
    if (ordem !== null && Number.isFinite(ordem)) this.gravar(`ordem_lida:${conversa}`, Math.min(ordem, Number(this.ler(`ordem_lida:${conversa}`, 0))))
    await this.ctx.storage.setAlarm(volta + 1000)
  }

  // A cota voltou: quem tem ordem na fila volta ao trabalho sozinho.
  async alarm() {
    const hoje = new Date().toISOString().slice(0, 10)
    const { dia, vezes } = JSON.parse(this.ler('retomadas', '{}'))
    const ja = dia === hoje ? vezes : 0
    if (ja >= RETOMADAS_POR_DIA) return
    const fila = this.sql('SELECT id FROM conversas').filter((c) => this.ordens(c.id).length)
    if (!fila.length) return
    this.gravar('retomadas', JSON.stringify({ dia: hoje, vezes: ja + 1 }))
    for (const c of fila) await this.acordar(c.id)
  }

  // ---------- fluxo ----------
  // Cada passagem de uma pessoa pelo trabalho, com as tarefas dela. Um pedido novo começa do zero.
  fluxo(conversa) {
    return this.sql('SELECT dados FROM fluxo WHERE conversa = ? ORDER BY passo', conversa).map((l) => JSON.parse(l.dados))
  }

  anotarPasso(conversa, p) {
    if (p.inicio) this.sql('DELETE FROM fluxo WHERE conversa = ? AND passo < ?', conversa, p.passo)
    this.sql('INSERT INTO fluxo VALUES (?, ?, ?) ON CONFLICT (conversa, passo) DO UPDATE SET dados = excluded.dados', conversa, p.passo, JSON.stringify(p))
    this.sql('DELETE FROM fluxo WHERE conversa = ? AND passo NOT IN (SELECT passo FROM fluxo WHERE conversa = ? ORDER BY passo DESC LIMIT ?)', conversa, conversa, PASSOS_GUARDADOS)
    this.avisar({ fluxo: { conversa, ...p } })
  }

  // ---------- quem está trabalhando ----------
  situacao(conversa) {
    const s = JSON.parse(this.ler(`situacao:${conversa}`, '{"quem":null}'))
    return s.quem && Date.now() - s.quando < SEM_SINAL ? s : { quem: null }
  }

  acordando(conversa) {
    return Date.now() - Number(this.ler(`acordada_em:${conversa}`, 0)) < ACORDANDO
  }

  mudarSituacao(conversa, quem, fazendo) {
    const situacao = { quem, fazendo, quando: Date.now() }
    this.gravar(`situacao:${conversa}`, JSON.stringify(situacao))
    if (!quem) this.gravar(`acordada_em:${conversa}`, 0)
    this.avisar({ situacao: { ...situacao, conversa } })
    this.avisarConversa(conversa)
  }

  // Liga um programa no GitHub. Devolve o erro, se houver.
  async ligar(programa, inputs) {
    const r = await fetch(`https://api.github.com/repos/${this.env.GITHUB_REPO}/actions/workflows/${programa}/dispatches`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.env.GITHUB_TOKEN}`,
        Accept: 'application/vnd.github+json',
        'User-Agent': 'equipe-autonoma',
      },
      body: JSON.stringify({ ref: 'main', inputs }),
    }).catch(() => null)
    return r?.ok ? null : r?.status ?? 'de conexão'
  }

  async acordar(conversa) {
    if (!this.env.GITHUB_REPO || !this.env.GITHUB_TOKEN) return
    if (this.situacao(conversa).quem || this.acordando(conversa)) return
    if (this.cotaVolta()) return this.avisarConversa(conversa)
    this.gravar(`acordada_em:${conversa}`, Date.now())
    const { lider, programa } = GRUPOS[this.grupoDa(conversa)]
    const erro = await this.ligar(programa, { conversa: String(conversa) })
    if (!erro) {
      this.avisar({ situacao: { conversa, quem: lider, fazendo: 'acordando a equipe. Leva cerca de um minuto' } })
      return this.avisarConversa(conversa)
    }
    this.gravar(`acordada_em:${conversa}`, 0)
    this.anotar({ conversa, quem: lider, texto: `O GitHub não ligou a equipe (erro ${erro}). Confira o GITHUB_TOKEN e mande a ordem de novo.`, tipo: 'ajuda', para: 'dono' })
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
    this.anotar({ conversa: this.conversas().find((c) => c.grupo === 'dev').id, quem: 'iris', texto: `Alguém errou a senha ou o código ${ERROS_POR_IP} vezes. Bloqueei a origem por 15 minutos. Se não foi você, troque a senha em "Esqueci a senha".`, tipo: 'ajuda', para: 'dono' })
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

  avisarConversa(id) {
    const [c] = this.sql('SELECT * FROM conversas WHERE id = ?', id)
    if (c && this.ctx.getWebSockets().length) this.avisar({ conversa: this.resumir(c) })
  }

  avisar(novidade) {
    const texto = JSON.stringify(novidade)
    for (const ws of this.ctx.getWebSockets()) {
      try { ws.send(texto) } catch {}
    }
  }
}
