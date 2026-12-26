"""Liga tudo no seu computador. No Windows, basta o duplo clique nos arquivos .bat desta pasta.

python iniciar.py --ensaio    respostas prontas no lugar da IA, sem chave nenhuma
python iniciar.py             a equipe de verdade (precisa da IA_CHAVE no .env)
python iniciar.py --celular   junto com um dos dois: deixa abrir no celular, no mesmo Wi-Fi
"""

import os
import secrets
import shutil
import socket
import subprocess
import sys
import time
import urllib.request
import webbrowser
from pathlib import Path

RAIZ = Path(__file__).parent
PYTHON = RAIZ / ".venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")


def preparar() -> str:
    for programa in ("node", "npm"):
        if not shutil.which(programa):
            sys.exit(f"Falta instalar o Node.js 22 ou mais novo ({programa} não encontrado).")
    segredos = RAIZ / "nuvem" / ".dev.vars"
    if not segredos.exists():
        segredos.write_text(f"CODIGO_DONO={secrets.token_hex(4)}\nTOKEN_MOTOR={secrets.token_hex(24)}\n")
    valores = dict(linha.split("=", 1) for linha in segredos.read_text().splitlines() if "=" in linha)
    env = RAIZ / ".env"
    if not env.exists():
        texto = (RAIZ / ".env.example").read_text(encoding="utf-8")
        env.write_text(texto.replace("TOKEN_MOTOR=", f"TOKEN_MOTOR={valores['TOKEN_MOTOR']}"), encoding="utf-8")
    if not PYTHON.exists():
        print("Primeira vez: instalando. Leva alguns minutos.")
        subprocess.run([sys.executable, "-m", "venv", RAIZ / ".venv"], check=True)
        subprocess.run([PYTHON, "-m", "pip", "install", "-q", "-r", RAIZ / "requirements.txt"], check=True)
    if not (RAIZ / "nuvem" / "node_modules").exists():
        subprocess.run([shutil.which("npm"), "ci"], cwd=RAIZ / "nuvem", check=True)
    return valores["CODIGO_DONO"]


def baixar_isolamento() -> None:
    """Com o Docker ligado, deixa a imagem pronta: baixar no meio do teste do QA estouraria o tempo."""
    if shutil.which("docker") and subprocess.run(["docker", "info"], capture_output=True).returncode == 0:
        subprocess.run(["docker", "pull", "-q", "node:24-alpine"], stdout=subprocess.DEVNULL)
    else:
        print("O Docker Desktop está desligado. O código dos agentes não lê seus arquivos, mas não fica isolado da internet.")


def pedir_chave() -> None:
    """Na primeira vez da equipe de verdade, ajuda a criar a chave da IA e guarda no .env."""
    env = RAIZ / ".env"
    linhas = env.read_text(encoding="utf-8").splitlines()
    if any(linha.startswith("IA_CHAVE=") and linha.strip() != "IA_CHAVE=" for linha in linhas):
        return
    print("\nFalta a chave da IA. Vou abrir a página da Groq, que é grátis.")
    print("Entre na sua conta, clique em Create API Key, copie a chave e volte aqui.")
    webbrowser.open("https://console.groq.com/keys")
    chave = input("Cole a chave (botão direito do mouse) e aperte Enter: ").strip()
    if not chave.startswith("gsk_"):
        sys.exit("Isso não parece uma chave da Groq: ela começa com gsk_. Abra de novo e tente outra vez.")
    env.write_text("\n".join(f"IA_CHAVE={chave}" if linha.startswith("IA_CHAVE=") else linha for linha in linhas) + "\n", encoding="utf-8")
    print("Chave guardada. Não vou pedir de novo.\n")


def porta_ocupada() -> bool:
    with socket.socket() as s:
        s.settimeout(1)
        return s.connect_ex(("127.0.0.1", 8787)) == 0


def endereco_no_wifi() -> str:
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.connect(("192.0.2.1", 80))  # não envia nada; só descobre qual é a placa de rede
        return s.getsockname()[0]


def main() -> None:
    if porta_ocupada():
        sys.exit("O grupo já está ligado em outra janela. Feche aquela janela antes de abrir esta.")
    codigo = preparar()
    if "--ensaio" not in sys.argv:
        pedir_chave()
    baixar_isolamento()
    celular = "--celular" in sys.argv
    wrangler = ["node", "node_modules/wrangler/bin/wrangler.js", "dev", "--local", "--port", "8787", "--ip", "0.0.0.0" if celular else "127.0.0.1"]
    grupo = subprocess.Popen(wrangler, cwd=RAIZ / "nuvem", stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL)
    try:
        for _ in range(60):
            try:
                urllib.request.urlopen("http://127.0.0.1:8787", timeout=2)
                break
            except OSError:
                time.sleep(1)
        else:
            sys.exit("O aplicativo do grupo não abriu. Veja se a porta 8787 já está em uso.")
        print(f"\nGrupo: http://127.0.0.1:8787\nCódigo do dono: {codigo}")
        if celular:
            print(f"No celular: http://{endereco_no_wifi()}:8787")
        print("Deixe esta janela aberta. Para desligar: Ctrl+C\n")
        webbrowser.open("http://127.0.0.1:8787")
        subprocess.run([PYTHON, RAIZ / "motor" / "main.py", *(["--ensaio"] if "--ensaio" in sys.argv else [])])
    except KeyboardInterrupt:
        pass
    finally:
        grupo.terminate()


if __name__ == "__main__":
    main()
