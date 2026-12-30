"""O caminho do trabalho, em LangGraph. Cada caixa é uma pessoa da equipe; as setas voltam quando algo é recusado."""

import json
import os
import re
import sqlite3
import textwrap
from typing import TypedDict

from langgraph.graph import END, START, StateGraph

import agentes as a
from estante import Estante
from grupo import NA_NUVEM
from oficina import TELAS, Oficina, conferir
from passos import Passo, nome_da_rota, nome_da_tabela, nome_do_gesto, nomes_dos_testes, partes_da_api, partes_da_tela
from pessoas import nome, nomear
from publicar import vigiar

PUBLICAR = re.compile(r"^\s*(pode\s+)?(publicar|publica|publique)\s*[.!]*\s*$", re.I)
AGORA_NAO = re.compile(r"^\s*(não publicar|deixar para depois)\s*[.!]*\s*$", re.I)
NAO_SEI = re.compile(r"^\s*(eu\s+)?não sei\b.{0,15}$", re.I)
SO_PARA_ALGUNS = ("mensagem", "novo", "apelido", "chamados", "decisoes", "desenho", "banco")  # partes do plano que não vão na pergunta de todos
SO_DA_TELA = ("criterios", "tarefa_front")
FALA_DA_TELA = re.compile(r"front|\bHTML\b|\bCSS\b|interface|\btelas?\b", re.I)
ORDENS = {
    "teo": "Téo, teste o app como um usuário faria e tente quebrar.",
    "iris": "Íris, procure falhas de segurança antes de publicar.",
    "raul": "Raul, junte tudo e deixe pronto para publicar.",
}
MAX_VOLTAS = 3  # devoluções para a mesma pessoa antes de chamar o dono


class Estado(TypedDict, total=False):
    pedidos: list[str]  # ordens do dono, da mais antiga para a mais nova
    plano: dict
    arquivos: dict[str, str]
    roteiro: list[dict]
    base: str  # app da estante que serve de exemplo
    volta: dict | None  # {"para": quem refaz, "correcoes": [...]}; None = pode seguir
    achados: list[str]  # falhas de segurança já encontradas neste pedido
    voltas: dict[str, int]  # quantas vezes cada um já teve de refazer
    chamados: list[str]  # quem a tech lead chamou além da equipe de sempre
    front_feito: bool
    testes_prontos: bool  # os testes não mudam entre uma volta e outra, senão o alvo se move
    limpeza: list[dict]  # o que a revisora de código pediu para arrumar
    limpo: bool
    falhas_qa: int
    endereco: str
    fim: str  # "entregue" | "ajuda"


def em_json(dados) -> str:
    return json.dumps(dados, ensure_ascii=False, separators=(",", ":"))


def blocos(arquivos: dict[str, str], *nomes: str) -> str:
    return "\n\n".join(f"### {n}\n{arquivos[n]}" for n in nomes if arquivos.get(n))


def resumo_do_erro(saida: str) -> str:
    """Só as linhas que explicam a falha: a saída inteira gastaria o limite da IA."""
    uteis = [
        linha.strip() for linha in saida.splitlines()
        if re.search(r"^\s*(not ok|✖|error:|expected:|actual:|code:)|Error|api\.(js|teste)", linha) and "node:internal" not in linha
    ]  # fmt: skip
    chamadas = [linha.strip() for linha in saida.splitlines() if "chamada: " in linha]
    erro = "\n".join(dict.fromkeys(uteis))[:1500] or saida[-800:]
    return erro + "\nO que aconteceu de verdade:\n" + "\n".join(chamadas)[:1800]


def relatorio_de_seguranca(itens: list[dict], achados: list[str]) -> str:
    def parte(titulo: str, situacao: str) -> str:
        linhas = [f"- {i['numero']}. {i['item']} {i['prova']}" for i in itens if i["situacao"] == situacao]
        return f"## {titulo} ({len(linhas)})\n\n" + ("\n".join(linhas) or "Nenhum.")

    abertas = {f"{i['numero']}. {i['item']} {i['prova']}" for i in itens if i["situacao"] == "falhou"}
    corrigidas = [f"- {x}" for x in dict.fromkeys(achados) if x not in abertas]
    return "\n\n".join([
        "# Relatório de segurança",
        parte("Falhas em aberto", "falhou"),
        f"## Falhas encontradas e corrigidas ({len(corrigidas)})\n\n" + ("\n".join(corrigidas) or "Nenhuma."),
        parte("Riscos pendentes, com o dono", "pendente"),
        parte("Passou", "passou"),
        parte("Não se aplica a este app", "nao_se_aplica"),
    ]) + "\n"  # fmt: skip


def conferir_rotas(plano: dict, arquivos: dict[str, str], aviso=lambda rota, status, certo: None) -> list[str]:
    """Chama cada rota de verdade com o exemplo do plano, antes de qualquer opinião da IA."""
    problemas, id_criado = [], None
    ordem = {"POST": 0, "GET": 1, "PUT": 2, "DELETE": 3}
    with Oficina(arquivos) as oficina:
        for rota in sorted(plano["rotas"], key=lambda r: ordem[r["metodo"]]):
            try:
                corpo = json.loads(rota["exemplo_corpo"]) if rota["exemplo_corpo"].strip() else None
            except ValueError:
                aviso(rota, None, True)
                continue  # exemplo malfeito no plano não é culpa de quem programou
            if ":" in rota["caminho"] and id_criado is None:
                aviso(rota, None, True)
                continue
            caminho = re.sub(r":\w+", str(id_criado), rota["caminho"])
            r = oficina.pedir_api(rota["metodo"], caminho, corpo)
            if rota["metodo"] == "POST" and isinstance(r["corpo"], dict):
                id_criado = r["corpo"].get("id", id_criado)
            aviso(rota, r["status"], r["status"] == rota["sucesso"])
            if r["status"] != rota["sucesso"]:
                problemas.append(f"{rota['metodo']} {caminho} com {em_json(corpo)} devolveu {r['status']} {em_json(r['corpo'])[:200]}. O plano pede {rota['sucesso']}.")
    return problemas


# Uma API vazia: os testes escritos antes têm de falhar nela. Se passam, não testam nada.
API_VAZIA = "export function criarTabelas() {}\nexport async function api() {\n  return { status: 501, corpo: { erro: 'Ainda não existe.' } }\n}\n"


def conferir_banco(comandos: list[str]) -> list[str]:
    """Cria as tabelas de verdade em um banco vazio. Devolve o que deu errado."""
    problemas, banco = [], sqlite3.connect(":memory:")
    for comando in comandos:
        if not re.match(r"\s*CREATE\s+(TABLE|(UNIQUE\s+)?INDEX)\s+IF\s+NOT\s+EXISTS\b", comando, re.I):
            problemas.append(f"Só vale criar tabela ou índice: {comando[:120]}")
            continue
        try:
            banco.execute(comando)
        except (sqlite3.Error, sqlite3.Warning) as erro:
            problemas.append(f"{comando[:120]}: {erro}")
    banco.close()
    return problemas


def rotas_em_ordem(rotas: list[dict]) -> bool:
    """O desenho do arquiteto só vale se cada rota pode mesmo ser chamada."""
    for r in rotas:
        try:
            json.loads(r["exemplo_corpo"] or "null")
        except ValueError:
            return False
        if not r["caminho"].startswith("/api/") or r["sucesso"] not in (200, 201, 204):
            return False
    return 1 <= len(rotas) <= 6


def guia_de_uso(plano: dict, guia: dict) -> str:
    partes = (("Como usar", "como_usar"), ("O que foi feito neste pedido", "mudou"), ("O que o app não faz", "limites"))
    return f"# Guia: {plano['nome']}\n\n{plano['resumo']}\n\n" + "\n\n".join(f"## {t}\n\n" + "\n".join(f"{f'{n}.' if c == 'como_usar' else '-'} {x}" for n, x in enumerate(guia[c], 1)) for t, c in partes if guia[c]) + "\n"


def situacao(e: Estado) -> str:
    """O que a Marta sabe quando o dono pergunta. São fatos do programa, não lembrança da IA."""
    if not e.get("plano"):
        return "Nenhum app foi pedido ainda."
    arquivos, volta = e.get("arquivos", {}), e.get("volta")
    if e.get("fim") == "entregue":
        fase = f"Entregue e no ar em {e['endereco']}" if e.get("endereco") else 'Pronto e testado, mas fora do ar. Vai ao ar quando o dono tocar em Publicar.'
    elif e.get("fim") == "ajuda":
        fase = "Parado: uma parte voltou vezes demais, e a equipe espera uma decisão do dono."
    elif volta:
        fase = f"Em andamento. Voltou para {nome(volta['para'])} refazer: {textwrap.shorten(volta['correcoes'][0], 300, placeholder='...')}"
    else:
        fase = "Em andamento."
    feito = [parte for parte, chave in (("API", "api.js"), ("telas", "tela.js"), ("testes", "api.teste.mjs"), ("relatório de segurança", "relatorio.md"), ("guia de uso", "guia.md")) if arquivos.get(chave)]
    return "\n".join([
        f"App: {e['plano']['nome']}. {e['plano']['resumo']}",
        f"Fase: {fase}",
        f"Já escrito: {', '.join(feito) or 'nada ainda'}",
        f"Partes refeitas: {sum((e.get('voltas') or {}).values())}",
        f"O app faz: {'; '.join(e['plano']['criterios'])}",
    ])  # fmt: skip


class Equipe:
    def __init__(self, ia, grupo, publicar, estante: Estante | None = None, vigiar=vigiar):
        self.ia, self.grupo, self.publicar, self.estante, self.vigiar = ia, grupo, publicar, estante, vigiar
        self.entregue = ("", "")  # quem acabou de entregar, e o que disse a quem vem depois
        self.fila: list[str] = []  # ordens já lidas que ainda não entraram no trabalho

    # ---------- o dono ----------
    def ouvir(self, e: Estado) -> None:
        """Responde às perguntas do dono na hora. Só ordem de verdade vai para a fila e muda o app."""
        for texto in self.grupo.ordens_novas():
            print("[dono]" if NA_NUVEM else f"[dono] {texto[:300]}", flush=True)  # o registro da nuvem é público
            if AGORA_NAO.match(texto):
                self.grupo.dizer("marta", "Combinado, não faço nada agora. O que está feito fica guardado.", para="dono")
                continue
            if not PUBLICAR.match(texto):
                lista = self.estante.lista() if self.estante else []
                guardados = "\nApps já feitos:\n" + "\n".join(lista) if lista else ""
                pergunta = f"Sobre a equipe:\n{nomear(a.SOBRE_A_EQUIPE)}\n\nSituação do trabalho:\n{situacao(e)}{guardados}\n\nConversa até aqui:\n{self.grupo.conversa()}\n\nMensagem do dono:\n{texto}"
                r = self.ia.pedir("marta", f"{a.MARTA}\n{a.CONVERSAR}", pergunta, a.CONVERSA, teto=1000)
                if r["tipo"] != "ordem":
                    if NAO_SEI.match(r["mensagem"]):  # resposta que não ajuda ninguém
                        r["mensagem"] = "Essa informação eu não tenho. Posso dizer como está o app, o que cada um já fez, ou receber uma ordem nova."
                    self.grupo.dizer("marta", r["mensagem"], para="dono", opcoes=r["opcoes"][:4])
                    continue
                if len(texto) < 40 and r["mensagem"]:  # "sim" sozinho não diz nada a quem vai programar
                    texto = f"{texto} ({r['mensagem']})"
            self.fila.append(texto)

    def ordens(self, e: Estado, com_publicar: bool = True) -> list[str]:
        """Tira da fila. No meio do trabalho, "publicar" fica guardado para a hora da entrega."""
        self.ouvir(e)
        agora = [o for o in self.fila if com_publicar or not PUBLICAR.match(o)]
        self.fila = [o for o in self.fila if o not in agora]
        return agora

    # ---------- apoio ----------
    def _pedido(self, e: Estado) -> str:
        return "Pedidos do dono (o último vale mais):\n" + "\n".join(f"- {p}" for p in e["pedidos"][-4:])

    def _contexto(self, e: Estado, sem: tuple[str, ...] = ()) -> str:
        plano = {k: v for k, v in e["plano"].items() if k not in (*SO_PARA_ALGUNS, *sem)}
        return f"{self._pedido(e)}\n\nPlano:\n{em_json(plano)}"

    def _devolver(self, e: Estado, de: str, para: str, correcoes: list[str], mensagem: str, origem_qa: bool = False, **extra) -> dict:
        voltas = {**e.get("voltas", {}), para: e.get("voltas", {}).get(para, 0) + 1}
        self.grupo.dizer(de, mensagem, tipo="devolvido", para=para, correcoes=correcoes[:6], vez=voltas[para], **extra)
        return {"volta": {"para": para, "correcoes": correcoes, "de": "qa" if origem_qa else de}, "voltas": voltas}

    def _correcoes(self, e: Estado, quem: str) -> str:
        volta = e.get("volta")
        if not volta or volta["para"] != quem:
            return ""
        return "\n\nSeu trabalho voltou. Corrija isto e mantenha o resto:\n" + "\n".join(f"- {c}" for c in volta["correcoes"])

    def _passo(self, e: Estado, no: str, quem: str, *tarefas, ordem: str = "") -> Passo:
        volta = e.get("volta")
        volta = volta if volta and volta["para"] == quem else None
        return Passo(self.grupo, no, quem, tarefas, volta, ordem=None if volta else ("marta", ordem or self._ordem(e, quem)))

    def _ordem(self, e: Estado, quem: str) -> str:
        """A ordem que a Marta deu a cada um no plano. Para quem trabalha sempre igual, a de costume."""
        chamado = next((c["ordem"] for c in e["plano"].get("chamados", []) if c["quem"] == quem), "")
        tarefa = {"bento": "tarefa_back", "lia": "tarefa_front"}.get(quem, "")
        return chamado or e["plano"].get(tarefa, "") or nomear(a.CHAMAVEIS.get(quem) or ORDENS[quem])

    def _comecar_parte(self, e: Estado, no: str, quem: str, primeira: str, tarefa: str, dividir) -> tuple[Passo, list]:
        """Quando o trabalho volta, a lista mostra o que corrigir, e não o app inteiro de novo."""
        volta = e.get("volta")
        if volta and volta["para"] == quem:
            primeira, nota = "Ler o que precisa mudar", ""
            partes = [f"Corrigir: {c}" for c in volta["correcoes"][: 1 if volta["de"] == "qa" else 6]]
        else:
            nota, partes = "", dividir(e["plano"])
        p = self._passo(e, no, quem, primeira)
        p.feita(primeira, nota)
        p.juntas(*partes)
        return p, partes

    # ---------- pessoas ----------
    def planejar(self, e: Estado) -> dict:
        self.grupo.trabalhando("marta", "montando o plano")
        p = Passo(self.grupo, "planejar", "marta", ["Entender o seu pedido e montar o plano"], inicio=True, ordem=("dono", e["pedidos"][-1]))
        antes, plano = self._plano(e)
        base = plano["base"] if self.estante and self.estante.tem(plano["base"]) else ""
        if base and not plano["novo"] and base != e.get("plano", {}).get("apelido"):
            guardado = self.estante.abrir(base)  # o dono quer mexer num app antigo: ele volta para a mesa
            e = {**e, **guardado, "pedidos": guardado["pedidos"] + e["pedidos"][-1:]}
            antes, plano = self._plano(e)
            plano["novo"] = False
        if antes and not plano["novo"]:
            plano["apelido"] = e["plano"]["apelido"]  # mudança no mesmo app continua no mesmo endereço
        plano["apelido"] = re.sub(r"[^a-z0-9]+", "-", plano["apelido"].lower()).strip("-")[:30].strip("-") or "app"
        novo = plano["novo"] or not antes
        if novo and self.estante:
            livre, n = plano["apelido"], 2
            ocupados = self.grupo.apelidos_em_uso()
            while self.estante.tem(livre) or livre in ocupados:  # app novo nunca ocupa a pasta nem o endereço de outro
                livre, n = f"{plano['apelido']}-{n}", n + 1
            plano["apelido"] = livre
        p.feita("Entender o seu pedido e montar o plano")
        p.feita(f"Dar um nome ao app: {plano['nome']}", plano["resumo"])
        p.feita(f"Definir o banco: {len(plano['tabelas'])} tabela{'s' * (len(plano['tabelas']) != 1)}", ", ".join(nome_da_tabela(t) for t in plano["tabelas"]))
        p.feita(f"Combinar a API: {len(plano['rotas'])} rota{'s' * (len(plano['rotas']) != 1)}", ", ".join(nome_da_rota(r) for r in plano["rotas"]))
        p.feita("Listar o que o app precisa fazer", ", ".join(plano["criterios"]))
        chamados = self._chamar(e, plano)
        for c in plano["chamados"]:
            p.feita(nomear(f"Chamar {nome(c['quem'])}, {a.NOMES[c['quem']]}"), c["motivo"])
        if not chamados:
            p.feita("Escolher a equipe", "Projeto pequeno: só a equipe de sempre")
        p.dados["chamados"] = chamados
        p.terminar(plano["mensagem"])
        self.grupo.dizer("marta", plano["mensagem"], tipo="plano", para="dono", plano={k: plano[k] for k in ("nome", "resumo", "criterios")}, chamados=chamados)
        return {
            "plano": plano,
            "base": base if novo else "",
            "pedidos": e["pedidos"][-1:] if novo else e["pedidos"],
            "arquivos": {} if novo else e["arquivos"],
            "volta": None, "voltas": {}, "achados": [], "chamados": chamados, "front_feito": False, "testes_prontos": False, "limpeza": [], "limpo": False, "falhas_qa": 0, "roteiro": [], "endereco": "", "fim": "",
        }  # fmt: skip

    def _chamar(self, e: Estado, plano: dict) -> list[str]:
        """Só trabalha quem o projeto precisa. Se o dono pede a equipe inteira, vêm todos."""
        chamados = {c["quem"]: c for c in reversed(plano.get("chamados", [])) if c["quem"] in a.CHAMAVEIS}
        if a.EQUIPE_INTEIRA.search(e["pedidos"][-1]):
            chamados = {q: {"quem": q, "motivo": "Você pediu a equipe inteira", "ordem": ""} | chamados.get(q, {}) for q in a.CHAMAVEIS}
        plano["chamados"] = [chamados[q] for q in a.CHAMAVEIS if q in chamados]
        return [c["quem"] for c in plano["chamados"]]

    def _plano(self, e: Estado) -> tuple[str, dict]:
        antes = ""
        if e.get("arquivos", {}).get("api.js"):
            velho = {k: v for k, v in e["plano"].items() if k not in SO_PARA_ALGUNS or k == "apelido"}
            antes = f"\n\nProjeto que já existe:\n{em_json(velho)}"
        guardados = self.estante.lista() if self.estante else []
        lista = "\n\nApps guardados:\n" + "\n".join(guardados) if guardados else ""
        plano = self.ia.pedir("marta", f"{a.MARTA}\n{a.PLANEJAR}{a.documentos('marta')}", self._pedido(e) + antes + lista, a.PLANO, teto=2500)
        return antes, plano

    def _entregar_partes(self, p: Passo, partes: list, ultima: str, nota: str, fala: str) -> None:
        for parte in partes:
            p.feita(parte[0] if isinstance(parte, tuple) else parte)
        p.feita(ultima, nota)
        p.terminar(fala)
        self.entregue = (p.dados["quem"], fala)

    def requisitos(self, e: Estado) -> dict:
        self.grupo.trabalhando("olivia", "escrevendo os requisitos")
        p = self._passo(e, "requisitos", "olivia", "Ler o pedido e o plano")
        p.feita("Ler o pedido e o plano")
        p.juntas("Escrever o que a pessoa consegue fazer")
        r = self.ia.pedir("olivia", a.OLIVIA + a.documentos("olivia"), self._contexto(e), a.REQUISITOS, teto=1500, leve=True)
        plano = {**e["plano"], "criterios": r["criterios"][:8] or e["plano"]["criterios"], "regras": r["regras"][:4]}
        p.feita("Escrever o que a pessoa consegue fazer", f"{len(plano['criterios'])} requisitos")
        for c in plano["criterios"]:
            p.feita(c, "Tem como conferir na tela")
        for regra in plano["regras"]:
            p.feita(f"Regra: {regra}")
        p.terminar(r["mensagem"])
        self.grupo.dizer("olivia", r["mensagem"], para="marta")
        return {"plano": plano}

    def arquitetura(self, e: Estado) -> dict:
        self.grupo.trabalhando("hugo", "desenhando a arquitetura")
        p = self._passo(e, "arquitetura", "hugo", "Conferir cada requisito com as partes do sistema")
        r = self.ia.pedir("hugo", a.HUGO + a.documentos("hugo"), self._contexto(e), a.ARQUITETURA, teto=2000)
        p.feita("Conferir cada requisito com as partes do sistema")
        plano = {**e["plano"], "decisoes": r["decisoes"][:3]}
        if r["tabelas"] and rotas_em_ordem(r["rotas"]):  # desenho que não dá para chamar não entra
            plano |= {"tabelas": r["tabelas"][:2], "rotas": r["rotas"]}
        p.feita("Uma tela que conversa com uma API", "A tela nunca mexe no banco direto")
        for t in plano["tabelas"]:
            p.feita(f"Tabela {nome_da_tabela(t)}", t)
        for rota in plano["rotas"]:
            p.feita(f"Rota {nome_da_rota(rota)}", "Já estava no plano" if rota in e["plano"]["rotas"] else "Ajustada na arquitetura")
        for d in plano["decisoes"]:
            p.feita(f"Decisão: {d}")
        p.terminar(r["mensagem"])
        self.grupo.dizer("hugo", r["mensagem"], para="marta")
        return {"plano": plano}

    def telas(self, e: Estado) -> dict:
        self.grupo.trabalhando("nara", "desenhando a tela no papel")
        p = self._passo(e, "telas", "nara", "Pensar no caminho de quem usa")
        atual = blocos(e["arquivos"], "index.html")
        r = self.ia.pedir("nara", a.NARA + a.documentos("nara"), f"{self._contexto(e)}\n\n{atual}", a.DESENHO, teto=1800, leve=True)
        p.feita("Pensar no caminho de quem usa")
        for parte in r["partes"][:6]:
            p.feita(f"Desenhar: {parte['nome']}", parte["tem"])
        p.feita("Escolher as cores", ", ".join(r["cores"][:4]))
        for c in r["cuidados"][:3]:
            p.feita(f"Cuidado: {c}")
        p.terminar(r["mensagem"])
        self.grupo.dizer("nara", r["mensagem"], para="marta")
        return {"plano": {**e["plano"], "desenho": {k: r[k] for k in ("partes", "cores", "cuidados")}}}

    def banco(self, e: Estado) -> dict:
        self.grupo.trabalhando("igor", "montando o banco de dados")
        criar = "Escrever as tabelas"
        p = self._passo(e, "banco", "igor", criar)
        pergunta = f"{self._contexto(e)}\n\n{blocos(e['arquivos'], 'api.js')}"
        problemas: list[str] = []
        for _ in range(2):
            extra = "\n\nO banco recusou os seus comandos. Corrija:\n" + "\n".join(problemas) if problemas else ""
            r = self.ia.pedir("igor", a.IGOR + a.documentos("igor"), pergunta + extra, a.BANCO, teto=1500, leve=True)
            comandos = [c.strip().rstrip(";") for c in r["comandos"][:6]]
            problemas = conferir_banco(comandos)
            if comandos and not problemas:
                break
        p.feita(criar)
        plano = {**e["plano"], "banco": comandos if comandos and not problemas else []}
        for c in plano["banco"]:
            p.feita(f"Criar de verdade em um banco vazio: {re.split(r'EXISTS', c, maxsplit=1, flags=re.I)[1].split('(')[0].split(' ON ')[0].strip()}", "O banco aceitou")
        if problemas:
            p.feita("Criar em um banco vazio", nomear(f"O banco recusou: {problemas[0]} O Bento cria as tabelas pelo plano."), s="pulada")
        for c in r["cuidados"][:3]:
            p.feita(f"Cuidado: {c}")
        fala = r["mensagem"] if plano["banco"] else nomear("As minhas tabelas não passaram na conferência. Bento, crie as tabelas pelo plano.")
        p.terminar(fala)
        self.grupo.dizer("igor", fala, para="bento")
        return {"plano": plano}

    def testes_antes(self, e: Estado) -> dict:
        """O QA diz o que é "pronto" antes de existir código."""
        escrever, vazio = "Escrever os testes a partir do plano", "Rodar os testes sem o app: eles têm de falhar"
        p = self._passo(e, "testes_antes", "teo", escrever, vazio, ordem=nomear("Téo, escreva os testes antes do código, para todos saberem o que é pronto."))
        novo = self._escrever_testes(e, p, escrever)
        if novo["volta"]:
            return novo
        p.feita(escrever, nomear("O Bento só termina quando eles passarem"))
        testes = nomes_dos_testes(novo["arquivos"]["api.teste.mjs"])
        with Oficina({**novo["arquivos"], "api.js": API_VAZIA}) as oficina:
            passou, saida = oficina.testar()
        if passou or "SyntaxError" in saida:
            motivo = "Os testes passam até sem o app, então não conferem nada." if passou else "O arquivo de testes não abre: " + resumo_do_erro(saida)[:600]
            p.falhou(vazio, motivo)
            p.terminar("Meu teste saiu errado. Vou refazer.", certo=False)
            return {**novo, **self._devolver(e, "teo", "teo", [motivo], "Meu teste saiu errado. Vou refazer."), "testes_prontos": False}
        p.feita(vazio, "Falharam, como tem de ser: o app ainda não existe")
        for t in testes:
            p.feita(f"Pronto quando: {t}")
        p.terminar(self.entregue[1])
        return novo

    def back_end(self, e: Estado) -> dict:
        self.grupo.trabalhando("bento", "escrevendo a API")
        p, partes = self._comecar_parte(e, "back_end", "bento", "Ler o plano", "tarefa_back", partes_da_api)
        # Os testes já existem: ele escreve sabendo o que é "pronto", e corrige sem adivinhar.
        pergunta = f"{self._contexto(e)}\n\n{blocos(e['arquivos'], 'api.js', 'api.teste.mjs')}{self._correcoes(e, 'bento')}"
        if e["plano"].get("banco"):
            pergunta += "\n\nTabelas do Igor, já conferidas. Use estes comandos em criarTabelas:\n" + "\n".join(e["plano"]["banco"])
        if e.get("base") and not e["arquivos"].get("api.js"):
            exemplo = self.estante.abrir(e["base"])["arquivos"]["api.js"]
            pergunta += f"\n\nAPI de um app anterior que passou nos testes. Sirva-se do jeito, mas siga o plano de agora:\n{exemplo[:6000]}"
        r = self.ia.pedir("bento", a.BENTO + a.documentos("bento"), pergunta, a.BACK)
        self._entregar_partes(p, partes, "Entregar para a revisão", "api.js", r["mensagem"])
        self.grupo.dizer("bento", r["mensagem"], tipo="codigo", para="marta", arquivos=["api.js"])
        return {"arquivos": {**e["arquivos"], "api.js": r["api_js"]}}

    def front_end(self, e: Estado) -> dict:
        self.grupo.trabalhando("lia", "desenhando as telas")
        p, partes = self._comecar_parte(e, "front_end", "lia", "Ler o plano e a API pronta", "tarefa_front", partes_da_tela)
        pergunta = f"{self._contexto(e)}\n\n{blocos(e['arquivos'], 'api.js', *TELAS)}{self._correcoes(e, 'lia')}"
        if e["plano"].get("desenho"):
            pergunta += f"\n\nDesenho da Nara, para seguir:\n{em_json(e['plano']['desenho'])}"
        r = self.ia.pedir("lia", a.LIA + a.documentos("lia"), pergunta, a.FRONT, teto=5000)
        self._entregar_partes(p, partes, "Entregar para a revisão", ", ".join(TELAS), r["mensagem"])
        self.grupo.dizer("lia", r["mensagem"], tipo="codigo", para="marta", arquivos=list(TELAS))
        novos = {"index.html": r["index_html"], "estilo.css": r["estilo_css"], "tela.js": r["tela_js"]}
        return {"arquivos": {**e["arquivos"], **novos}, "front_feito": True}

    def _revisar(self, e: Estado, quem: str, nomes: tuple[str, ...]) -> dict:
        self.grupo.trabalhando("marta", nomear(f"revisando o trabalho {'do Bento' if quem == 'bento' else 'da Lia'}"))
        regras, ler = "Conferir as regras de segurança do código", "Ler o código e comparar com o plano"
        rotas = [f"Chamar {nome_da_rota(r)}" for r in e["plano"]["rotas"]] if quem == "bento" else []
        passo = Passo(self.grupo, "revisar_back" if quem == "bento" else "revisar_front", "marta", [regras, *rotas, ler], ordem=self.entregue)
        problemas = [p for n in nomes for p in conferir(n, e["arquivos"].get(n, ""))]
        if problemas:  # regra fixa quebrada: nem precisa gastar IA
            passo.falhou(regras, problemas[0])
            passo.terminar("Isso quebra uma regra do projeto.", certo=False)
            return self._devolver(e, "marta", quem, problemas, f"{nome(quem)}, isso quebra uma regra do projeto. Arruma, por favor.")
        passo.feita(regras, "Nenhuma regra quebrada")

        def chamada(rota: dict, status: int | None, certo: bool) -> None:
            tarefa = f"Chamar {nome_da_rota(rota)}"
            if status is None:
                passo.feita(tarefa, "Não dava para chamar sozinha. Fica para os testes.", s="pulada")
            elif certo:
                passo.feita(tarefa, f"Respondeu {status}, como no plano")
            else:
                passo.falhou(tarefa, f"Respondeu {status}. O plano pede {rota['sucesso']}.")

        if quem == "bento" and (problemas := conferir_rotas(e["plano"], e["arquivos"], chamada)):
            passo.terminar("Nem todas as rotas responderam como combinado.", certo=False)
            return self._devolver(e, "marta", "bento", problemas, f"{nome('bento')}, chamei as rotas com os exemplos do plano e nem todas responderam como combinado.")
        ordens = self.ordens(e, com_publicar=False)  # o dono pode falar no meio do trabalho
        pedidos = e["pedidos"] + ordens
        novo = {**e, "pedidos": pedidos}
        aviso = "\n\nO dono acabou de falar no grupo. Responda a ele na mensagem e cobre isso se couber nesta parte." if ordens else ""
        if quem == "bento":
            aviso += "\n\nNesta entrega só existe a API. As telas são da Lia e vêm depois: não cobre nada de tela, texto, visual ou soma que a tela pode fazer."
        visiveis = [n for n in ("api.js", *nomes) if n != "estilo.css"]
        r = self.ia.pedir(
            "marta", f"{a.MARTA}\n{a.REVISAR}{a.documentos('marta')}",
            f"{self._contexto(novo, SO_DA_TELA if quem == 'bento' else ())}\n\nEntrega para revisar ({', '.join(nomes)}):\n{blocos(e['arquivos'], *dict.fromkeys(visiveis))}{aviso}",
            a.REVISAO, teto=1500,
        )  # fmt: skip
        if quem == "bento" and not r["aprovado"]:  # a tela ainda não existe: cobrar isso do Bento só gasta uma volta
            r["correcoes"] = [c for c in r["correcoes"] if not FALA_DA_TELA.search(c)]
            r["mensagem"] = r["mensagem"] if r["correcoes"] else nomear("A API cumpre o plano. As telas são com a Lia.")
        if not r["aprovado"] and r["correcoes"]:
            passo.falhou(ler, r["correcoes"][0])
            passo.terminar(r["mensagem"], certo=False)
            return {"pedidos": pedidos, **self._devolver(e, "marta", quem, r["correcoes"], r["mensagem"])}
        passo.feita(ler, "Cumpre o plano")
        passo.terminar(r["mensagem"])
        self.grupo.dizer("marta", r["mensagem"], tipo="aprovado", para=quem)
        return {"pedidos": pedidos, "volta": None}

    def revisar_back(self, e: Estado) -> dict:
        return self._revisar(e, "bento", ("api.js",))

    def revisar_front(self, e: Estado) -> dict:
        return self._revisar(e, "lia", TELAS)

    def codigo_limpo(self, e: Estado) -> dict:
        self.grupo.trabalhando("elisa", "lendo o código")
        pedidos = e.get("limpeza") or []
        ler = "Conferir o que eu pedi para arrumar" if pedidos else "Ler o código inteiro"
        p = self._passo(e, "codigo_limpo", "elisa", ler, ordem=nomear("Elisa, veja se o que você pediu foi arrumado.") if pedidos else "")
        antes = "\n\nVocê já pediu isto. Confira só estes pontos, sem abrir outros:\n" + "\n".join(f"- {c['correcao']}" for c in pedidos) if pedidos else ""
        r = self.ia.pedir("elisa", a.ELISA + a.documentos("elisa"), f"{blocos(e['arquivos'], 'api.js', 'tela.js')}{antes}", a.LIMPEZA, teto=1500, leve=True)
        correcoes = [] if r["aprovado"] else r["correcoes"][:3]
        self.entregue = ("elisa", r["mensagem"])
        if not correcoes or pedidos:  # uma volta só: limpeza não pode travar a entrega
            p.feita(ler, "Fica para uma próxima mudança: " + correcoes[0]["correcao"] if correcoes else "Está claro para quem vier depois", s="pulada" if correcoes else "feita")
            p.terminar(r["mensagem"])
            self.grupo.dizer("elisa", r["mensagem"], tipo="aprovado", para="marta")
            return {"volta": None, "limpo": True}
        quem = correcoes[0]["quem"]
        dele = [c for c in correcoes if c["quem"] == quem]
        p.feita(ler)
        for c in dele:
            p.falhou(f"Arrumar: {c['correcao']}", "Volta para " + nome(quem))
        p.terminar(r["mensagem"], certo=False)
        return {"limpeza": dele, **self._devolver(e, "elisa", quem, [c["correcao"] for c in dele], r["mensagem"])}

    def _escrever_testes(self, e: Estado, p: Passo, tarefa: str) -> dict:
        self.grupo.trabalhando("teo", "escrevendo os testes")
        antigos = ["api.teste.mjs"] if (e.get("volta") or {}).get("para") == "teo" else []
        codigo = blocos(e["arquivos"], "api.js", *antigos)
        r = self.ia.pedir("teo", f"{a.TEO}{a.TESTAR_API}{a.documentos('teo')}", f"{self._contexto(e)}\n\n{codigo}{self._correcoes(e, 'teo')}", a.TESTES, teto=2500)
        testes = re.sub(r"(?<=[\w)])\.body\b", ".corpo", r["testes"])  # engano comum da IA: aqui a resposta vem em "corpo"
        novo = {"arquivos": {**e["arquivos"], "api.teste.mjs": testes}}
        if problemas := conferir("api.teste.mjs", testes):
            p.falhou(tarefa, problemas[0])
            p.terminar("Meu teste saiu errado. Vou refazer.", certo=False)
            return {**novo, **self._devolver(e, "teo", "teo", problemas, "Meu teste saiu errado. Vou refazer.")}
        self.entregue = ("teo", r["mensagem"])
        self.grupo.dizer("teo", r["mensagem"], tipo="codigo", para="marta", arquivos=["api.teste.mjs"])
        return {**novo, "volta": None, "testes_prontos": True}

    def _escrever_roteiro(self, e: Estado) -> dict:
        self.grupo.trabalhando("teo", "planejando como usar o app")
        r = self.ia.pedir("teo", f"{a.TEO}{a.USAR_A_TELA}{a.documentos('teo')}", f"{self._contexto(e)}\n\n{blocos(e['arquivos'], 'index.html', 'tela.js')}{self._correcoes(e, 'teo')}", a.ROTEIRO, teto=1800)
        return {"roteiro": r["roteiro"]}

    def qa(self, e: Estado) -> dict:
        novo = {}
        refazer, planejar = "Refazer os testes da API", "Planejar como usar o app"
        p = self._passo(e, "qa", "teo", *([] if e.get("testes_prontos") else [refazer]), *([] if e.get("roteiro") else [planejar]))
        if not e.get("testes_prontos"):
            novo = self._escrever_testes(e, p, refazer)
            if novo["volta"]:
                return novo
            p.feita(refazer)
        if not e.get("roteiro"):
            novo |= self._escrever_roteiro({**e, **novo, "volta": e.get("volta")})
            p.feita(planejar, f"{min(len(novo['roteiro']), 16)} passos, um por um")
        e = {**e, **novo}
        self.grupo.trabalhando("teo", "rodando os testes")
        extra = {}
        testes = [f"Teste: {n}" for n in nomes_dos_testes(e["arquivos"]["api.teste.mjs"])]
        p.juntas(*testes)
        with Oficina(e["arquivos"]) as oficina:
            ok, saida = oficina.testar()
            for teste in testes:
                if not ok and re.search(rf"(✖|not ok \d+ -) {re.escape(teste.removeprefix('Teste: '))}", saida):
                    p.falhou(teste, "Não passou")
                elif ok:
                    p.feita(teste)
            erro = "" if ok else "Testes da API:\n" + resumo_do_erro(saida)
            if ok:
                self.grupo.trabalhando("teo", "usando o app no navegador")
                p.incluir(*(nome_do_gesto(g) for g in e["roteiro"][:16]))
                p.feita("Abrir o app no navegador")
                falhas, foto = oficina.usar_no_navegador(e["roteiro"], lambda g, erro: p.falhou(nome_do_gesto(g), erro) if erro else p.feita(nome_do_gesto(g)))
                erro = "App no navegador:\n" + "\n".join(falhas) if falhas else ""
                if foto:
                    extra["foto"] = self.grupo.foto(foto)
        if not erro:
            quantos = len(re.findall(r"\btest\s*\(", e["arquivos"]["api.teste.mjs"]))
            p.terminar(f"Rodei {quantos} testes da API e usei o app no navegador. Passou tudo.")
            self.grupo.dizer("teo", f"Rodei {quantos} testes da API e usei o app no navegador. Passou tudo.", tipo="aprovado", para="marta", **extra)
            return {**novo, "volta": None}
        if extra:
            self.grupo.dizer("teo", "Foi aqui que o app falhou.", para="marta", **extra)

        # Na primeira falha o QA aponta. Se continuar falhando, quem desempata é a tech lead.
        falhas_qa = e.get("falhas_qa", 0) + 1
        juiz, papel = ("teo", f"{a.TEO}\n\n{a.JULGAR}") if falhas_qa == 1 else ("marta", f"{a.MARTA}\n\n{a.ARBITRAR}")
        if juiz == "marta":
            self.grupo.trabalhando("marta", "decidindo quem tem razão")
        julgado = self.ia.pedir(
            juiz, papel,
            f"{self._contexto(e)}\n\nErro:\n{erro}\n\nRoteiro: {em_json(e['roteiro'])}\n\n{blocos(e['arquivos'], 'api.js', 'index.html', 'tela.js', 'api.teste.mjs')}",
            a.CULPA, teto=1500,
        )  # fmt: skip
        p.falhou("Descobrir de quem é a falha", julgado["correcao"])
        p.terminar(julgado["mensagem"], certo=False)
        volta = self._devolver(e, juiz, julgado["quem"], [julgado["correcao"], erro], julgado["mensagem"], origem_qa=True)
        if julgado["quem"] == "teo":  # refaz só a parte que cobrou errado
            volta |= {"testes_prontos": False} if erro.startswith("Testes da API") else {"roteiro": []}
        return {**novo, **volta, "falhas_qa": falhas_qa}

    def seguranca(self, e: Estado) -> dict:
        self.grupo.trabalhando("iris", "procurando falhas")
        regras = "Procurar senha, chave e código perigoso"
        p = self._passo(e, "seguranca", "iris", regras)
        for arquivo in ("api.js", *TELAS):  # as regras fixas valem de novo, no código que vai ao ar
            if problemas := conferir(arquivo, e["arquivos"].get(arquivo, "")):
                quem = "bento" if arquivo == "api.js" else "lia"
                p.falhou(regras, problemas[0])
                p.terminar("Achei um problema de segurança antes de publicar.", certo=False)
                return self._devolver(e, "iris", quem, problemas, "Achei um problema de segurança antes de publicar.")
        p.feita(regras, "Nada encontrado")
        itens = a.itens_de_seguranca()
        p.juntas(*itens.values())
        respostas, mensagem = self._conferir_itens(e)
        lista = [{"numero": n, "item": item, **respostas[n]} for n, item in itens.items()]
        falhas = [i for i in lista if i["situacao"] == "falhou"]
        for i in lista:
            if i["situacao"] == "falhou":
                p.falhou(i["item"], i["prova"])
            else:
                p.feita(i["item"], i["prova"], s="feita" if i["situacao"] == "passou" else "pulada")
        p.terminar(mensagem, certo=not falhas)
        achados = e.get("achados", []) + [f"{i['numero']}. {i['item']} {i['prova']}" for i in falhas]
        relatorio = {"arquivos": {**e["arquivos"], "relatorio.md": relatorio_de_seguranca(lista, achados)}, "achados": achados}
        if falhas:
            quem = falhas[0]["quem"]
            correcoes = [f"{i['item']} {i['prova']}" for i in falhas if i["quem"] == quem]
            return {**relatorio, **self._devolver(e, "iris", quem, correcoes, mensagem, itens=lista)}
        self.grupo.dizer("iris", mensagem, tipo="aprovado", para="marta", itens=lista, arquivos=["relatorio.md"])
        return {**relatorio, "volta": None}

    def _conferir_itens(self, e: Estado) -> tuple[dict[int, dict], str]:
        """A IA pode pular itens de uma lista longa. O programa conta e pede os que faltaram."""
        faltam = dict(a.itens_de_seguranca())
        respostas: dict[int, dict] = {}
        mensagem = "Conferi o app."
        codigo = blocos(e["arquivos"], "api.js", "index.html", "tela.js")
        for _ in range(2):
            if not faltam:
                break
            pedidos = "\n".join(f"{n}. {item}" for n, item in faltam.items())
            r = self.ia.pedir(
                "iris", a.IRIS + a.documentos("iris"),
                f"{self._contexto(e)}\n\n{codigo}\n\nFatos conferidos pelo programa:\n{nomear(a.FATOS)}\n\nItens para responder:\n{pedidos}",
                a.SEGURANCA, teto=3000,
            )  # fmt: skip
            if not respostas:
                mensagem = r["mensagem"]
            for i in r["itens"]:
                if i["numero"] in faltam and i["prova"].strip():
                    if i["situacao"] == "falhou" and i["quem"] == "dono":
                        i["situacao"] = "pendente"  # não há para quem devolver
                    respostas[i["numero"]] = {k: i[k] for k in ("situacao", "quem", "prova")}
                    del faltam[i["numero"]]
        for n in faltam:
            respostas[n] = {"situacao": "pendente", "quem": "dono", "prova": nomear("A Íris não respondeu este item. Ele não foi conferido.")}
        return respostas, mensagem

    def documentar(self, e: Estado) -> dict:
        self.grupo.trabalhando("caio", "escrevendo o guia de uso")
        p = self._passo(e, "documentar", "caio", "Ver o app como quem nunca usou")
        r = self.ia.pedir("caio", a.CAIO + a.documentos("caio"), f"{self._contexto(e)}\n\n{blocos(e['arquivos'], 'index.html')}", a.GUIA, teto=1500, leve=True)
        p.feita("Ver o app como quem nunca usou")
        for passo in r["como_usar"][:6]:
            p.feita(f"Explicar: {passo}")
        p.feita("Anotar o que foi feito", ", ".join(r["mudou"][:4]))
        p.feita("Guardar o guia junto com o app", "guia.md")
        p.terminar(r["mensagem"])
        self.grupo.dizer("caio", r["mensagem"], tipo="codigo", para="marta", arquivos=["guia.md"])
        return {"arquivos": {**e["arquivos"], "guia.md": guia_de_uso(e["plano"], r)}}

    def devops(self, e: Estado) -> dict:
        publicar_ja = os.getenv("PUBLICAR_SOZINHO") == "1"
        p = self._passo(e, "devops", "raul", "Juntar o app pronto")
        p.feita("Juntar o app pronto", "API, telas, testes e relatório de segurança" + (", com o guia de uso" if e["arquivos"].get("guia.md") else ""))
        if self.estante and (pasta := self.estante.guardar(e)):
            p.feita("Separar o código para o GitHub", f"apps/{pasta}")
            self.grupo.dizer("raul", f"Separei o código para guardar em apps/{pasta}, no GitHub do dono.", para="marta")
        if not publicar_ja:
            p.feita("Colocar no ar", "Só quando você tocar em Publicar", s="espera")
            p.terminar("O pacote está pronto. Só coloco no ar quando você mandar.")
            self.grupo.dizer("raul", "O pacote está pronto. Só coloco no ar quando o dono mandar.", para="marta")
            return {"endereco": ""}
        p.terminar("O pacote está pronto. Vou publicar.")
        return self.publicar_agora(e)

    def publicar_agora(self, e: Estado) -> dict:
        self.grupo.trabalhando("raul", "publicando o app")
        enviar = "Enviar o app e abrir o endereço para conferir"
        p = Passo(self.grupo, "devops", "raul", [enviar], ordem=("dono", "Pode publicar.") if os.getenv("PUBLICAR_SOZINHO") != "1" else ("marta", nomear(ORDENS["raul"])))
        endereco, mensagem = self.publicar(e["plano"]["apelido"], e["plano"]["nome"], e["arquivos"])
        p.feita(enviar, endereco) if endereco else p.falhou(enviar, mensagem)
        p.terminar(mensagem, certo=bool(endereco))
        self.grupo.dizer("raul", mensagem, tipo="aprovado" if endereco else "fala", para="marta", endereco=endereco)
        if endereco and self.estante:
            self.estante.guardar({**e, "endereco": endereco})
        if endereco:
            self.monitorar(e, endereco)
        return {"endereco": endereco}

    def monitorar(self, e: Estado, endereco: str) -> None:
        """Sem IA: abre o app publicado e mede. Só conta o que viu."""
        self.grupo.trabalhando("otto", "conferindo o app no ar")
        abrir = "Abrir o app cinco vezes"
        p = Passo(self.grupo, "monitorar", "otto", [abrir], ordem=("raul", nomear("Otto, publiquei. Confira se está tudo de pé.")))
        olhares = self.vigiar(endereco, e["plano"]["rotas"], abrir)
        for tarefa, certo, nota in olhares:
            p.feita(tarefa, nota) if certo else p.falhou(tarefa, nota)
        ruins = [f"{t}: {n}" for t, certo, n in olhares if not certo]
        fala = f"Olhei o app no ar e algo não respondeu como devia. {ruins[0]}" if ruins else f"Conferi o app no ar: {olhares[0][2][0].lower()}{olhares[0][2][1:]}. Está tudo respondendo."
        p.terminar(fala, certo=not ruins)
        self.grupo.dizer("otto", fala, tipo="fala" if ruins else "aprovado", para="marta")

    def entregar(self, e: Estado) -> dict:
        ordens = self.ordens({**e, "fim": "entregue"})
        if any(PUBLICAR.match(o) for o in ordens):
            e = {**e, **self.publicar_agora(e)}
            ordens = [o for o in ordens if not PUBLICAR.match(o)]
        if ordens:
            self.grupo.dizer("marta", "Vi seu novo pedido. Vou encaixar antes de fechar.", para="dono")
            return {"pedidos": e["pedidos"] + ordens, "fim": ""}
        voltas = sum(e.get("voltas", {}).values())
        refeito = {0: "Nada precisou ser refeito.", 1: "Uma parte foi refeita no caminho."}.get(voltas, f"{voltas} partes foram refeitas no caminho.")
        onde = "Está no ar." if e["endereco"] else "Os arquivos estão prontos, mas o app ainda não está no ar. Quer publicar?"
        self.grupo.dizer("marta", f"{e['plano']['nome']} pronto. {refeito} {onde}", tipo="entrega", para="dono", endereco=e["endereco"], opcoes=[] if e["endereco"] else ["Publicar", "Não publicar"])
        return {"fim": "entregue", "endereco": e["endereco"]}

    def pedir_ajuda(self, e: Estado) -> dict:
        volta = e["volta"]
        self.grupo.dizer(
            "marta",
            f"Paramos. Esta parte já voltou {MAX_VOLTAS} vezes e continua errada: {textwrap.shorten(volta['correcoes'][0], 220, placeholder='...')} "
            "O que fazemos?",
            tipo="ajuda", para="dono", opcoes=["Simplificar o pedido", "Tentar de outro jeito", "Deixar para depois"],
        )  # fmt: skip
        return {"fim": "ajuda"}


# ---------- setas ----------
CAMINHO = {"bento": "back_end", "lia": "front_end", "teo": "qa"}
# A ordem do trabalho. Quem está em OPCIONAIS só entra quando a tech lead chama.
ORDEM = (
    "planejar", "requisitos", "arquitetura", "telas", "testes_antes", "banco", "back_end", "revisar_back", "front_end", "revisar_front",
    "codigo_limpo", "qa", "seguranca", "documentar", "devops",
)  # fmt: skip
OPCIONAIS = {"requisitos": "olivia", "arquitetura": "hugo", "telas": "nara", "banco": "igor", "codigo_limpo": "elisa", "documentar": "caio"}


def depois_de(no: str):
    """Se algo voltou, vai para quem refaz (ou para o dono, se já voltou demais). Senão, segue para o próximo que foi chamado."""

    def entra(e: Estado, outro: str) -> bool:
        if outro in OPCIONAIS and OPCIONAIS[outro] not in e.get("chamados", []):
            return False
        if outro == "codigo_limpo":
            return not e.get("limpo")
        return outro not in ("front_end", "revisar_front") or not e.get("front_feito")  # a tela já existe: uma correção na API não a refaz

    def decidir(e: Estado) -> str:
        volta = e.get("volta")
        if volta and e["voltas"][volta["para"]] - any(c["quem"] == volta["para"] for c in e.get("limpeza", [])) > MAX_VOLTAS:
            return "pedir_ajuda"  # arrumar o código não conta como erro
        if volta:
            return no if volta["para"] == "teo" else CAMINHO[volta["para"]]
        return next(o for o in ORDEM[ORDEM.index(no) + 1 :] if entra(e, o))

    return decidir


def montar(equipe: Equipe):
    g = StateGraph(Estado)
    for no in (*ORDEM, "entregar", "pedir_ajuda"):
        g.add_node(no, getattr(equipe, no))
    g.add_edge(START, "planejar")
    g.add_edge("back_end", "revisar_back")  # quem refaz também passa pela revisão, e é lá que a volta se fecha
    g.add_edge("front_end", "revisar_front")
    for no in ORDEM[:-1]:
        if no not in ("back_end", "front_end"):
            g.add_conditional_edges(no, depois_de(no), [*ORDEM[1:], "pedir_ajuda"])
    g.add_edge("devops", "entregar")
    g.add_conditional_edges("entregar", lambda e: END if e["fim"] else "planejar", ["planejar", END])
    g.add_edge("pedir_ajuda", END)
    return g.compile()

