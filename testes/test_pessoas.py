"""Trocar o nome de alguém muda as falas e as instruções, mas não quem faz o quê."""

import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parent.parent / "motor"))
import agentes as a  # noqa: E402
import loja  # noqa: E402
import pessoas  # noqa: E402
from ensaio_loja import IaDeEnsaio  # noqa: E402
from test_loja import GrupoFalso, analise  # noqa: E402, F401


@pytest.fixture(autouse=True)
def nomes():
    pessoas.usar({"marta": {"nome": "Caio", "trato": "o", "rosto": "04"}, "bento": {"nome": "Marta", "trato": "a", "rosto": "11"}, "nina": {"nome": "Ana Luz", "trato": "a", "rosto": "12"}, "dono": {"nome": "Rei"}})
    yield
    pessoas.usar({})


def test_o_artigo_acompanha_o_nome():
    assert pessoas.nomear("A Marta divide. Fale com a Marta, à Marta, pela Marta e do Bento; ao Bento.") == "O Caio divide. Fale com o Caio, ao Caio, pelo Caio e da Marta; à Marta."
    assert pessoas.nomear("Lia leu. Martana e a família: sem mudança.") == "Lia leu. Martana e a família: sem mudança."


def test_a_ia_sabe_o_nome_novo_e_responde_com_o_identificador():
    texto = pessoas.apresentar("marta", a.MARTA + a.REVISAR, '{"enum": ["bento", "lia"]}')
    assert "Você é o Caio, tech lead" in texto and "Marta (back-end)" in texto and "Bento" not in texto
    assert '"bento" é Marta' in texto and '"lia"' not in texto.split("campos de escolha")[1] and "masculino" in texto
    assert pessoas.apresentar("teo", "Você é o Téo.", "{}") == "Você é o Téo."


def test_a_loja_trabalha_com_o_nome_novo(analise):  # noqa: F811
    vistos = []

    class Ia(IaDeEnsaio):
        def pedir(self, agente, sistema, mensagem, *resto, **mais):
            vistos.append(mensagem)
            return super().pedir(agente, sistema, mensagem, *resto, **mais)

    class Grupo(GrupoFalso):
        def dizer(self, quem, texto, *resto, **extra):
            vistos.append(texto)
            super().dizer(quem, texto, *resto, **extra)

    grupo = Grupo(analise)
    loja.montar(loja.EquipeDaLoja(Ia(), grupo)).invoke({"pedido": "Rotina"})
    assert grupo.proposto and any(t.startswith("Ana Luz, a conferência achou erro") for t in vistos)
    assert not any("Nina" in t for t in vistos)
