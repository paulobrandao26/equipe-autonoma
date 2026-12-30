"""Os nomes que o dono deu à equipe. Os textos deste programa usam os de fábrica, e aqui eles viram os que ele escolheu.

Por dentro, cada um continua com o seu identificador (marta, bento...): trocar o nome não muda quem faz o quê.
"""

import re

DE_FABRICA = {
    "marta": ("Marta", "a"), "bento": ("Bento", "o"), "lia": ("Lia", "a"), "teo": ("Téo", "o"), "iris": ("Íris", "a"), "raul": ("Raul", "o"),
    "olivia": ("Olívia", "a"), "hugo": ("Hugo", "o"), "nara": ("Nara", "a"), "igor": ("Igor", "o"), "elisa": ("Elisa", "a"), "caio": ("Caio", "o"), "otto": ("Otto", "o"),
    "clara": ("Clara", "a"), "davi": ("Davi", "o"), "nina": ("Nina", "a"),
}  # fmt: skip
TROCA = {"o": "a", "do": "da", "no": "na", "pelo": "pela", "ao": "à"}
PAR = TROCA | {a: o for o, a in TROCA.items()}
POR_NOME = {nome: quem for quem, (nome, _) in DE_FABRICA.items()}
CITADO = re.compile(rf"\b(?:([OoAa]|[DdNn][oa]|[Pp]el[oa]|[Aa]o|[Àà])(\s+))?({'|'.join(POR_NOME)})\b")

perfis: dict[str, dict] = {}  # o que o dono mudou, lido da nuvem antes de cada trabalho


def usar(novos: dict[str, dict]) -> None:
    perfis.clear()
    perfis.update({q: p for q, p in novos.items() if q in DE_FABRICA})


def nome(quem: str) -> str:
    return perfis[quem]["nome"] if quem in perfis else DE_FABRICA[quem][0] if quem in DE_FABRICA else quem.capitalize()


def nomear(texto: str) -> str:
    """"a Marta" vira "o Caio", com o artigo certo."""

    def trocar(m: re.Match) -> str:
        artigo, espaco, citado = m.groups()
        quem = POR_NOME[citado]
        if quem not in perfis:
            return m[0]
        if not artigo:
            return nome(quem)
        outro = artigo if perfis[quem]["trato"] == DE_FABRICA[quem][1] else PAR[artigo.lower()]
        return f"{outro[0].upper() + outro[1:] if artigo[0].isupper() else outro}{espaco}{nome(quem)}"

    return CITADO.sub(trocar, texto) if perfis else texto


def apresentar(agente: str, sistema: str, formato: str) -> str:
    """As instruções com os nomes de agora. O formato da resposta continua pedindo o identificador, então a IA precisa saber quem é quem."""
    sistema = nomear(sistema)
    if citados := [q for q in perfis if q in formato and nome(q) != DE_FABRICA[q][0]]:
        sistema += "\nNos campos de escolha: " + ", ".join(f'"{q}" é {nome(q)}' for q in citados) + "."
    if agente in perfis and perfis[agente]["trato"] != DE_FABRICA[agente][1]:
        sistema += f"\nAo falar de si, use o {'masculino' if perfis[agente]['trato'] == 'o' else 'feminino'}."
    return sistema
