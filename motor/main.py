"""Liga a equipe.

python motor/main.py              fica esperando ordens (no seu computador)
python motor/main.py --uma-vez --conversa 3    atende a fila de uma conversa e desliga (na nuvem)
python motor/main.py --ensaio     usa respostas prontas no lugar da IA, para ver o fluxo sem gastar nada
"""

import argparse
import os
import sys
import time
import traceback
from pathlib import Path
from threading import Thread

import httpx
from dotenv import load_dotenv

sys.path.insert(0, str(Path(__file__).parent))
load_dotenv(Path(__file__).parent.parent / ".env")

import loja  # noqa: E402
from estante import Estante  # noqa: E402
from grafo import PUBLICAR, Equipe, montar  # noqa: E402
from grupo import Grupo  # noqa: E402
from ia import CotaAcabou, Ia, IaIndisponivel  # noqa: E402
from publicar import publicar  # noqa: E402


def atender(grafo, equipe: Equipe, grupo: Grupo, ordens: list[str]) -> None:
    projeto = grupo.projeto()
    apelido = projeto.get("plano", {}).get("apelido", "")
    if equipe.estante and projeto.get("fim") == "entregue" and equipe.estante.tem(apelido):
        projeto = {**projeto, **equipe.estante.abrir(apelido)}  # outra conversa pode ter mudado este app depois
    if any(PUBLICAR.match(o) for o in ordens):
        if projeto.get("fim") == "entregue":
            feito = equipe.publicar_agora(projeto)
            grupo.guardar_projeto({**projeto, **feito})
            if feito["endereco"]:
                grupo.dizer("marta", f"{projeto['plano']['nome']} está no ar.", tipo="entrega", para="dono", endereco=feito["endereco"])
        else:
            grupo.dizer("marta", "Ainda não há um app pronto para publicar.", para="dono")
        ordens = [o for o in ordens if not PUBLICAR.match(o)]
        if not ordens:
            return
    estado = {"pedidos": projeto.get("pedidos", []) + ordens, "plano": projeto.get("plano", {}), "arquivos": projeto.get("arquivos", {})}
    for estado in grafo.stream(estado, {"recursion_limit": 80}, stream_mode="values"):
        # Guarda a cada passo: se a máquina cair, o trabalho feito continua lá.
        grupo.guardar_projeto({k: estado.get(k) for k in ("pedidos", "plano", "arquivos", "endereco", "fim", "voltas")})
        equipe.ouvir(estado)  # pergunta não espera o app ficar pronto
        if grupo.mandou_parar():
            equipe.fila.clear()
            grupo.dizer("marta", "Paramos aqui. O que já foi feito está guardado.", para="dono", opcoes=["Continuar o trabalho", "Deixar para depois"])
            return


def cuidar(conversa: int, ensaio: bool) -> None:
    """Atende uma conversa até a fila dela acabar. Cada projeto tem a sua equipe, com memória separada."""
    grupo = Grupo(conversa)
    if ensaio:
        from ensaio import IaDeEnsaio

        ia = IaDeEnsaio(pausa=float(os.getenv("ENSAIO_PAUSA", "2")))
    else:
        ia = Ia(avisar_espera=lambda s: grupo.trabalhando("marta", f"esperando a vez na IA por {s} s"))
    estante = None if ensaio else Estante()
    equipe = Equipe(ia, grupo, publicar, estante)
    grafo = montar(equipe)
    if estante:
        atual = grupo.projeto()
        # Guarda o app pronto antes que um pedido novo ocupe o lugar dele. Se já está lá, a estante pode ter uma versão mais nova.
        if atual.get("fim") == "entregue" and not estante.tem(atual["plano"]["apelido"]):
            estante.guardar(atual)
        grupo.mostrar_projetos(estante.projetos())

    while True:
        try:
            grupo.aprender_nomes()
            projeto = grupo.projeto()
            ordens = equipe.ordens(projeto)
            if not ordens:
                return
            atender(grafo, equipe, grupo, ordens)
            if estante:
                grupo.mostrar_projetos(estante.projetos())
            grupo.trabalhando(None)
        except CotaAcabou as erro:
            grupo.esperar_cota(erro.volta)
            grupo.dizer("marta", f"Tivemos de parar. {erro} Toque em Tentar de novo, e seguimos sozinhos nessa hora.", tipo="ajuda", para="dono", opcoes=["Tentar de novo", "Deixar para depois"])
            grupo.trabalhando(None)
            return
        except IaIndisponivel as erro:
            grupo.dizer("marta", f"Tivemos de parar. {erro}", tipo="ajuda", para="dono", opcoes=["Tentar de novo", "Deixar para depois"])
            grupo.trabalhando(None)
            return
        except httpx.HTTPError:
            raise
        except Exception:
            grupo.dizer("marta", "Deu um erro no nosso sistema e paramos. O detalhe está no registro da execução.", tipo="ajuda", para="dono", opcoes=["Tentar de novo", "Deixar para depois"])
            grupo.trabalhando(None)
            raise


def vigiar(ensaio: bool) -> None:
    """No computador do dono: olha todas as conversas e põe uma equipe em cada uma que tem ordem."""
    equipes: dict[int, Thread] = {}

    def trabalhar(conversa: int, cuidar) -> None:
        try:
            cuidar(conversa, ensaio)
        except Exception:
            traceback.print_exc()

    while True:
        try:
            for c in Grupo().conversas():
                parada = c["id"] not in equipes or not equipes[c["id"]].is_alive()
                if parada and Grupo(c["id"]).tem_ordem():
                    equipes[c["id"]] = Thread(target=trabalhar, args=(c["id"], loja.cuidar if c["grupo"] == "loja" else cuidar), daemon=True)
                    equipes[c["id"]].start()
        except httpx.HTTPError as erro:
            print(f"Sem contato com o grupo: {erro}")
        time.sleep(2)


def main() -> None:
    opcoes = argparse.ArgumentParser()
    opcoes.add_argument("--uma-vez", action="store_true")
    opcoes.add_argument("--conversa", type=int, default=1)
    opcoes.add_argument("--ensaio", action="store_true")
    opcoes = opcoes.parse_args()
    print("Equipe pronta. Mande uma ordem no grupo.", flush=True)
    if opcoes.uma_vez:
        cuidar(opcoes.conversa, opcoes.ensaio)
    else:
        vigiar(opcoes.ensaio)


if __name__ == "__main__":
    main()
