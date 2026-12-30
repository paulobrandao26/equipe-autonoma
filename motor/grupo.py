"""Ligação com o aplicativo do grupo, que fica na nuvem."""

import os
import re

import httpx

import pessoas

NA_NUVEM = os.getenv("GITHUB_ACTIONS") == "true"
PARAR = re.compile(r"^\s*(pare|parar|para tudo|stop)\s*[.!]*\s*$", re.I)


class Grupo:
    def __init__(self, conversa: int = 1, cliente: httpx.Client | None = None):
        self.numero = conversa
        self.cliente = cliente or httpx.Client(
            base_url=os.getenv("GRUPO_URL", "http://127.0.0.1:8787"),
            headers={"Authorization": f"Bearer {os.environ['TOKEN_MOTOR']}"},
            params={"conversa": conversa},  # cada projeto tem a sua conversa, e uma não enxerga a outra
            timeout=30,
            transport=httpx.HTTPTransport(retries=3),
        )
        self.ultima_ordem = 0
        self.antes_da_ordem = 0
        self.parou = False

    def _enviar(self, metodo: str, caminho: str, **dados) -> httpx.Response:
        r = self.cliente.request(metodo, caminho, **dados)
        r.raise_for_status()
        return r

    def dizer(self, quem: str, texto: str, tipo: str = "fala", para: str | None = None, **extra) -> None:
        # Na nuvem o registro da execução é público: mostra quem falou, e não o que disse.
        if NA_NUVEM:
            print(f"[{quem}/{tipo}]", flush=True)
        else:
            print(f"[{quem}/{tipo}] {texto.strip()[:300]}", *extra.get("correcoes", []), sep="\n  - ", flush=True)
        self._enviar("POST", "/api/mensagens", json={"quem": quem, "texto": texto.strip()[:2000] or "Terminei.", "tipo": tipo, "para": para, "extra": extra})

    def trabalhando(self, quem: str | None, fazendo: str = "") -> None:
        """Também serve de sinal de vida: sem ele a nuvem acha que a equipe parou."""
        self._enviar("PUT", "/api/situacao", json={"quem": quem, "fazendo": fazendo})

    def fluxo(self, passo: dict) -> None:
        """A tela Fluxo é só para ver: se este aviso se perder, o trabalho segue."""
        try:
            self._enviar("PUT", "/api/fluxo", json=passo, timeout=5)
        except httpx.HTTPError:
            pass

    def foto(self, jpeg: bytes) -> int:
        return self._enviar("POST", "/api/fotos", content=jpeg, headers={"Content-Type": "image/jpeg"}).json()["id"]

    def conversa(self) -> str:
        """As últimas falas entre a Marta e o dono, para ela entender um "sim"."""
        falas = self._enviar("GET", "/api/mensagens", params={"depois": max(0, self.ultima_ordem - 300)}).json()["mensagens"]
        nossas = [m for m in falas if m["id"] < self.ultima_ordem and (m["quem"] == "dono" or m["para"] == "dono")]
        return "\n".join(f"{'Dono' if m['quem'] == 'dono' else pessoas.nome(m['quem'])}: {m['texto'][:300]}" for m in nossas[-6:]) or "Nada ainda."

    def aprender_nomes(self) -> None:
        """O dono pode ter trocado o nome de alguém desde o último trabalho."""
        pessoas.usar(self._enviar("GET", "/api/pessoas").json()["perfis"])

    def tem_ordem(self) -> bool:
        return bool(self._enviar("GET", "/api/ordens").json())

    def ordens_novas(self) -> list[str]:
        ordens = self._enviar("GET", "/api/ordens").json()
        if ordens:
            self.ultima_ordem, self.antes_da_ordem = ordens[-1]["id"], ordens[0]["id"] - 1
            # "Lida" só depois de guardada aqui: se o motor cair no meio, a ordem não se perde.
            self._enviar("PUT", "/api/ordens", json={"ate": self.ultima_ordem})
        if any(PARAR.match(o["texto"]) for o in ordens):
            self.parou = True
        return [o["texto"] for o in ordens if not PARAR.match(o["texto"])]

    def esperar_cota(self, volta: float, devolver: bool = False) -> None:
        """A nuvem não acorda ninguém antes da hora, e depois liga a equipe se houver ordem na fila. Devolver põe a ordem de agora de volta nela."""
        self._enviar("PUT", "/api/cota", json={"volta": int(volta * 1000), "ordem": self.antes_da_ordem if devolver else None})

    def mandou_parar(self) -> bool:
        """Olha entre um passo e outro, para "pare" valer antes de qualquer publicação."""
        ordens = self._enviar("GET", "/api/ordens").json()
        if any(o["id"] > self.ultima_ordem and PARAR.match(o["texto"]) for o in ordens):
            self.ordens_novas()
        parou, self.parou = self.parou, False
        return parou

    def projeto(self) -> dict:
        return self._enviar("GET", "/api/projeto").json()

    def conversas(self) -> list[dict]:
        return self._enviar("GET", "/api/conversas").json()

    def apelidos_em_uso(self) -> set[str]:
        """Apps que outras conversas estão fazendo agora e ainda não chegaram à estante."""
        return {c["apelido"] for c in self.conversas() if c["id"] != self.numero}

    def mostrar_projetos(self, projetos: list[dict]) -> None:
        self._enviar("PUT", "/api/projetos", json=projetos)

    def guardar_projeto(self, projeto: dict) -> None:
        self._enviar("PUT", "/api/projeto", json=projeto)
