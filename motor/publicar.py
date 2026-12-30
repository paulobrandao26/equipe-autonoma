"""O trabalho do DevOps: montar o pacote do app e colocar na Cloudflare."""

import json
import os
import re
import shutil
import subprocess
import tempfile
import time
from pathlib import Path

import httpx

from oficina import MOLDE, TELAS

WRANGLER = "wrangler@4.177.0"


def montar_pacote(pasta: Path, apelido: str, arquivos: dict[str, str]) -> None:
    (pasta / "publico").mkdir(parents=True, exist_ok=True)
    for nome in TELAS:
        (pasta / "publico" / nome).write_text(arquivos[nome], encoding="utf-8")
    (pasta / "publico" / "_headers").write_text(
        "/*\n  Content-Security-Policy: default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'\n"
        "  X-Content-Type-Options: nosniff\n  Referrer-Policy: no-referrer\n  Strict-Transport-Security: max-age=31536000\n"
    )
    (pasta / "api.js").write_text(arquivos["api.js"], encoding="utf-8")
    shutil.copy(MOLDE / "worker.js", pasta)
    config = {
        "name": f"equipe-{apelido}",
        "main": "worker.js",
        "compatibility_date": "2026-12-01",
        "assets": {"directory": "publico", "run_worker_first": ["/api/*"]},
        "durable_objects": {"bindings": [{"name": "BANCO", "class_name": "Banco"}]},
        "migrations": [{"tag": "v1", "new_sqlite_classes": ["Banco"]}],
        "workers_dev": True,
        "observability": {"enabled": True},
    }
    (pasta / "wrangler.json").write_text(json.dumps(config, indent=2))


def publicar(apelido: str, nome: str, arquivos: dict[str, str]) -> tuple[str, str]:
    """Devolve (endereço, mensagem para o grupo). Endereço vazio = não publicou."""
    if not os.getenv("CLOUDFLARE_API_TOKEN"):
        return "", "O pacote está pronto, mas não tenho a chave da Cloudflare. Sem ela eu não publico."
    with tempfile.TemporaryDirectory(prefix="publicar-", ignore_cleanup_errors=True) as pasta:
        montar_pacote(Path(pasta), apelido, arquivos)
        # O código dos agentes não roda aqui: o wrangler só empacota e envia.
        r = subprocess.run(
            [shutil.which("npx") or "npx", "--yes", WRANGLER, "deploy"], cwd=pasta, capture_output=True, encoding="utf-8", errors="replace", timeout=300,
        )  # fmt: skip
    achado = re.search(r"https://[a-z0-9.-]+\.workers\.dev", r.stdout)
    if r.returncode or not achado:
        print(r.stdout[-1500:], r.stderr[-1500:])
        return "", "A Cloudflare recusou a publicação. O motivo está no registro da execução."
    endereco = achado.group()
    for _ in range(12):  # endereço novo leva alguns segundos para responder
        try:
            if httpx.get(endereco, timeout=10).status_code == 200:
                return endereco, f"{nome} está no ar. Abri o endereço e respondeu."
        except httpx.TransportError:
            pass
        time.sleep(5)
    return endereco, f"Publiquei {nome}, mas o endereço ainda não respondeu. Tente abrir em alguns minutos."


def vigiar(endereco: str, rotas: list[dict], abrir: str, cliente: httpx.Client | None = None) -> list[tuple[str, bool, str]]:
    """O trabalho do monitoramento, sem IA: (o que olhou, se está certo, o que viu). A primeira linha é a do tempo de resposta."""
    cliente = cliente or httpx.Client(timeout=15)

    def buscar(caminho: str) -> tuple[int, float, httpx.Headers]:
        inicio = time.perf_counter()
        try:
            r = cliente.get(endereco + caminho)
            return r.status_code, (time.perf_counter() - inicio) * 1000, r.headers
        except httpx.HTTPError:
            return 0, 0, httpx.Headers()

    vezes = [buscar("/") for _ in range(5)]
    certas = [ms for status, ms, _ in vezes if status == 200]
    media = sum(certas) / len(certas) if certas else 0
    visto = [(abrir, len(certas) == 5, f"Respondeu {len(certas)} de 5 vezes" + (f", em {media:.0f} milésimos de segundo na média" if certas else ""))]
    for rota in rotas:
        if rota["metodo"] == "GET" and ":" not in rota["caminho"]:  # só lê: monitorar não pode mexer nos dados
            status = buscar(rota["caminho"])[0]
            visto.append((f"Chamar GET {rota['caminho']}", status == rota["sucesso"], f"Respondeu {status}" if status else "Não respondeu"))
    protegido = "content-security-policy" in vezes[-1][2]
    visto.append(("Conferir a proteção do navegador", protegido, "Ligada" if protegido else "Não apareceu na resposta"))
    status = buscar("/api/rota-que-nao-existe")[0]
    visto.append(("Pedir um endereço que não existe", status == 404, f"Respondeu {status}"))
    return visto
