"""O caminho do trabalho, em LangGraph. Cada caixa é uma pessoa da equipe; as setas voltam quando algo é recusado."""

import json
import os
import re
import textwrap
from typing import TypedDict

from langgraph.graph import END, START, StateGraph

import agentes as a
from estante import Estante
from grupo import NA_NUVEM
from oficina import TELAS, Oficina, conferir
from pessoas import nome, nomear

PUBLICAR = re.compile(r"^\s*(pode\s+)?(publicar|publica|publique)\s*[.!]*\s*$", re.I)
AGORA_NAO = re.compile(r"^\s*(não publicar|deixar para depois)\s*[.!]*\s*$", re.I)
NAO_SEI = re.compile(r"^\s*(eu\s+)?não sei\b.{0,15}$", re.I)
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
    front_feito: bool
    testes_prontos: bool  # os testes não mudam entre uma volta e outra, senão o alvo se move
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


def conferir_rotas(plano: dict, arquivos: dict[str, str]) -> list[str]:
    """Chama cada rota de verdade com o exemplo do plano, antes de qualquer opinião da IA."""
    problemas, id_criado = [], None
    ordem = {"POST": 0, "GET": 1, "PUT": 2, "DELETE": 3}
    with Oficina(arquivos) as oficina:
        for rota in sorted(plano["rotas"], key=lambda r: ordem[r["metodo"]]):
            try:
                corpo = json.loads(rota["exemplo_corpo"]) if rota["exemplo_corpo"].strip() else None
            except ValueError:
                continue  # exemplo malfeito no plano não é culpa de quem programou
            if ":" in rota["caminho"] and id_criado is None:
                continue
            caminho = re.sub(r":\w+", str(id_criado), rota["caminho"])
            r = oficina.pedir_api(rota["metodo"], caminho, corpo)
            if rota["metodo"] == "POST" and isinstance(r["corpo"], dict):
                id_criado = r["corpo"].get("id", id_criado)
            if r["status"] != rota["sucesso"]:
                problemas.append(f"{rota['metodo']} {caminho} com {em_json(corpo)} devolveu {r['status']} {em_json(r['corpo'])[:200]}. O plano pede {rota['sucesso']}.")
    return problemas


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
    feito = [parte for parte, chave in (("API", "api.js"), ("telas", "tela.js"), ("testes", "api.teste.mjs"), ("relatório de segurança", "relatorio.md")) if arquivos.get(chave)]
    return "\n".join([
        f"App: {e['plano']['nome']}. {e['plano']['resumo']}",
        f"Fase: {fase}",
        f"Já escrito: {', '.join(feito) or 'nada ainda'}",
        f"Partes refeitas: {sum((e.get('voltas') or {}).values())}",
        f"O app faz: {'; '.join(e['plano']['criterios'])}",
    ])  # fmt: skip


class Equipe:
    def __init__(self, ia, grupo, publicar, estante: Estante | None = None):
        self.ia, self.grupo, self.publicar, self.estante = ia, grupo, publicar, estante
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

    def _contexto(self, e: Estado) -> str:
        plano = {k: v for k, v in e["plano"].items() if k not in ("mensagem", "novo", "apelido")}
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

    # ---------- pessoas ----------
    def planejar(self, e: Estado) -> dict:
        self.grupo.trabalhando("marta", "montando o plano")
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
        self.grupo.dizer("marta", plano["mensagem"], tipo="plano", para="dono", plano={k: plano[k] for k in ("nome", "resumo", "criterios")})
        return {
            "plano": plano,
            "base": base if novo else "",
            "pedidos": e["pedidos"][-1:] if novo else e["pedidos"],
            "arquivos": {} if novo else e["arquivos"],
            "volta": None, "voltas": {}, "achados": [], "front_feito": False, "testes_prontos": False, "falhas_qa": 0, "roteiro": [], "endereco": "", "fim": "",
        }  # fmt: skip

    def _plano(self, e: Estado) -> tuple[str, dict]:
        antes = ""
        if e.get("arquivos", {}).get("api.js"):
            velho = {k: v for k, v in e["plano"].items() if k != "mensagem"}
            antes = f"\n\nProjeto que já existe:\n{em_json(velho)}"
        guardados = self.estante.lista() if self.estante else []
        lista = "\n\nApps guardados:\n" + "\n".join(guardados) if guardados else ""
        plano = self.ia.pedir("marta", f"{a.MARTA}\n{a.PLANEJAR}{a.documentos('marta')}", self._pedido(e) + antes + lista, a.PLANO, teto=2500)
        return antes, plano

    def back_end(self, e: Estado) -> dict:
        self.grupo.trabalhando("bento", "escrevendo a API")
        # Com o teste à vista, ele corrige o que falhou em vez de adivinhar.
        nomes = ("api.js", "api.teste.mjs") if (e.get("volta") or {}).get("de") == "qa" else ("api.js",)
        pergunta = f"{self._contexto(e)}\n\n{blocos(e['arquivos'], *nomes)}{self._correcoes(e, 'bento')}"
        if e.get("base") and not e["arquivos"].get("api.js"):
            exemplo = self.estante.abrir(e["base"])["arquivos"]["api.js"]
            pergunta += f"\n\nAPI de um app anterior que passou nos testes. Sirva-se do jeito, mas siga o plano de agora:\n{exemplo[:6000]}"
        r = self.ia.pedir("bento", a.BENTO + a.documentos("bento"), pergunta, a.BACK)
        self.grupo.dizer("bento", r["mensagem"], tipo="codigo", para="marta", arquivos=["api.js"])
        return {"arquivos": {**e["arquivos"], "api.js": r["api_js"]}}

    def front_end(self, e: Estado) -> dict:
        self.grupo.trabalhando("lia", "desenhando as telas")
        pergunta = f"{self._contexto(e)}\n\n{blocos(e['arquivos'], 'api.js', *TELAS)}{self._correcoes(e, 'lia')}"
        r = self.ia.pedir("lia", a.LIA + a.documentos("lia"), pergunta, a.FRONT, teto=5000)
        self.grupo.dizer("lia", r["mensagem"], tipo="codigo", para="marta", arquivos=list(TELAS))
        novos = {"index.html": r["index_html"], "estilo.css": r["estilo_css"], "tela.js": r["tela_js"]}
        return {"arquivos": {**e["arquivos"], **novos}, "front_feito": True}

    def _revisar(self, e: Estado, quem: str, nomes: tuple[str, ...]) -> dict:
        self.grupo.trabalhando("marta", nomear(f"revisando o trabalho {'do Bento' if quem == 'bento' else 'da Lia'}"))
        problemas = [p for n in nomes for p in conferir(n, e["arquivos"].get(n, ""))]
        if problemas:  # regra fixa quebrada: nem precisa gastar IA
            return self._devolver(e, "marta", quem, problemas, f"{nome(quem)}, isso quebra uma regra do projeto. Arruma, por favor.")
        if quem == "bento" and (problemas := conferir_rotas(e["plano"], e["arquivos"])):
            return self._devolver(e, "marta", "bento", problemas, f"{nome('bento')}, chamei as rotas com os exemplos do plano e nem todas responderam como combinado.")
        ordens = self.ordens(e, com_publicar=False)  # o dono pode falar no meio do trabalho
        pedidos = e["pedidos"] + ordens
        novo = {**e, "pedidos": pedidos}
        aviso = "\n\nO dono acabou de falar no grupo. Responda a ele na mensagem e cobre isso se couber nesta parte." if ordens else ""
        visiveis = [n for n in ("api.js", *nomes) if n != "estilo.css"]
        r = self.ia.pedir(
            "marta", f"{a.MARTA}\n{a.REVISAR}{a.documentos('marta')}",
            f"{self._contexto(novo)}\n\nEntrega para revisar ({', '.join(nomes)}):\n{blocos(e['arquivos'], *dict.fromkeys(visiveis))}{aviso}",
            a.REVISAO, teto=1500,
        )  # fmt: skip
        if not r["aprovado"] and r["correcoes"]:
            return {"pedidos": pedidos, **self._devolver(e, "marta", quem, r["correcoes"], r["mensagem"])}
        self.grupo.dizer("marta", r["mensagem"], tipo="aprovado", para=quem)
        return {"pedidos": pedidos, "volta": None}

    def revisar_back(self, e: Estado) -> dict:
        return self._revisar(e, "bento", ("api.js",))

    def revisar_front(self, e: Estado) -> dict:
        return self._revisar(e, "lia", TELAS)

    def _escrever_testes(self, e: Estado) -> dict:
        self.grupo.trabalhando("teo", "escrevendo os testes")
        antigos = ["api.teste.mjs"] if (e.get("volta") or {}).get("para") == "teo" else []
        codigo = blocos(e["arquivos"], "api.js", "index.html", "tela.js", *antigos)
        r = self.ia.pedir("teo", a.TEO + a.documentos("teo"), f"{self._contexto(e)}\n\n{codigo}{self._correcoes(e, 'teo')}", a.TESTES, teto=3500)
        novo = {"arquivos": {**e["arquivos"], "api.teste.mjs": r["testes"]}, "roteiro": r["roteiro"]}
        if problemas := conferir("api.teste.mjs", r["testes"]):
            return {**novo, **self._devolver(e, "teo", "teo", problemas, "Meu teste saiu errado. Vou refazer.")}
        self.grupo.dizer("teo", r["mensagem"], tipo="codigo", para="marta", arquivos=["api.teste.mjs"])
        return {**novo, "volta": None, "testes_prontos": True}

    def qa(self, e: Estado) -> dict:
        novo = {}
        if not e.get("testes_prontos"):
            novo = self._escrever_testes(e)
            if novo["volta"]:
                return novo
        e = {**e, **novo}
        self.grupo.trabalhando("teo", "rodando os testes")
        extra = {}
        with Oficina(e["arquivos"]) as oficina:
            ok, saida = oficina.testar()
            erro = "" if ok else "Testes da API:\n" + resumo_do_erro(saida)
            if ok:
                self.grupo.trabalhando("teo", "usando o app no navegador")
                falhas, foto = oficina.usar_no_navegador(e["roteiro"])
                erro = "App no navegador:\n" + "\n".join(falhas) if falhas else ""
                if foto:
                    extra["foto"] = self.grupo.foto(foto)
        if not erro:
            quantos = len(re.findall(r"\btest\s*\(", e["arquivos"]["api.teste.mjs"]))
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
        volta = self._devolver(e, juiz, julgado["quem"], [julgado["correcao"], erro], julgado["mensagem"], origem_qa=True)
        return {**novo, **volta, "falhas_qa": falhas_qa, "testes_prontos": julgado["quem"] != "teo"}

    def seguranca(self, e: Estado) -> dict:
        self.grupo.trabalhando("iris", "procurando falhas")
        for arquivo in ("api.js", *TELAS):  # as regras fixas valem de novo, no código que vai ao ar
            if problemas := conferir(arquivo, e["arquivos"].get(arquivo, "")):
                quem = "bento" if arquivo == "api.js" else "lia"
                return self._devolver(e, "iris", quem, problemas, "Achei um problema de segurança antes de publicar.")
        respostas, mensagem = self._conferir_itens(e)
        itens = a.itens_de_seguranca()
        lista = [{"numero": n, "item": item, **respostas[n]} for n, item in itens.items()]
        falhas = [i for i in lista if i["situacao"] == "falhou"]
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

    def devops(self, e: Estado) -> dict:
        if self.estante and (pasta := self.estante.guardar(e)):
            self.grupo.dizer("raul", f"Separei o código para guardar em apps/{pasta}, no GitHub do dono.", para="marta")
        if os.getenv("PUBLICAR_SOZINHO") != "1":
            self.grupo.dizer("raul", "O pacote está pronto. Só coloco no ar quando o dono mandar.", para="marta")
            return {"endereco": ""}
        return self.publicar_agora(e)

    def publicar_agora(self, e: Estado) -> dict:
        self.grupo.trabalhando("raul", "publicando o app")
        endereco, mensagem = self.publicar(e["plano"]["apelido"], e["plano"]["nome"], e["arquivos"])
        self.grupo.dizer("raul", mensagem, tipo="aprovado" if endereco else "fala", para="marta", endereco=endereco)
        if endereco and self.estante:
            self.estante.guardar({**e, "endereco": endereco})
        return {"endereco": endereco}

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


def para_onde(seguir):
    """Se algo voltou, vai para quem refaz (ou para o dono, se já voltou demais). Senão, segue."""

    def decidir(e: Estado) -> str:
        volta = e.get("volta")
        if not volta:
            return seguir(e)
        if e["voltas"][volta["para"]] > MAX_VOLTAS:
            return "pedir_ajuda"
        return CAMINHO[volta["para"]]

    return decidir


def montar(equipe: Equipe):
    g = StateGraph(Estado)
    for no in ("planejar", "back_end", "revisar_back", "front_end", "revisar_front", "qa", "seguranca", "devops", "entregar", "pedir_ajuda"):
        g.add_node(no, getattr(equipe, no))
    g.add_edge(START, "planejar")
    g.add_edge("planejar", "back_end")
    g.add_edge("back_end", "revisar_back")
    # Se a tela já existe, uma correção na API vai direto para o QA.
    g.add_conditional_edges("revisar_back", para_onde(lambda e: "qa" if e.get("front_feito") else "front_end"), ["back_end", "front_end", "qa", "pedir_ajuda"])
    g.add_edge("front_end", "revisar_front")
    g.add_conditional_edges("revisar_front", para_onde(lambda e: "qa"), ["front_end", "qa", "pedir_ajuda"])
    g.add_conditional_edges("qa", para_onde(lambda e: "seguranca"), ["back_end", "front_end", "qa", "seguranca", "pedir_ajuda"])
    g.add_conditional_edges("seguranca", para_onde(lambda e: "devops"), ["back_end", "front_end", "devops", "pedir_ajuda"])
    g.add_edge("devops", "entregar")
    g.add_conditional_edges("entregar", lambda e: END if e["fim"] else "planejar", ["planejar", END])
    g.add_edge("pedir_ajuda", END)
    return g.compile()
