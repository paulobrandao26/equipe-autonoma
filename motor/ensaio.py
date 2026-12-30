"""Ensaio: respostas prontas no lugar da IA. O resto é de verdade: o LangGraph, as regras, os testes e o navegador.
Os erros são de propósito, para mostrar as voltas."""

import re
import time

import agentes as a
from pessoas import nomear

PLANO = {
    "novo": True, "base": "", "nome": "Lista de compras", "apelido": "lista-de-compras",
    "resumo": "Uma lista para anotar o que comprar e riscar o que já foi para o carrinho.",
    "tabelas": ["itens(id, nome, comprado)"],
    "rotas": [
        {"metodo": "GET", "caminho": "/api/itens", "exemplo_corpo": "", "sucesso": 200, "devolve": "[{id, nome, comprado}]"},
        {"metodo": "POST", "caminho": "/api/itens", "exemplo_corpo": '{"nome": "Arroz"}', "sucesso": 201, "devolve": "o item"},
        {"metodo": "PUT", "caminho": "/api/itens/:id", "exemplo_corpo": '{"comprado": true}', "sucesso": 200, "devolve": "o item"},
        {"metodo": "DELETE", "caminho": "/api/itens/:id", "exemplo_corpo": "", "sucesso": 204, "devolve": ""},
    ],
    "tarefa_back": "Bento, crie a tabela itens e as 4 rotas.",
    "tarefa_front": "Lia, faça uma tela com campo para anotar, a lista com caixa de marcar e botão de apagar.",
    "criterios": ["Anotar um item", "Riscar o que já peguei", "Apagar um item", "Avisar quando a lista está vazia"],
    "chamados": [
        {"quem": "olivia", "motivo": "Combinar o que conta como item repetido ou vazio", "ordem": "Olívia, diga o que a lista de compras precisa fazer e como saber que ficou pronta."},
        {"quem": "elisa", "motivo": "O app tem 4 rotas", "ordem": "Elisa, leia o código da lista e aponte o que está repetido ou confuso."},
    ],
    "mensagem": "Isto é um ensaio, com respostas prontas: vamos fazer uma lista de compras. Bento, comece pela API de itens. Lia, a tela é sua assim que eu aprovar a API.",
}  # fmt: skip

API = """export function criarTabelas(sql) {
  sql('CREATE TABLE IF NOT EXISTS itens (id INTEGER PRIMARY KEY, nome TEXT NOT NULL, comprado INTEGER NOT NULL DEFAULT 0)')
}

export async function api({ metodo, caminho, corpo }, sql) {
  if (caminho === '/api/itens') {
    if (metodo === 'GET') return { status: 200, corpo: sql('SELECT * FROM itens ORDER BY comprado, id DESC') }
    if (metodo === 'POST') {
VALIDACAO
      return { status: 201, corpo: sql('INSERT INTO itens (nome) VALUES (?) RETURNING *', nome)[0] }
    }
  }
  const id = Number(caminho.match(/^\\/api\\/itens\\/(\\d+)$/)?.[1])
  if (id && metodo === 'PUT') {
    const item = sql('UPDATE itens SET comprado = ? WHERE id = ? RETURNING *', corpo?.comprado ? 1 : 0, id)[0]
    return item ? { status: 200, corpo: item } : { status: 404, corpo: { erro: 'Item não encontrado.' } }
  }
  if (id && metodo === 'DELETE') {
    const item = sql('DELETE FROM itens WHERE id = ? RETURNING id', id)[0]
    return item ? { status: 204 } : { status: 404, corpo: { erro: 'Item não encontrado.' } }
  }
  return { status: 404, corpo: { erro: 'Rota não encontrada.' } }
}
"""
SEM_CONFERIR = "      const nome = String(corpo?.nome ?? '')"
CONFERE = """      const nome = typeof corpo?.nome === 'string' ? corpo.nome.trim() : ''
      if (!nome) return { status: 400, corpo: { erro: 'Escreva o nome do item.' } }"""
CONFERE_TAMANHO = CONFERE + "\n      if (nome.length > 80) return { status: 400, corpo: { erro: 'Use até 80 letras.' } }"

BACKS = [
    (API.replace("VALIDACAO", SEM_CONFERIR).replace("sql('DELETE FROM itens WHERE id = ? RETURNING id', id)", "sql(`DELETE FROM itens WHERE id = ${id} RETURNING id`)"),
     "Criei a tabela itens e as 4 rotas do plano. Marta, pode revisar."),
    (API.replace("VALIDACAO", SEM_CONFERIR), "Troquei o SQL montado com texto por valores separados."),
    (API.replace("VALIDACAO", CONFERE), "Agora item sem nome volta com erro 400 e uma explicação."),
    (API.replace("VALIDACAO", CONFERE_TAMANHO), "Limitei o nome do item a 80 letras."),
]  # fmt: skip
BACK_LIMPO = (API.replace("VALIDACAO", SEM_CONFERIR).replace("export function", "const ITENS = '/api/itens'\n\nexport function", 1).replace("caminho === '/api/itens'", "caminho === ITENS"), "O caminho agora está escrito em um lugar só.")

HTML = """<!doctype html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Lista de compras</title>
<link rel="stylesheet" href="estilo.css">
<script src="tela.js" defer></script>
</head>
<body>
<main>
<h1>Lista de compras</h1>
<form id="formulario">
<label for="nome">O que falta em casa?</label>
<div><input id="nome" autocomplete="off"><button id="anotar">Anotar</button></div>
<p id="erro" role="alert"></p>
</form>
<ul id="itens"></ul>
<p id="vazia" hidden>A lista está vazia. Anote o primeiro item.</p>
</main>
</body>
</html>
"""
CSS = """* { box-sizing: border-box; margin: 0 }
body { background: #f3f9ef; color: #1d3a20; font: 18px/1.4 system-ui, sans-serif }
main { max-width: 32rem; margin: auto; padding: 32px 20px }
h1 { font-size: 34px; letter-spacing: -.02em; margin-bottom: 24px }
form div { display: flex; gap: 8px; margin-top: 6px }
input:not([type]) { flex: 1; min-width: 0; padding: 12px; border: 2px solid #1d3a20; border-radius: 10px; font: inherit; background: #fff }
button { padding: 12px 18px; border: 0; border-radius: 10px; font: inherit; font-weight: 700; background: #2c7a35; color: #fff }
#erro { color: #a5281b; min-height: 28px }
ul { list-style: none; padding: 0 }
li { display: flex; align-items: center; gap: 12px; padding: 12px 0; border-bottom: 1px solid #c9dcc4 }
li label { flex: 1; overflow-wrap: anywhere }
li input { width: 24px; height: 24px; accent-color: #2c7a35 }
li button { background: none; color: #a5281b; padding: 8px }
.comprado label { text-decoration: line-through; opacity: .65 }
"""
JS = """const nome = document.getElementById('nome')
const erro = document.getElementById('erro')

async function chamar(caminho, metodo = 'GET', corpo) {
  const r = await fetch(caminho, { method: metodo, body: corpo && JSON.stringify(corpo) })
  const dados = r.status === 204 ? null : await r.json()
  if (!r.ok) throw new Error(dados.erro)
  return dados
}

async function mostrar() {
  const itens = await chamar('/api/itens')
  VAZIA
  document.getElementById('itens').replaceChildren(...itens.map(linha))
}

function linha(item) {
  const li = document.createElement('li')
  li.className = item.comprado ? 'comprado' : ''
  const caixa = document.createElement('input')
  caixa.type = 'checkbox'
  caixa.id = `item-${item.id}`
  caixa.checked = Boolean(item.comprado)
  caixa.addEventListener('change', () => fazer(`/api/itens/${item.id}`, 'PUT', { comprado: caixa.checked }))
  const texto = document.createElement('label')
  texto.htmlFor = caixa.id
  texto.textContent = item.nome
  const apagar = document.createElement('button')
  apagar.textContent = 'Apagar'
  apagar.setAttribute('aria-label', `Apagar ${item.nome}`)
  apagar.addEventListener('click', () => fazer(`/api/itens/${item.id}`, 'DELETE'))
  li.append(caixa, texto, apagar)
  return li
}

async function fazer(...pedido) {
  erro.textContent = ''
  try {
    await chamar(...pedido)
    await mostrar()
    return true
  } catch (e) {
    erro.textContent = e.message
  }
}

document.getElementById('formulario').addEventListener('submit', async (evento) => {
  evento.preventDefault()
  if (await fazer('/api/itens', 'POST', { nome: nome.value })) nome.value = ''
  nome.focus()
})
mostrar()
"""
FRONTS = [
    (JS.replace("  VAZIA\n", ""), "Fiz a tela com o campo de anotar, a lista e o botão de apagar."),
    (JS.replace("VAZIA", "document.getElementById('vazia').hidden = itens.length > 0"), "Agora a tela avisa quando a lista está vazia."),
]

TESTES = """import test from 'node:test'
import assert from 'node:assert/strict'
import { novaApi } from './apoio.mjs'

test('anota e lista um item', async () => {
  const { chamar } = await novaApi()
  const r = await chamar('POST', '/api/itens', { nome: 'Arroz' })
  assert.equal(r.status, 201)
  assert.equal((await chamar('GET', '/api/itens')).corpo[0].nome, 'Arroz')
})
test('recusa item sem nome', async () => {
  const { chamar } = await novaApi()
  assert.equal((await chamar('POST', '/api/itens', { nome: '  ' })).status, 400)
  assert.equal((await chamar('POST', '/api/itens', null)).status, 400)
})
test('risca e apaga', async () => {
  const { chamar } = await novaApi()
  const { corpo } = await chamar('POST', '/api/itens', { nome: 'Café' })
  assert.equal((await chamar('PUT', `/api/itens/${corpo.id}`, { comprado: true })).corpo.comprado, 1)
  assert.equal((await chamar('DELETE', `/api/itens/${corpo.id}`)).status, 204)
  assert.equal((await chamar('DELETE', `/api/itens/${corpo.id}`)).status, 404)
})
test('rota desconhecida dá 404', async () => {
  const { chamar } = await novaApi()
  assert.equal((await chamar('GET', '/api/nada')).status, 404)
})
"""
ROTEIRO = [
    {"acao": "ver_texto", "alvo": "", "valor": "A lista está vazia"},
    {"acao": "preencher", "alvo": "#nome", "valor": "Arroz"},
    {"acao": "clicar", "alvo": "#anotar", "valor": ""},
    {"acao": "ver_texto", "alvo": "", "valor": "Arroz"},
    {"acao": "preencher", "alvo": "#nome", "valor": "Café"},
    {"acao": "clicar", "alvo": "#anotar", "valor": ""},
    {"acao": "ver_texto", "alvo": "", "valor": "Café"},
    {"acao": "clicar", "alvo": "#item-1", "valor": ""},
    {"acao": "ver_marcado", "alvo": "#item-1", "valor": ""},
    {"acao": "clicar", "alvo": "#item-1", "valor": ""},
    {"acao": "ver_desmarcado", "alvo": "#item-1", "valor": ""},
    {"acao": "clicar", "alvo": "[aria-label='Apagar Arroz']", "valor": ""},
    {"acao": "nao_ver_texto", "alvo": "", "valor": "Arroz"},
]


class IaDeEnsaio:
    def __init__(self, pausa: float = 0):
        self.pausa = pausa
        self.vez: dict[str, int] = {}

    def _proxima(self, fila: str, opcoes: list):
        n = self.vez.get(fila, 0)
        self.vez[fila] = n + 1
        return opcoes[min(n, len(opcoes) - 1)]

    def pedir(self, agente: str, sistema: str, mensagem: str, formato: dict, teto: int = 0, **_) -> dict:
        r = self._responder(agente, sistema, mensagem, formato)
        return {**r, "mensagem": nomear(r["mensagem"])} if "mensagem" in r else r

    def _responder(self, agente: str, sistema: str, mensagem: str, formato: dict) -> dict:
        time.sleep(self.pausa)
        if formato is a.PLANO:
            self.vez = {}
            return dict(PLANO)
        if formato is a.CONVERSA:
            if mensagem.rstrip().endswith("?"):
                return {"tipo": "pergunta", "mensagem": mensagem.split("Fase: ")[-1].split("\n")[0], "opcoes": []}
            return {"tipo": "ordem", "mensagem": "", "opcoes": []}
        if formato is a.BACK:
            codigo, texto = BACK_LIMPO if "em dois lugares" in mensagem else self._proxima("bento", BACKS)
            return {"api_js": codigo, "mensagem": texto}
        if formato is a.FRONT:
            codigo, texto = self._proxima("lia", FRONTS)
            return {"index_html": HTML, "estilo_css": CSS, "tela_js": codigo, "mensagem": texto}
        if formato is a.TESTES:
            return {"testes": TESTES, "mensagem": "Escrevi 4 testes antes do código, incluindo item sem nome. Bento, está pronto quando eles passarem."}
        if formato is a.ROTEIRO:
            return {"roteiro": ROTEIRO, "mensagem": "Vou usar o app do começo ao fim."}
        if formato is a.REQUISITOS:
            return {"criterios": PLANO["criterios"], "regras": ["Item sem nome é recusado, com uma explicação."], "mensagem": "Escrevi o que a lista precisa fazer. Cada ponto dá para conferir na tela."}
        if formato is a.ARQUITETURA:
            return {"tabelas": PLANO["tabelas"], "rotas": PLANO["rotas"], "decisoes": ["A tela só fala com a API, e só a API mexe no banco."], "mensagem": "Uma tabela e quatro rotas atendem a tudo. Não precisa de mais."}
        if formato is a.DESENHO:
            return {"partes": [{"nome": "Anotar", "tem": "Campo O que falta em casa? e botão Anotar"}, {"nome": "Lista", "tem": "Caixa de marcar, nome do item e botão Apagar"}, {"nome": "Lista vazia", "tem": "A lista está vazia. Anote o primeiro item."}],
                    "cores": ["#f3f9ef fundo", "#1d3a20 texto", "#2c7a35 botão"], "cuidados": ["Botões grandes, para tocar com o polegar no mercado."], "mensagem": "Desenhei uma tela só: anotar em cima, lista embaixo."}  # fmt: skip
        if formato is a.BANCO:
            return {"comandos": ["CREATE TABLE IF NOT EXISTS itens (id INTEGER PRIMARY KEY, nome TEXT NOT NULL, comprado INTEGER NOT NULL DEFAULT 0)"],
                    "cuidados": ["O nome do item é obrigatório também no banco."], "mensagem": "Deixei a tabela itens pronta e testada. Bento, pode usar."}  # fmt: skip
        if formato is a.LIMPEZA:
            return self._proxima("elisa", [
                {"aprovado": False, "correcoes": [{"quem": "bento", "correcao": "O caminho /api/itens aparece escrito em dois lugares. Deixe em um só."}], "mensagem": "Bento, o mesmo caminho está escrito duas vezes. Arrume antes que alguém mude só um."},
                {"aprovado": True, "correcoes": [], "mensagem": "Ficou mais fácil de ler. Pode seguir para os testes."},
            ])  # fmt: skip
        if formato is a.GUIA:
            return {"como_usar": ["Escreva o item e toque em Anotar.", "Toque na caixa quando pegar o item.", "Toque em Apagar para tirar da lista."], "mudou": ["Primeira versão da lista de compras."],
                    "limites": ["Não tem login: quem tem o endereço vê a lista."], "mensagem": "Escrevi o guia de uso em três passos."}  # fmt: skip
        if formato is a.CULPA:
            return {"quem": "bento", "correcao": "POST /api/itens aceita nome vazio. Tem de responder 400.",
                    "mensagem": "Consegui anotar um item sem nome nenhum. O plano pede erro 400. Bento, é na API."}  # fmt: skip
        if formato is a.SEGURANCA:
            numeros = [int(n) for n in re.findall(r"^(\d+)\. ", mensagem.split("Itens para responder:")[1], re.M)]
            itens = [{"numero": n, "situacao": "passou", "quem": "dono", "prova": "Resposta pronta do ensaio."} for n in numeros]
            falha = {"situacao": "falhou", "quem": "bento", "prova": "O nome do item não tem limite de tamanho no api.js. Limite a 80 letras e responda 400 acima disso."}
            texto = self._proxima("iris", ["Dá para mandar um nome gigante e encher o banco. Bento, precisa de um limite.", "Conferi a lista toda de novo, e o limite de tamanho está lá. Liberado."])
            if self.vez["iris"] == 1:
                next(i for i in itens if i["numero"] == (6 if len(itens) > 6 else 3)).update(falha)
            return {"itens": itens, "mensagem": texto}
        if "tela.js" in mensagem.rsplit("Entrega para revisar", 1)[-1][:60]:
            return self._proxima("revisa_lia", [
                {"aprovado": False, "correcoes": ["O plano pede um aviso quando a lista está vazia, e ele nunca aparece."],
                 "mensagem": "Lia, a lista vazia fica em branco, e o plano pede um aviso ali."},
                {"aprovado": True, "correcoes": [], "mensagem": "A tela cumpre o plano. Téo, é com você."},
            ])  # fmt: skip
        return self._proxima("revisa_bento", [
            {"aprovado": True, "correcoes": [], "mensagem": "As 4 rotas batem com o plano. Lia, pode começar a tela."},
            {"aprovado": True, "correcoes": [], "mensagem": "Correção conferida. Pode seguir."},
        ])
