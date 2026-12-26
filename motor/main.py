"""Liga a equipe.

python motor/main.py              fica esperando ordens (no seu computador)
python motor/main.py --uma-vez    atende as ordens que estão na fila e desliga (na nuvem)
python motor/main.py --ensaio     usa respostas prontas no lugar da IA, para ver o fluxo sem gastar nada
"""

import argparse
import os
import sys
import time
import traceback
from pathlib import Path

import httpx
from dotenv import load_dotenv

sys.path.insert(0, str(Path(__file__).parent))
load_dotenv(Path(__file__).parent.parent / ".env")

from estante import Estante  # noqa: E402
from grafo import PUBLICAR, Equipe, montar  # noqa: E402
from grupo import Grupo  # noqa: E402
from ia import Ia, IaIndisponivel  # noqa: E402
from publicar import publicar  # noqa: E402


def atender(grafo, equipe: Equipe, grupo: Grupo, ordens: list[str]) -> None:
    projeto = grupo.projeto()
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


def main() -> None:
    opcoes = argparse.ArgumentParser()
    opcoes.add_argument("--uma-vez", action="store_true")
    opcoes.add_argument("--ensaio", action="store_true")
    opcoes = opcoes.parse_args()

    grupo = Grupo()
    if opcoes.ensaio:
        from ensaio import IaDeEnsaio

        ia = IaDeEnsaio(pausa=float(os.getenv("ENSAIO_PAUSA", "2")))
    else:
        ia = Ia(avisar_espera=lambda s: grupo.trabalhando("marta", f"esperando a IA por {s} s"))
    estante = None if opcoes.ensaio else Estante()
    equipe = Equipe(ia, grupo, publicar, estante)
    grafo = montar(equipe)

    if estante and (atual := grupo.projeto()).get("fim") == "entregue":
        print("App atual guardado:", estante.guardar(atual))  # antes que um pedido novo ocupe o lugar dele
    if estante:
        grupo.mostrar_projetos(estante.projetos())
    print("Equipe pronta. Mande uma ordem no grupo.")
    while True:
        try:
            if ordens := equipe.ordens(grupo.projeto()):
                atender(grafo, equipe, grupo, ordens)
                if estante:
                    grupo.mostrar_projetos(estante.projetos())
                grupo.trabalhando(None)
                continue
            grupo.parou = False
        except IaIndisponivel as erro:
            grupo.dizer("marta", f"Tivemos de parar. {erro}", tipo="ajuda", para="dono", opcoes=["Tentar de novo", "Deixar para depois"])
            grupo.trabalhando(None)
        except httpx.HTTPError as erro:
            print(f"Sem contato com o grupo: {erro}")
            if opcoes.uma_vez:
                raise
        except Exception:
            traceback.print_exc()
            grupo.dizer("marta", "Deu um erro no nosso sistema e paramos. O detalhe está no registro da execução.", tipo="ajuda", para="dono", opcoes=["Tentar de novo", "Deixar para depois"])
            grupo.trabalhando(None)
            if opcoes.uma_vez:
                raise
        if opcoes.uma_vez:
            return
        time.sleep(2)


if __name__ == "__main__":
    main()
