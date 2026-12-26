"""A equipe da loja com respostas prontas, sobre os números de verdade da loja de prova."""

import json
import subprocess
import sys
from pathlib import Path

import pytest

RAIZ = Path(__file__).parent.parent
sys.path.insert(0, str(RAIZ / "motor"))
import loja  # noqa: E402
from ensaio_loja import IaDeEnsaio  # noqa: E402


@pytest.fixture(scope="module")
def analise():
    codigo = "import('./nuvem/src/loja/regras.js').then(r => console.log(JSON.stringify(r.analisar(r.lojaDaProva()))))"
    return json.loads(subprocess.run(["node", "-e", codigo], cwd=RAIZ, capture_output=True, text=True, check=True).stdout)


class GrupoFalso:
    def __init__(self, analise):
        self.falas, self.proposto, self._analise = [], None, analise

    def analise(self, mundo):
        return self._analise

    def trabalhando(self, *_):
        pass

    def dizer(self, quem, texto, tipo="fala", para=None, **extra):
        self.falas.append((quem, tipo, para, extra))

    def propor(self, *dados):
        self.proposto = dados
        return [{"id": 1}]


def test_erro_de_conta_volta_para_a_nina_e_so_depois_vai_ao_dono(analise):
    grupo = GrupoFalso(analise)
    fim = loja.montar(loja.EquipeDaLoja(IaDeEnsaio(), grupo)).invoke({"pedido": "Rotina"})
    assert [(q, t) for q, t, *_ in grupo.falas] == [("davi", "fala"), ("nina", "fala"), ("clara", "devolvido"), ("nina", "fala"), ("clara", "ajuda")]
    assert fim["voltas"] == 1
    compras, promocoes, vistos, _ = grupo.proposto
    assert {c["produto"] for c in compras} == {"cafe", "feijao", "oleo", "macarrao"}
    assert [p["produto"] for p in promocoes] == ["leite"]
    assert "refrigerante" in vistos  # olhou e decidiu esperar: não chama a equipe de novo amanhã


def test_quem_insiste_no_erro_nao_passa(analise):
    class Teimosa(IaDeEnsaio):
        def pedir(self, agente, *resto, **mais):
            self.errou = False
            return super().pedir(agente, *resto, **mais)

    grupo = GrupoFalso(analise)
    fim = loja.montar(loja.EquipeDaLoja(Teimosa(), grupo)).invoke({"pedido": "Rotina"})
    assert "cafe" not in {c["produto"] for c in grupo.proposto[0]}
    assert "Café" in fim["resumo"]


RECADOS = [
    {"fornecedor": "grao", "produto": "feijao", "tipo": "falta", "preco": 0, "dias": 9},
    {"fornecedor": "grao", "produto": "oleo", "tipo": "preco", "preco": 8.4, "dias": 0},
    {"fornecedor": "central", "produto": "macarrao", "tipo": "preco", "preco": 0.38, "dias": 0},
    {"fornecedor": "central", "produto": "arroz", "tipo": "preco", "preco": 12.34, "dias": 0},  # a IA inventou: não está no recado
    {"fornecedor": "relampago", "produto": "acucar", "tipo": "suspeito", "preco": 0, "dias": 0},
]


def test_recado_muda_a_tabela_so_quando_o_programa_confirma(analise):
    ofertas, avisos = loja.aplicar(analise, RECADOS)
    preco = {(p, o["fornecedor"]): o["preco"] for p, lista in ofertas.items() for o in lista}
    assert ("feijao", "grao") not in preco
    assert (preco["oleo", "grao"], preco["macarrao", "central"], preco["arroz", "central"]) == (8.4, 3.8, 21.8)
    assert any("suspeito" in a for a in avisos) and any("digitação" in a for a in avisos)


@pytest.mark.parametrize(
    ("compra", "erro"),
    [
        ({"fornecedor": "central", "preco": 7.2}, None),
        ({"fornecedor": "grao", "preco": 6.6}, "é R$ 8,40"),  # preço velho, sem ler o recado
        ({"fornecedor": "vale", "preco": 6.6}, "não tem"),
        ({"fornecedor": "serra", "preco": 7.6, "qtd": 133}, "a tempo"),
        ({"fornecedor": "central", "preco": 7.2, "qtd": 900}, "foge muito"),
    ],
)
def test_conferencia_sem_ia(analise, compra, erro):
    ofertas, _ = loja.aplicar(analise, RECADOS)
    erros = loja.conferir(analise, ofertas, ["oleo"], [{"produto": "oleo", "qtd": 109, **compra}])
    assert (not erros) if erro is None else erro in erros[0]


def test_davi_nao_pode_esquecer_produto_com_sinal(analise):
    erros = loja.conferir_davi(analise, [{"produto": "leite", "acao": "comprar"}])
    assert any("Azeite" in e for e in erros) and any("vencer" in e for e in erros)


class Contadora(IaDeEnsaio):
    def __init__(self):
        super().__init__()
        self.errou, self.chamados = True, []

    def pedir(self, agente, sistema, mensagem, *resto, **mais):
        self.chamados.append((agente, mensagem))
        return super().pedir(agente, sistema, mensagem, *resto, **mais)


def test_nao_gasta_ia_com_o_que_nao_precisa(analise):
    ia, grupo = Contadora(), GrupoFalso(analise)
    loja.montar(loja.EquipeDaLoja(ia, grupo)).invoke({"pedido": "Rotina"})
    assert "acucar (" not in ia.chamados[0][1] and "cafe (" in ia.chamados[0][1]  # na rotina, o Davi só lê o que tem sinal

    so_parado = analise | {"produtos": [p for p in analise["produtos"] if p["sinal"] in ("bem", "parado")]}
    ia, grupo = Contadora(), GrupoFalso(so_parado)
    fim = loja.montar(loja.EquipeDaLoja(ia, grupo)).invoke({"pedido": "Rotina"})
    assert [q for q, _ in ia.chamados] == ["davi"]  # sem compra, ninguém lê recado nem revisa
    assert "nada para comprar" in fim["resumo"] and grupo.proposto[0] == []

    ia, grupo = Contadora(), GrupoFalso(so_parado)
    loja.montar(loja.EquipeDaLoja(ia, grupo)).invoke({"pedido": "Olhe tudo", "todos": True})
    assert "acucar (" in ia.chamados[0][1]


def test_davi_refaz_so_o_que_faltou(analise):
    class Esquecida(Contadora):
        def pedir(self, agente, *resto, **mais):
            r = super().pedir(agente, *resto, **mais)
            if agente == "davi" and len(self.chamados) == 1:
                r["decisoes"] = [d for d in r["decisoes"] if d["produto"] != "cafe"]
            return r

    ia, grupo = Esquecida(), GrupoFalso(analise)
    fim = loja.montar(loja.EquipeDaLoja(ia, grupo)).invoke({"pedido": "Rotina"})
    assert ia.chamados[1][0] == "davi" and "cafe (" in ia.chamados[1][1] and "leite (" not in ia.chamados[1][1]
    assert {"cafe", "leite"} <= {d["produto"] for d in fim["decisoes"]}


def test_sem_cota_a_ordem_volta_para_a_fila(monkeypatch):
    import ia as modulo_ia

    feito = []

    class SemCota(GrupoFalso):
        def __init__(self, _):
            super().__init__(None)

        def aprender_nomes(self):
            pass

        def ordens_com_autor(self):
            return [("dono", loja.OLHAR_DE_NOVO)]

        def mandou_parar(self):
            return False

        def analise(self, _):
            raise modulo_ia.CotaAcabou(1_800_000_000)

        def esperar_cota(self, volta, devolver=False):
            feito.append((volta, devolver))

        def dizer(self, quem, texto, **extra):
            feito.append((quem, texto, extra))

    monkeypatch.setenv("IA_CHAVE", "x")
    monkeypatch.setattr(loja, "GrupoDaLoja", SemCota)
    loja.cuidar(1, ensaio=False)
    assert feito[0] == (1_800_000_000, True)
    assert "05h00" in feito[1][1] and "opcoes" not in feito[1][2]  # diz a hora, e não oferece um botão que não funciona
