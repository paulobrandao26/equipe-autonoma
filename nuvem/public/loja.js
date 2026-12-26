// A parte da loja: vitrine, painel e propostas. As contas vêm prontas do servidor; aqui só se desenha.
import { $, criar, desenho, enviar, pedir, avisar, confirmar, naLoja, trocarVista, verEquipe } from './app.js'

// Preço por milhão de palavras-pedaço (tokens) no plano pago da Groq, o mais alto que achamos em dez/2026.
const CUSTO = { entrada: 0.33, saida: 0.71 }
const CERTO = 'm5 12.500 4.500 4.500L19 7.500'
const SINAIS = { acabando: 'Acabando', vencendo: 'Vencendo', parado: 'Parado', chegando: 'Chegando', bem: 'Em ordem', falta: 'Em falta' }

const reais = (n) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const cheio = (n) => n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL', maximumFractionDigits: 0 })
const numero = (n) => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })
const dias = (n) => `${numero(n)} ${n === 1 ? 'dia' : 'dias'}`
const dia = (texto, estilo = { day: 'numeric', month: 'short' }) => new Date(`${texto}T12:00`).toLocaleDateString('pt-BR', estilo)
const sinal = (p) => (p.estoque ? p.sinal : 'falta')

let loja = null
let filtro = 'todos'
let vistos = new Map() // o último valor de cada número na tela, para destacar o que mudou

// O fundo de cada produto na prateleira.
const FUNDOS = { cafe: '#f4c99b', arroz: '#a9c4f5', feijao: '#f7d774', leite: '#8fd0e8', oleo: '#a8d8b0', acucar: '#f3a7b8', azeite: '#d3dd7c', refrigerante: '#f7b08a', biscoito: '#f7c531', macarrao: '#8fc7b5', molho: '#fadb9c', farinha: '#c0b2ec', suco: '#e3bfe9', manteiga: '#a9d3f5' }
const retratos = () => criar('div', { className: 'retratos', ariaHidden: 'true' }, ...['clara', 'davi', 'nina'].map((q) => criar('img', { src: `fotos/${q}.svg`, alt: '' })))

const esperando = () => loja.propostas.filter((p) => p.situacao === 'esperando')

export const temLoja = () => Boolean(loja)
export const proposta = (id) => loja?.propostas.find((p) => p.id === id)

export async function buscarLoja() {
  if (!loja) esqueleto()
  try {
    loja = await pedir('/api/loja')
  } catch (erro) {
    if (loja) return avisar(erro.message)
    $('nome-loja').textContent = 'A loja não abriu'
    for (const parte of ['vitrine', 'painel']) {
      $(parte).replaceChildren(criar('div', { className: 'cartao calma' }, criar('img', { src: 'fotos/davi.svg', alt: '' }), criar('div', {}, criar('p', { textContent: erro.message }),
        criar('div', { className: 'ajustes' }, criar('button', { className: 'forte', textContent: 'Tentar de novo', onclick: buscarLoja })))))
    }
    return
  }
  desenhar()
}

function esqueleto() {
  $('vitrine').replaceChildren(criar('ul', { className: 'produtos osso', ariaHidden: 'true' }, ...Array.from({ length: 8 }, () =>
    criar('li', {}, criar('div', { className: 'quadro' }), criar('i'), criar('i')))))
  $('painel').replaceChildren(criar('div', { className: 'osso', ariaHidden: 'true' }, ...Array.from({ length: 6 }, () => criar('i', { className: 'bloco' }))))
}

function desenhar() {
  $('nome-loja').textContent = loja.empresa.nome
  const quando = `Dia ${loja.dia}, ${dia(loja.data, { weekday: 'long', day: 'numeric', month: 'short' })}`
  $('dia-loja').replaceChildren(marcado('dia', quando))
  $('a-decidir').textContent = esperando().length
  $('a-decidir').hidden = !esperando().length
  const foco = [...document.querySelectorAll('#loja button')].indexOf(document.activeElement)
  desenharVitrine()
  desenharPainel()
  if (foco >= 0) document.querySelectorAll('#loja button')[foco]?.focus({ preventScroll: true }) // quem usa o teclado não perde o lugar
  if ($('produto').open) abrirProduto($('produto').dataset.id, true)
  // Cegueira à mudança: o que mudou desde a última vez acende por um instante.
  for (const el of document.querySelectorAll('#loja [data-chave], #produto [data-chave]')) {
    const { chave } = el.dataset
    if (vistos.has(chave) && vistos.get(chave) !== el.textContent) el.animate([{ backgroundColor: '#ffe38a', boxShadow: '0 0 0 4px #ffe38a' }, { backgroundColor: 'transparent', boxShadow: '0 0 0 4px transparent' }], { duration: 1600, easing: 'ease-out' })
  }
  vistos = new Map([...document.querySelectorAll('#loja [data-chave], #produto [data-chave]')].map((el) => [el.dataset.chave, el.textContent]))
}

function marcado(chave, texto, tag = 'span') {
  const el = criar(tag, { className: 'numero', textContent: texto })
  el.dataset.chave = chave
  return el
}

// ---------- vitrine ----------
const preco = (p) => criar('p', { className: 'valor' }, p.precoHoje < p.preco && criar('s', { textContent: reais(p.preco) }), reais(p.precoHoje))
function imagem(p) {
  const el = criar('div', { className: 'quadro' }, criar('img', { src: `produtos/${p.id}.svg`, alt: '' }), p.desconto > 0 && criar('span', { textContent: `${p.desconto}% de desconto` }))
  el.style.backgroundColor = FUNDOS[p.id] ?? ''
  return el
}
const resta = (p, onde) => {
  const el = criar('p', { className: `resta${p.dias < 3 ? ' pouco' : ''}` }, marcado(`${onde}:${p.id}`, p.estoque ? `Restam ${p.estoque}` : 'Em falta'))
  return el
}

// A faixa do alto conta o que está acontecendo e leva ao próximo passo com um toque.
export function desenharFaixa() {
  const n = esperando().length, agora = naLoja(), fila = naLoja('na_fila')
  let partes
  if (agora) {
    partes = ['A equipe está trabalhando', agora.fazendo && agora.quem ? `${{ clara: 'Clara', davi: 'Davi', nina: 'Nina' }[agora.quem] ?? 'A equipe'} está ${agora.fazendo}.` : 'Eles estão chegando.', 'Acompanhar', () => verEquipe(agora.id)]
  } else if (n) partes = [n === 1 ? 'A equipe tem 1 proposta para você' : `A equipe tem ${n} propostas para você`, 'Veja o motivo e a conta de cada uma. Nada acontece sem o seu sim.', 'Decidir', () => trocarVista('painel')]
  else if (fila) partes = [`A equipe deve voltar às ${new Date(fila.volta).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`, 'A cota grátis da IA acabou por agora. A loja continua aberta, e o seu pedido está na fila.']
  else partes = ['Compre algo e veja a equipe reagir', 'Davi cuida do estoque, Nina negocia as compras e Clara fala com você.']
  const [titulo, texto, botao, acao] = partes
  const nova = criar('div', { className: `apresenta${agora ? ' andando' : ''}` }, retratos(), criar('div', {}, criar('b', { textContent: titulo }), criar('p', { textContent: texto })),
    botao && criar('button', { className: 'forte', textContent: botao, onclick: acao }))
  document.querySelector('#vitrine .apresenta')?.replaceWith(nova)
  return nova
}

function desenharVitrine() {
  const secoes = [...new Set(loja.produtos.map((p) => p.secao))]
  $('vitrine').replaceChildren(
    desenharFaixa(),
    criar('p', { className: 'nota', textContent: 'Loja e dados inventados, para demonstração. Nada é cobrado nem entregue.' }),
    ...secoes.flatMap((s) => [criar('h2', { textContent: s }), criar('ul', { className: 'produtos' }, ...loja.produtos.filter((p) => p.secao === s).map((p) =>
      criar('li', { className: p.estoque ? '' : 'acabou' },
        criar('button', { className: 'ver', onclick: () => abrirProduto(p.id) }, imagem(p), criar('b', { textContent: p.nome }), criar('small', { textContent: p.tamanho })),
        preco(p), resta(p, 'vitrine'),
        criar('button', { className: 'comprar forte', textContent: 'Comprar', ariaLabel: `Comprar 1 ${p.nome}`, disabled: !p.estoque, onclick: () => comprar(p, 1) }))))]))
}

function abrirProduto(id, denovo) {
  const p = loja.produtos.find((x) => x.id === id)
  const quer = denovo ? Number($('produto').querySelector('input')?.value) || 1 : 1
  const quantos = criar('input', { type: 'number', min: 1, max: p.estoque, value: Math.min(quer, p.estoque || 1), inputMode: 'numeric', ariaLabel: 'Quantidade' })
  const botao = criar('button', { className: 'forte', disabled: !p.estoque, onclick: () => comprar(p, Number(quantos.value)) })
  const somar = (n) => {
    quantos.value = Math.max(1, Math.min(p.estoque, (Number(quantos.value) || 1) + n))
    botao.textContent = p.estoque ? `Comprar por ${reais(quantos.value * p.precoHoje)}` : 'Em falta'
  }
  quantos.addEventListener('change', () => somar(0))
  somar(0)
  const linhas = { Tamanho: p.tamanho, ...p.ficha, Validade: p.vence === null ? 'Sem unidades agora' : `Vence em ${dias(p.vence)}`, 'Dura fechado': `Cerca de ${dias(p.validade)}` }
  $('produto').dataset.id = id
  $('produto').replaceChildren(
    criar('header', {}, criar('h2', { id: 'nome-produto', textContent: `${p.nome} ${p.tamanho}` }), criar('button', { textContent: 'Fechar', onclick: () => $('produto').close() })),
    criar('div', { className: 'corpo' }, imagem(p), criar('div', {}, criar('p', { textContent: p.descricao }), preco(p), resta(p, 'produto'),
      criar('div', { className: 'levar' }, criar('div', { className: 'quantos' },
        criar('button', { textContent: '−', ariaLabel: 'Menos um', onclick: () => somar(-1) }), quantos, criar('button', { textContent: '+', ariaLabel: 'Mais um', onclick: () => somar(1) })), botao),
      criar('p', { className: 'nota', textContent: 'Compra de demonstração. Nada é cobrado.' }),
      criar('table', { className: 'ficha' }, criar('caption', { className: 'so-leitor', textContent: 'Especificações' }), criar('tbody', {}, ...Object.entries(linhas).map(([nome, valor]) =>
        criar('tr', {}, criar('th', { scope: 'row', textContent: nome }), criar('td', { textContent: valor }))))))))
  if (!denovo) $('produto').showModal()
}

async function comprar(p, qtd) {
  // A tela responde na hora; se o servidor recusar, volta ao que era.
  const antes = p.estoque
  $('produto').close()
  if (qtd >= 1 && qtd <= p.estoque) {
    p.estoque -= qtd
    desenhar()
  }
  try {
    const r = await enviar('/api/loja/compra', { produto: p.id, qtd })
    if (r.chamou) avisar(r.texto, 'Ver a equipe', () => verEquipe(naLoja()?.id))
    else avisar(r.texto)
  } catch (erro) {
    p.estoque = antes
    desenhar()
    avisar(erro.message)
  }
}

// ---------- propostas ----------
export function cartaoProposta(inicial) {
  const x = proposta(inicial.id) ?? { ...inicial, situacao: loja ? 'trocada' : inicial.situacao }
  const compra = x.tipo === 'compra'
  const titulo = compra ? `Comprar da ${x.quem}` : `Promoção de ${x.itens[0].nome}`
  const decidir = (aprovar) => async (e) => {
    const botoes = e.currentTarget.parentElement.children
    for (const b of botoes) b.disabled = true
    e.currentTarget.textContent = aprovar ? 'Aprovando' : 'Recusando'
    try {
      avisar((await enviar(`/api/loja/propostas/${x.id}`, { aprovar })).texto)
    } catch (erro) {
      avisar(erro.message)
      buscarLoja()
    }
  }
  const fins = { aprovada: 'Você aprovou', recusada: 'Você recusou', trocada: 'Encerrada: a equipe fez uma proposta mais nova ou a loja recomeçou' }
  return criar('article', { className: `proposta ${x.tipo}` }, criar('h3', { textContent: titulo }),
    criar('ul', {}, ...x.itens.map((i) => criar('li', {}, compra ? `${i.qtd} de ${i.nome}, ${reais(i.preco)} cada` : `${i.desconto}% de desconto por ${dias(x.dias)}`, criar('p', { textContent: i.motivo })))),
    compra && criar('p', { className: 'total', textContent: `Total ${reais(x.total)}${x.frete ? `, com ${reais(x.frete)} de frete` : ', frete grátis'}. Prometem entregar em ${dias(x.prazo)}.` }),
    x.evitado > 0 && criar('p', { className: 'ganho', textContent: `Evita perder cerca de ${cheio(x.evitado)}` }),
    x.situacao === 'esperando'
      ? criar('div', { className: 'acoes' }, criar('button', { className: 'forte', textContent: compra ? `Aprovar ${reais(x.total)}` : 'Aprovar promoção', onclick: decidir(true) }), criar('button', { textContent: 'Recusar', onclick: decidir(false) }))
      : criar('p', { className: 'resolvida', textContent: fins[x.situacao] }))
}

// ---------- painel ----------
const secao = (titulo, ...partes) => criar('section', {}, criar('h2', { textContent: titulo }), ...partes)

function resumo() {
  const semana = loja.receitas.slice(-7).reduce((s, r) => s + r.valor, 0)
  const { evitado, perdidoFalta, perdidoVencido } = loja.contas
  const quadro = (titulo, chave, valor, nota, cor = true) => criar('div', { className: cor ? '' : 'neutro' }, criar('dt', { textContent: titulo }), criar('dd', {}, marcado(chave, valor), criar('small', { textContent: nota })))
  return criar('div', {},
    criar('dl', { className: 'quadros cores' },
      quadro('Prejuízo evitado', 'evitado', cheio(evitado), 'estimativa do que você aprovou', evitado > 0),
      quadro('Prejuízo que aconteceu', 'perdido', cheio(perdidoFalta + perdidoVencido), `${cheio(perdidoFalta)} por falta, ${cheio(perdidoVencido)} vencidos`, perdidoFalta + perdidoVencido > 0),
      quadro('Vendas em 7 dias', 'semana', cheio(semana), `hoje, ${cheio(loja.receitaHoje)}`),
      quadro('Dinheiro em estoque', 'parado', cheio(loja.valorEstoque), 'pelo preço de compra')),
    criar('details', {}, criar('summary', { textContent: 'Como calculamos o prejuízo evitado' }),
      criar('p', { className: 'nota', textContent: 'Comparamos com uma loja que só compra quando a prateleira fica vazia. Ela passaria os dias da entrega sem vender. Prejuízo evitado = dias que não vai faltar × quanto vende por dia × lucro por unidade. Na promoção, conta o que seria jogado fora e agora é vendido com desconto. É uma estimativa feita na hora em que você aprova.' })))
}

function decisoes() {
  const abertas = esperando()
  return secao('Esperando a sua decisão', abertas.length
    ? criar('div', { className: 'propostas' }, ...abertas.map(cartaoProposta))
    : criar('div', { className: 'cartao calma' }, criar('img', { src: 'fotos/clara.svg', alt: '' }), criar('div', {}, criar('p', { textContent: 'Nada para decidir agora. Se algo acabar ou for vencer, a Clara chama você.' }),
      criar('div', { className: 'ajustes' }, criar('button', { textContent: 'Pedir que a equipe olhe o estoque', onclick: (e) => agir(e, '/api/loja/chamar') })))))
}

function repor() {
  const lista = loja.produtos.filter((p) => ['acabando', 'falta'].includes(sinal(p))).sort((a, b) => a.dias - b.dias)
  return secao('O que falta comprar', criar('div', { className: 'cartao' }, lista.length ? criar('ul', { className: 'simples' }, ...lista.map((p) => {
    const boas = p.opcoes.filter((o) => o.chegaATempo)
    return criar('li', {}, `${p.nome} ${p.tamanho}: ${p.estoque ? `acaba em ${dias(p.dias)}` : 'acabou'}`,
      criar('small', { textContent: `${boas.length ? `${boas.length} de ${p.opcoes.length} fornecedores entregam a tempo` : 'Nenhum fornecedor entrega antes de acabar'}${p.proposta ? '. A proposta está esperando você' : ''}${p.obs ? `. ${p.obs}` : ''}` }))
  })) : criar('p', { textContent: 'Nenhum produto acabando.' })))
}

function estoque() {
  const filtros = { todos: 'Todos', acabando: 'Acabando', vencendo: 'Vencendo', parado: 'Parados' }
  const passa = (p) => filtro === 'todos' || sinal(p) === filtro || (filtro === 'acabando' && sinal(p) === 'falta')
  const lista = loja.produtos.filter(passa).sort((a, b) => a.dias - b.dias)
  const linhas = lista.map((p) => {
    const cheia = criar('i', { className: sinal(p) })
    cheia.style.width = `${Math.min(100, (p.dias / 30) * 100)}%`
    const nota = p.sobra ? `${p.sobra} vão vencer sem vender` : p.aCaminho ? `${p.aCaminho} chegando em ${dias(p.chegaEm)}` : ''
    return criar('tr', {}, criar('th', { scope: 'row' }, p.nome, criar('small', { textContent: p.tamanho })),
      criar('td', {}, marcado(`estoque:${p.id}`, String(p.estoque)), criar('small', { className: 'ritmo', textContent: `vende ${numero(p.media)} por dia` })),
      criar('td', {}, dias(p.dias), criar('span', { className: 'regua' }, cheia)),
      criar('td', {}, criar('span', { className: `sinal ${sinal(p)}`, textContent: SINAIS[sinal(p)] }), nota && criar('small', { textContent: nota })))
  })
  const vazia = () => criar('tr', {}, criar('td', { colSpan: 4, textContent: 'Nenhum produto nesta situação.' }))
  return secao('Estoque', criar('div', { className: 'filtros' }, ...Object.entries(filtros).map(([id, texto]) => {
    const b = criar('button', { textContent: texto, onclick: () => { filtro = id; desenharPainel() } })
    b.setAttribute('aria-pressed', String(filtro === id))
    return b
  })), criar('div', { className: 'cartao' }, criar('table', { className: 'estoque' },
    criar('thead', {}, criar('tr', {}, ...['Produto', 'Tem', 'Dura', 'Situação'].map((t) => criar('th', { scope: 'col', textContent: t })))),
    criar('tbody', {}, ...(linhas.length ? linhas : [vazia()])))))
}

function svg(tag, dados, ...filhos) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [k, v] of Object.entries(dados)) el.setAttribute(k, v)
  el.append(...filhos)
  return el
}

function vendas() {
  const cabe = $('painel').clientWidth
  const L = Math.max(300, Math.min(600, matchMedia('(min-width: 75rem)').matches ? cabe / 2 - 70 : cabe - 64)), A = 176, ESQ = 58, BASE = A - 22
  const maior = Math.max(...loja.receitas.map((r) => r.valor))
  const passo = [100, 200, 250, 500, 1000, 2000, 2500, 5000].find((p) => maior / p <= 4) ?? 10_000
  const topo = Math.ceil(maior / passo) * passo
  const y = (v) => BASE - (v / topo) * (BASE - 8)
  const vao = (L - ESQ) / loja.receitas.length
  const dica = criar('div', { className: 'dica', hidden: true })
  const eixos = Array.from({ length: topo / passo + 1 }, (_, i) => i * passo).flatMap((v) => {
    const t = svg('text', { x: ESQ - 8, y: y(v) + 4, 'text-anchor': 'end' })
    t.textContent = cheio(v).replace(/\s/, ' ')
    return [svg('line', { x1: ESQ, x2: L, y1: y(v), y2: y(v) }), t]
  })
  const colunas = loja.receitas.map((r, i) => {
    const x = ESQ + i * vao, w = Math.max(4, vao - 4), h = BASE - y(r.valor), q = Math.min(4, h)
    const g = svg('g', { tabindex: -1, role: 'img', 'aria-label': `${dia(r.data)}: ${cheio(r.valor)}` },
      svg('rect', { x, y: 0, width: vao, height: BASE, fill: 'transparent' }),
      svg('path', { class: 'coluna', d: `M${x + 2} ${BASE}v${q - h}q0 ${-q} ${q} ${-q}h${w - 2 * q}q${q} 0 ${q} ${q}v${h - q}z` }))
    const mostrar = () => {
      dica.hidden = false
      dica.textContent = `${dia(r.data, { weekday: 'short', day: 'numeric', month: 'short' })}: ${cheio(r.valor)}`
      dica.style.left = `${Math.min(82, Math.max(18, ((x + vao / 2) / L) * 100))}%`
    }
    g.addEventListener('pointerenter', mostrar)
    g.addEventListener('focus', mostrar)
    g.addEventListener('pointerleave', () => { dica.hidden = true })
    return g
  })
  const datas = [0, 14, 29].filter((i) => loja.receitas[i]).map((i) => {
    const t = svg('text', { x: ESQ + i * vao + vao / 2, y: A - 4, 'text-anchor': i === 29 ? 'end' : i ? 'middle' : 'start' })
    t.textContent = dia(loja.receitas[i].data)
    return t
  })
  return secao('Vendas por dia, últimos 30 dias', criar('div', { className: 'cartao grafico' }, svg('svg', { viewBox: `0 0 ${L} ${A}` }, ...eixos, ...colunas, ...datas), dica,
    criar('details', {}, criar('summary', { textContent: 'Ver em tabela' }), criar('table', { className: 'ficha' }, criar('tbody', {}, ...[...loja.receitas].reverse().map((r) =>
      criar('tr', {}, criar('th', { scope: 'row', textContent: dia(r.data) }), criar('td', { textContent: cheio(r.valor) }))))))))
}

function prazos() {
  const maior = Math.max(...loja.fornecedores.map((f) => Math.max(f.prometido, f.real ?? 0)))
  const barra = (valor) => {
    const i = criar('i')
    i.style.width = `${(valor / maior) * 70}%`
    return criar('div', {}, i, dias(valor))
  }
  return secao('Fornecedores cumprem o prazo?', criar('div', { className: 'cartao' },
    criar('p', { className: 'legenda' }, criar('span', { textContent: 'Prometido' }), criar('span', { textContent: 'De verdade, em média' })),
    criar('ul', { className: 'prazos' }, ...loja.fornecedores.map((f) => criar('li', {}, criar('b', { textContent: f.nome }), ' ',
      criar('small', { textContent: f.entregas ? `${f.atrasos} de ${f.entregas} entregas atrasaram` : 'nunca entregou aqui' }), barra(f.prometido), f.real && barra(f.real))))))
}

function entregas() {
  const nome = (id) => loja.produtos.find((p) => p.id === id).nome
  const vindo = loja.pedidos.filter((p) => !p.chegou)
  return secao('Entregas a caminho', criar('div', { className: 'cartao' }, vindo.length ? criar('ul', { className: 'simples' }, ...vindo.map((p) =>
    criar('li', {}, p.itens.map((i) => `${i.qtd} de ${nome(i.produto)}`).join(', '), criar('small', {
      textContent: `${loja.fornecedores.find((f) => f.id === p.fornecedor).nome}, ${p.previstoEm > 0 ? `prometido para daqui a ${dias(p.previstoEm)}` : p.previstoEm ? `atrasado há ${dias(-p.previstoEm)}` : 'prometido para hoje'}. ${reais(p.total)}`,
    })))) : criar('p', { textContent: 'Nenhuma entrega a caminho.' })))
}

function recados() {
  return loja.recados.length > 0 && secao('Recados dos fornecedores', criar('div', { className: 'cartao' }, criar('ul', { className: 'simples' }, ...loja.recados.map((r) =>
    criar('li', {}, r.texto, criar('small', { textContent: `${r.nome}, dia ${r.dia}` }))))))
}

function prova() {
  const [ultima] = loja.medicoes
  const botao = criar('button', { textContent: loja.medindo ? 'Prova em andamento' : 'Fazer a prova de novo', disabled: loja.medindo, onclick: (e) => agir(e, '/api/loja/medir') })
  const explica = criar('p', { className: 'nota', textContent: 'Há 10 problemas escondidos de propósito nos dados do dia 0. A equipe trabalha sem saber quais são, e o programa corrige sozinho. A coluna do meio mostra um sistema comum, sem IA, com os mesmos números.' })
  if (!ultima) return secao('Prova da equipe', criar('div', { className: 'cartao' }, explica, criar('div', { className: 'ajustes' }, Object.assign(botao, { textContent: loja.medindo ? 'Prova em andamento' : 'Fazer a prova' }))))
  const certas = ultima.itens.filter((i) => i.acertou).length, regras = ultima.itens.filter((i) => i.regras).length
  const custo = (ultima.uso.entrada * CUSTO.entrada + ultima.uso.saida * CUSTO.saida) / 1e6
  const nota = (v) => criar('td', { className: v ? 'sim' : 'nao', textContent: v ? 'Acertou' : 'Errou' })
  const quadro = (t, v, n) => criar('div', {}, criar('dt', { textContent: t }), criar('dd', {}, v, criar('small', { textContent: n })))
  return secao('Prova da equipe', criar('dl', { className: 'quadros cores' },
    quadro('Equipe', `${certas} de ${ultima.itens.length}`, 'problemas resolvidos'),
    quadro('Sistema sem IA', `${regras} de ${ultima.itens.length}`, 'nos mesmos dados'),
    quadro('Alarmes falsos', String(ultima.alarmes), 'mexeu no que estava bem'),
    quadro('Custo de IA', `US$ ${custo.toLocaleString('pt-BR', { minimumFractionDigits: 4, maximumFractionDigits: 4 })}`, 'se fosse pago; hoje é grátis')),
  criar('div', { className: 'cartao espaco' }, explica, criar('table', { className: 'prova' },
    criar('thead', {}, criar('tr', {}, ...['Problema', 'Sem IA', 'Equipe'].map((t) => criar('th', { scope: 'col', textContent: t })))),
    criar('tbody', {}, ...ultima.itens.map((i) => criar('tr', {}, criar('th', { scope: 'row' }, i.nome, criar('small', { className: 'resposta', textContent: `Certo: ${i.certo.toLowerCase()}` })), nota(i.regras), nota(i.acertou))))),
  criar('p', { className: 'nota', textContent: `Feita em ${new Date(ultima.quando).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}, em ${Math.round(ultima.segundos)} s, com ${ultima.uso.pedidos} perguntas à IA.${loja.medicoes.length > 1 ? ` Provas anteriores: ${loja.medicoes.slice(1, 6).map((m) => `${m.itens.filter((i) => i.acertou).length}/${m.itens.length}`).join(', ')}.` : ''}` }),
  criar('div', { className: 'ajustes' }, botao)))
}

function historico() {
  return secao('O que aconteceu', criar('div', { className: 'cartao' }, loja.movimentos.length
    ? criar('ul', { className: 'simples' }, ...loja.movimentos.slice(0, 12).map((m) => criar('li', {}, m.texto, criar('small', { textContent: `Dia ${m.dia}` }))))
    : criar('p', { textContent: 'Nada ainda. Compre algo na vitrine ou avance um dia.' })),
  criar('div', { className: 'ajustes' },
    criar('button', { textContent: loja.rotina ? 'Desligar a rotina das 8h' : 'Ligar a rotina das 8h', onclick: (e) => agir(e, '/api/loja/rotina', { ligada: !loja.rotina }) }),
    criar('button', { textContent: 'Recomeçar a loja', onclick: () => confirmar('Recomeçar a loja?', 'Estoque, pedidos e números voltam ao dia 0. As conversas e as provas ficam guardadas.', 'Recomeçar', 'Deixar como está', (e) => agir(e, '/api/loja/recomecar'), true) }),
    criar('p', { className: 'nota', textContent: loja.rotina ? 'Todo dia às 8h passa um dia na loja, e a equipe olha o que mudou.' : 'A loja só anda quando você tocar em Avançar um dia.' })))
}

function desenharPainel() {
  // Guarda o que estava aberto: a tela se redesenha a cada novidade.
  const abertos = [...$('painel').querySelectorAll('details')].map((d) => d.open)
  $('painel').replaceChildren(...[decisoes(), secao('Resumo', resumo()), repor(), estoque(),
    criar('div', { className: 'duas' }, vendas(), prazos()), criar('div', { className: 'duas' }, entregas(), recados()), prova(), historico()]
    .map((p) => (p.classList.contains('duas') && [...p.childNodes].forEach((n) => n.nodeType === 3 && n.remove()), p)))
  ;[...$('painel').querySelectorAll('details')].forEach((d, i) => { d.open = abertos[i] ?? false })
}

async function agir(evento, caminho, corpo = {}) {
  const botao = evento.currentTarget
  botao.disabled = true
  try {
    const { texto } = await enviar(caminho, corpo)
    if (texto) avisar(texto)
  } catch (erro) {
    avisar(erro.message)
  }
  botao.disabled = false
  buscarLoja()
}

// O app.js chama depois de pronto: os dois arquivos se usam, e este carrega primeiro.
export function ligarLoja() {
  $('passar-dia').addEventListener('click', (e) => agir(e, '/api/loja/dia'))
  for (const b of $('abas').children) b.addEventListener('click', () => trocarVista(b.dataset.vista))
}
