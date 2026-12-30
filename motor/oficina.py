"""A oficina: onde o código escrito pelos agentes é conferido e executado, longe das senhas e do resto do computador."""

import json
import os
import re
import shutil
import subprocess
import tempfile
from functools import lru_cache
from pathlib import Path
from queue import Empty, Queue
from threading import Thread

MOLDE = Path(__file__).parent / "molde"
IMAGEM = "node:24-alpine"
TELAS = ("index.html", "estilo.css", "tela.js")
ARQUIVOS = ("api.js", *TELAS, "api.teste.mjs")  # os agentes só podem escrever estes
TAMANHO_MAXIMO = 30_000

# O que nenhum arquivo dos agentes pode ter. É a primeira barreira; a segunda é o isolamento.
PROIBIDO_JS = {
    r"\beval\s*\(|\bnew\s+Function\b|\bFunction\s*\(|\.constructor\b|\[\s*['\"`]constructor": "executa texto como código",
    r"\bimport\s*\(|\brequire\s*\(|\bimport\.meta\b": "carrega código de fora",
    r"\bprocess\b|\bglobalThis\b|\bDeno\b|\bBun\b": "mexe no sistema",
    r"\\u00|\\u\{|\\x[0-9a-fA-F]{2}": "esconde letras com códigos",
}
SEGREDO = r"(sk-|gsk_|ghp_|github_pat_|AKIA)[A-Za-z0-9_-]{12,}|-----BEGIN [A-Z ]*PRIVATE KEY"


def conferir(nome: str, texto: str) -> list[str]:
    """Regras fixas, sem IA. Devolve os problemas encontrados."""
    if nome not in ARQUIVOS:
        return [f"{nome}: este arquivo não faz parte do projeto"]
    if not texto.strip():
        return [f"{nome}: está vazio"]
    problemas = []
    if len(texto) > TAMANHO_MAXIMO:
        problemas.append("está grande demais")
    if re.search(SEGREDO, texto):
        problemas.append("tem uma senha ou chave escrita no código")
    if nome.endswith(("js", "mjs")):
        problemas += [motivo for regra, motivo in PROIBIDO_JS.items() if re.search(regra, texto)]
    if nome == "api.js":
        if re.search(r"^\s*import\b|\bfrom\s*['\"]", texto, re.M):
            problemas.append("não pode importar nada")
        if re.search(r"\bfetch\s*\(|\bWebSocket\b", texto):
            problemas.append("não pode acessar a internet")
        if re.search(r"sql\s*\(\s*`[^`]*\$\{", texto) or re.search(r"sql\s*\(\s*(['\"])(?:(?!\1).)*\1\s*\+", texto):
            problemas.append("monta SQL juntando texto; use ? e passe o valor à parte")
        if re.search(r"\bDROP\s+TABLE\b", texto, re.I):
            problemas.append("apaga uma tabela inteira, e os dados do usuário iriam junto; use só CREATE TABLE IF NOT EXISTS")
        for funcao in ("api", "criarTabelas"):
            if not re.search(rf"export\s+(?:async\s+)?(?:function\s+|const\s+){funcao}\b", texto):
                problemas.append(f"falta exportar a função {funcao}")
    if nome == "tela.js" and re.search(r"\.(?:inner|outer)HTML\s*\+?=(?!=)|insertAdjacentHTML|document\.write", texto):
        problemas.append("coloca texto na página com innerHTML; use textContent e createElement")
    if nome == "index.html":
        if re.search(r"<script(?![^>]*\bsrc=)[^>]*>|\son[a-z]+\s*=|javascript:", texto, re.I):
            problemas.append("tem JavaScript dentro do HTML; deixe tudo no tela.js")
        if re.search(r"(?:src|href)\s*=\s*['\"]?(?:https?:)?//", texto, re.I):
            problemas.append("carrega arquivo de outro site")
        for arquivo in ("tela.js", "estilo.css"):
            if arquivo not in texto:
                problemas.append(f"não carrega o {arquivo}")
    if nome == "estilo.css" and re.search(r"@import|url\(\s*['\"]?(?:https?:)?//", texto, re.I):
        problemas.append("carrega arquivo de outro site")
    if nome == "api.teste.mjs":
        for origem in re.findall(r"\bfrom\s*['\"]([^'\"]+)|^\s*import\s*['\"]([^'\"]+)", texto, re.M):
            if "".join(origem) not in ("node:test", "node:assert", "node:assert/strict", "./apoio.mjs"):
                problemas.append(f"não pode importar {''.join(origem)}")
        if len(re.findall(r"\btest\s*\(", texto)) < 3:
            problemas.append("precisa de pelo menos 3 testes")
    return [f"{nome}: {p}" for p in problemas]


@lru_cache
def tem_docker() -> bool:
    if not shutil.which("docker"):
        return False
    return subprocess.run(["docker", "info"], capture_output=True, timeout=30).returncode == 0


def comando_isolado(pasta: Path, arquivo: str) -> list[str]:
    """Docker sem rede quando existe (é o caso na nuvem). Sem Docker, o Node só enxerga a pasta temporária do app."""
    if tem_docker():
        return [
            "docker", "run", "--rm", "-i", "--network", "none", "--read-only", "--cap-drop", "ALL",
            "--security-opt", "no-new-privileges", "--user", "1000:1000", "--memory", "256m", "--cpus", "1",
            "--pids-limit", "64", "-v", f"{pasta}:/app:ro", "-w", "/app", IMAGEM, "node", arquivo,
        ]  # fmt: skip
    if os.getenv("EXIGIR_DOCKER") == "1":
        raise RuntimeError("O Docker não está disponível, e na nuvem o código dos agentes só roda dentro dele.")
    return ["node", "--permission", f"--allow-fs-read={pasta}", arquivo]


def ambiente_limpo() -> dict:
    """Sem isso o código dos agentes enxergaria as chaves do dono."""
    essenciais = ("PATH", "SYSTEMROOT", "TEMP", "TMP", "HOME", "USERPROFILE", "DOCKER_HOST")
    return {k: v for k, v in os.environ.items() if k.upper() in essenciais} | {"NODE_NO_WARNINGS": "1", "TZ": "UTC"}  # UTC: o mesmo fuso da Cloudflare


class Oficina:
    """Uma cópia temporária do app. Some quando o trabalho termina."""

    def __init__(self, arquivos: dict[str, str]):
        self.arquivos = arquivos

    def __enter__(self):
        self.pasta = Path(tempfile.mkdtemp(prefix="equipe-")).resolve()
        self.pasta.chmod(0o755)
        for nome in ("servidor.mjs", "apoio.mjs"):
            shutil.copy(MOLDE / nome, self.pasta)
        for nome, texto in self.arquivos.items():
            if nome in ARQUIVOS:
                (self.pasta / nome).write_text(texto, encoding="utf-8")
        (self.pasta / "package.json").write_text('{"type":"module"}')
        self.servidor = None
        return self

    def __exit__(self, *_):
        if self.servidor:
            self.servidor.kill()
            self.servidor.wait()
        shutil.rmtree(self.pasta, ignore_errors=True)

    def testar(self) -> tuple[bool, str]:
        try:
            r = subprocess.run(
                comando_isolado(self.pasta, "api.teste.mjs"), cwd=self.pasta, env=ambiente_limpo(),
                capture_output=True, encoding="utf-8", errors="replace", timeout=60,
            )  # fmt: skip
        except subprocess.TimeoutExpired:
            return False, "Os testes não terminaram em 60 segundos."
        return r.returncode == 0, (r.stdout + r.stderr).replace(str(self.pasta), "")

    def _ligar(self):
        self.servidor = subprocess.Popen(
            comando_isolado(self.pasta, "servidor.mjs"), cwd=self.pasta, env=ambiente_limpo(),
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, encoding="utf-8",
        )  # fmt: skip
        self.linhas: Queue = Queue()

        def ler(saida, fila):
            for linha in saida:
                fila.put(linha)
            fila.put(None)

        Thread(target=ler, args=(self.servidor.stdout, self.linhas), daemon=True).start()

    def pedir_api(self, metodo: str, caminho: str, corpo=None) -> dict:
        if not self.servidor:
            self._ligar()
        falha = {"status": 500, "corpo": {"erro": "A API não respondeu."}}
        try:
            self.servidor.stdin.write(json.dumps({"metodo": metodo, "caminho": caminho, "corpo": corpo}) + "\n")
            self.servidor.stdin.flush()
            linha = self.linhas.get(timeout=20)
            return json.loads(linha) if linha else falha
        except (Empty, OSError, ValueError):
            return falha

    def usar_no_navegador(self, roteiro: list[dict], aviso=lambda passo, erro: None) -> tuple[list[str], bytes | None]:
        """Abre o app num navegador de verdade e segue o roteiro do QA. Devolve os problemas e uma foto da tela."""
        from playwright.sync_api import Error, expect, sync_playwright

        problemas: list[str] = []
        tipos = {"html": "text/html", "css": "text/css", "js": "text/javascript"}

        def atender(rota):
            pedido = rota.request
            if not pedido.url.startswith("http://app.local/"):
                problemas.append(f"a tela tentou acessar outro site: {pedido.url[:80]}")
                return rota.abort()
            caminho = pedido.url.removeprefix("http://app.local")
            if caminho.startswith("/api"):
                try:
                    corpo = json.loads(pedido.post_data) if pedido.post_data else None
                except ValueError:
                    return rota.fulfill(status=400, json={"erro": "JSON inválido."})
                r = self.pedir_api(pedido.method, caminho, corpo)
                if r["status"] >= 500:
                    problemas.append(f"{pedido.method} {caminho} deu erro {r['status']}: {str(r['corpo'])[:300]}")
                if r["status"] == 204:
                    return rota.fulfill(status=204)
                return rota.fulfill(status=r["status"], json=r["corpo"])
            nome = caminho.split("?")[0].strip("/") or "index.html"
            if nome in TELAS and nome in self.arquivos:
                return rota.fulfill(body=self.arquivos[nome], content_type=f"{tipos[nome.rsplit('.')[-1]]}; charset=utf-8")
            return rota.fulfill(status=404, body="")

        with sync_playwright() as p:
            navegador = p.chromium.launch(channel=os.getenv("NAVEGADOR") or None)
            try:
                pagina = navegador.new_page(viewport={"width": 390, "height": 780}, device_scale_factor=2)
                pagina.set_default_timeout(5000)
                pagina.on("pageerror", lambda erro: problemas.append(f"erro no tela.js: {str(erro)[:200]}"))
                pagina.on("dialog", lambda janela: janela.accept())
                pagina.route("**/*", atender)
                pagina.goto("http://app.local/")
                pagina.wait_for_load_state("networkidle")
                foto = None
                for passo in roteiro[:16]:
                    acao, alvo, valor = passo["acao"], passo["alvo"], passo["valor"]
                    try:
                        if acao == "preencher":
                            pagina.locator(alvo).first.fill(valor)
                        elif acao == "clicar":
                            pagina.locator(alvo).first.click()
                            pagina.wait_for_timeout(400)  # dá tempo de a API responder e a tela se redesenhar
                        elif acao == "ver_texto":
                            pagina.get_by_text(valor).locator("visible=true").first.wait_for()
                            foto = pagina.screenshot(type="jpeg", quality=70)  # com conteúdo na tela
                        elif acao == "nao_ver_texto":
                            expect(pagina.get_by_text(valor).locator("visible=true")).to_have_count(0)
                        elif acao in ("ver_marcado", "ver_desmarcado"):
                            expect(pagina.locator(alvo).first).to_be_checked(checked=acao == "ver_marcado")
                    except (Error, AssertionError) as erro:
                        foto = pagina.screenshot(type="jpeg", quality=70)
                        feito = {"nao_ver_texto": f'fazer "{valor}" sair da tela', "ver_marcado": f"ver {alvo} marcado", "ver_desmarcado": f"ver {alvo} desmarcado", "preencher": f"preencher {alvo}", "clicar": f"clicar em {alvo}", "ver_texto": f'ver "{valor}" na tela'}
                        problemas.append(f"não consegui {feito.get(acao, acao)}: {str(erro).splitlines()[0][:160]}")
                        aviso(passo, f"Não consegui {feito.get(acao, acao)}")
                        break
                    aviso(passo, "")
                pagina.wait_for_timeout(300)
                largura = pagina.evaluate("document.documentElement.scrollWidth")
                if largura > 392:
                    problemas.append(f"a tela passa da largura do celular ({largura}px em vez de 390px)")
                foto = foto or pagina.screenshot(type="jpeg", quality=70)
            except Error as erro:
                problemas.append(f"o app não abriu: {erro.message.splitlines()[0][:200]}")
                foto = None
            finally:
                navegador.close()
        return list(dict.fromkeys(problemas)), foto
