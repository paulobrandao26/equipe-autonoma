// As contas da loja. São todas daqui, em código comum e sem IA: o painel e os agentes leem os mesmos números.
import { A_CAMINHO, EMPRESA, FORNECEDORES, GABARITO, PRODUTOS, RECADOS, TRANQUILOS, VOLTA_DOS_RECADOS } from './dados.js'

const HISTORICO = 60 // dias de venda guardados
const RECENTES = 14 // dias usados na média
const FOLGA = 2 // dias de segurança além do prazo de entrega
const COBRIR = 14 // cada compra dura mais ou menos isto
const PARADO = 90
const SEMANA = [0.6, 0.9, 0.95, 1, 1.05, 1.2, 1.3] // domingo a sábado
const DIA = 86_400_000

const soma = (lista, valor = (x) => x) => lista.reduce((s, x) => s + valor(x), 0)
const reais = (n) => Math.round(n * 100) / 100
export const dinheiro = (n) => `R$ ${n.toFixed(2).replace('.', ',').replace(/\B(?=(\d{3})+,)/g, '.')}`
const achar = (lista, id) => lista.find((x) => x.id === id)

// Sorteio que dá sempre o mesmo resultado para o mesmo dia: a prova pode ser repetida e comparada.
function sorte(...chaves) {
  let h = 2166136261
  for (const letra of chaves.join('|')) h = Math.imul(h ^ letra.charCodeAt(0), 16777619)
  h = Math.imul(h ^ (h >>> 15), 2246822507)
  h = Math.imul(h ^ (h >>> 13), 3266489909)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}

const dataDo = (e, dia) => new Date(Date.parse(e.inicio) + dia * DIA)
export const data = (e, dia) => dataDo(e, dia).toISOString().slice(0, 10)

function procura(e, p, dia) {
  const base = p.vende * SEMANA[dataDo(e, dia).getUTCDay()] * (0.75 + 0.5 * sorte(e.semente, p.id, dia))
  const promocao = p.desconto && dia <= p.desconto.ate ? 1 + p.desconto.pct / 25 : 1
  return Math.round(base * promocao)
}

export function criarLoja({ inicio, semente = 'boa-mesa', proximo = 1 }) {
  const e = { inicio, semente, dia: 0, proximo, pedidos: [], propostas: [], recados: [], movimentos: [], vistos: {}, contas: { evitado: 0, perdidoFalta: 0, perdidoVencido: 0, faturado: 0, gasto: 0 } }
  e.fornecedores = FORNECEDORES.map((f) => ({ ...f, precos: { ...f.precos }, historico: [...f.historico] }))
  e.produtos = PRODUTOS.map(({ lotes, pico, ...p }) => {
    const custo = Math.min(...FORNECEDORES.flatMap((f) => f.precos[p.id] ?? []))
    const vendas = Array.from({ length: HISTORICO }, (_, i) => procura(e, p, i - HISTORICO))
    if (pico) vendas[HISTORICO + pico[0]] = pico[1]
    return { ...p, custo, vendas, faltou: Array(HISTORICO).fill(0), hoje: 0, faltouHoje: 0, desconto: null, pico: pico && { dia: pico[0], qtd: pico[1], motivo: pico[2] }, lotes: lotes.map(([qtd, vence]) => ({ qtd, vence })) }
  })
  e.receitas = Array.from({ length: HISTORICO }, (_, i) => reais(soma(e.produtos, (p) => p.vendas[i] * p.preco)))
  for (const [fornecedor, produto, qtd, chega] of A_CAMINHO) {
    const preco = achar(e.fornecedores, fornecedor).precos[produto]
    e.pedidos.push({ id: e.proximo++, fornecedor, itens: [{ produto, qtd, preco }], frete: 0, total: reais(qtd * preco), dia: -1, previsto: chega, chega, origem: 'dono' })
  }
  receberRecados(e)
  return e
}

const anotar = (e, tipo, texto) => {
  e.movimentos.unshift({ dia: e.dia, tipo, texto })
  e.movimentos.length = Math.min(e.movimentos.length, 80)
}

function receberRecados(e) {
  const novos = RECADOS.filter((r) => r.dia === e.dia || (e.dia > VOLTA_DOS_RECADOS && r.dia > 0 && (e.dia - r.dia) % VOLTA_DOS_RECADOS === 0))
  e.recados = [...novos.map((r) => ({ ...r, id: e.proximo++, dia: e.dia })), ...e.recados].slice(0, 12)
  return novos.length
}

// ---------- vender e receber ----------
const estoque = (p) => soma(p.lotes, (l) => l.qtd)

function tirar(p, qtd) {
  // Sai primeiro o que vence primeiro.
  p.lotes.sort((a, b) => a.vence - b.vence)
  let falta = qtd
  for (const l of p.lotes) {
    const sai = Math.min(l.qtd, falta)
    l.qtd -= sai
    falta -= sai
  }
  p.lotes = p.lotes.filter((l) => l.qtd > 0)
  return qtd - falta
}

const precoHoje = (e, p) => reais(p.desconto && e.dia <= p.desconto.ate ? p.preco * (1 - p.desconto.pct / 100) : p.preco)

function sair(e, p, querem) {
  const vendeu = tirar(p, querem)
  const valor = reais(vendeu * precoHoje(e, p))
  p.hoje += vendeu
  p.faltouHoje += querem - vendeu
  e.receitaHoje = reais((e.receitaHoje ?? 0) + valor)
  e.contas.faturado = reais(e.contas.faturado + valor)
  e.contas.perdidoFalta = reais(e.contas.perdidoFalta + (querem - vendeu) * (p.preco - p.custo))
  return { vendeu, faltou: querem - vendeu, valor }
}

// O cliente compra na vitrine. É de mentira: nada é cobrado, mas o estoque baixa.
export function vender(e, produto, qtd) {
  const p = achar(e.produtos, produto)
  if (!p || !Number.isInteger(qtd) || qtd < 1 || qtd > 999) throw new Error('Escolha uma quantidade de 1 a 999.')
  if (!estoque(p)) throw new Error(`${p.nome} está em falta.`)
  if (qtd > estoque(p)) throw new Error(`Só há ${estoque(p)} de ${p.nome} no estoque.`)
  const r = sair(e, p, qtd)
  anotar(e, 'venda', `Um cliente comprou ${qtd} de ${p.nome}, ${dinheiro(r.valor)}.`)
  return `Compra feita: ${qtd} de ${p.nome} por ${dinheiro(r.valor)}. ${estoque(p) ? `Restam ${estoque(p)} na prateleira.` : 'Era o último da prateleira.'}`
}

const efeitos = (e, fornecedor) => e.recados.filter((r) => r.de === fornecedor)

function comprar(e, { fornecedor, itens, origem }) {
  const f = achar(e.fornecedores, fornecedor)
  let atraso = sorte(e.semente, 'atraso', f.id, e.dia) < f.chance ? f.atraso : 0
  for (const r of efeitos(e, f.id)) {
    if (r.efeito.atraso && e.dia - r.dia < 7) atraso += r.efeito.atraso
    for (const i of itens) {
      const volta = r.dia + (r.efeito.falta?.[i.produto] ?? 0)
      if (volta > e.dia) atraso = Math.max(atraso, volta - e.dia)
    }
  }
  // A nota vem com o preço de verdade: a tabela, ou o que o fornecedor avisou no recado mais novo.
  const certos = itens.map((i) => {
    const preco = efeitos(e, f.id).find((r) => r.efeito.preco?.[i.produto])?.efeito.preco[i.produto] ?? f.precos[i.produto]
    f.precos[i.produto] = preco
    return { produto: i.produto, qtd: i.qtd, preco }
  })
  const pedido = { id: e.proximo++, fornecedor: f.id, itens: certos, frete: f.frete, total: reais(soma(certos, (i) => i.qtd * i.preco) + f.frete), dia: e.dia, previsto: e.dia + f.prazo, chega: e.dia + f.prazo + atraso, origem }
  e.pedidos.unshift(pedido)
  e.contas.gasto = reais(e.contas.gasto + pedido.total)
  anotar(e, 'compra', `Pedido ${pedido.id} feito à ${f.nome}: ${certos.map((i) => `${i.qtd} de ${achar(e.produtos, i.produto).nome}`).join(', ')}. Total ${dinheiro(pedido.total)}.`)
  return pedido
}

export function passarDia(e) {
  const fatos = []
  for (const p of e.produtos) {
    const r = sair(e, p, procura(e, p, e.dia))
    if (r.faltou) fatos.push(`Faltou ${p.nome}: ${r.faltou} ${r.faltou === 1 ? 'pedido ficou' : 'pedidos ficaram'} sem atender.`)
    p.vendas = [...p.vendas.slice(1), p.hoje]
    p.faltou = [...p.faltou.slice(1), p.faltouHoje]
    p.hoje = p.faltouHoje = 0
    if (p.pico) p.pico.dia--
  }
  const vendido = e.receitaHoje
  e.receitas = [...e.receitas.slice(1), vendido]
  e.receitaHoje = 0
  e.dia++
  for (const pedido of e.pedidos.filter((x) => !x.chegou && x.chega <= e.dia)) {
    const f = achar(e.fornecedores, pedido.fornecedor)
    pedido.chegou = e.dia
    f.historico = [...f.historico, e.dia - pedido.dia].slice(-12)
    for (const i of pedido.itens) {
      const p = achar(e.produtos, i.produto)
      p.custo = i.preco
      p.lotes.push({ qtd: i.qtd, vence: e.dia + p.validade })
    }
    const atraso = e.dia - pedido.previsto
    fatos.push(`Chegou o pedido ${pedido.id}, da ${f.nome}${atraso > 0 ? `, com ${atraso} ${atraso === 1 ? 'dia' : 'dias'} de atraso` : ''}.`)
  }
  for (const p of e.produtos) {
    const venceu = soma(p.lotes.filter((l) => l.vence <= e.dia), (l) => l.qtd)
    if (venceu) {
      p.lotes = p.lotes.filter((l) => l.vence > e.dia)
      e.contas.perdidoVencido = reais(e.contas.perdidoVencido + venceu * p.custo)
      fatos.push(`Venceram ${venceu} de ${p.nome}: ${dinheiro(venceu * p.custo)} jogados fora.`)
    }
    if (p.desconto && e.dia > p.desconto.ate) p.desconto = null
  }
  const recados = receberRecados(e)
  if (recados) fatos.push(recados === 1 ? 'Chegou um recado de fornecedor.' : `Chegaram ${recados} recados de fornecedores.`)
  for (const f of fatos) anotar(e, 'dia', f)
  e.pedidos = e.pedidos.filter((x) => !x.chegou || e.dia - x.chegou < 30)
  return { vendido, fatos, recados }
}

// ---------- a análise ----------
export function analisar(e) {
  const produtos = e.produtos.map((p) => {
    const tem = estoque(p)
    const recentes = p.vendas.slice(-RECENTES).map((v, i) => v + p.faltou.slice(-RECENTES)[i])
    const media = Math.max(0.1, soma(recentes) / RECENTES)
    const chegando = e.pedidos.filter((x) => !x.chegou && x.itens.some((i) => i.produto === p.id))
    const aCaminho = soma(chegando, (x) => soma(x.itens.filter((i) => i.produto === p.id), (i) => i.qtd))
    const dias = tem / media
    // Quanto sobra de cada lote no vencimento, vendendo no ritmo de hoje e tirando antes o que vence antes.
    let antes = 0, sobra = 0
    for (const l of [...p.lotes].sort((a, b) => a.vence - b.vence)) {
      antes += l.qtd
      if (l.vence - e.dia <= 15) sobra = Math.max(sobra, Math.round(antes - media * (l.vence - e.dia)))
    }
    const vence = Math.min(...p.lotes.map((l) => l.vence - e.dia))
    const opcoes = e.fornecedores.filter((f) => f.precos[p.id]).map((f) => {
      const real = f.historico.length ? soma(f.historico) / f.historico.length : null
      const prazo = real ?? f.prazo
      const quer = Math.ceil(media * (prazo + COBRIR) - tem - aCaminho)
      const cabe = Math.floor(media * p.validade * 0.7) // mais que isto venceria na prateleira
      const qtd = Math.max(Math.ceil(f.minimo / f.precos[p.id]), Math.min(quer, cabe), 1)
      return { fornecedor: f.id, nome: f.nome, preco: f.precos[p.id], prometido: f.prazo, real: real && Math.round(real * 10) / 10, atrasos: f.historico.filter((d) => d > f.prazo).length, entregas: f.historico.length, frete: f.frete, minimo: f.minimo, qtd, chegaATempo: prazo <= dias }
    })
    const seguro = opcoes.filter((o) => o.real)
    const espera = Math.min(...(seguro.length ? seguro : opcoes).map((o) => o.real ?? o.prometido))
    const previsto = Math.min(...chegando.map((x) => Math.max(x.previsto, e.dia + 1) - e.dia))
    const sinal = sobra > 0 && !p.desconto ? 'vencendo'
      : (tem + aCaminho) / media < espera + FOLGA && !sobra ? 'acabando'
        : dias > PARADO ? 'parado' : aCaminho && dias < espera + FOLGA ? 'chegando' : 'bem'
    const proposta = e.propostas.some((x) => x.situacao === 'esperando' && x.itens.some((i) => i.produto === p.id))
    return {
      id: p.id, nome: p.nome, tamanho: p.tamanho, preco: p.preco, precoHoje: precoHoje(e, p), custo: p.custo, estoque: tem, media: Math.round(media * 10) / 10, dias: Math.round(dias * 10) / 10, aCaminho, chegaEm: aCaminho ? previsto : null,
      vence: Number.isFinite(vence) ? vence : null, sobra: Math.max(0, sobra), desconto: p.desconto?.pct ?? 0, sinal, obs: p.obs ?? '', proposta, opcoes,
      pico: p.pico && p.pico.dia >= -RECENTES ? { ha: -p.pico.dia, qtd: p.pico.qtd, motivo: p.pico.motivo, mediaSem: Math.round(Math.max(0.1, media - p.pico.qtd / RECENTES) * 10) / 10 } : null,
    }
  })
  return { empresa: EMPRESA, dia: e.dia, data: data(e, e.dia), produtos, recados: e.recados.filter((r) => e.dia - r.dia < 5).map((r) => ({ id: r.id, de: r.de, nome: achar(e.fornecedores, r.de).nome, dia: r.dia, texto: r.texto })) }
}

// O que ainda pede uma decisão. Só isto acorda a equipe: a IA não gasta cota à toa.
export function pendencias(e) {
  return analisar(e).produtos.filter((p) => ['acabando', 'vencendo', 'parado'].includes(p.sinal) && !p.proposta && !(e.vistos[p.id] > e.dia)).map((p) => p.id)
}

export function painel(e) {
  const a = analisar(e)
  return {
    ...a, produtos: a.produtos.map((p) => { const { secao, descricao, ficha, validade } = achar(e.produtos, p.id); return { ...p, secao, descricao, ficha, validade } }),
    contas: e.contas, receitas: e.receitas.slice(-30).map((valor, i) => ({ data: data(e, e.dia - 30 + i), valor })), receitaHoje: e.receitaHoje ?? 0,
    valorEstoque: reais(soma(e.produtos, (p) => estoque(p) * p.custo)),
    fornecedores: e.fornecedores.map((f) => ({ id: f.id, nome: f.nome, prometido: f.prazo, real: f.historico.length ? Math.round(soma(f.historico) / f.historico.length * 10) / 10 : null, entregas: f.historico.length, atrasos: f.historico.filter((d) => d > f.prazo).length })),
    // A tela não sabe quando a entrega vai chegar de verdade, só o que foi prometido.
    pedidos: e.pedidos.slice(0, 30).map(({ chega, ...x }) => ({ ...x, previstoEm: x.previsto - e.dia })),
    propostas: e.propostas.slice(0, 60), uso: e.uso ?? null, movimentos: e.movimentos.slice(0, 40),
  }
}

// ---------- propostas da equipe ----------
// A mesma conta vale para o painel e para a conversa, e é explicada na tela.
function evitado(e, tipo, fornecedor, itens) {
  const a = analisar(e)
  return reais(soma(itens, (i) => {
    const p = achar(a.produtos, i.produto)
    if (tipo === 'promocao') return Math.max(0, Math.min(p.sobra, p.media * (i.desconto / 25) * Math.max(0, p.vence))) * Math.max(0, p.preco * (1 - i.desconto / 100))
    const o = p.opcoes.find((x) => x.fornecedor === fornecedor)
    return Math.min(o.real ?? o.prometido, p.dias) * p.media * (p.preco - i.preco)
  }))
}

export function propor(e, { conversa, compras, promocoes, vistos, uso }) {
  const novas = []
  const criar = (dados) => {
    const daVez = { id: e.proximo++, conversa, dia: e.dia, situacao: 'esperando', ...dados }
    daVez.evitado = evitado(e, daVez.tipo, daVez.fornecedor, daVez.itens)
    novas.push(daVez)
  }
  const nomes = (i) => ({ ...i, nome: achar(e.produtos, i.produto).nome })
  for (const f of e.fornecedores) {
    const itens = compras.filter((c) => c.fornecedor === f.id && f.precos[c.produto] && Number.isInteger(c.qtd) && c.qtd > 0 && c.qtd <= 2000 && c.preco > 0)
    if (itens.length) criar({ tipo: 'compra', fornecedor: f.id, quem: f.nome, prazo: f.prazo, frete: f.frete, total: reais(soma(itens, (i) => i.qtd * i.preco) + f.frete), itens: itens.map((i) => nomes({ produto: i.produto, qtd: i.qtd, preco: i.preco, motivo: String(i.motivo).slice(0, 300) })) })
  }
  for (const c of promocoes) {
    const p = achar(e.produtos, c.produto)
    if (!p || !(c.desconto >= 5 && c.desconto <= 60)) continue
    const vence = Math.min(...p.lotes.map((l) => l.vence)) - e.dia
    criar({ tipo: 'promocao', dias: Math.max(1, Math.min(vence, 14)), itens: [nomes({ produto: p.id, desconto: Math.round(c.desconto), motivo: String(c.motivo).slice(0, 300) })] })
  }
  const mexidos = new Set(novas.flatMap((n) => n.itens.map((i) => i.produto)))
  for (const velha of e.propostas) if (velha.situacao === 'esperando' && velha.itens.some((i) => mexidos.has(i.produto))) velha.situacao = 'trocada'
  e.propostas = [...novas, ...e.propostas].slice(0, 100)
  // O que a equipe olhou e deixou como está não a acorda de novo por alguns dias.
  for (const id of vistos) if (achar(e.produtos, id) && !mexidos.has(id)) e.vistos[id] = e.dia + 5
  e.uso = { pedidos: (e.uso?.pedidos ?? 0) + uso.pedidos, entrada: (e.uso?.entrada ?? 0) + uso.entrada, saida: (e.uso?.saida ?? 0) + uso.saida, rodadas: (e.uso?.rodadas ?? 0) + 1 }
  return novas
}

export function decidir(e, id, aprovar) {
  const x = e.propostas.find((y) => y.id === id)
  if (!x || x.situacao !== 'esperando') throw new Error('Esta proposta já foi resolvida.')
  x.situacao = aprovar ? 'aprovada' : 'recusada'
  if (!aprovar) {
    for (const i of x.itens) e.vistos[i.produto] = e.dia + 3
    return { proposta: x, texto: 'Certo, não faço. Volto a olhar isso daqui a 3 dias.' }
  }
  e.contas.evitado = reais(e.contas.evitado + x.evitado)
  if (x.tipo === 'promocao') {
    const p = achar(e.produtos, x.itens[0].produto)
    p.desconto = { pct: x.itens[0].desconto, ate: e.dia + x.dias }
    anotar(e, 'promocao', `${p.nome} com ${p.desconto.pct}% de desconto por ${x.dias} dias.`)
    return { proposta: x, texto: `Promoção no ar: ${p.nome} com ${p.desconto.pct}% de desconto, por ${dinheiro(precoHoje(e, p))}.` }
  }
  const pedido = comprar(e, { fornecedor: x.fornecedor, itens: x.itens, origem: 'equipe' })
  const diferenca = reais(pedido.total - x.total)
  return { proposta: x, texto: `Pedido ${pedido.id} feito à ${x.quem}. Total ${dinheiro(pedido.total)}, entrega prometida em ${x.prazo} dias.${Math.abs(diferenca) > 0.01 ? ` A nota veio com ${dinheiro(Math.abs(diferenca))} a ${diferenca > 0 ? 'mais' : 'menos'} do que a proposta.` : ''}${x.evitado >= 1 ? ` Com isso, a loja evita perder cerca de ${dinheiro(x.evitado)}.` : ''}` }
}

// ---------- a prova ----------
const corrigir = (r) => ({ itens: GABARITO.map((g) => ({ nome: g.nome, certo: g.certo, acertou: Boolean(g.confere(r)) })), alarmes: [...r.compras, ...r.promocoes].filter((x) => TRANQUILOS.includes(x.produto)).length })

// Para comparar: o que faria um sistema comum, com os mesmos números e sem IA. Ele não lê recado nem observação.
export function soRegras(e) {
  const a = analisar(e).produtos
  return {
    compras: a.filter((p) => p.sinal === 'acabando').map((p) => {
      const o = [...p.opcoes].sort((x, y) => y.chegaATempo - x.chegaATempo || x.preco - y.preco)[0]
      return { produto: p.id, fornecedor: o.fornecedor, qtd: o.qtd, preco: o.preco }
    }),
    promocoes: a.filter((p) => p.sinal === 'vencendo').map((p) => ({ produto: p.id, desconto: 30 })),
    avisos: a.filter((p) => p.sinal === 'parado').map((p) => ({ produto: p.id })),
  }
}

export const lojaDaProva = () => criarLoja({ inicio: '2026-01-05' })
export function corrigirProva(resposta) {
  const equipe = corrigir(resposta)
  const regras = corrigir(soRegras(lojaDaProva()))
  return { ...equipe, itens: equipe.itens.map((i, n) => ({ ...i, regras: regras.itens[n].acertou })) }
}
