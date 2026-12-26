"""Coloca o grupo na Cloudflare e liga a equipe no GitHub Actions. Pode rodar de novo quando quiser: atualiza o que mudou.

As chaves ficam só no .env deste computador e nos cofres da Cloudflare e do GitHub.
"""

import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import webbrowser
from pathlib import Path

from iniciar import PYTHON, RAIZ, pedir_chave, preparar

REPOSITORIO = "equipe-autonoma"
PAGINA_CLOUDFLARE = (
    "https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=%5B%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D"
    "%2C%7B%22key%22%3A%22account_settings%22%2C%22type%22%3A%22read%22%7D%5D&accountId=%2A&zoneId=all&name=Equipe%20autonoma"
)
PAGINA_GITHUB = (
    "https://github.com/settings/personal-access-tokens/new?name=Equipe+autonoma&expires_in=90"
    "&actions=write&secrets=write&actions_variables=write"
)


def ler_env() -> dict[str, str]:
    linhas = (RAIZ / ".env").read_text(encoding="utf-8").splitlines()
    return dict(linha.split("=", 1) for linha in linhas if "=" in linha and not linha.startswith("#"))


def guardar(nome: str, valor: str) -> str:
    env = RAIZ / ".env"
    linhas = env.read_text(encoding="utf-8").splitlines()
    nova = f"{nome}={valor}"
    if any(linha.startswith(f"{nome}=") for linha in linhas):
        linhas = [nova if linha.startswith(f"{nome}=") else linha for linha in linhas]
    else:
        linhas.append(nova)
    env.write_text("\n".join(linhas) + "\n", encoding="utf-8")
    return valor


def pedir(nome: str, pagina: str, passos: str, conferir) -> str:
    """Usa a chave guardada, se ainda vale. Senão, abre a página e pede para colar."""
    chave = ler_env().get(nome, "").strip()
    while not (chave and conferir(chave)):
        if chave:
            print("Esta chave não funcionou. Confira os passos e tente de novo.")
        print(f"\n{passos}")
        webbrowser.open(pagina)
        chave = input("Cole aqui (botão direito do mouse) e aperte Enter: ").strip()
    return guardar(nome, chave)


def cifrar(chave_publica: str, valor: str) -> str:
    from base64 import b64encode

    from nacl.encoding import Base64Encoder
    from nacl.public import PublicKey, SealedBox

    return b64encode(SealedBox(PublicKey(chave_publica.encode(), Base64Encoder)).encrypt(valor.encode())).decode()


class GitHub:
    def __init__(self, token: str, cliente=None):
        import httpx

        self.http = cliente or httpx.Client(base_url="https://api.github.com", timeout=30)
        self.http.headers.update({"Authorization": f"Bearer {token}", "Accept": "application/vnd.github+json"})

    def dono(self) -> str:
        r = self.http.get("/user")
        return r.json()["login"] if r.status_code == 200 else ""

    def alcanca(self, repo: str) -> bool:
        return self.http.get(f"/repos/{repo}/actions/secrets/public-key").status_code == 200

    def guardar_segredos(self, repo: str, valores: dict[str, str]) -> None:
        chave = self.http.get(f"/repos/{repo}/actions/secrets/public-key").raise_for_status().json()
        for nome, valor in valores.items():
            corpo = {"encrypted_value": cifrar(chave["key"], valor), "key_id": chave["key_id"]}
            self.http.put(f"/repos/{repo}/actions/secrets/{nome}", json=corpo).raise_for_status()

    def guardar_variavel(self, repo: str, nome: str, valor: str) -> None:
        corpo = {"name": nome, "value": valor}
        if self.http.patch(f"/repos/{repo}/actions/variables/{nome}", json=corpo).status_code == 404:
            self.http.post(f"/repos/{repo}/actions/variables", json=corpo).raise_for_status()


def conta_cloudflare(token: str) -> str:
    import httpx

    r = httpx.get("https://api.cloudflare.com/client/v4/accounts", headers={"Authorization": f"Bearer {token}"}, timeout=30)
    contas = r.json().get("result") or [] if r.status_code == 200 else []
    return contas[0]["id"] if contas else ""


def wrangler(argumentos: list[str], ambiente: dict, entrada: str | None = None) -> str:
    r = subprocess.run(
        ["node", "node_modules/wrangler/bin/wrangler.js", *argumentos], cwd=RAIZ / "nuvem", env=ambiente,
        input=entrada, capture_output=True, encoding="utf-8", errors="replace",
    )  # fmt: skip
    if r.returncode:
        sys.exit(f"A Cloudflare recusou:\n{(r.stdout + r.stderr)[-1200:]}")
    return r.stdout


def main() -> None:
    pedir_chave()
    cloudflare = pedir(
        "CLOUDFLARE_API_TOKEN", PAGINA_CLOUDFLARE,
        "Cloudflare: vou abrir a página com tudo preenchido. Clique em Continue to summary, depois em Create Token, e copie.",
        conta_cloudflare,
    )  # fmt: skip
    conta = guardar("CLOUDFLARE_ACCOUNT_ID", conta_cloudflare(cloudflare))
    github = pedir(
        "GITHUB_TOKEN_EQUIPE", PAGINA_GITHUB,
        f"GitHub: vou abrir a página com as permissões preenchidas. Em Repository access, marque Only select repositories, "
        f"escolha {REPOSITORIO}, clique em Generate token e copie.",
        lambda t: (dono := GitHub(t).dono()) and GitHub(t).alcanca(f"{dono}/{REPOSITORIO}"),
    )  # fmt: skip
    gh = GitHub(github)
    repo = f"{gh.dono()}/{REPOSITORIO}"
    env = ler_env()
    codigo = env.get("CODIGO_NUVEM") or guardar("CODIGO_NUVEM", secrets.token_urlsafe(9))
    token_motor = env.get("TOKEN_MOTOR_NUVEM") or guardar("TOKEN_MOTOR_NUVEM", secrets.token_hex(24))

    print("\nPublicando o grupo.")
    ambiente = {**os.environ, "CLOUDFLARE_API_TOKEN": cloudflare, "CLOUDFLARE_ACCOUNT_ID": conta}
    achado = re.search(r"https://[a-z0-9.-]+\.workers\.dev", wrangler(["deploy", "--var", f"GITHUB_REPO:{repo}"], ambiente))
    if not achado:
        sys.exit("O grupo foi enviado, mas a Cloudflare não informou o endereço. Abra dash.cloudflare.com, Workers, e ative o workers.dev.")
    endereco = achado.group()
    cofre = {"CODIGO_DONO": codigo, "TOKEN_MOTOR": token_motor, "GITHUB_TOKEN": github}
    wrangler(["secret", "bulk"], ambiente, entrada=json.dumps(cofre))  # pela entrada: não fica em arquivo nem no histórico

    print("Ligando a equipe no GitHub.")
    gh.guardar_segredos(repo, {
        "TOKEN_MOTOR": token_motor, "IA_CHAVE": env["IA_CHAVE"],
        "CLOUDFLARE_API_TOKEN": cloudflare, "CLOUDFLARE_ACCOUNT_ID": conta,
    })  # fmt: skip
    gh.guardar_variavel(repo, "GRUPO_URL", endereco)

    print(f"\nPronto. A equipe está na nuvem.\n\nEndereço: {endereco}\nCódigo do dono: {codigo}\n\nGuarde o código: ele cria o seu login na primeira vez e recupera o acesso se você esquecer a senha.\n")
    print("Abra o endereço no celular e use Adicionar à tela inicial. Pode desligar o computador.")
    webbrowser.open(endereco)


if __name__ == "__main__":
    if Path(sys.executable).resolve() != PYTHON.resolve() and Path(sys.prefix).resolve() != (RAIZ / ".venv").resolve():
        if shutil.which("node") is None:
            sys.exit("Falta instalar o Node.js.")
        preparar()
        subprocess.run([PYTHON, "-m", "pip", "install", "-q", "-r", RAIZ / "requirements.txt"], check=True)
        sys.exit(subprocess.run([PYTHON, Path(__file__).resolve()]).returncode)
    main()
