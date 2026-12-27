"""Conversa com o modelo de IA. Serve qualquer serviço no formato "chat/completions": Groq, OpenRouter, Ollama..."""

import json
import os
import random
import re
import time

import httpx

from pessoas import apresentar

TENTATIVAS = 8
ESPERA_MAXIMA = 300  # segundos; acima disso é cota do dia, e outro modelo assume
PACIENCIA = 20 * 60  # quanto uma pergunta espera a vez, quando vários projetos dividem a cota por minuto


class IaIndisponivel(RuntimeError):
    pass


class CotaAcabou(IaIndisponivel):
    """A cota do dia acabou em todos os modelos. `volta` é quando já dá para trabalhar de novo (segundos desde 1970)."""

    def __init__(self, volta: float):
        self.volta = volta
        # O Brasil não tem horário de verão desde 2019; conta fixa para não depender dos fusos do Windows.
        self.hora = time.strftime("%Hh%M", time.gmtime(volta - 3 * 3600))
        super().__init__(f"A cota grátis da IA acabou por agora. Ela volta aos poucos e deve dar para continuar às {self.hora}.")


def espera_da_cota(texto: str, folego: int) -> float:
    """Segundos até a cota do dia ter fôlego para um trabalho inteiro, e não só para a próxima pergunta. Ela volta um pouco por minuto."""
    achado = re.search(r"\((TPD|RPD)\): Limit (\d+), Used (\d+)", texto)
    if not achado:
        return 2 * 3600
    limite, usado = int(achado[2]), int(achado[3])
    precisa = min(folego if achado[1] == "TPD" else max(6, folego // 2000), limite)
    return max(600, (usado + precisa - limite) / limite * 86400)


def objeto(**campos) -> dict:
    """Formato de resposta: todos os campos são obrigatórios e nada além deles é aceito."""
    return {"type": "object", "properties": campos, "required": list(campos), "additionalProperties": False}


TEXTO = {"type": "string"}
SIM_NAO = {"type": "boolean"}
NUMERO = {"type": "integer"}


def lista(item: dict) -> dict:
    return {"type": "array", "items": item}


def escolha(*opcoes: str) -> dict:
    return {"type": "string", "enum": list(opcoes)}


def segundos_de_espera(resposta: httpx.Response) -> float:
    try:
        return float(resposta.headers.get("retry-after", ""))
    except ValueError:
        achado = re.search(r"try again in (?:(\d+)h)?(?:(\d+)m(?!s))?(?:([\d.]+)s)?", resposta.text)
        if not achado or not any(achado.groups()):
            return 30
        h, m, s = (float(x or 0) for x in achado.groups())
        return h * 3600 + m * 60 + s


class Ia:
    def __init__(self, avisar_espera=lambda segundos: None, cliente: httpx.Client | None = None, folego: int = 30_000):
        self.url = os.getenv("IA_URL", "https://api.groq.com/openai/v1").rstrip("/")
        self.modelos = [m.strip() for m in os.getenv("IA_MODELOS", "openai/gpt-oss-120b,openai/gpt-oss-20b").split(",") if m.strip()]
        self.limite_minuto = int(os.getenv("IA_TOKENS_POR_MINUTO", "8000"))
        self.esforco = os.getenv("IA_ESFORCO", "low")
        self.avisar_espera = avisar_espera
        self.cliente = cliente or httpx.Client(timeout=300)
        self.folego = folego  # quanto da cota um trabalho inteiro costuma gastar
        self.sem_cota: dict[str, float] = {}  # por modelo, quando a cota dele deve voltar
        self.usados: dict[str, int] = {}  # quantas respostas vieram de cada modelo
        self.uso = {"pedidos": 0, "entrada": 0, "saida": 0}  # o que a IA gastou, para medir o custo
        chave = os.getenv("IA_CHAVE", "")
        if not chave and "localhost" not in self.url and "127.0.0.1" not in self.url:
            raise IaIndisponivel("Falta a IA_CHAVE no arquivo .env.")
        self.cabecalhos = {"Authorization": f"Bearer {chave}"} if chave else {}

    def pedir(self, agente: str, sistema: str, mensagem: str, formato: dict, teto: int = 4500, esforco: str | None = None, leve: bool = False) -> dict:
        """Trabalho leve começa pelo modelo menor, que tem uma cota separada, e poupa o maior para as decisões."""
        sistema = apresentar(agente, sistema, json.dumps(formato))
        # O plano grátis conta a pergunta e a resposta no mesmo limite por minuto.
        entrada = int(len(sistema + mensagem + json.dumps(formato)) / 3.2)
        teto = min(teto, self.limite_minuto - entrada - 200)
        if teto < 700:
            raise IaIndisponivel("O projeto ficou grande demais para o limite por minuto deste modelo de IA.")
        ultimo_erro = ""
        for modelo in self.modelos[::-1] if leve else self.modelos:
            if self.sem_cota.get(modelo, 0) > time.time():
                continue
            tentativa, esperou = -1, 0.0
            while (tentativa := tentativa + 1) < TENTATIVAS:
                corpo = {
                    "model": modelo,
                    "messages": [{"role": "system", "content": sistema}, {"role": "user", "content": mensagem}],
                    "max_tokens": teto,
                    "temperature": 0.2,
                    "response_format": {"type": "json_schema", "json_schema": {"name": "resposta", "strict": True, "schema": formato}},
                }
                if self.esforco:
                    corpo["reasoning_effort"] = esforco or self.esforco
                try:
                    r = self.cliente.post(f"{self.url}/chat/completions", headers=self.cabecalhos, json=corpo)
                except httpx.TransportError as erro:
                    ultimo_erro = f"sem conexão com a IA ({type(erro).__name__})"
                    queda = min(5 * 2**tentativa, 60)  # internet caiu: insiste por uns 5 minutos
                    self.avisar_espera(queda)
                    time.sleep(queda)
                    continue
                if r.status_code == 429:
                    ultimo_erro = "limite de uso da IA"
                    espera = segundos_de_espera(r)
                    if espera > ESPERA_MAXIMA:
                        self.sem_cota[modelo] = time.time() + espera_da_cota(r.text, self.folego)
                        print(f"{modelo}: {re.sub(r'org_[A-Za-z0-9]+', 'org_***', r.text)[:300]}", flush=True)
                        break
                    if espera > 5:
                        self.avisar_espera(int(espera))
                    espera += 1 + random.uniform(0, 3)  # projetos em paralelo não voltam todos no mesmo segundo
                    time.sleep(espera)
                    esperou += espera
                    if esperou < PACIENCIA:
                        tentativa -= 1  # esperar a vez não conta como erro
                    continue
                if r.status_code in (401, 403):
                    raise IaIndisponivel("O serviço de IA recusou a chave. Confira a IA_CHAVE.")
                if r.status_code >= 400:  # 400: às vezes o modelo sai do formato, e pedir de novo resolve
                    ultimo_erro = f"erro {r.status_code} da IA: {r.text[:200]}"
                    time.sleep(2)
                    continue
                gasto = r.json().get("usage") or {}
                self.uso = {"pedidos": self.uso["pedidos"] + 1, "entrada": self.uso["entrada"] + gasto.get("prompt_tokens", 0), "saida": self.uso["saida"] + gasto.get("completion_tokens", 0)}
                try:
                    resposta = json.loads(r.json()["choices"][0]["message"]["content"])
                    if isinstance(resposta, dict) and all(campo in resposta for campo in formato["required"]):
                        self.usados[modelo] = self.usados.get(modelo, 0) + 1
                        return resposta
                except (KeyError, TypeError, ValueError):
                    pass
                ultimo_erro = "a IA respondeu fora do formato"
        if self.sem_cota:
            raise CotaAcabou(min(self.sem_cota.values()))
        raise IaIndisponivel(f"A IA não respondeu: {ultimo_erro}.")
