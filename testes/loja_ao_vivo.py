"""Testa a equipe da loja com a IA de verdade, em um grupo de mentira ligado só nesta máquina. Não toca no aplicativo no ar.

python testes/loja_ao_vivo.py 2     faz a prova 2 vezes, um dia inteiro na loja e duas perguntas para a Clara
"""

import os
import subprocess
import sys
import tempfile
import time
from pathlib import Path

import httpx

RAIZ = Path(__file__).parent.parent
URL = "http://127.0.0.1:8797"
os.environ |= {"GRUPO_URL": URL, "TOKEN_MOTOR": "so-deste-teste", "no_proxy": "127.0.0.1"}
sys.path.insert(0, str(RAIZ / "motor"))
import loja  # noqa: E402


def main() -> None:
    servidor = subprocess.Popen(
        ["node", "node_modules/wrangler/bin/wrangler.js", "dev", "--local", "--port", "8797", "--ip", "127.0.0.1", "--persist-to", tempfile.mkdtemp(),
         "--var", "CODIGO_DONO:dono-de-teste", "--var", "TOKEN_MOTOR:so-deste-teste"], cwd=RAIZ / "nuvem", stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )  # fmt: skip
    try:
        for _ in range(120):
            try:
                httpx.get(URL, trust_env=False)
                break
            except httpx.TransportError:
                time.sleep(0.5)
        dono = httpx.Client(base_url=URL, timeout=60, trust_env=False)
        conta = {"nome": "Teste", "usuario": "teste", "email": "t@exemplo.com", "chave": "a" * 64, "sal": "b" * 32, "codigo": "dono-de-teste"}
        dono.headers["Cookie"] = dono.post("/api/cadastrar", json=conta).headers["set-cookie"].split(";")[0]
        rotina = next(c["id"] for c in dono.get("/api/conversas").json() if c["nome"] == "Rotina da loja")
        for vez in range(int(sys.argv[1] if len(sys.argv) > 1 else 1)):
            print(f"\n===== prova {vez + 1} =====", flush=True)
            loja.cuidar(rotina, ensaio=False, prova=True)
        if "so-prova" in sys.argv:
            return
        print("\n===== um dia na loja =====", flush=True)
        dono.post("/api/loja/dia", json={})
        loja.cuidar(rotina, ensaio=False)
        for x in dono.get("/api/loja").json()["propostas"]:
            print("proposta:", x["tipo"], x.get("quem", ""), [(i["nome"], i.get("qtd"), i.get("preco"), i.get("desconto")) for i in x["itens"]], "evita", x["evitado"], flush=True)
        for pergunta in ("Como está o estoque hoje?", "Muito bom o trabalho de vocês"):
            print("\n[dono]", pergunta, flush=True)
            dono.post("/api/mensagens", params={"conversa": rotina}, json={"texto": pergunta})
            loja.cuidar(rotina, ensaio=False)
    finally:
        servidor.terminate()


if __name__ == "__main__":
    main()
