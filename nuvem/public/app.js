import { abrirFluxo, buscarFluxo, ligarFluxo, receberPasso, situarFluxo, trocarFluxo } from './fluxo.js'
import { buscarLoja, cartaoProposta, desenharFaixa, ligarLoja, temLoja } from './loja.js'
import { conferirNome, corDe, topoDe, desenhoDe, nomear, pessoa, PESSOAS, rostos } from './pessoas.js'

const GRUPOS = {
  dev: {
    equipe: ['marta', 'olivia', 'hugo', 'nara', 'igor', 'bento', 'lia', 'elisa', 'teo', 'iris', 'caio', 'raul', 'otto'], nova: 'Novo projeto', convite: 'Diga o que você quer que a equipe construa. A Marta divide o trabalho.',
    exemplos: ['Quero uma lista de tarefas do dia', 'Quero um app para anotar meus gastos do mês'],
  },
  loja: {
    equipe: ['clara', 'davi', 'nina'], nova: 'Nova conversa', convite: 'Pergunte sobre o estoque ou peça uma compra. A Clara responde.',
    exemplos: ['Como está o estoque hoje?', 'Veja o que precisamos comprar'],
  },
}
const VOLTA = 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3'
const CERTO = 'm5 12.500 4.500 4.500L19 7.500'

export const FUSO = 'America/Sao_Paulo' // há navegadores que dizem estar em outro fuso
export const $ = (id) => document.getElementById(id)
const mensagens = new Map()
const enviando = new Set() // o que o dono escreveu e o grupo ainda não confirmou
let grupo = localStorage.getItem('grupo') === 'loja' ? 'loja' : 'dev'
let noFluxo = true // no grupo de desenvolvimento: o fluxo da equipe ou a conversa
let vista = 'vitrine' // no grupo da loja: vitrine, painel ou equipe
let filtro = null
let atual = 0 // a conversa aberta
let conversas = new Map()
let situacao = { quem: null }
let ws
let espera = 1000

export function criar(tag, dados = {}, ...filhos) {
  const el = Object.assign(document.createElement(tag), dados)
  el.append(...filhos.filter(Boolean))
  return el
}

export function desenho(caminho) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS(svg.namespaceURI, 'path')
  path.setAttribute('d', caminho)
  svg.append(path)
  return svg
}

// Quem é quem: o nome e o bonequinho que o dono escolheu para cada um.
let perfis = {}
export const retrato = (quem) => criar('img', { src: desenhoDe(quem, pessoa(perfis, quem).rosto), alt: '', width: 46, height: 46 })
export const nome = (quem) => (quem === 'dono' ? dono : quem === 'loja' ? 'Loja' : PESSOAS[quem] ? pessoa(perfis, quem).nome : quem)
export const comNomes = (texto) => nomear(perfis, texto)
const maiuscula = (texto) => texto[0].toUpperCase() + texto.slice(1)
// O rosto nas mensagens é um botão: tocar nele abre a ficha da pessoa.
const rostoTocavel = (quem) => criar('button', { className: 'rosto', ariaLabel: `Mudar o nome ou o bonequinho de ${nome(quem)}`, onclick: () => abrirFicha(quem) }, retrato(quem))

export async function pedir(caminho, opcoes) {
  const r = await fetch(caminho, opcoes).catch(() => { throw new Error('Sem internet agora. Confira a conexão e tente de novo.') })
  const dados = await r.json().catch(() => ({}))
  if (r.status === 401 && $('entrada').hidden) mostrarEntrada()
  if (!r.ok) throw new Error(dados.erro ?? 'O servidor não respondeu direito. Tente de novo em um minuto.')
  return dados
}
// Quase tudo é da conversa aberta; o número dela vai no endereço.
const daqui = (caminho) => `${caminho}${caminho.includes('?') ? '&' : '?'}conversa=${atual}`
export const pedirDaqui = (caminho) => pedir(daqui(caminho))
export const enviar = (caminho, corpo) =>
  pedir(caminho, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) })

let apagarAviso
export function avisar(texto, botao, acao) {
  const el = $('aviso')
  clearTimeout(apagarAviso)
  el.hidePopover()
  el.replaceChildren(criar('p', { textContent: texto }), ...(botao ? [criar('button', { textContent: botao, onclick: () => { el.hidePopover(); acao() } })] : []))
  el.showPopover() // fica por cima até das janelas abertas
  apagarAviso = setTimeout(() => el.hidePopover(), botao ? 9000 : 5000)
}

export function confirmar(titulo, texto, sim, nao, acao, perigo = false) {
  $('titulo-confirmar').textContent = titulo
  $('texto-confirmar').textContent = texto
  $('confirmar-sim').textContent = sim
  $('confirmar-sim').classList.toggle('perigo', perigo)
  $('confirmar-nao').textContent = nao
  $('confirmar-sim').onclick = (e) => { $('confirmar').close(); acao(e) }
  $('confirmar').showModal()
}
$('confirmar-nao').addEventListener('click', () => $('confirmar').close())
// Tocar fora da janela também fecha.
for (const janela of document.querySelectorAll('dialog')) {
  janela.addEventListener('click', (e) => {
    const c = janela.getBoundingClientRect()
    if (e.target === janela && (e.clientY < c.top || e.clientY > c.bottom || e.clientX < c.left || e.clientX > c.right)) janela.close()
  })
}

// ---------- entrada ----------
const TEXTOS = {
  entrar: ['Entre para falar com a equipe', 'Entrar', 'Esqueci a senha', 'Senha'],
  cadastrar: ['Crie o seu acesso', 'Criar e entrar', '', 'Crie uma senha com 10 letras ou mais'],
  recuperar: ['Crie uma senha nova', 'Trocar a senha e entrar', 'Voltar', 'Senha nova, com 10 letras ou mais'],
}
let modo = 'entrar'
let acesso = {}
let dono = ''

function mudarModo(novo) {
  modo = novo
  const [titulo, acao, trocar, senha] = TEXTOS[modo]
  $('titulo-entrada').textContent = titulo
  $('acao').textContent = acao
  $('trocar').textContent = trocar
  $('trocar').hidden = !trocar
  $('nome-senha').textContent = senha
  $('erro-entrada').textContent = ''
  const pedeCodigo = modo === 'recuperar' || (modo === 'cadastrar' && !acesso.semCodigo)
  $('explica').hidden = !pedeCodigo
  $('explica').textContent = modo === 'recuperar'
    ? 'O código do dono é o que apareceu quando você pôs a equipe na nuvem. Os outros aparelhos vão sair da conta.'
    : 'O código do dono é pedido só desta vez. Ele prova que o grupo é seu.'
  for (const campo of $('entrada').querySelectorAll('[data-em]')) {
    const usa = campo.dataset.em === 'codigo' ? pedeCodigo : campo.dataset.em.split(' ').includes(modo)
    campo.hidden = !usa
    Object.assign(campo.querySelector('input'), { disabled: !usa, required: usa })
  }
  const campoSenha = $('entrada').elements.senha
  campoSenha.minLength = modo === 'entrar' ? 0 : 10
  campoSenha.autocomplete = modo === 'entrar' ? 'current-password' : 'new-password'
}

async function mostrarEntrada() {
  $('abrindo').hidden = true
  $('grupo').hidden = true
  $('entrada').hidden = false
  mudarModo(acesso.temConta === false ? 'cadastrar' : 'entrar')
}

// A senha nunca sai do aparelho: vai só a chave feita a partir dela, demorada de calcular de propósito.
async function chaveDaSenha(senha, sal) {
  if (!crypto.subtle) throw new Error('Abra o grupo pelo endereço que começa com https.')
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(senha.normalize('NFKC')), 'PBKDF2', false, ['deriveBits'])
  const salt = Uint8Array.from(sal.match(/../g), (par) => parseInt(par, 16))
  return hex(new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 600_000 }, base, 256)))
}
const hex = (dados) => [...dados].map((b) => b.toString(16).padStart(2, '0')).join('')

$('entrada').addEventListener('submit', async (evento) => {
  evento.preventDefault()
  $('erro-entrada').textContent = ''
  $('acao').disabled = true
  $('acao').textContent = modo === 'entrar' ? 'Entrando' : 'Guardando'
  try {
    const { senha, ...dados } = Object.fromEntries(new FormData($('entrada')))
    if (modo === 'entrar') acesso = await pedir('/api/acesso') // o sal muda quando a senha é trocada
    if (modo !== 'entrar') {
      const fraca = [dados.usuario, dados.nome, dados.email?.split('@')[0]].some((p) => p?.length > 2 && senha.toLowerCase().includes(p.toLowerCase()))
      if (fraca || /^(.)\1+$|^0?123456789|senha|password|qwerty/i.test(senha)) throw new Error('Esta senha é fácil de adivinhar. Use uma frase só sua.')
      dados.sal = hex(crypto.getRandomValues(new Uint8Array(16)))
    }
    if (modo === 'entrar' && !acesso.sal) return mostrarEntrada()
    await enviar(`/api/${modo}`, { ...dados, chave: await chaveDaSenha(senha, dados.sal ?? acesso.sal) })
    $('entrada').reset()
    $('entrada').elements.senha.type = 'password'
    abrir()
  } catch (erro) {
    $('erro-entrada').textContent = erro.message
  } finally {
    $('acao').textContent = TEXTOS[modo][1]
    $('acao').disabled = false
  }
})
$('trocar').addEventListener('click', () => mudarModo(modo === 'entrar' ? 'recuperar' : 'entrar'))
$('mostrar-senha').addEventListener('change', (e) => { $('entrada').elements.senha.type = e.target.checked ? 'text' : 'password' })
$('sair').addEventListener('click', () => confirmar('Sair neste aparelho?', 'Para voltar, você vai precisar da senha. A equipe continua trabalhando.', 'Sair', 'Ficar', async () => {
  await enviar('/api/sair', {}).catch(() => {})
  location.reload()
}))

// ---------- mensagens ----------
function selo(m) {
  if (m.tipo === 'devolvido') {
    const vez = m.extra.vez > 1 ? `, ${m.extra.vez}ª vez` : ''
    const texto = m.para === m.quem ? `Vai refazer${vez}` : `Voltou para ${nome(m.para)}${vez}`
    return criar('p', { className: 'selo' }, desenho(VOLTA), texto)
  }
  if (m.tipo === 'aprovado') return criar('p', { className: 'selo' }, desenho(CERTO), 'Aprovado')
}

function endereco(texto) {
  try {
    const url = new URL(texto)
    return url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

// Perguntas com poucas respostas viram botões. Depois do toque, fica marcado o que o dono escolheu.
function opcoes(m) {
  if (!m.extra.opcoes?.length) return null
  const depois = [...mensagens.values()].filter((o) => o.id > m.id)
  const escolhida = [...depois.filter((o) => o.quem === 'dono'), ...enviando].find((o) => m.extra.opcoes.includes(o.texto))?.texto
  const passou = depois.some((o) => o.tipo === 'plano' || o.extra.opcoes?.length)
  if (escolhida) return criar('p', { className: 'escolhida' }, desenho(CERTO), `Você escolheu: ${escolhida}`)
  if (passou) return null
  return criar('div', { className: 'opcoes' }, ...m.extra.opcoes.map((o) => criar('button', { textContent: o, onclick: () => mandar(o) })))
}

// O que a equipe disse por último ao dono, para a tela Fluxo mostrar sem ele precisar voltar à conversa.
export function ultimaParaODono() {
  const m = [...mensagens.values()].at(-1)
  if (m?.para !== 'dono' || enviando.size) return null
  const link = m.tipo === 'entrega' && endereco(m.extra.endereco)
  return { id: m.id, quem: m.quem, texto: m.texto, opcoes: opcoes(m), link: link && criar('a', { className: 'abrir', href: link, target: '_blank', rel: 'noopener', textContent: 'Abrir o app' }) }
}

function anexos(m) {
  const { extra, tipo } = m
  const partes = []
  if (extra.plano?.criterios?.length) {
    partes.push(criar('details', {}, criar('summary', { textContent: `Ver o plano de ${extra.plano.nome}` }),
      criar('ul', {}, ...extra.plano.criterios.map((c) => criar('li', { textContent: c })))))
  }
  if (extra.correcoes?.length) {
    partes.push(criar('details', {}, criar('summary', { textContent: 'Ver o que corrigir' }),
      criar('ul', {}, ...extra.correcoes.map((c) => criar('li', { textContent: c })))))
  }
  if (extra.itens?.length) {
    const nomes = { falhou: 'Falhou', pendente: 'Pendente', passou: 'Passou', nao_se_aplica: 'Não se aplica' }
    const total = (s) => extra.itens.filter((i) => i.situacao === s).length
    const resumo = Object.keys(nomes).filter(total).map((s) => `${nomes[s]}: ${total(s)}`).join(', ')
    const ordem = Object.keys(nomes).flatMap((s) => extra.itens.filter((i) => i.situacao === s))
    partes.push(criar('p', { textContent: resumo }), criar('details', {}, criar('summary', { textContent: `Ver os ${extra.itens.length} itens` }),
      criar('ul', { className: 'itens' }, ...ordem.map((i) =>
        criar('li', { className: i.situacao }, criar('b', { textContent: `${nomes[i.situacao]}. ` }), `${i.numero}. ${i.item} ${i.prova}`)))))
  }
  if (extra.arquivos?.length) {
    partes.push(criar('div', { className: 'arquivos' }, ...extra.arquivos.map((a) =>
      criar('button', { textContent: a, title: `Abrir ${a}`, onclick: () => abrirArquivo(a) }))))
  }
  if (extra.foto) {
    const foto = criar('img', { className: 'foto', src: `/api/fotos/${Number(extra.foto)}`, alt: 'Foto da tela do app', loading: 'lazy' })
    foto.onerror = () => foto.remove()
    foto.onload = () => colado && descer()
    partes.push(foto)
  }
  const link = tipo === 'entrega' && endereco(extra.endereco)
  if (link) partes.push(criar('a', { className: 'abrir', href: link, target: '_blank', rel: 'noopener', textContent: 'Abrir o app' }))
  if (extra.lista?.length) {
    partes.push(criar('details', {}, criar('summary', { textContent: 'Ver a análise' }),
      criar('ul', {}, ...extra.lista.map((t) => criar('li', { textContent: t })))))
  }
  if (extra.propostas?.length) partes.push(...extra.propostas.map(cartaoProposta))
  partes.push(opcoes(m))
  return partes
}

// A que mensagem esta responde: a última que a pessoa mandou para ele ou, se não houver, a última dela.
function respondida(m) {
  if (!m.para || m.para === m.quem) return null
  const dela = [...mensagens.values()].filter((o) => o.quem === m.para && o.id < m.id)
  return dela.findLast((o) => o.para === m.quem) ?? dela.at(-1) ?? null
}

function citacao(m) {
  if (!m.para || m.para === m.quem) return null
  const original = respondida(m)
  if (!original) return criar('p', { className: 'citacao' }, criar('b', { textContent: `Para ${nome(m.para)}` }))
  return criar('button', { className: 'citacao', title: 'Ir para esta mensagem', onclick: () => irPara(original.id) },
    criar('b', { textContent: `Respondendo a ${nome(m.para)}` }), criar('span', { textContent: original.texto }))
}

function irPara(id) {
  if (!$(`m${id}`)) filtrar(filtro)
  $(`m${id}`)?.scrollIntoView({ block: 'center' })
  $(`m${id}`)?.animate([{ opacity: 0.3 }, { opacity: 1 }], 700)
}

function linha(m, anterior) {
  const hora = new Date(m.quando).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: FUSO })
  const relogio = criar('time', { className: 'hora', textContent: hora, dateTime: new Date(m.quando).toISOString() })
  if (m.quem === 'loja') return criar('li', { className: 'evento', id: `m${m.id}` }, m.texto, relogio)
  if (m.quem === 'dono') return criar('li', { className: 'dono', id: `m${m.id}` }, criar('div', { className: 'balao' }, criar('p', { className: 'quem' }, criar('b', { textContent: dono }), ', dono'), m.texto, relogio), rostoTocavel('dono'))
  const seguida = anterior?.quem === m.quem && anterior.para === m.para ? ' seguida' : ''
  const cabeca = criar('p', { className: 'quem' }, criar('b', { textContent: nome(m.quem) }), `, ${PESSOAS[m.quem].papel}`)
  const item = criar('li', { className: `fala ${m.tipo}${seguida}`, id: `m${m.id}` }, rostoTocavel(m.quem),
    criar('div', { className: 'balao' }, cabeca, seguida ? null : citacao(m), selo(m), criar('p', { textContent: m.texto }), ...anexos(m).filter(Boolean), relogio))
  item.style.setProperty('--dele', corDe(pessoa(perfis, m.quem).rosto))
  return item
}

function desenharTudo() {
  const lista = $('mensagens')
  const visiveis = [...mensagens.values()].filter((m) => !filtro || m.quem === filtro || m.para === filtro)
  lista.replaceChildren()
  let dia
  visiveis.forEach((m, i) => {
    const hoje = new Date(m.quando).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', timeZone: FUSO })
    if (hoje !== dia) lista.append(criar('li', { className: 'dia', textContent: hoje }))
    lista.append(linha(m, hoje === dia ? visiveis[i - 1] : null))
    dia = hoje
  })
  for (const p of enviando) {
    lista.append(criar('li', { className: 'dono enviando' },
      criar('div', { className: 'balao' }, p.texto, criar('span', { className: 'hora', textContent: 'Enviando' })), rostoTocavel('dono')))
  }
  desenharTrabalho()
  if (!mensagens.size && !enviando.size) {
    lista.append(criar('li', { className: 'vazia' }, criar('div', { className: 'retratos', ariaHidden: 'true' }, ...GRUPOS[grupo].equipe.map(retrato)), comNomes(GRUPOS[grupo].convite),
      ...GRUPOS[grupo].exemplos.map((e) => criar('button', { textContent: e, onclick: () => { $('texto').value = e; $('texto').focus() } }))))
  } else if (!visiveis.length && !enviando.size) {
    lista.append(criar('li', { className: 'vazia', textContent: `${nome(filtro)} ainda não falou no grupo.` }))
  }
}

// O trabalho à vista: as etapas que a equipe avisou de verdade, a de agora por último.
let etapas = []
function desenharTrabalho() {
  document.querySelector('.trabalho')?.remove()
  if (!situacao.quem || filtro || !PESSOAS[situacao.quem]) return
  $('mensagens').append(criar('li', { className: 'fala trabalho' }, retrato(situacao.quem), criar('div', { className: 'balao' },
    ...etapas.slice(-4, -1).map((e) => criar('p', { className: 'feita' }, desenho(CERTO), e)),
    criar('p', { className: 'fazendo' }, `${nome(situacao.quem)} está ${situacao.fazendo}`, criar('i'), criar('i'), criar('i')))))
}

function receber(m) {
  if (m.conversa !== atual || mensagens.has(m.id)) return
  const estavaColado = colado
  if (m.quem === 'dono') enviando.delete([...enviando].find((p) => p.texto === m.texto))
  mensagens.set(m.id, m)
  desenharTudo()
  situarFluxo(situacao)
  if (estavaColado || m.quem === 'dono') descer()
  else $('descer').hidden = false
}

// ---------- equipe e situação ----------
document.querySelector('#entrada .retratos').append(...['marta', 'bento', 'lia', 'teo', 'iris', 'raul'].map(retrato))

// A função vai em uma etiqueta no alto da foto, igual à do nome embaixo. A placa cresce conforme o cabelo, para a etiqueta nunca cobrir a cabeça.
function placa(quem) {
  const { rosto } = pessoa(perfis, quem)
  const el = criar('div', { className: 'placa' }, retrato(quem))
  el.style.setProperty('--dele', quem === 'dono' ? '#b3263a' : corDe(rosto))
  el.style.setProperty('--topo', topoDe(quem, rosto))
  return el
}

// Onde a função inteira não cabe, aparece a abreviação.
function etiqueta(quem) {
  if (quem === 'dono') return criar('small', { textContent: 'Dono' })
  const { papel, curto = papel } = PESSOAS[quem]
  return criar('small', { title: maiuscula(papel) }, criar('b', { className: 'inteira', textContent: maiuscula(papel) }), criar('b', { className: 'curta', textContent: maiuscula(curto) }))
}

function montarEquipe() {
  $('equipe').replaceChildren(...['dono', ...GRUPOS[grupo].equipe].map((quem) => {
    const botao = criar('button', { onclick: () => (filtro === quem ? filtrar(quem) : abrirFicha(quem)) }, etiqueta(quem), placa(quem), criar('span', { textContent: quem === 'dono' ? 'Você' : nome(quem).split(' ')[0] }))
    botao.dataset.quem = quem
    botao.setAttribute('aria-pressed', String(quem === filtro))
    return botao
  }))
}

function filtrar(quem) {
  filtro = filtro === quem ? null : quem
  for (const b of $('equipe').children) b.setAttribute('aria-pressed', String(b.dataset.quem === filtro))
  desenharTudo()
  descer()
  mostrarSituacao()
}

function mostrarSituacao(nova = situacao) {
  situacao = nova
  const etapa = situacao.quem && `${nome(situacao.quem)} está ${situacao.fazendo}`
  if (!etapa) etapas = []
  else if (etapas.at(-1) !== etapa) etapas.push(etapa)
  desenharTrabalho()
  if (colado && etapa) descer()
  for (const b of $('equipe').children) {
    if (b.dataset.quem === situacao.quem) b.setAttribute('aria-current', 'true')
    else b.removeAttribute('aria-current')
  }
  if (filtro) $('situacao').textContent = `Só as conversas de ${nome(filtro)}, ${PESSOAS[filtro].papel}. Toque no rosto para ver todas.`
  else if (situacao.quem) $('situacao').textContent = `${nome(situacao.quem)} está ${situacao.fazendo}`
  else $('situacao').textContent = grupo === 'dev' ? 'Equipe esperando a sua ordem' : 'Equipe em espera'
  $('parar').hidden = !situacao.quem
  $('ver-fluxo').hidden = grupo !== 'dev'
  situarFluxo(situacao)
  $('agora').classList.toggle('espera', !situacao.quem && !filtro)
}

// ---------- ficha de cada um: nome e bonequinho ----------
function conhecer(gente) {
  ({ perfis, dono } = gente)
  vestir()
  montarEquipe()
  desenharConversas()
  desenharTudo()
  mostrarSituacao()
  if (estaNoFluxo()) abrirFluxo()
  if (temLoja()) buscarLoja()
}

let ficha = null
function abrirFicha(quem) {
  const eu = quem === 'dono', agora = { ...pessoa(perfis, quem), nome: nome(quem) }
  ficha = { quem, mexeuNoTrato: false }
  $('titulo-ficha').textContent = eu ? 'A sua ficha' : `Ficha de ${agora.nome}`
  $('papel-ficha').textContent = eu ? 'Dono. A coroa é só sua.' : `${maiuscula(agora.papel)}. ${agora.faz}`
  $('so-dele').hidden = eu || !GRUPOS[grupo].equipe.includes(quem)
  $('so-dele').textContent = `Ver só as conversas de ${agora.nome}`
  $('trato').hidden = eu
  $('nome-ficha').value = agora.nome
  $('erro-ficha').textContent = ''
  $('original').hidden = !perfis[quem]
  $('galeria').replaceChildren(...rostos(quem).map((r) => {
    const opcao = criar('input', { type: 'radio', name: 'rosto', value: r.id, checked: r.id === agora.rosto, ariaLabel: r.como })
    opcao.dataset.trato = r.trato
    return criar('label', {}, opcao, criar('img', { src: desenhoDe(quem, r.id), alt: '', width: 64, height: 64 }))
  }))
  if (!eu) $('ficha').querySelector(`[name=trato][value=${agora.trato}]`).checked = true
  preverFicha()
  $('ficha').showModal()
  $('corpo-ficha').scrollTop = 0
}

// O que vai ficar, antes de salvar: o rosto grande e o nome com o artigo.
function preverFicha() {
  const novo = $('nome-ficha').value.trim() || nome(ficha.quem)
  $('previa').src = desenhoDe(ficha.quem, $('ficha').querySelector('[name=rosto]:checked').value)
  $('trato-a').textContent = `a ${novo}`
  $('trato-o').textContent = `o ${novo}`
}
$('ficha').addEventListener('input', ({ target }) => {
  if (target.name === 'trato') ficha.mexeuNoTrato = true
  // O desenho sugere o jeito de falar. Quem já escolheu o jeito não é contrariado.
  if (target.name === 'rosto' && ficha.quem !== 'dono' && !ficha.mexeuNoTrato) $('ficha').querySelector(`[name=trato][value=${target.dataset.trato}]`).checked = true
  $('erro-ficha').textContent = ''
  preverFicha()
})
async function guardarFicha(opcoes, aviso) {
  const { quem } = ficha
  for (const b of $('ficha').querySelectorAll('footer button')) b.disabled = true
  try {
    conhecer(await pedir(`/api/pessoas/${quem}`, opcoes))
    $('ficha').close()
    avisar(aviso(quem))
  } catch (erro) {
    $('erro-ficha').textContent = erro.message
  }
  for (const b of $('ficha').querySelectorAll('footer button')) b.disabled = false
}
$('forma-ficha').addEventListener('submit', (e) => {
  e.preventDefault()
  const dados = Object.fromEntries(new FormData(e.target))
  dados.nome = dados.nome.trim().replace(/\s+/g, ' ')
  const erro = dados.nome === nome(ficha.quem) ? '' : conferirNome(perfis, dono, ficha.quem, dados.nome)
  if (erro) {
    $('erro-ficha').textContent = erro
    return $('nome-ficha').focus()
  }
  guardarFicha({ method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(dados) }, (q) => (q === 'dono' ? 'Pronto. A sua ficha mudou.' : `Pronto. Agora é ${nome(q)}.`))
})
$('original').addEventListener('click', () => guardarFicha({ method: 'DELETE' }, (q) => `${nome(q)} voltou ao original.`))
$('so-dele').addEventListener('click', () => {
  $('ficha').close()
  if (filtro !== ficha.quem) filtrar(ficha.quem)
})
$('fechar-ficha').addEventListener('click', () => $('ficha').close())

// ---------- rolagem ----------
let colado = true
$('conversa').addEventListener('scroll', () => {
  const c = $('conversa')
  colado = c.scrollHeight - c.scrollTop - c.clientHeight < 80
  if (colado) $('descer').hidden = true
})
function descer() {
  const c = $('conversa'), ultima = $('mensagens').lastElementChild
  c.scrollTop = c.scrollHeight
  // Mensagem mais alta que a tela: mostra desde o começo, para ler antes de decidir.
  if (ultima?.offsetHeight > c.clientHeight && ultima.classList.contains('ajuda')) {
    ultima.scrollIntoView({ block: 'start' })
    colado = true
  }
  $('descer').hidden = true
}
$('descer').addEventListener('click', descer)

// ---------- escrever ----------
$('escrever').addEventListener('submit', (evento) => {
  evento.preventDefault()
  const texto = $('texto').value.trim()
  if (!texto) return
  $('texto').value = ''
  mandar(texto)
})
$('parar').addEventListener('click', () => mandar('Parar'))

let pedi = 0 // quando o dono mandou a última ordem por esta tela
export const enviarOrdem = (texto) => mandar(texto)
async function mandar(texto) {
  const de = atual
  pedi = Date.now()
  if (filtro) filtrar(filtro) // volta para a conversa toda, senão a ordem some da tela
  const pendente = { texto }
  enviando.add(pendente)
  desenharTudo()
  descer()
  try {
    receber(await enviar(daqui('/api/mensagens'), { texto }))
  } catch (erro) {
    if (de !== atual) return
    enviando.delete(pendente)
    desenharTudo()
    $('texto').value = texto
    $('situacao').textContent = `A ordem não foi enviada. ${erro.message}`
  }
}
$('texto').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer: fine)').matches) {
    e.preventDefault()
    $('escrever').requestSubmit()
  }
})

// ---------- áudio ----------
const MAXIMO = 60 // segundos
let gravador

$('microfone').addEventListener('click', async () => {
  if (gravador) return gravador.stop()
  let som
  try {
    som = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, noiseSuppression: true, echoCancellation: true } })
  } catch {
    $('situacao').textContent = 'Libere o microfone para este site nas permissões do navegador.'
    return
  }
  const pedacos = []
  let segundos = 0
  gravador = new MediaRecorder(som, { audioBitsPerSecond: 64_000 })
  gravador.ondataavailable = ({ data }) => pedacos.push(data)
  const contar = () => { $('situacao').textContent = `Gravando ${segundos} s. Toque no microfone para terminar.` }
  const relogio = setInterval(() => (++segundos >= MAXIMO ? gravador?.stop() : contar()), 1000)
  gravador.onstop = async () => {
    clearInterval(relogio)
    som.getTracks().forEach((t) => t.stop())
    gravador = null
    $('microfone').setAttribute('aria-pressed', 'false')
    $('microfone').disabled = true
    $('situacao').textContent = 'Escrevendo o que você falou'
    try {
      const { texto } = await pedir('/api/audio', { method: 'POST', body: await emBase64(new Blob(pedacos)) })
      if (texto) $('texto').value = `${$('texto').value} ${texto}`.trim()
      $('situacao').textContent = texto ? 'Confira o texto e toque na seta para enviar.' : 'Não ouvi nada. Tente de novo, mais perto do microfone.'
      $('texto').focus()
    } catch (erro) {
      $('situacao').textContent = erro.message
    }
    $('microfone').disabled = false
  }
  gravador.start()
  $('microfone').setAttribute('aria-pressed', 'true')
  contar()
})

const emBase64 = (blob) => new Promise((certo, falhou) => {
  const leitor = new FileReader()
  leitor.onload = () => certo(leitor.result.split(',')[1] ?? '')
  leitor.onerror = falhou
  leitor.readAsDataURL(blob)
})

// ---------- código ----------
async function abrirArquivo(arquivo) {
  $('nome-arquivo').textContent = arquivo
  const codigo = $('arquivo').querySelector('code')
  codigo.textContent = 'Abrindo'
  $('arquivo').showModal()
  try {
    codigo.textContent = (await pedir(daqui(`/api/arquivos/${arquivo}`))).texto
  } catch (erro) {
    codigo.textContent = erro.message
  }
}
$('fechar').addEventListener('click', () => $('arquivo').close())

// ---------- conversas ----------
const ESTADOS = {
  trabalhando: 'Trabalhando', acordando: 'Acordando a equipe', esperando: 'Esperando você', na_fila: 'Na fila da IA', pronto: 'Pronto, fora do ar', no_ar: 'No ar', parado: 'Parado', novo: 'Sem pedido ainda',
}
const vistas = () => JSON.parse(localStorage.getItem('vistas') ?? '{}')

function desenharConversas() {
  const ja = vistas()
  const aberta = conversas.get(atual)
  if (aberta?.ultima && !$('grupo').hidden && !document.hidden && !lateralAberta()) {
    ja[atual] = aberta.ultima.id
    localStorage.setItem('vistas', JSON.stringify(ja))
  }
  $('nova-conversa').textContent = GRUPOS[grupo].nova
  const nova = (c) => c.id !== atual && c.ultima && c.ultima.quem !== 'dono' && c.ultima.id > (ja[c.id] ?? 0)
  const lista = [...conversas.values()].filter((c) => c.grupo === grupo).sort((a, b) => b.quando - a.quando)
  $('lista-conversas').replaceChildren(...lista.map((c) => {
    const estado = c.estado === 'trabalhando' ? `${nome(c.quem)} está ${c.fazendo}` : grupo === 'loja' && c.estado === 'parado' ? 'Em dia' : ESTADOS[c.estado]
    const botao = criar('button', { onclick: () => trocarConversa(c.id) },
      criar('b', { textContent: c.nome }), nova(c) && criar('i', { title: 'Mensagem nova' }),
      criar('span', { className: `estado ${c.estado}`, textContent: estado }),
      c.ultima && criar('span', { className: 'trecho', textContent: `${nome(c.ultima.quem)}: ${c.ultima.texto}` }))
    if (c.id === atual) botao.setAttribute('aria-current', 'true')
    return criar('li', {}, botao)
  }))
  $('novidades').hidden = !lista.some(nova)
  $('nome-conversa').textContent = $('fx-titulo').textContent = aberta?.nome ?? ''
}

// ---------- fluxo ou conversa ----------
export const estaNoFluxo = () => grupo === 'dev' && noFluxo && !$('grupo').hidden && (!lateralAberta() || matchMedia('(min-width: 60rem)').matches)
function mostrarFluxo(sim) {
  noFluxo = sim
  vestir()
  if (sim) abrirFluxo()
  else descer()
}
export function verConversa() {
  if (!noFluxo) return
  mostrarFluxo(false)
  history.pushState({ conversa: true }, '')
}
function verFluxo() {
  if (history.state?.conversa) history.back() // o botão de voltar do celular faz o mesmo caminho
  else mostrarFluxo(true)
}
$('ver-fluxo').addEventListener('click', verFluxo)

// O pedido que deu origem ao que está no mapa, sem os toques em botões.
function pedidoDoFluxo() {
  const todas = [...mensagens.values()], botoes = new Set(todas.flatMap((m) => m.extra.opcoes ?? []).concat('Parar'))
  const pedidos = todas.filter((m) => m.tipo === 'ordem' && m.quem === 'dono' && !botoes.has(m.texto))
  const plano = todas.findLast((m) => m.tipo === 'plano')
  return (situacao.quem || !plano ? pedidos.at(-1) : pedidos.findLast((m) => m.id < plano.id))?.texto ?? ''
}

const lateralAberta = () => $('grupo').classList.contains('lateral-aberta')
function mostrarLateral(sim) {
  $('grupo').classList.toggle('lateral-aberta', sim)
  desenharConversas()
  if (estaNoFluxo()) abrirFluxo()
}
$('abrir-conversas').addEventListener('click', () => {
  mostrarLateral(true)
  history.pushState({ vista, conversa: !noFluxo, lateral: true }, '')
})
$('fechar-conversas').addEventListener('click', () => trocarConversa(atual))

const rascunhos = new Map()
const guardadas = new Map()
function osso(largura) {
  const barra = criar('i')
  barra.style.width = `${largura}%`
  return criar('li', { className: 'osso', ariaHidden: 'true' }, criar('b'), barra)
}
async function trocarConversa(id) {
  if (gravador) return // o áudio é da conversa em que começou
  mostrarLateral(false)
  if (history.state?.lateral) history.back()
  if (id !== atual) {
    rascunhos.set(atual, $('texto').value)
    guardadas.set(atual, new Map(mensagens))
    atual = id
    localStorage.setItem(`conversa:${grupo}`, id)
    $('texto').value = rascunhos.get(id) ?? ''
    mensagens.clear()
    enviando.clear()
    guardadas.get(id)?.forEach((m) => mensagens.set(m.id, m)) // já vista antes: aparece na hora
    if (filtro) filtrar(filtro)
    etapas = []
    if (mensagens.size) desenharTudo()
    else if (conversas.get(id)?.ultima) $('mensagens').replaceChildren(...[70, 45, 60].map((l) => osso(l)))
    mostrarSituacao({ quem: null })
  }
  await atualizar().catch((erro) => { $('situacao').textContent = erro.message })
  descer()
}
$('nova-conversa').addEventListener('click', async () => {
  try {
    const { id } = await enviar(`/api/conversas?grupo=${grupo}`, {})
    await trocarConversa(id)
    $(noFluxo && grupo === 'dev' ? 'fx-ideia' : 'texto').focus()
  } catch (erro) {
    mostrarLateral(false)
    $('situacao').textContent = erro.message
  }
})

// ---------- grupos ----------
function vestir() {
  $('grupo').classList.toggle('g-dev', grupo === 'dev')
  $('grupo').classList.toggle('g-loja', grupo === 'loja')
  $('grupo').classList.toggle('no-fluxo', grupo === 'dev' && noFluxo)
  for (const v of ['vitrine', 'painel', 'equipe']) $('grupo').classList.toggle(`v-${v}`, v === vista)
  for (const b of $('grupos').children) b.dataset.grupo === grupo ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current')
  for (const b of $('abas').children) b.dataset.vista === vista ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current')
  $('texto').placeholder = comNomes(grupo === 'dev' ? 'Fale com a Marta' : 'Fale com a Clara')
  document.title = grupo === 'dev' ? 'Devs Agentes' : 'Estoque e compras, Devs Agentes'
}

// O botão de voltar do celular volta uma tela, em vez de fechar o aplicativo.
history.replaceState(null, '')
addEventListener('popstate', ({ state }) => {
  if (!state?.lateral && lateralAberta()) mostrarLateral(false)
  if (grupo === 'dev' && Boolean(state?.conversa) === noFluxo) mostrarFluxo(!state?.conversa)
  if (grupo === 'loja' && (state?.vista ?? 'vitrine') !== vista) mostrarVista(state?.vista ?? 'vitrine')
})

const larga = matchMedia('(min-width: 75rem)')
export function trocarVista(nova) {
  const antes = vista
  mostrarVista(nova)
  if (vista === antes) return
  if (vista === 'vitrine' && history.state?.vista) history.back()
  else if (vista !== 'vitrine') history[history.state?.vista ? 'replaceState' : 'pushState']({ vista }, '')
}
function mostrarVista(nova) {
  $('aviso').hidePopover()
  vista = larga.matches && nova === 'equipe' ? 'vitrine' : nova // na tela larga a equipe já está ao lado
  vestir()
  $('loja').scrollTop = 0
  if (vista === 'equipe') descer()
}
larga.addEventListener('change', () => trocarVista(vista))

// O que a equipe da loja está fazendo agora, para a vitrine contar.
export const naLoja = (...estados) => [...conversas.values()].find((c) => c.grupo === 'loja' && (estados.length ? estados : ['trabalhando', 'acordando']).includes(c.estado))
export async function verEquipe(id) {
  trocarVista('equipe')
  if (id && id !== atual) await trocarConversa(id)
  descer()
}

// Arremesso: no celular, um movimento rápido para o lado troca de aba, e a tela segue com inércia. Os botões continuam valendo.
let dedo = null
$('grupo').addEventListener('touchstart', (e) => {
  const rola = e.target.closest('table, pre, textarea, input')
  dedo = grupo === 'loja' && !larga.matches && !rola && e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, quando: e.timeStamp } : null
}, { passive: true })
$('grupo').addEventListener('touchend', (e) => {
  if (!dedo) return
  const x = e.changedTouches[0].clientX - dedo.x, y = e.changedTouches[0].clientY - dedo.y
  const rapido = Math.abs(x) / (e.timeStamp - dedo.quando) > 0.35
  dedo = null
  if (!rapido || Math.abs(x) < 50 || Math.abs(x) < Math.abs(y) * 2) return
  const abas = ['vitrine', 'painel', 'equipe']
  const nova = abas[abas.indexOf(vista) + (x < 0 ? 1 : -1)]
  if (!nova) return
  trocarVista(nova)
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const parte = nova === 'equipe' ? $('aberta') : $('loja')
  parte.animate([{ transform: `translateX(${x < 0 ? 60 : -60}px)`, opacity: 0.4 }, { transform: 'none', opacity: 1 }], { duration: 380, easing: 'cubic-bezier(.15, 1.1, .3, 1)' })
}, { passive: true })

const daVez = () => {
  const lista = [...conversas.values()].filter((c) => c.grupo === grupo).sort((a, b) => b.quando - a.quando)
  const ultima = Number(localStorage.getItem(`conversa:${grupo}`))
  return lista.some((c) => c.id === ultima) ? ultima : lista[0].id
}

for (const b of $('grupos').children) {
  b.addEventListener('click', async () => {
    if (b.dataset.grupo === grupo || gravador) return
    if (filtro) filtrar(filtro)
    grupo = b.dataset.grupo
    localStorage.setItem('grupo', grupo)
    vestir()
    montarEquipe()
    if (grupo === 'loja') buscarLoja().then(desenharTudo)
    if (grupo === 'dev') { noFluxo = !history.state?.conversa; vestir() }
    await trocarConversa(daVez())
    if (estaNoFluxo()) abrirFluxo()
  })
}

// ---------- projetos ----------
function cartao(p) {
  const link = (url, texto) => endereco(url) && criar('a', { href: endereco(url), target: '_blank', rel: 'noopener', textContent: texto })
  const dia = p.criado_em && new Date(p.criado_em).toLocaleDateString('pt-BR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: FUSO })
  return criar('li', {}, criar('h3', { textContent: p.nome }), criar('p', { textContent: p.resumo }),
    criar('p', { className: 'estado', textContent: [dia, p.endereco ? 'no ar' : 'ainda não publicado'].filter(Boolean).join(', ') }),
    criar('div', { className: 'links' }, link(p.endereco, 'Abrir o app'), link(p.codigo, 'Ver o código')))
}
$('abrir-projetos').addEventListener('click', async () => {
  const lista = $('lista-projetos')
  lista.replaceChildren(...[50, 65, 40].map(osso))
  $('projetos').showModal()
  try {
    const projetos = await pedir('/api/projetos')
    lista.replaceChildren(...projetos.map(cartao))
    if (!projetos.length) lista.append(criar('li', { textContent: comNomes('Nenhum app pronto ainda. Peça o primeiro para a Marta.') }))
  } catch (erro) {
    lista.replaceChildren(criar('li', { textContent: erro.message }))
  }
})
$('fechar-projetos').addEventListener('click', () => $('projetos').close())
$('pedir-projeto').addEventListener('click', () => {
  $('projetos').close()
  $('nova-conversa').click()
})

// ---------- ao vivo ----------
async function atualizar() {
  const de = atual
  const [{ mensagens: novas, situacao: agora }, lista, passos] = await Promise.all([
    pedir(daqui(`/api/mensagens?depois=${Math.max(0, ...mensagens.keys())}`)), pedir('/api/conversas'), buscarFluxo()])
  conversas = new Map(lista.map((c) => [c.id, c]))
  desenharConversas()
  if (de !== atual) return // trocou de conversa enquanto esperava
  novas.forEach((m) => mensagens.set(m.id, m))
  desenharTudo()
  trocarFluxo(passos, mensagens.values(), agora)
  mostrarSituacao(agora)
  if (novas.length) descer()
}

// Uma atualização do grupo derruba a ligação. Ao voltar, a página se recarrega se o programa mudou.
let versao
async function conferirVersao() {
  const etag = (await Promise.all(['app.js', 'fluxo.js', 'loja.js', 'pessoas.js', 'estilo.css'].map((a) => fetch(a, { method: 'HEAD', cache: 'no-cache' })))).map((r) => r.headers.get('ETag')).join()
  if (versao && etag && etag !== versao && !gravador && !$('texto').value && !enviando.size) location.reload()
  versao ??= etag
}

function ligar() {
  ws?.close()
  const este = (ws = new WebSocket(`${location.origin.replace('http', 'ws')}/ws`))
  este.onopen = () => { espera = 1000; if (grupo === 'loja') buscarLoja(); atualizar().catch(() => {}); conferirVersao().catch(() => {}) } // pega o que chegou enquanto estava fora
  este.onmessage = ({ data }) => {
    if (data === 'oi') return
    const novidade = JSON.parse(data)
    if (novidade.mensagem) receber(novidade.mensagem)
    if (novidade.fluxo?.conversa === atual) {
      // Quem acabou de mandar a ordem vai sozinho para o fluxo, a não ser que já esteja fazendo outra coisa.
      const livre = !document.querySelector('dialog[open]') && !$('texto').value && !gravador && !document.hidden && !lateralAberta()
      if (novidade.fluxo.inicio && !novidade.fluxo.fim && Date.now() - pedi < 600_000 && livre && grupo === 'dev' && !noFluxo) { pedi = 0; verFluxo() }
      receberPasso(novidade.fluxo)
    }
    if (novidade.pessoas) conhecer(novidade.pessoas)
    if (novidade.situacao?.conversa === atual) mostrarSituacao(novidade.situacao)
    if (novidade.loja && (grupo === 'loja' || temLoja())) buscarLoja().then(() => grupo === 'loja' && desenharTudo())
    if (novidade.conversa) {
      conversas.set(novidade.conversa.id, novidade.conversa)
      desenharConversas()
      if (temLoja()) desenharFaixa()
    }
  }
  este.onclose = () => {
    if (este !== ws || $('grupo').hidden) return
    $('situacao').textContent = 'Sem conexão. Tentando de novo.'
    // Pede as mensagens antes: se a sessão acabou, isso leva à tela de entrada.
    setTimeout(async () => {
      await atualizar().catch(() => {})
      if (este === ws && !$('grupo').hidden) ligar()
    }, espera)
    espera = Math.min(espera * 2, 30_000)
  }
}
setInterval(() => ws?.readyState === 1 && ws.send('oi'), 30_000)
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && !$('grupo').hidden && ws?.readyState !== 1) ligar()
})

async function abrir() {
  try {
    acesso = await pedir('/api/acesso')
    if (!acesso.entrou) return mostrarEntrada()
    const [gente, lista] = await Promise.all([pedir('/api/pessoas'), pedir('/api/conversas')])
    ;({ perfis, dono } = gente)
    conversas = new Map(lista.map((c) => [c.id, c]))
    vestir()
    montarEquipe()
    atual = daVez()
    await Promise.all([atualizar(), grupo === 'loja' && buscarLoja()])
    desenharTudo()
  } catch (erro) {
    if ($('entrada').hidden) {
      mostrarEntrada()
      $('erro-entrada').textContent = erro.message
    }
    return
  }
  $('entrada').hidden = true
  $('abrindo').hidden = true
  $('grupo').hidden = false
  desenharConversas()
  descer()
  if (estaNoFluxo()) abrirFluxo()
  ligar()
}
ligarLoja()
ligarFluxo(pedidoDoFluxo)
abrir()
