"""Confere com os serviços de verdade, sem escrever nada no grupo: a Marta entende o que o dono diz, e o áudio vira texto certo.

Roda no GitHub, pelo "Conferir com a IA de verdade". Gasta 9 pedidos da Groq e cerca de meio minuto de áudio.
"""

import base64
import os
import re
import subprocess
import sys
import tempfile
from pathlib import Path

import httpx

sys.path.insert(0, str(Path(__file__).parent.parent / "motor"))
import agentes as a  # noqa: E402
from grafo import situacao  # noqa: E402
from ia import Ia  # noqa: E402

PROJETO = {
    "plano": {"nome": "Lista de compras", "resumo": "Anota o que comprar.", "criterios": ["adicionar", "marcar", "apagar"]},
    "arquivos": {"api.js": "x", "tela.js": "x"}, "fim": "entregue", "endereco": "https://exemplo.workers.dev",
}  # fmt: skip
FRASES = {
    "muito bom gostei do trabalho": "conversa", "bom dia marta": "conversa", "ficou feio demais isso aí": "conversa", "como está o projeto?": "pergunta",
    "obrigado, marta": "conversa", "quem faz a parte do banco de dados?": "pergunta", "quanto tempo vocês levam pra fazer um app?": "pergunta", "dá pra deixar o fundo azul?": "ordem", "quero um app de anotar gastos": "ordem",
}  # fmt: skip
AUDIOS = ["Marta, como está o projeto da lista de compras?", "Quero um aplicativo para anotar meus gastos do mês. O Bento faz a API e a Lia faz a tela."]


def conversas() -> int:
    erros, ia = 0, Ia(avisar_espera=lambda s: print(f"esperando {s} s"))
    for frase, esperado in FRASES.items():
        pergunta = f"Sobre a equipe:\n{a.SOBRE_A_EQUIPE}\n\nSituação do trabalho:\n{situacao(PROJETO)}\n\nConversa até aqui:\nNada ainda.\n\nMensagem do dono:\n{frase}"
        r = ia.pedir("marta", f"{a.MARTA}\n{a.CONVERSAR}", pergunta, a.CONVERSA, teto=1000)
        certo = r["tipo"] == esperado
        erros += not certo
        print("ok  " if certo else "ERRO", f"{frase!r} -> {r['tipo']}: {r['mensagem']} {r['opcoes']}", flush=True)
    return erros


def audios() -> int:
    erros = 0
    formatos = {"webm": ["-c:a", "libopus"], "mp4": ["-c:a", "aac"]}  # Chrome e iPhone
    with tempfile.TemporaryDirectory() as pasta:
        for i, frase in enumerate(AUDIOS):
            subprocess.run(["espeak-ng", "-v", "pt-br", "-s", "140", "-w", f"{pasta}/{i}.wav", frase], check=True)
            for formato, codec in formatos.items():
                saida = f"{pasta}/{i}.{formato}"
                subprocess.run(["ffmpeg", "-loglevel", "error", "-y", "-i", f"{pasta}/{i}.wav", *codec, "-b:a", "64k", saida], check=True)
                r = httpx.post(
                    f"{os.environ['GRUPO_URL']}/api/audio", content=base64.b64encode(Path(saida).read_bytes()),
                    headers={"Authorization": f"Bearer {os.environ['TOKEN_MOTOR']}"}, timeout=60,
                )  # fmt: skip
                erros += r.status_code != 200
                print("ok  " if r.status_code == 200 else "ERRO", formato, repr(frase), "->", r.text, flush=True)
    return erros


if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1]:  # só as frases com este trecho, para poupar a cota
        FRASES = {f: t for f, t in FRASES.items() if re.search(sys.argv[1], f)}
        AUDIOS = []
    sys.exit(1 if conversas() + audios() else 0)
