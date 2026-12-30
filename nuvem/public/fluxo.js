// A tela Fluxo: o pedido andando de mão em mão, com a lista de tarefas de cada pessoa. Tudo o que aparece veio de avisos da equipe.
import { $, comNomes, criar, desenho, enviarOrdem, nome, pedirDaqui, retrato, ultimaParaODono } from './app.js'
import { PESSOAS } from './pessoas.js'

const ETAPAS = [
  { no: 'planejar', quem: 'marta', titulo: 'Plano', faz: 'Montando o plano do app.' },
  { no: 'back_end', quem: 'bento', titulo: 'Back-end', faz: 'Escrevendo a API: o banco e as rotas.' },
  { no: 'revisar_back', quem: 'marta', titulo: 'Revisão da API', faz: 'Conferindo a API do Bento, rota por rota.' },
  { no: 'front_end', quem: 'lia', titulo: 'Front-end', faz: 'Desenhando as telas e ligando na API.' },
  { no: 'revisar_front', quem: 'marta', titulo: 'Revisão da tela', faz: 'Conferindo a tela da Lia com o plano.' },
  { no: 'qa', quem: 'teo', titulo: 'Testes', faz: 'Tentando quebrar o app, como um usuário faria.' },
  { no: 'seguranca', quem: 'iris', titulo: 'Segurança', faz: 'Procurando falhas antes de publicar.' },
  { no: 'devops', quem: 'raul', titulo: 'Publicação', faz: 'Preparando o app para ir ao ar.' },
]
const etapa = (no) => ETAPAS.find((e) => e.no === no)
const calmo = matchMedia('(prefers-reduced-motion: reduce)')
const espere = (ms) => new Promise((r) => setTimeout(r, ms))

let dados = new Map() // os passos que a equipe contou, pelo número
let visto = new Map() // os passos como estão na tela: atrás do real, para dar tempo de ver cada risco
let fila = [] // retratos que chegaram e ainda não apareceram
let tocando = false
let vez = 0 // muda quando se troca de conversa, e para o que estava sendo mostrado
let preso = null // a etapa que o dono abriu para olhar com calma; vazio = acompanha ao vivo
let fechado = false // o dono fechou o painel para ver o mapa
let situacao = { quem: null }
let desde = 0

// A tela mostra devagar o que a equipe faz depressa: enquanto há o que mostrar, o trabalho ainda está vivo aqui.
const vivo = () => Boolean(situacao.quem || fila.length || tocando)
const aberto = () => $('fluxo').open
const atual = () => [...visto.values()].at(-1)
const tijolo = (no) => document.querySelector(`#fx-etapas [data-no="${no}"]`)

// ---------- o que chega ----------
export function trocarFluxo(passos) {
  vez++
  dados = new Map(passos.map((p) => [p.passo, p]))
  visto = new Map(dados)
  fila = []
  tocando = false
  preso = null
  limparEstrada()
  if (aberto()) mostrar()
}

export function receberPasso(p) {
  if (p.inicio && !dados.has(p.passo)) dados = new Map()
  dados.set(p.passo, p)
  if (!aberto() || document.hidden) {
    visto = new Map(dados)
    fila = []
    return
  }
  fila.push(p)
  if (!tocando) tocar()
}

export function situarFluxo(nova) {
  if (nova.quem !== situacao.quem || nova.fazendo !== situacao.fazendo) desde = Date.now()
  situacao = nova
  if (aberto()) mostrar()
}

async function tocar() {
  const minha = vez
  const seguir = () => minha === vez && aberto()
  tocando = true
  while (fila.length && seguir()) {
    const p = fila.shift()
    const antes = atual()
    const chegou = !visto.has(p.passo)
    if (chegou && p.inicio) visto = new Map()
    if (chegou && antes && !p.inicio && antes.no !== p.no && !preso) {
      await entregar(antes, p)
      if (!seguir()) return
    }
    visto.set(p.passo, p)
    mostrar()
    // Dá tempo de ver o risco e de ler a fala. Se a fila cresce, anda mais depressa para não ficar para trás.
    const pressa = fila.length > 24 ? 0.25 : fila.length > 10 ? 0.6 : 1
    await espere((p.fim ? 2200 : chegou ? 700 : 420) * pressa)
  }
  if (minha !== vez) return
  tocando = false
  mostrar()
}

// ---------- o mapa ----------
function montar() {
  $('fx-etapas').replaceChildren(...ETAPAS.map((e) => {
    const b = criar('button', { onclick: () => olhar(e.no) }, retrato(e.quem), criar('span', {}, criar('b', { textContent: e.titulo }), criar('small', { textContent: nome(e.quem) }), criar('i')))
    b.dataset.no = e.no
    return criar('li', {}, b)
  }))
}

function estado(no) {
  const p = [...visto.values()].findLast((x) => x.no === no)
  if (!p) return ['espera', '']
  if (!p.fim) return !vivo() ? ['parou', 'Parou aqui'] : p.volta ? ['agora', 'Corrigindo'] : ['agora', 'Trabalhando']
  if (p.tarefas.some((t) => t.s === 'espera')) return ['vez', 'Falta você']
  return p.fim === 'ruim' ? ['voltou', no === 'devops' ? 'Falhou' : 'Devolveu'] : ['pronto', 'Pronto']
}

function mostrar() {
  const agora = atual()
  for (const e of ETAPAS) {
    const [s, texto] = estado(e.no), b = tijolo(e.no)
    b.dataset.s = s
    b.querySelector('i').textContent = texto
    b.classList.toggle('foco', !fechado && (preso ?? agora?.no) === e.no)
  }
  // Ao vivo, o que a tela mostra pode estar alguns segundos atrás da equipe: o texto acompanha a tela.
  $('fx-situacao').textContent = vivo() ? (agora && (!agora.fim || fila.length || tocando) ? agora.fim ? `${nome(agora.quem)} ${agora.fim === 'ruim' ? 'devolveu o trabalho' : 'passou adiante'}` : `Agora com ${nome(agora.quem)}: ${etapa(agora.no).titulo}` : situacao.quem ? `${nome(situacao.quem)} está ${situacao.fazendo}` : 'Terminando') : visto.size ? 'Equipe esperando a sua ordem' : 'Mande uma ideia e veja a equipe trabalhar'
  $('fx-vivo').hidden = !(vivo() && (preso || fechado))
  $('fx-pedir').hidden = vivo() || Boolean(ultimaParaODono()?.opcoes)
  $('fx-rotulo').textContent = visto.size ? 'Peça uma mudança ou um app novo' : 'Qual é a sua ideia?'
  linhas()
  pergunta()
  painel()
}

const caixa = (el) => {
  const m = $('fx-mapa').getBoundingClientRect(), r = el.getBoundingClientRect()
  return { x: r.left - m.left, y: r.top - m.top, r: r.right - m.left, b: r.bottom - m.top, cx: (r.left + r.right) / 2 - m.left, cy: (r.top + r.bottom) / 2 - m.top }
}
// A linha normal passa entre as placas; a que volta ou pula etapas faz uma curva por cima.
function caminho(de, para) {
  const a = caixa(tijolo(de)), b = caixa(tijolo(para))
  const i = ETAPAS.findIndex((e) => e.no === de), j = ETAPAS.findIndex((e) => e.no === para)
  if (j === i + 1) {
    if (Math.abs(a.cy - b.cy) < 20) return `M${a.r} ${a.cy}H${b.x}`
    return `M${a.cx} ${a.b}V${(a.b + b.y) / 2}H${b.cx}V${b.y}`
  }
  const sobe = Math.min(a.y, b.y) - 26
  if (Math.abs(a.cy - b.cy) < 20) return `M${a.cx} ${a.y}C${a.cx} ${sobe} ${b.cx} ${sobe} ${b.cx} ${b.y}`
  if (Math.abs(a.cx - b.cx) < 20) return `M${a.r} ${a.cy}C${a.r + 26} ${a.cy} ${b.r + 26} ${b.cy} ${b.r} ${b.cy}`
  return a.cy > b.cy ? `M${a.cx} ${a.y}C${a.cx} ${b.b + 10} ${b.cx} ${a.y - 10} ${b.cx} ${b.b}` : `M${a.cx} ${a.b}C${a.cx} ${b.y - 10} ${b.cx} ${a.b + 10} ${b.cx} ${b.y}`
}
const curto = (t) => (t.length > 120 ? `${t.slice(0, 117).replace(/\s+\S*$/, '')}...` : t)
function traco(d, classe) {
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  p.setAttribute('d', d)
  p.setAttribute('class', classe)
  return p
}
function linhas() {
  const passou = new Set([...visto.values()].filter((p) => p.fim === 'certo').map((p) => p.no))
  $('fx-linhas').replaceChildren(...ETAPAS.slice(1).map((e, i) => traco(caminho(ETAPAS[i].no, e.no), passou.has(ETAPAS[i].no) ? 'cheia' : '')))
}
function limparEstrada() {
  $('fx-volta').replaceChildren()
  $('fx-pacote').hidden = true
  $('fx-painel').classList.remove('saiu')
}

// O pedido sai de uma pessoa e chega na outra, com o recado. Em vermelho quando volta.
async function entregar(de, para) {
  const minha = vez, ruim = de.fim === 'ruim', pacote = $('fx-pacote'), d = caminho(de.no, para.no), ms = calmo.matches ? 900 : 1700
  $('fx-painel').classList.add('saiu')
  $('fx-mapa').classList.remove('embaca')
  await espere(260)
  if (minha !== vez || !aberto()) return limparEstrada()
  const estrada = traco(d, ruim ? 'volta' : 'vai')
  $('fx-volta').replaceChildren(estrada, ...(ruim ? [traco(d, 'corre')] : []))
  pacote.className = ruim ? 'ruim' : ''
  pacote.querySelector('span').textContent = curto(`${nome(de.quem)}: ${(ruim ? para.volta?.motivo : '') || de.fala || 'Agora é com você.'}`)
  pacote.hidden = false
  const tamanho = estrada.getTotalLength(), largura = $('fx-mapa').clientWidth
  const pontos = Array.from({ length: 25 }, (_, k) => estrada.getPointAtLength((tamanho * k) / 24))
  const meio = pontos[12]
  pacote.style.setProperty('--x', `${Math.max(8, Math.min(meio.x - 130, largura - 268)) - meio.x}px`)
  pacote.style.translate = `${meio.x}px ${meio.y}px`
  tijolo(para.no).scrollIntoView({ block: 'nearest', behavior: calmo.matches ? 'auto' : 'smooth' })
  if (!calmo.matches) {
    pacote.querySelector('svg').animate(pontos.map((q) => ({ translate: `${q.x - meio.x}px ${q.y - meio.y}px` })), { duration: ms, easing: 'ease-in-out', fill: 'both' })
  }
  await espere(ms + 250)
  if (minha === vez) limparEstrada()
}

// ---------- o painel de quem está com o pedido ----------
const SINAIS = { feita: 'm5 12.500 4.500 4.500L19 7.500', ruim: 'M6.500 6.500l11 11M17.500 6.500l-11 11', pulada: 'M6 12h12', espera: 'M12 7v5.500l3.500 2', parou: 'M9.500 7v10M14.500 7v10' }
const NOTA_LIDA = { ruim: 'Falhou: ', feita: 'Pronto: ', agora: 'Fazendo: ', falta: 'Falta: ', espera: 'Esperando você: ', pulada: 'Não se aplica: ', parou: 'Parou: ' }

function linhaDaTarefa(t, parado) {
  const s = t.s === 'agora' && parado ? 'parou' : t.s
  const li = criar('li', {}, criar('i', { ariaHidden: 'true' }, SINAIS[s] && desenho(SINAIS[s])), criar('div', {}, criar('span', { className: 'so-leitor', textContent: NOTA_LIDA[s] }), criar('b', { textContent: comNomes(t.nome) }), t.nota && criar('small', { textContent: comNomes(t.nota) })))
  li.dataset.s = s
  return li
}

// O back-end e o front-end guardam a lista inteira, com as correções no fim. Os outros refazem a deles a cada vez.
function passagens(no) {
  const todas = [...visto.values()].filter((p) => p.no === no)
  return ['back_end', 'front_end'].includes(no) ? todas : todas.slice(-1)
}

// O painel abre embaixo da placa de quem está com o pedido, e a tela acompanha.
function pousar(no, el = $('fx-painel')) {
  const t = caixa(tijolo(no)), largura = $('fx-mapa').clientWidth, topo = t.b + 14
  el.style.top = `${topo}px`
  el.style.left = `${Math.max(0, Math.min(t.cx - el.offsetWidth / 2, largura - el.offsetWidth))}px`
  $('fx-mapa').style.minHeight = `${topo + el.offsetHeight + 24}px`
  const c = $('fx-corpo')
  if (vivo() || preso) c.scrollTo({ top: $('fx-mapa').offsetTop - c.offsetTop + t.y - 14, behavior: calmo.matches ? 'auto' : 'smooth' })
}

let escrito = '', escrevendo = 0
function escrever(el, texto) {
  if (escrito === texto) return
  escrito = texto
  clearInterval(escrevendo)
  if (calmo.matches) return void (el.textContent = texto)
  let n = 0
  escrevendo = setInterval(() => {
    n += 2
    el.textContent = texto.slice(0, n)
    if (n >= texto.length) clearInterval(escrevendo)
  }, 24)
}

let desenhado = ''
function painel() {
  const no = preso ?? atual()?.no, el = $('fx-painel')
  el.hidden = !no || fechado
  $('fx-mapa').classList.toggle('embaca', !el.hidden && !el.classList.contains('saiu'))
  if (el.hidden) return void ($('fx-mapa').style.minHeight = '')
  const e = etapa(no), ps = passagens(no), p = ps.at(-1), trabalhando = p && !p.fim && vivo()
  if (desenhado !== `${no} ${p?.passo}`) {
    escrito = ''
    $('fx-lista').replaceChildren()
    $('fx-foto').replaceChildren(retrato(e.quem))
    $('fx-nome').textContent = nome(e.quem)
    $('fx-papel').textContent = PESSOAS[e.quem].papel.toLowerCase() === e.titulo.toLowerCase() ? e.titulo : `${PESSOAS[e.quem].papel}. ${e.titulo}`
    desenhado = `${no} ${p?.passo}`
    pousar(no, el)
  }
  const naEspera = trabalhando && /^esperando a vez/.test(situacao.fazendo ?? '')
  escrever($('fx-fala'), comNomes(!p ? 'Ainda não chegou a minha vez.' : naEspera ? `Estou ${situacao.fazendo}. Já continuo.` : p.fim ? p.fala || 'Terminei a minha parte.' : e.faz))
  $('fx-balao').classList.toggle('ruim', p?.fim === 'ruim')

  const itens = ps.flatMap((x, i) => [
    ...(x.volta ? [Object.assign(criar('li', { className: 'motivo' }, criar('b', { textContent: `${nome(x.volta.de)} devolveu` }), criar('small', { textContent: comNomes(x.volta.motivo) })), { chave: `v${x.passo}` })] : []),
    ...x.tarefas.map((t, k) => Object.assign(linhaDaTarefa(t, !vivo() && i === ps.length - 1), { chave: `${x.passo} ${k}` })),
  ])
  // Troca só o que mudou: assim o risco corre uma vez, e o que gira não recomeça.
  const lista = $('fx-lista')
  itens.forEach((li, i) => {
    const velho = lista.children[i]
    if (!velho) lista.append(li)
    else if (velho.chave !== li.chave || velho.dataset.s !== li.dataset.s || velho.textContent !== li.textContent) {
      if (velho.chave === li.chave && velho.dataset.s !== li.dataset.s) li.classList.add('mudou')
      velho.replaceWith(li)
    }
  })
  while (lista.children.length > itens.length) lista.lastElementChild.remove()

  const todas = ps.flatMap((x) => x.tarefas), prontas = todas.filter((t) => ['feita', 'pulada'].includes(t.s)).length
  $('fx-conta').textContent = todas.length ? `${prontas} de ${todas.length} tarefas prontas` : ''
  relogio()
  const alvo = lista.querySelector('[data-s=agora], [data-s=parou]') ?? (p?.fim === 'ruim' ? [...lista.querySelectorAll('[data-s=ruim]')].at(-1) : p?.fim ? null : lista.lastElementChild)
  if (alvo) {
    const rola = $('fx-rola'), cima = alvo.offsetTop - rola.clientHeight * 0.55
    rola.scrollTo({ top: Math.max(0, cima), behavior: calmo.matches ? 'auto' : 'smooth' })
  }
}

function relogio() {
  const conta = situacao.quem && !fila.length && !preso && atual() && !atual().fim
  $('fx-tempo').textContent = conta ? `há ${Math.max(0, Math.round((Date.now() - desde) / 1000))} s nisto` : ''
}
setInterval(() => aberto() && relogio(), 1000)

// ---------- o que espera o dono ----------
function pergunta() {
  const m = !vivo() && ultimaParaODono()
  $('fx-pergunta').hidden = !m
  if (m && $('fx-pergunta').dataset.de !== String(m.id)) $('fx-corpo').scrollTo({ top: 0, behavior: 'smooth' })
  $('fx-pergunta').dataset.de = m ? m.id : ''
  if (m) $('fx-pergunta').replaceChildren(retrato(m.quem), criar('div', {}, criar('p', { textContent: comNomes(m.texto) }), m.link, m.opcoes))
}

// ---------- toques ----------
function olhar(no) {
  preso = vivo() && atual()?.no === no ? null : no
  fechado = false
  desenhado = ''
  mostrar()
}

export function abrirFluxo() {
  if (aberto()) return
  montar()
  visto = new Map(dados)
  fila = []
  preso = null
  fechado = false
  desenhado = ''
  $('fluxo').showModal()
  $('fx-voltar').focus({ preventScroll: true })
  mostrar()
}

export function ligarFluxo() {
  $('ver-fluxo').addEventListener('click', abrirFluxo)
  $('fx-voltar').addEventListener('click', () => $('fluxo').close())
  $('fluxo').addEventListener('close', () => { vez++; tocando = false; limparEstrada() })
  $('fx-fechar').addEventListener('click', () => { fechado = true; preso = null; mostrar() })
  $('fx-vivo').addEventListener('click', () => { fechado = false; preso = null; desenhado = ''; mostrar() })
  $('fx-pedir').addEventListener('submit', (e) => {
    e.preventDefault()
    const texto = $('fx-ideia').value.trim()
    if (!texto) return $('fx-ideia').focus()
    $('fx-ideia').value = ''
    enviarOrdem(texto)
  })
  new ResizeObserver(() => { if (aberto()) { linhas(); if (!$('fx-painel').hidden) { const no = preso ?? atual()?.no; const t = caixa(tijolo(no)); $('fx-painel').style.top = `${t.b + 14}px` } } }).observe($('fx-mapa'))
}

export const buscarFluxo = () => pedirDaqui('/api/fluxo')
