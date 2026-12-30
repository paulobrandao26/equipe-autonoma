"""O que a tela Fluxo mostra ao vivo: a passagem de cada pessoa pelo trabalho, com a lista de tarefas dela.

Só entra aqui o que acontece de verdade. As partes que a IA escreve em uma resposta só giram juntas; as que o programa confere andam uma a uma.
"""

import re
import textwrap
import time

ultimo = 0


def curto(texto: str, tamanho: int = 160) -> str:
    return textwrap.shorten(str(texto), tamanho, placeholder="...")


class Passo:
    def __init__(self, grupo, no: str, quem: str, tarefas=(), volta: dict | None = None, inicio: bool = False, ordem: tuple[str, str] | None = None):
        global ultimo
        ultimo = max(int(time.time() * 1000), ultimo + 1)  # também dá a ordem dos passos
        self.grupo = grupo
        self.dados = {
            "passo": ultimo, "no": no, "quem": quem, "inicio": inicio, "fim": "", "fala": "", "tarefas": [],
            "volta": {"de": "teo" if volta["de"] == "qa" else volta["de"], "motivo": curto(volta["correcoes"][0], 220)} if volta else None,
            "ordem": {"de": ordem[0], "texto": curto(ordem[1], 300)} if ordem else None,  # quem passou o trabalho, e o que disse
        }  # fmt: skip
        self.incluir(*tarefas)
        self._comecar_proxima()
        self._mandar()

    def _mandar(self) -> None:
        self.grupo.fluxo(self.dados)

    def _achar(self, nome: str) -> dict:
        nome = curto(nome)
        for t in self.dados["tarefas"]:
            if t["nome"] == nome and t["s"] in ("falta", "agora"):
                return t
        self.incluir(nome)
        return self.dados["tarefas"][-1]

    def _comecar_proxima(self) -> None:
        if not any(t["s"] == "agora" for t in self.dados["tarefas"]):
            for t in self.dados["tarefas"]:
                if t["s"] == "falta":
                    t["s"] = "agora"
                    break

    def incluir(self, *tarefas) -> None:
        """Cada tarefa é um nome, ou um par (nome, explicação)."""
        for t in tarefas:
            nome, nota = t if isinstance(t, tuple) else (t, "")
            if len(self.dados["tarefas"]) < 60:
                self.dados["tarefas"].append({"nome": curto(nome), "nota": curto(nota), "s": "falta"})

    def juntas(self, *tarefas) -> None:
        """Começa várias de uma vez: é o que acontece quando a IA escreve tudo em uma resposta."""
        antes = len(self.dados["tarefas"])
        self.incluir(*tarefas)
        for t in self.dados["tarefas"][antes:]:
            t["s"] = "agora"
        self._mandar()

    def feita(self, nome: str, nota: str = "", s: str = "feita") -> None:
        t = self._achar(nome)
        t["s"] = s
        t["nota"] = curto(nota) if nota else t["nota"]
        self._comecar_proxima()
        self._mandar()

    def falhou(self, nome: str, nota: str = "") -> None:
        t = self._achar(nome)
        t.update(s="ruim", nota=curto(nota, 220))
        self._mandar()

    def terminar(self, fala: str = "", certo: bool = True) -> None:
        """Se deu certo, o que ainda girava ficou pronto. Se não, o que faltava volta a esperar."""
        for t in self.dados["tarefas"]:
            if t["s"] == "agora" or (certo and t["s"] == "falta"):
                t["s"] = "feita" if certo else "falta"
        self.dados.update(fim="certo" if certo else "ruim", fala=curto(fala, 400))
        self._mandar()


# ---------- como cada coisa se chama na tela ----------
ROTA = {"GET": "Busca os dados", "POST": "Guarda um item novo", "PUT": "Muda um item", "DELETE": "Apaga um item"}


def nome_da_rota(rota: dict) -> str:
    return f"{rota['metodo']} {rota['caminho']}"


def nome_da_tabela(tabela: str) -> str:
    """Às vezes a tabela vem como "gastos(id, valor)", às vezes como o comando inteiro."""
    return re.sub(r"^\s*CREATE\s+TABLE\s+(IF\s+NOT\s+EXISTS\s+)?", "", tabela, flags=re.I).split("(")[0].strip(" \"`:")


def partes_da_api(plano: dict) -> list[tuple[str, str]]:
    tabelas = [(f"Tabela {nome_da_tabela(t)}", "Onde os dados ficam guardados") for t in plano["tabelas"]]
    return tabelas + [(f"Rota {nome_da_rota(r)}", ROTA[r["metodo"]]) for r in plano["rotas"]]


def partes_da_tela(plano: dict) -> list[tuple[str, str]]:
    return [("Página", "index.html"), ("Visual para o celular", "estilo.css"), *((c, "tela.js") for c in plano["criterios"][:6]), ("Ligação com a API do back-end", "tela.js")]


def nome_do_gesto(gesto: dict) -> str:
    alvo, valor = gesto["alvo"], gesto["valor"]
    citado = re.search(r"=\s*['\"]([^'\"]+)", alvo)
    alvo = citado[1] if citado else alvo.strip().lstrip("#.")
    return {
        "preencher": f'Escrever "{valor}" em {alvo}', "clicar": f"Tocar em {alvo}", "ver_texto": f'Ver "{valor}" na tela', "nao_ver_texto": f'Ver "{valor}" sair da tela',
        "ver_marcado": f"Ver {alvo} marcado", "ver_desmarcado": f"Ver {alvo} desmarcado",
    }.get(gesto["acao"], gesto["acao"])  # fmt: skip


def nomes_dos_testes(codigo: str) -> list[str]:
    return [m[1] for m in re.findall(r"\btest\s*\(\s*(['\"`])(.+?)\1", codigo)]
