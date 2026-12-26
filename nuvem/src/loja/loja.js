// A loja guardada na nuvem. O estado inteiro é um registro só: ou a mudança vale toda, ou não vale nada.
import { DurableObject } from 'cloudflare:workers'
import { analisar, corrigirProva, criarLoja, decidir, lojaDaProva, painel, passarDia, pendencias, propor, vender } from './regras.js'
import { nomear } from '../../public/pessoas.js'

const ACORDADAS_POR_DIA = 10 // a cota grátis de IA é dividida com o grupo de desenvolvimento
const MEDINDO = 15 * 60_000

const hoje = () => new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10) // horário de Brasília

export class Loja extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env)
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS guardado (chave TEXT PRIMARY KEY, valor TEXT NOT NULL)')
    this.e = this.ler('loja', null) ?? criarLoja({ inicio: hoje() })
  }

  ler(chave, padrao) {
    const [linha] = this.ctx.storage.sql.exec('SELECT valor FROM guardado WHERE chave = ?', chave).toArray()
    return linha ? JSON.parse(linha.valor) : padrao
  }

  gravar(chave, valor) {
    this.ctx.storage.sql.exec('INSERT INTO guardado VALUES (?, ?) ON CONFLICT (chave) DO UPDATE SET valor = excluded.valor', chave, JSON.stringify(valor))
  }

  // Trabalha em uma cópia: se der erro no meio, a loja fica como estava.
  mudar(acao) {
    const copia = structuredClone(this.e)
    try {
      const resultado = acao(copia)
      this.gravar('loja', copia)
      this.e = copia
      return { ok: resultado }
    } catch (erro) {
      return { erro: erro.message }
    }
  }

  painel() {
    return { ...painel(this.e), rotina: this.ler('rotina', true), medicoes: this.ler('medicoes', []), medindo: Date.now() - this.ler('medindo', 0) < MEDINDO }
  }

  analise(mundo) {
    return analisar(mundo === 'prova' ? lojaDaProva() : this.e)
  }

  comprar(produto, qtd) {
    const r = this.mudar((e) => vender(e, produto, qtd))
    return { ...r, acorda: !r.erro && pendencias(this.e).includes(produto) && this.podeAcordar() }
  }

  passarDia() {
    const r = this.mudar(passarDia)
    const precisa = r.ok.recados > 0 || pendencias(this.e).length > 0
    return { ...r.ok, dia: this.e.dia, precisa, acorda: precisa && this.podeAcordar() }
  }

  podeAcordar() {
    const { dia, vezes } = this.ler('acordadas', {})
    const ja = dia === hoje() ? vezes : 0
    if (ja >= ACORDADAS_POR_DIA) return false
    this.gravar('acordadas', { dia: hoje(), vezes: ja + 1 })
    return true
  }

  propor(dados) {
    return this.mudar((e) => propor(e, dados))
  }

  decidir(id, aprovar) {
    const r = this.mudar((e) => decidir(e, id, aprovar))
    if (r.erro) return r
    const { proposta, texto } = r.ok
    return { proposta, texto, pendentes: this.e.propostas.filter((p) => p.situacao === 'esperando' && p.conversa === proposta.conversa).length }
  }

  recomecar() {
    this.e = criarLoja({ inicio: hoje(), proximo: this.e.proximo })
    this.gravar('loja', this.e)
  }

  rotina(ligada) {
    if (ligada !== undefined) this.gravar('rotina', ligada)
    return this.ler('rotina', true)
  }

  comecarMedida() {
    if (Date.now() - this.ler('medindo', 0) < MEDINDO) return false
    this.gravar('medindo', Date.now())
    return true
  }

  medida(resposta) {
    this.gravar('medindo', 0)
    if (!resposta) return null
    const { uso, segundos, voltas, ...decisoes } = resposta
    const nova = { quando: Date.now(), uso, segundos, voltas, ...corrigirProva(decisoes) }
    this.gravar('medicoes', [nova, ...this.ler('medicoes', [])].slice(0, 12))
    return nova
  }
}

// ---------- rotas ----------
const json = (dados, status = 200) => Response.json(dados, { status, headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } })
const hora = (quando) => new Date(quando).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' }).replace(':', 'h')
const chamada = (volta) => (volta ? `A equipe olha por volta das ${hora(volta)}, quando a cota grátis da IA voltar.` : 'A equipe foi chamada.')
const dinheiroCheio = (n) => `R$ ${Math.round(n).toLocaleString('pt-BR')}`

// Um dia passou, pelo botão ou pela rotina das 8h. A equipe só é acordada se houver algo para decidir.
export async function umDia(grupo, loja) {
  const r = await loja.passarDia()
  const partes = [`Dia ${r.dia} da loja. Ontem vendeu ${dinheiroCheio(r.vendido)}.`, ...r.fatos]
  if (!r.precisa) partes.push('Nada para decidir hoje, então a equipe não foi acordada.')
  else if (!r.acorda) partes.push(nomear((await grupo.pessoas()).perfis, 'A equipe já foi acordada 10 vezes hoje. Para não gastar a cota grátis de IA, ela volta amanhã. Se precisar antes, escreva para a Clara.'))
  const volta = await grupo.evento(partes.join('\n'), r.acorda)
  await grupo.avisar({ loja: true })
  return { texto: r.acorda ? `O dia passou. ${chamada(volta)}` : 'O dia passou. Nada para decidir agora.', dia: r.dia }
}

export async function rotasDaLoja({ rota, url, request, quem, conversa, grupo, loja }) {
  if (rota === 'GET /api/loja') return json(await loja.painel())
  const corpo = request.method === 'POST' ? (await request.json().catch(() => null)) ?? {} : {}

  if (quem === 'motor') {
    if (rota === 'GET /api/loja/analise') return json(await loja.analise(url.searchParams.get('mundo')))
    if (rota === 'POST /api/loja/rodada') {
      const r = await loja.propor({ ...corpo, conversa })
      await grupo.avisar({ loja: true })
      return r.erro ? json(r, 400) : json(r.ok, 201)
    }
    if (rota === 'POST /api/loja/prova') {
      const nota = await loja.medida(corpo.falhou ? null : corpo)
      const certas = nota?.itens.filter((i) => i.acertou).length
      await grupo.evento(nota ? `Prova terminada: a equipe acertou ${certas} de ${nota.itens.length} problemas. O resultado está no Painel.` : 'A prova não terminou. O detalhe está no registro do GitHub.', false)
      await grupo.avisar({ loja: true })
      return json({ certas: certas ?? null, nota })
    }
    return json({ erro: 'Não encontrado.' }, 404)
  }

  if (rota === 'POST /api/loja/compra') {
    const r = await loja.comprar(String(corpo.produto), corpo.qtd)
    if (r.erro) return json(r, 400)
    const volta = r.acorda && (await grupo.evento(`${r.ok} O estoque deste produto ficou baixo.`, true))
    await grupo.avisar({ loja: true })
    return json({ texto: r.acorda ? `Compra feita. O estoque ficou baixo. ${chamada(volta)}` : r.ok, chamou: r.acorda })
  }
  if (rota === 'POST /api/loja/dia') return json(await umDia(grupo, loja))
  if (rota === 'POST /api/loja/chamar') {
    if (!(await loja.podeAcordar())) return json({ erro: nomear((await grupo.pessoas()).perfis, 'A equipe já foi acordada 10 vezes hoje. Escreva para a Clara se precisar.') }, 429)
    return json({ texto: chamada(await grupo.evento('O dono pediu uma olhada no estoque.', true)) })
  }
  if (rota === 'POST /api/loja/recomecar') {
    await loja.recomecar()
    await grupo.evento('A loja recomeçou do dia 0.', false)
    await grupo.avisar({ loja: true })
    return json({ texto: 'A loja voltou ao dia 0.' })
  }
  if (rota === 'POST /api/loja/rotina') {
    const ligada = await loja.rotina(corpo.ligada === true)
    await grupo.avisar({ loja: true })
    return json({ ligada })
  }
  if (rota === 'POST /api/loja/medir') {
    const volta = await grupo.cotaVolta()
    if (volta) return json({ erro: `A cota grátis da IA acabou por agora. Faça a prova depois das ${hora(volta)}.` }, 409)
    if (!(await loja.comecarMedida())) return json({ erro: 'A prova já está em andamento.' }, 409)
    const erro = await grupo.ligar('loja.yml', { conversa: String(await grupo.rotina()), tarefa: 'prova' })
    if (erro) await loja.medida(null)
    await grupo.avisar({ loja: true })
    return erro ? json({ erro: `O GitHub não ligou a equipe (erro ${erro}).` }, 502) : json({ texto: 'A prova começou. Leva alguns minutos.' })
  }
  const [, proposta] = url.pathname.match(/^\/api\/loja\/propostas\/(\d+)$/) ?? []
  if (proposta && request.method === 'POST' && typeof corpo.aprovar === 'boolean') {
    const r = await loja.decidir(Number(proposta), corpo.aprovar)
    if (r.erro) return json(r, 409)
    const { itens, tipo, quem: fornecedor } = r.proposta
    const nome = tipo === 'compra' ? `o pedido para a ${fornecedor}` : `a promoção de ${itens[0].nome}`
    await grupo.resposta(r.proposta.conversa, `${corpo.aprovar ? 'Aprovei' : 'Recusei'} ${nome}.`, r.texto, r.pendentes)
    await grupo.avisar({ loja: true })
    return json({ texto: r.texto })
  }
  return json({ erro: 'Não encontrado.' }, 404)
}
