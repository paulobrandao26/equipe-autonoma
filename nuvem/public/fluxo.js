// A tela Fluxo: o pedido andando de mão em mão, com a lista de tarefas de cada pessoa. Tudo o que aparece veio da equipe: dos avisos dela ou das mensagens antigas.
import { $, comNomes, criar, desenho, enviarOrdem, estaNoFluxo, nome, pedirDaqui, retrato, ultimaParaODono, verConversa } from './app.js'
import { PESSOAS } from './pessoas.js'

// As quatro fases, na ordem do trabalho. O dono também tem a vez dele: a ideia e a aprovação.
// opc: a tech lead só chama quando o projeto precisa. faz: o que a pessoa responde quando recebe a ordem.
const FASES = [
  { nome: 'Planejar', texto: 'Decidir o que fazer e como saber que ficou pronto.', etapas: [
    { no: 'ideia', quem: 'dono', titulo: 'A sua ideia' },
    { no: 'planejar', quem: 'marta', titulo: 'Plano', faz: 'Certo. Vou montar o plano e escolher quem precisa entrar.' },
    { no: 'requisitos', quem: 'olivia', opc: true, titulo: 'Requisitos', faz: 'Certo. Vou escrever o que o app faz e como conferir cada ponto.' },
    { no: 'arquitetura', quem: 'hugo', opc: true, titulo: 'Arquitetura', faz: 'Certo. Vou ver se as partes do sistema dão conta de tudo.' },
    { no: 'telas', quem: 'nara', opc: true, titulo: 'Desenho da tela', faz: 'Certo. Vou desenhar a tela pensando em quem usa com uma mão só.' },
  ] },
  { nome: 'Construir', texto: 'Escrever o app em cima do que foi planejado.', etapas: [
    { no: 'testes_antes', quem: 'teo', titulo: 'Testes escritos antes', faz: 'Certo. Escrevo os testes agora, antes de existir código.' },
    { no: 'banco', quem: 'igor', opc: true, titulo: 'Banco de dados', faz: 'Certo. Vou montar as tabelas e testar em um banco vazio.' },
    { no: 'back_end', quem: 'bento', titulo: 'Back-end', faz: 'Certo. Vou programar a parte de dentro, até os testes passarem.' },
    { no: 'revisar_back', quem: 'marta', titulo: 'Revisão da API', faz: 'Recebi. Vou chamar rota por rota e comparar com o plano.' },
    { no: 'front_end', quem: 'lia', titulo: 'Front-end', faz: 'Certo. Vou fazer a parte que você vê e toca, ligada na API.' },
    { no: 'revisar_front', quem: 'marta', titulo: 'Revisão da tela', faz: 'Recebi. Vou comparar a tela com o plano.' },
  ] },
  { nome: 'Garantir', texto: 'Conferir tudo antes de ir ao ar.', etapas: [
    { no: 'codigo_limpo', quem: 'elisa', opc: true, titulo: 'Código limpo', faz: 'Certo. Vou ler o código como quem vai mexer nele depois.' },
    { no: 'qa', quem: 'teo', titulo: 'Testes rodando', faz: 'Certo. Vou rodar os testes e usar o app no navegador.' },
    { no: 'seguranca', quem: 'iris', titulo: 'Segurança', faz: 'Certo. Vou procurar uma brecha, como faria um invasor.' },
    { no: 'documentar', quem: 'caio', opc: true, titulo: 'Guia de uso', faz: 'Certo. Vou explicar o app para quem nunca viu.' },
    { no: 'aprovar', quem: 'dono', titulo: 'A sua aprovação' },
  ] },
  { nome: 'Operar', texto: 'Colocar no ar e ver se está de pé.', etapas: [
    { no: 'devops', quem: 'raul', titulo: 'Publicação', faz: 'Certo. Vou colocar o app no ar e abrir o endereço.' },
    { no: 'monitorar', quem: 'otto', titulo: 'Monitoramento', faz: 'Certo. Vou abrir o app como um visitante e medir o tempo.' },
  ], depois: ['Contexto da IA', 'Respostas da IA', 'Economia de tokens', 'Limites da IA'] },
]
const ETAPAS = FASES.flatMap((f, i) => f.etapas.map((e) => ({ ...e, fase: i })))
const EXEMPLOS = { 'Lista de compras': 'Quero um app de lista de compras', 'Gastos do mês': 'Quero um app para anotar meus gastos do mês', 'Tarefas do dia': 'Quero uma lista de tarefas do dia' }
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
const aberto = () => estaNoFluxo()
const atual = () => [...visto.values()].at(-1)
const tijolo = (no) => document.querySelector(`#fx-etapas [data-no="${no}"]`)

// ---------- o que chega ----------
export function trocarFluxo(passos, mensagens, agora) {
  if (tocando && passos.length && passos.at(-1).passo === [...dados.keys()].at(-1)) return // a ligação caiu e voltou, e nada mudou
  vez++
  situacao = agora
  const lidos = passos.map(situarPasso)
  // Trabalhos de antes desta tela não têm passos guardados: eles são contados pelas mensagens da conversa.
  if (!passos[0]?.inicio) lidos.unshift(...pelasMensagens(mensagens).filter((p) => !passos.length || p.no !== 'devops'))
  dados = new Map(lidos.map((p) => [p.passo, p]))
  visto = new Map(dados)
  fila = []
  tocando = false
  preso = null
  // Trabalho terminado abre no mapa inteiro. Só abre alguém quando há o que ver agora.
  fechado = !situacao.quem
  desenhado = ''
  limparEstrada()
  if (aberto()) mostrar()
}

// O pacote pronto fica com o dono, na aprovação, até ele tocar em Publicar.
const situarPasso = (p) => (p.no === 'devops' && p.tarefas.some((t) => t.s === 'espera') ? { ...p, no: 'aprovar', quem: 'dono' } : p)

function pelasMensagens(mensagens) {
  const passos = []
  const feitas = (nomes, s = 'feita') => (nomes ?? []).map((n) => ({ nome: n, nota: '', s }))
  for (const m of mensagens) {
    if (m.tipo === 'plano') passos.length = 0
    const no = m.tipo === 'plano' ? 'planejar'
      : m.tipo === 'codigo' ? { bento: 'back_end', lia: 'front_end' }[m.quem]
        : m.quem === 'raul' && m.extra.endereco ? 'devops'
          : m.tipo === 'entrega' && !m.extra.endereco ? 'aprovar'
            : ['aprovado', 'devolvido'].includes(m.tipo) && (m.quem === 'marta' ? { bento: 'revisar_back', lia: 'revisar_front' }[m.para] : { teo: 'qa', iris: 'seguranca' }[m.quem])
    if (!no || (!passos.length && no !== 'planejar')) continue
    const antes = passos.at(-1), ruim = m.tipo === 'devolvido'
    const itens = m.extra.itens?.map((i) => ({ nome: i.item, nota: i.prova, s: { passou: 'feita', falhou: 'ruim' }[i.situacao] ?? 'pulada' }))
    passos.push({
      passo: m.id, no, quem: no === 'aprovar' ? 'dono' : m.quem, fim: ruim ? 'ruim' : 'certo', fala: m.texto, inicio: no === 'planejar',
      volta: antes?.fim === 'ruim' && ['back_end', 'front_end'].includes(no) ? { de: antes.quem, motivo: antes.tarefas.find((t) => t.s === 'ruim')?.nome ?? antes.fala } : null,
      tarefas: itens ?? [...feitas(m.extra.plano?.criterios), ...feitas(m.extra.arquivos?.map((a) => `Escrever ${a}`)), ...feitas(m.extra.correcoes, 'ruim'), ...(no === 'aprovar' ? [{ nome: 'Colocar no ar', nota: 'Só quando você tocar em Publicar', s: 'espera' }] : [])],
    })
  }
  return passos
}

export function receberPasso(novo) {
  const p = situarPasso(novo)
  if (p.inicio && !dados.has(p.passo)) { dados = new Map(); fechado = false; preso = null }
  if (!dados.has(p.passo) && aberto() && !preso) fechado = false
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
  let n = 0
  $('fx-etapas').replaceChildren(...FASES.map((f) => criar('section', { className: 'fase' }, criar('h2', { textContent: f.nome }), criar('p', { textContent: f.texto }),
    criar('ol', {}, ...f.etapas.map((e) => {
      const b = criar('button', { onclick: () => olhar(e.no) }, retrato(e.quem), criar('span', {}, criar('b', {}, criar('em', { textContent: ++n }), criar('span', { className: 'so-leitor', textContent: '. ' }), e.titulo), criar('small', { textContent: e.quem === 'dono' ? 'Você' : `${nome(e.quem)}, ${PESSOAS[e.quem].papel}` }), criar('i')))
      b.dataset.no = e.no
      return criar('li', {}, b)
    })),
    f.depois && criar('div', { className: 'depois' }, criar('b', { textContent: 'Especialistas de IA' }), criar('small', { textContent: 'Ainda não trabalham aqui. Entram quando a equipe fizer apps com IA dentro.' }), criar('ul', {}, ...f.depois.map((d) => criar('li', { textContent: d })))))))
}

const DEPOIS_DO_OK = ['devops', 'monitorar']
// Quem a tech lead não chamou para este projeto. Enquanto o plano não sai, ninguém está de fora.
function ficouFora(no) {
  const e = etapa(no), plano = [...visto.values()].findLast((p) => p.no === 'planejar')
  return e.opc ? Boolean(plano?.fim) && !plano.chamados?.includes(e.quem) : no === 'testes_antes' && Boolean(plano?.fim) && !plano.chamados
}
const noCaminho = () => ETAPAS.filter((e) => !ficouFora(e.no))
function estado(no) {
  if (no === 'ideia') return visto.size || situacao.quem ? ['pronto', 'Pronto'] : ['vez', 'Comece aqui']
  const p = [...visto.values()].findLast((x) => x.no === no)
  if (!p && ficouFora(no)) return ['fora', 'Não foi preciso']
  if (!p) return no === 'aprovar' && DEPOIS_DO_OK.includes(atual()?.no) ? ['pronto', 'Aprovado'] : ['espera', '']
  if (!p.fim) return !vivo() ? ['parou', 'Parou aqui'] : p.volta ? ['agora', 'Corrigindo'] : ['agora', 'Trabalhando']
  if (no === 'aprovar') return DEPOIS_DO_OK.includes(atual().no) ? ['pronto', 'Aprovado'] : ['vez', 'Falta você']
  return p.fim === 'ruim' ? ['voltou', DEPOIS_DO_OK.includes(no) ? 'Falhou' : 'Devolveu'] : ['pronto', 'Pronto']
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
  $('fx-vivo').hidden = !(preso || fechado)
  $('fx-andamento').hidden = !vivo()
  const nos = noCaminho(), onde = agora ? nos.findIndex((e) => e.no === agora.no) : 0
  $('fx-pedido').textContent = ultimoPedido() || 'Pedido em andamento'
  $('fx-etapa').textContent = situacao.quem && !agora ? 'A equipe está chegando. Leva cerca de um minuto.' : `${$('fx-situacao').textContent}. Etapa ${onde + 1} de ${nos.length}, fase ${FASES[nos[onde].fase].nome}.`
  $('fx-barra').style.width = `${(100 * (onde + 1)) / nos.length}%`
  $('fx-parar').hidden = !situacao.quem
  $('fx-pedir').hidden = vivo() || Boolean(ultimaParaODono()?.opcoes)
  $('fx-exemplos').hidden = visto.size > 0
  $('fx-lider').textContent = nome('marta')
  $('fx-rotulo').textContent = visto.size ? 'Peça uma mudança ou um app novo' : 'Qual é a sua ideia?'
  linhas()
  pergunta()
  painel()
}

const caixa = (el) => {
  const m = $('fx-mapa').getBoundingClientRect(), r = el.getBoundingClientRect()
  return { x: r.left - m.left, y: r.top - m.top, r: r.right - m.left, b: r.bottom - m.top, cx: (r.left + r.right) / 2 - m.left, cy: (r.top + r.bottom) / 2 - m.top }
}
// A linha normal desce pela fase e passa por fora para a seguinte. A que volta ou pula etapas faz uma curva por cima.
function caminho(de, para) {
  const a = caixa(tijolo(de)), b = caixa(tijolo(para))
  const i = ETAPAS.findIndex((e) => e.no === de), j = ETAPAS.findIndex((e) => e.no === para)
  const juntos = Math.abs(a.cx - b.cx) < 20
  if (j > i && ETAPAS.slice(i + 1, j).every((e) => ficouFora(e.no))) {
    if (juntos && ETAPAS[i].fase === ETAPAS[j].fase) return `M${a.cx} ${a.b}V${b.y}`
    if (juntos) return `M${a.x} ${a.cy}H${a.x - 11}V${b.cy}H${b.x}`
    const dir = b.x > a.x, meio = dir ? b.x - 24 : b.r + 24
    return `M${dir ? a.r : a.x} ${a.cy}H${meio}V${b.cy}H${dir ? b.x : b.r}`
  }
  const folga = Math.min(30, $('fx-mapa').clientWidth - a.r + 6)
  if (juntos) return `M${a.r} ${a.cy}C${a.r + folga} ${a.cy} ${b.r + folga} ${b.cy} ${b.r} ${b.cy}`
  const esq = a.cx > b.cx
  return `M${esq ? a.x : a.r} ${a.cy}C${esq ? a.x - 80 : a.r + 80} ${a.cy} ${esq ? b.r + 80 : b.x - 80} ${b.cy} ${esq ? b.r : b.x} ${b.cy}`
}
const curto = (t) => (t.length > 120 ? `${t.slice(0, 117).replace(/\s+\S*$/, '')}...` : t)
function traco(d, classe) {
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  p.setAttribute('d', d)
  p.setAttribute('class', classe)
  return p
}
function linhas() {
  const nos = noCaminho()
  const passou = new Set([...visto.values()].filter((p) => p.fim === 'certo' && p.no !== 'aprovar').map((p) => p.no))
  $('fx-linhas').replaceChildren(...nos.slice(1).map((e, i) => traco(caminho(nos[i].no, e.no), passou.has(nos[i].no) || (i === 0 && visto.size) || (nos[i].no === 'aprovar' && passou.has('devops')) ? 'cheia' : '')))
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
function encostar(no) {
  const el = $('fx-painel'), t = caixa(tijolo(no)), largura = $('fx-mapa').clientWidth, topo = t.b + 14
  // Cabe na tela junto com a placa da pessoa. Na aprovação ele encolhe, para os botões ficarem à vista.
  const cabe = `${Math.max(300, Math.min(540, $('fx-corpo').clientHeight - (t.b - t.y) - $('fx-andamento').offsetHeight - 52))}px`
  el.style.height = no === 'aprovar' || no === 'ideia' ? 'auto' : cabe
  el.style.maxHeight = cabe
  el.style.top = `${topo}px`
  el.style.left = `${Math.max(0, Math.min(t.cx - el.offsetWidth / 2, largura - el.offsetWidth))}px`
  $('fx-mapa').style.minHeight = `${topo + el.offsetHeight + 24}px`
  return t
}
function pousar(no) {
  const t = encostar(no), c = $('fx-corpo')
  const fixo = $('fx-andamento').offsetHeight
  c.scrollTo({ top: c.scrollTop + $('fx-mapa').getBoundingClientRect().top - c.getBoundingClientRect().top + t.y - 14 - (fixo && fixo + 8), behavior: calmo.matches ? 'auto' : 'smooth' })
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
  const chegou = desenhado !== `${no} ${p?.passo}`
  if (chegou) {
    escrito = ''
    $('fx-lista').replaceChildren()
    $('fx-foto').replaceChildren(retrato(e.quem))
    $('fx-nome').textContent = nome(e.quem)
    const papel = e.quem === 'dono' ? '' : PESSOAS[e.quem].papel
    $('fx-papel').textContent = !papel || papel.toLowerCase() === e.titulo.toLowerCase() ? e.titulo : `${papel[0].toUpperCase()}${papel.slice(1)}. ${e.titulo}`
    desenhado = `${no} ${p?.passo}`
  }
  ordem(e, p)
  const naEspera = trabalhando && /^esperando a vez/.test(situacao.fazendo ?? '')
  escrever($('fx-fala'), comNomes(e.quem === 'dono' ? falaDoDono(no) : !p ? (ficouFora(no) ? `${PESSOAS[e.quem].faz} Este projeto não precisou.` : `${PESSOAS[e.quem].faz} Ainda não chegou a minha vez.`) : naEspera ? `Estou ${situacao.fazendo}. Já continuo.` : p.fim ? p.fala || 'Terminei a minha parte.' : e.faz))
  $('fx-balao').classList.toggle('ruim', p?.fim === 'ruim')
  const resposta = no === 'aprovar' && !vivo() && ultimaParaODono()?.opcoes
  $('fx-botoes').replaceChildren(...(resposta ? [resposta] : []))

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
  if (chegou) pousar(no) // só depois de cheio: os botões também contam na altura
  const alvo = lista.querySelector('[data-s=agora], [data-s=parou]') ?? (p?.fim === 'ruim' ? [...lista.querySelectorAll('[data-s=ruim]')].at(-1) : p?.fim ? null : lista.lastElementChild)
  if (alvo) {
    const rola = $('fx-rola'), cima = alvo.offsetTop - rola.clientHeight * 0.55
    rola.scrollTo({ top: Math.max(0, cima), behavior: calmo.matches ? 'auto' : 'smooth' })
  }
}

// Quem passou o trabalho fala primeiro, e a pessoa responde no balão de baixo.
function ordem(e, p) {
  const decide = e.no === 'aprovar' && atual()?.no === 'aprovar' // aqui quem fala é a tech lead, e o dono responde nos botões
  const o = decide ? { de: 'marta', texto: 'O app está pronto e conferido. Pode ir ao ar?' } : p?.volta ? { de: p.volta.de, texto: p.volta.motivo } : p?.ordem?.texto && p.ordem, el = $('fx-ordem')
  el.hidden = !o || (e.quem === 'dono' && !decide)
  $('fx-resposta').hidden = decide
  const chave = el.hidden ? '' : `${e.no} ${p.passo}`
  if (el.dataset.de === chave) return
  el.dataset.de = chave
  el.classList.toggle('ruim', Boolean(p?.volta))
  if (chave) el.replaceChildren(retrato(o.de), criar('p', {}, criar('b', { textContent: o.de === 'dono' ? 'Você' : nome(o.de) }), criar('span', { textContent: comNomes(o.texto) })))
  for (const x of chave ? [el, $('fx-resposta')] : []) { x.style.animation = 'none'; void x.offsetWidth; x.style.animation = '' } // os balões sobem de novo
}

const falaDoDono = (no) => (no === 'ideia' ? ultimoPedido() || 'Escreva a sua ideia ali em cima e toque em Iniciar.' : DEPOIS_DO_OK.includes(atual()?.no) ? 'Você aprovou, e o app seguiu para a publicação.' : 'Aqui a equipe espera o seu ok antes de publicar.')

function relogio() {
  const conta = situacao.quem && !fila.length && !preso && atual() && !atual().fim
  $('fx-tempo').textContent = conta ? `há ${Math.max(0, Math.round((Date.now() - desde) / 1000))} s nisto` : ''
}
setInterval(() => aberto() && relogio(), 1000)

// ---------- o que espera o dono ----------
function pergunta() {
  const ultima = !vivo() && ultimaParaODono()
  const m = ultima && !(ultima.opcoes && !fechado && (preso ?? atual()?.no) === 'aprovar') && ultima // na aprovação, os botões já estão no painel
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

// A tela apareceu: mostra logo o ponto em que o trabalho está, sem repetir o que passou.
export function abrirFluxo() {
  montar()
  vez++
  tocando = false
  visto = new Map(dados)
  fila = []
  preso = null
  fechado = !situacao.quem && atual()?.no !== 'aprovar'
  desenhado = ''
  limparEstrada()
  mostrar()
}

let ultimoPedido = () => ''
export function ligarFluxo(pedido) {
  ultimoPedido = pedido
  montar()
  $('fx-conversa').addEventListener('click', verConversa)
  $('fx-conversas').addEventListener('click', () => $('abrir-conversas').click())
  $('fx-parar').addEventListener('click', () => $('parar').click())
  $('fx-fechar').addEventListener('click', () => { fechado = true; preso = null; mostrar(); $('fx-corpo').scrollTo({ top: 0, behavior: calmo.matches ? 'auto' : 'smooth' }) })
  $('fx-vivo').addEventListener('click', () => { fechado = false; preso = null; desenhado = ''; mostrar() })
  $('fx-exemplos').append(...Object.entries(EXEMPLOS).map(([texto, pedido]) => criar('button', { type: 'button', textContent: texto, onclick: () => { $('fx-ideia').value = pedido; $('fx-ideia').focus() } })))
  $('fx-pedir').addEventListener('submit', (e) => {
    e.preventDefault()
    const ideia = $('fx-ideia').value.trim(), texto = ideia && $('fx-todos').checked ? `${ideia.replace(/[.!\s]*$/, '')}. Chame a equipe inteira.` : ideia
    if (!texto) return $('fx-ideia').focus()
    $('fx-ideia').value = ''
    $('fx-todos').checked = false
    enviarOrdem(texto)
  })
  new ResizeObserver(() => {
    if (!aberto() || !$('fx-mapa').clientWidth) return
    linhas()
    if (!$('fx-painel').hidden) encostar(preso ?? atual()?.no)
  }).observe($('fx-mapa'))
}

export const buscarFluxo = () => pedirDaqui('/api/fluxo')
