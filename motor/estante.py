"""A estante: cada app pronto fica guardado em apps/<apelido>, para o dono ver e para a equipe consultar depois.

Na nuvem, quem envia a pasta para o GitHub é o passo final do equipe.yml. Este programa nunca vê a chave do GitHub.
"""

import json
import os
from datetime import datetime, timezone
from pathlib import Path

from oficina import TELAS
from publicar import montar_pacote

APPS = Path(__file__).parent.parent / "apps"
EXTRAS = ("api.teste.mjs", "relatorio.md", "guia.md")


class Estante:
    def __init__(self, pasta: Path = APPS):
        self.pasta = pasta

    def guardar(self, projeto: dict) -> str:
        """Guarda o app e devolve o apelido. Projeto sem API ou sem tela ainda não é um app."""
        plano, arquivos = projeto.get("plano") or {}, projeto.get("arquivos") or {}
        if not plano or not all(arquivos.get(n) for n in ("api.js", *TELAS)):
            return ""
        pasta = self.pasta / plano["apelido"]
        montar_pacote(pasta, plano["apelido"], arquivos)
        for nome in EXTRAS:
            if arquivos.get(nome):
                (pasta / nome).write_text(arquivos[nome], encoding="utf-8")
        antiga = json.loads((pasta / "plano.json").read_text(encoding="utf-8")) if self.tem(plano["apelido"]) else {}
        ficha = {
            "plano": plano, "pedidos": projeto.get("pedidos", []),
            "endereco": projeto.get("endereco") or antiga.get("endereco", ""),  # mudar o app não o tira do ar
            "criado_em": antiga.get("criado_em") or datetime.now(timezone.utc).isoformat(timespec="seconds"),
        }  # fmt: skip
        (pasta / "plano.json").write_text(json.dumps(ficha, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        partes = [
            f"# {plano['nome']}", plano["resumo"],
            "## O que dá para fazer\n\n" + "\n".join(f"- {c}" for c in plano["criterios"]),
            "Feito pela equipe autônoma. A API está em `api.js` e as telas em `publico/`." + (" O guia de uso está em `guia.md`." if arquivos.get("guia.md") else ""),
        ]  # fmt: skip
        (pasta / "README.md").write_text("\n\n".join(partes) + "\n", encoding="utf-8")
        return plano["apelido"]

    def tem(self, apelido: str) -> bool:
        return bool(apelido) and apelido in {p.parent.name for p in self.pasta.glob("*/plano.json")}

    def abrir(self, apelido: str) -> dict:
        pasta = self.pasta / apelido
        caminhos = {"api.js": pasta / "api.js", **{n: pasta / "publico" / n for n in TELAS}, **{n: pasta / n for n in EXTRAS}}
        arquivos = {n: c.read_text(encoding="utf-8") for n, c in caminhos.items() if c.exists()}
        ficha = json.loads((pasta / "plano.json").read_text(encoding="utf-8"))
        return {"plano": ficha["plano"], "pedidos": ficha["pedidos"], "arquivos": arquivos}

    def lista(self) -> list[str]:
        fichas = sorted(self.pasta.glob("*/plano.json"), key=lambda p: p.parent.name)
        planos = [json.loads(f.read_text(encoding="utf-8"))["plano"] for f in fichas[:30]]
        return [f"{p['apelido']}: {p['nome']}. {p['resumo'][:120]}" for p in planos]

    def projetos(self) -> list[dict]:
        """Para a tela Projetos do grupo, do mais novo para o mais antigo."""
        repo = os.getenv("GITHUB_REPOSITORY")
        fichas = [json.loads(p.read_text(encoding="utf-8")) for p in self.pasta.glob("*/plano.json")]
        fichas.sort(key=lambda f: f.get("criado_em", ""), reverse=True)
        return [
            {
                "nome": f["plano"]["nome"], "resumo": f["plano"]["resumo"], "criado_em": f.get("criado_em", ""), "endereco": f.get("endereco", ""),
                "codigo": f"https://github.com/{repo}/tree/main/apps/{f['plano']['apelido']}" if repo else "",
            }
            for f in fichas
        ]  # fmt: skip
