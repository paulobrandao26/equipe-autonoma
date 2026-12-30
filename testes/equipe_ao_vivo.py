"""Faz um app com a IA de verdade, em um grupo de mentira. Não toca no aplicativo no ar, não publica e não guarda o app.

python testes/equipe_ao_vivo.py "Quero um app de gastos. Chame a equipe inteira."     no fim, conta o que cada um gastou da cota
"""

import sys
import time
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent.parent / "motor"))
from grafo import Equipe, montar  # noqa: E402
from ia import Ia  # noqa: E402

INICIO = time.time()


class Grupo:
    def dizer(self, quem, texto, tipo="fala", para=None, **extra):
        print(f"{time.time() - INICIO:5.0f}s [{quem}/{tipo}] {texto}", *extra.get("correcoes", []), sep="\n        - ", flush=True)

    def fluxo(self, passo):
        if passo["fim"]:
            print(f"        ({passo['no']}: {passo['fim']})", *(f"{t['s']}: {t['nome']} | {t['nota']}" for t in passo["tarefas"]), sep="\n          ", flush=True)

    def trabalhando(self, *_): ...
    def foto(self, _): return 1  # noqa: E704
    def ordens_novas(self): return []  # noqa: E704
    def apelidos_em_uso(self): return set()  # noqa: E704
    def conversa(self): return "Nada ainda."  # noqa: E704


class IaContada(Ia):
    gasto, leves = Counter(), Counter()

    def pedir(self, agente, *resto, **mais):
        antes = self.uso["entrada"] + self.uso["saida"]
        r = super().pedir(agente, *resto, **mais)
        (self.leves if mais.get("leve") else self.gasto)[agente] += self.uso["entrada"] + self.uso["saida"] - antes
        return r


if __name__ == "__main__":
    ia = IaContada(avisar_espera=lambda s: print(f"        esperando {s} s", flush=True))
    try:
        fim = montar(Equipe(ia, Grupo(), None)).invoke({"pedidos": [sys.argv[1]], "plano": {}, "arquivos": {}}, {"recursion_limit": 80})
        for nome, texto in fim["arquivos"].items():
            print(f"\n### {nome} ({len(texto)} letras)\n{texto if nome in ('api.js', 'api.teste.mjs', 'guia.md') else ''}")
        print("\nfim:", fim["fim"], "| voltas:", fim["voltas"], "| chamados:", fim["chamados"])
    finally:
        print(f"levou {time.time() - INICIO:.0f} s | modelos: {ia.usados} | {ia.uso}\nmodelo grande: {sum(ia.gasto.values())} {dict(ia.gasto)}\nmodelo leve: {sum(ia.leves.values())} {dict(ia.leves)}")
