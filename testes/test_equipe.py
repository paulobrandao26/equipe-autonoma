import json
import os
import sys
from pathlib import Path

import httpx
import pytest
from dotenv import dotenv_values

sys.path.insert(0, str(Path(__file__).parent.parent / "motor"))

# O navegador do .env (no Windows, o Edge). O resto do .env fica de fora: teste não usa chave.
os.environ.setdefault("NAVEGADOR", dotenv_values(Path(__file__).parent.parent / ".env").get("NAVEGADOR") or "")

import agentes as a  # noqa: E402
import ensaio  # noqa: E402
import ia as modulo_ia  # noqa: E402
from grupo import Grupo  # noqa: E402
from grafo import Equipe, montar  # noqa: E402
from oficina import Oficina, conferir, tem_docker  # noqa: E402

API_BOA = ensaio.BACKS[-1][0]
APP = {"api.js": API_BOA, "index.html": ensaio.HTML, "estilo.css": ensaio.CSS, "tela.js": ensaio.FRONTS[-1][0], "api.teste.mjs": ensaio.TESTES}


class GrupoFalso:
    def __init__(self, ordens=()):
        self.falas, self.extras, self.fotos, self.ordens, self.passos = [], [], [], list(ordens), []

    def dizer(self, quem, texto, tipo="fala", para=None, **extra):
        self.falas.append((quem, tipo, para, texto))
        self.extras.append(extra)

    def apelidos_em_uso(self):
        return set()

    def conversa(self):
        return "Marta: Quer fundo azul?"

    def trabalhando(self, *_): ...

    def fluxo(self, passo):
        self.passos.append(json.loads(json.dumps(passo)))

    def foto(self, jpeg):
        self.fotos.append(jpeg)
        return len(self.fotos)

    def ordens_novas(self):
        agora, self.ordens = self.ordens[:1], self.ordens[1:]
        return [o for o in agora if o]


@pytest.fixture(autouse=True)
def publica_sozinha(monkeypatch):
    monkeypatch.setenv("PUBLICAR_SOZINHO", "1")


def no_ar(endereco, rotas, abrir):
    return [(abrir, True, "Respondeu 5 de 5 vezes, em 80 milésimos de segundo na média")]


def rodar(ia, ordens=(), pedido="Quero uma lista"):
    grupo = GrupoFalso(ordens)
    publicados = []

    def publicar(apelido, nome, arquivos):
        publicados.append(arquivos)
        return "https://exemplo.workers.dev", "No ar."

    fim = montar(Equipe(ia, grupo, publicar, vigiar=no_ar)).invoke({"pedidos": [pedido], "plano": {}, "arquivos": {}}, {"recursion_limit": 80})
    return fim, grupo, publicados


def test_do_pedido_a_entrega_com_as_voltas():
    fim, grupo, publicados = rodar(ensaio.IaDeEnsaio())
    voltas = [(de, para) for de, tipo, para, _ in grupo.falas if tipo == "devolvido"]
    assert voltas == [("marta", "bento"), ("marta", "lia"), ("elisa", "bento"), ("teo", "bento"), ("iris", "bento")]
    assert fim["fim"] == "entregue"
    assert len(publicados) == 1 and publicados[0]["api.js"] == API_BOA
    assert grupo.fotos[0][:2] == b"\xff\xd8"  # JPEG de verdade
    assert grupo.falas[-1][:3] == ("marta", "entrega", "dono")


def test_para_e_pergunta_ao_dono_quando_nao_acerta():
    class Teimosa(ensaio.IaDeEnsaio):
        def pedir(self, agente, sistema, mensagem, formato, teto=0, **_):
            if formato is a.REVISAO:
                return {"aprovado": False, "correcoes": ["Falta a rota DELETE."], "mensagem": "Ainda falta."}
            return super().pedir(agente, sistema, mensagem, formato, teto)

    fim, grupo, publicados = rodar(Teimosa())
    assert fim["fim"] == "ajuda" and not publicados
    assert grupo.falas[-1][1:3] == ("ajuda", "dono")


def test_ordem_no_meio_chega_a_tech_lead():
    vistas = []

    class Atenta(ensaio.IaDeEnsaio):
        def pedir(self, agente, sistema, mensagem, formato, teto=0, **_):
            if "acabou de falar" in mensagem:
                vistas.append(mensagem)
            return super().pedir(agente, sistema, mensagem, formato, teto)

    fim, _, _ = rodar(Atenta(), ordens=["Quero fundo azul"])
    assert "Quero fundo azul" in vistas[0] and "Quero fundo azul" in fim["pedidos"]


@pytest.mark.parametrize("nome,trecho", [
    ("api.js", "import fs from 'node:fs'"), ("api.js", "const x = process.env"), ("api.js", "eval('1')"),
    ("api.js", "fetch('https://x.com')"), ("api.js", "sql('DROP TABLE IF EXISTS itens')"), ("api.js", "sql(`SELECT ${corpo.id}`)"), ("api.js", "sql('SELECT ' + corpo.id)"),
    ("api.js", "[].constructor.constructor('x')()"), ("api.js", "const k = 'gsk_abcdefghijklmnop1234'"),
    ("tela.js", "lista.innerHTML = nome"), ("index.html", "<script>alert(1)</script>"), ("index.html", '<img src="https://x.com/a.png">'),
    ("api.teste.mjs", "import { exec } from 'node:child_process'"),
])  # fmt: skip
def test_regras_recusam_codigo_perigoso(nome, trecho):
    assert conferir(nome, APP[nome]) == []
    assert conferir(nome, APP[nome] + "\n" + trecho)


def test_agente_nao_escreve_fora_do_projeto():
    assert conferir("../.env", "x")
    with Oficina({"../fora.txt": "x"}) as o:
        assert not (o.pasta.parent / "fora.txt").exists()


def test_codigo_isolado_nao_le_arquivos_nem_chaves(tmp_path, monkeypatch):
    segredo = tmp_path / "segredo.txt"
    segredo.write_text("nao-pode-ler")
    monkeypatch.setenv("IA_CHAVE", "chave-secreta")
    espiao = f"""import fs from 'node:fs'
import cp from 'node:child_process'
for (const f of [() => fs.readFileSync({json.dumps(str(segredo))}, 'utf8'), () => process.env.IA_CHAVE ?? 'sem chave',
  () => cp.execSync('echo rodou').toString(), () => fs.writeFileSync('novo.txt', 'x') ?? 'gravou']) {{
  try {{ console.log(f()) }} catch (e) {{ console.log('negado') }}
}}"""
    with Oficina({"api.teste.mjs": espiao}) as o:
        _, saida = o.testar()
    ler, chave, comando, gravar = saida.split("\n")[:4]
    assert (ler, chave, gravar) == ("negado", "sem chave", "negado")
    assert comando == "negado" or tem_docker()  # dentro do Docker, o comando roda preso lá


def test_pare_vale_entre_dois_passos():
    fila = [{"id": 1, "texto": "Quero uma lista"}]

    def nuvem(pedido):
        if pedido.method == "PUT":
            ate = json.loads(pedido.content)["ate"]
            fila[:] = [o for o in fila if o["id"] > ate]
        return httpx.Response(200, json=list(fila))

    grupo = Grupo(cliente=httpx.Client(base_url="http://grupo", transport=httpx.MockTransport(nuvem)))
    assert grupo.ordens_novas() == ["Quero uma lista"]
    assert not grupo.mandou_parar()
    fila.append({"id": 2, "texto": "Pare!"})
    assert grupo.mandou_parar() and not grupo.mandou_parar() and fila == []


def test_navegador_acusa_tela_que_nao_funciona():
    quebrado = {**APP, "tela.js": APP["tela.js"].replace("'/api/itens', 'POST'", "'/api/item', 'POST'")}
    with Oficina(quebrado) as o:
        problemas, foto = o.usar_no_navegador(ensaio.ROTEIRO)
    assert "Arroz" in problemas[0] and foto


def ia_com(respostas, monkeypatch):
    monkeypatch.setenv("IA_CHAVE", "x")
    monkeypatch.setattr(modulo_ia.time, "sleep", lambda s: None)
    pedidos = []

    def responder(pedido):
        pedidos.append(json.loads(pedido.content))
        return respostas.pop(0)

    return modulo_ia.Ia(cliente=httpx.Client(transport=httpx.MockTransport(responder))), pedidos


def fala(texto):
    return httpx.Response(200, json={"choices": [{"message": {"content": texto}}]})


def test_ia_espera_o_limite_e_troca_de_modelo_quando_a_cota_acaba(monkeypatch):
    formato = modulo_ia.objeto(mensagem=modulo_ia.TEXTO)
    ia, pedidos = ia_com([
        httpx.Response(429, headers={"retry-after": "7"}), fala("isto não é json"),
        httpx.Response(429, text="Please try again in 2h3m1.5s."), fala('{"mensagem": "oi"}'),
    ], monkeypatch)  # fmt: skip
    assert ia.pedir("marta", "s", "m", formato) == {"mensagem": "oi"}
    assert [p["model"] for p in pedidos] == ["openai/gpt-oss-120b"] * 3 + ["openai/gpt-oss-20b"]


def test_cota_do_dia_acaba_em_todos_e_diz_a_hora_da_volta(monkeypatch):
    formato = modulo_ia.objeto(mensagem=modulo_ia.TEXTO)
    pequeno = "requests per day (RPD): Limit 100, Used 100, Requested 1. Please try again in 14m24s"
    grande = "tokens per day (TPD): Limit 200000, Used 199729, Requested 1986. Please try again in 12m20.87s"
    ia, pedidos = ia_com([httpx.Response(429, text=pequeno), httpx.Response(429, text=grande)], monkeypatch)
    ia.folego = 12_000
    with pytest.raises(modulo_ia.CotaAcabou) as erro:
        ia.pedir("nina", "s", "m", formato, leve=True)
    assert [p["model"] for p in pedidos] == ["openai/gpt-oss-20b", "openai/gpt-oss-120b"]  # o leve começa pelo menor
    minutos = (erro.value.volta - modulo_ia.time.time()) / 60
    assert 83 < minutos < 86  # o tempo de voltar uma rodada inteira, e não os 12 min de uma pergunta
    assert erro.value.hora in str(erro.value)
    with pytest.raises(modulo_ia.CotaAcabou):
        ia.pedir("nina", "s", "m", formato)
    assert len(pedidos) == 2  # não insiste antes da hora


def test_chave_errada_para_na_hora(monkeypatch):
    ia, pedidos = ia_com([httpx.Response(401)], monkeypatch)
    with pytest.raises(modulo_ia.IaIndisponivel):
        ia.pedir("marta", "s", "m", modulo_ia.objeto(mensagem=modulo_ia.TEXTO))
    assert len(pedidos) == 1


def test_iris_responde_todos_os_itens_do_dono_e_gera_o_relatorio(tmp_path, monkeypatch):
    class Distraida(ensaio.IaDeEnsaio):
        def pedir(self, agente, sistema, mensagem, formato, teto=0, **_):
            r = super().pedir(agente, sistema, mensagem, formato, teto)
            if formato is a.SEGURANCA:
                r["itens"] = [i for i in r["itens"] if i["numero"] not in (12, 24)] + [{"numero": 99, "situacao": "falhou", "quem": "bento", "prova": "x"}]
            return r

    itens = "\n".join(f"{n}. Item {n}." for n in range(1, 29))
    (tmp_path / "seguranca.md").write_text(f"# Lista\n\n{itens}\n", encoding="utf-8")
    monkeypatch.setattr(a, "DOCUMENTOS", tmp_path)
    assert len(a.itens_de_seguranca()) == 28
    fim, grupo, _ = rodar(Distraida())
    relatorio = fim["arquivos"]["relatorio.md"]
    assert "## Riscos pendentes, com o dono (2)" in relatorio and "## Passou (26)" in relatorio
    assert "## Falhas encontradas e corrigidas (1)\n\n- 6. Item 6." in relatorio


def test_documento_do_dono_chega_ao_agente_certo(tmp_path, monkeypatch):
    monkeypatch.setattr(a, "DOCUMENTOS", tmp_path)
    (tmp_path / "todos.md").write_text("# Todos\n<!-- nota -->\nUse português.", encoding="utf-8")
    (tmp_path / "back-end.md").write_text("- Datas em ISO.", encoding="utf-8")
    assert "Use português." in a.documentos("lia") and "ISO" not in a.documentos("lia") and "nota" not in a.documentos("lia")
    assert "ISO" in a.documentos("bento")


def ultimos(grupo):
    """O último retrato de cada passagem, na ordem."""
    return list({p["passo"]: p for p in grupo.passos}.values())


def test_fluxo_mostra_as_tarefas_e_as_voltas():
    _, grupo, _ = rodar(ensaio.IaDeEnsaio())
    passos = ultimos(grupo)
    assert [(p["no"], p["fim"]) for p in passos] == [
        ("planejar", "certo"), ("requisitos", "certo"), ("testes_antes", "certo"),
        ("back_end", "certo"), ("revisar_back", "ruim"), ("back_end", "certo"), ("revisar_back", "certo"),
        ("front_end", "certo"), ("revisar_front", "ruim"), ("front_end", "certo"), ("revisar_front", "certo"),
        ("codigo_limpo", "ruim"), ("back_end", "certo"), ("revisar_back", "certo"), ("codigo_limpo", "certo"),
        ("qa", "ruim"), ("back_end", "certo"), ("revisar_back", "certo"), ("qa", "certo"),
        ("seguranca", "ruim"), ("back_end", "certo"), ("revisar_back", "certo"), ("qa", "certo"), ("seguranca", "certo"),
        ("devops", "certo"), ("devops", "certo"), ("monitorar", "certo"),
    ]  # fmt: skip
    assert [p["inicio"] for p in passos].count(True) == 1
    assert [t["nome"] for t in passos[3]["tarefas"]] == [
        "Ler o plano", "Tabela itens", "Rota GET /api/itens", "Rota POST /api/itens", "Rota PUT /api/itens/:id", "Rota DELETE /api/itens/:id", "Entregar para a revisão",
    ]  # fmt: skip
    correcao = passos[20]  # a falha que a Íris achou entra na lista do Bento
    assert correcao["volta"]["de"] == "iris" and correcao["tarefas"][1]["nome"].startswith("Corrigir:")
    assert any(t["s"] == "ruim" for t in passos[19]["tarefas"])
    assert all(t["s"] != "agora" for p in passos for t in p["tarefas"])  # nada fica girando depois que acaba
    assert passos[0]["chamados"] == ["olivia", "elisa"] and passos[0]["ordem"] == {"de": "dono", "texto": "Quero uma lista"}
    assert passos[3]["ordem"] == {"de": "marta", "texto": "Bento, crie a tabela itens e as 4 rotas."} and correcao["ordem"] is None
    assert all(p["ordem"] or p["volta"] for p in passos)  # todo mundo recebe o trabalho de alguém
    assert all(t["s"] != "falta" for p in passos if p["fim"] == "certo" for t in p["tarefas"])


def test_so_trabalha_quem_o_projeto_precisa():
    class Pequeno(ensaio.IaDeEnsaio):
        def pedir(self, agente, sistema, mensagem, formato, teto=0, **_):
            vistos.add(agente)
            r = super().pedir(agente, sistema, mensagem, formato, teto)
            return {**r, "chamados": []} if formato is a.PLANO else r

    vistos = set()
    fim, grupo, _ = rodar(Pequeno())
    assert fim["fim"] == "entregue" and vistos == {"marta", "bento", "lia", "teo", "iris"}  # Raul e Otto não gastam IA
    assert ultimos(grupo)[0]["tarefas"][-1]["nome"] == "Escolher a equipe"

    vistos.clear()
    fim, grupo, _ = rodar(Pequeno(), pedido="Quero uma lista de compras. Chame a equipe inteira.")
    assert vistos >= set(a.CHAMAVEIS) and fim["fim"] == "entregue"
    assert [p["no"] for p in ultimos(grupo)][:7] == ["planejar", "requisitos", "arquitetura", "telas", "testes_antes", "banco", "back_end"]
    assert "documentar" in [p["no"] for p in ultimos(grupo)] and "1. Escreva o item" in fim["arquivos"]["guia.md"]


def test_equipe_inteira_so_quando_ele_pede():
    assert all(a.EQUIPE_INTEIRA.search(t) for t in ("Chame a equipe inteira.", "quero o time completo", "use toda a equipe"))
    assert not any(a.EQUIPE_INTEIRA.search(t) for t in ("Quero um app para a equipe", "lista de toda a compra do time"))


def test_teste_que_passa_sem_o_app_nao_vale():
    class Frouxa(ensaio.IaDeEnsaio):
        escritas = 0

        def pedir(self, agente, sistema, mensagem, formato, teto=0, **_):
            r = super().pedir(agente, sistema, mensagem, formato, teto)
            if formato is a.TESTES:
                self.escritas += 1
                if self.escritas == 1:
                    r["testes"] = "import test from 'node:test'\n" + "\n".join(f"test('nada {n}', () => {{}})" for n in range(3))
            return r

    ia = Frouxa()
    fim, grupo, _ = rodar(ia)
    assert ia.escritas == 2 and fim["fim"] == "entregue"
    assert ("teo", "devolvido", "teo") in [f[:3] for f in grupo.falas]


def test_nome_da_tabela_e_resposta_do_teste():
    from passos import nome_da_tabela

    assert nome_da_tabela("CREATE TABLE IF NOT EXISTS gastos (id INTEGER)") == nome_da_tabela("gastos(id, valor)") == "gastos"

    class Distraida(ensaio.IaDeEnsaio):
        def pedir(self, agente, sistema, mensagem, formato, teto=0, **_):
            r = super().pedir(agente, sistema, mensagem, formato, teto)
            return {**r, "testes": r["testes"].replace(").corpo", ").body")} if formato is a.TESTES else r

    fim, _, _ = rodar(Distraida())
    assert fim["fim"] == "entregue" and ".body" not in fim["arquivos"]["api.teste.mjs"]


def test_bento_nao_volta_por_causa_da_tela():
    class Apressada(ensaio.IaDeEnsaio):
        def pedir(self, agente, sistema, mensagem, formato, teto=0, **_):
            if formato is a.REVISAO and "Entrega para revisar (api.js)" in mensagem:
                assert "Lista vazia" not in mensagem and '"criterios"' not in mensagem
                return {"aprovado": False, "correcoes": ["Falta implementar a página front-end (HTML, CSS)."], "mensagem": "O front não foi entregue."}
            return super().pedir(agente, sistema, mensagem, formato, teto)

    fim, grupo, _ = rodar(Apressada())
    assert fim["fim"] == "entregue" and not any("front não foi" in f[3] for f in grupo.falas)


def test_banco_e_rotas_sao_conferidos_sem_ia():
    from grafo import conferir_banco, rotas_em_ordem

    assert conferir_banco(["CREATE TABLE IF NOT EXISTS itens (id INTEGER PRIMARY KEY)", "CREATE INDEX IF NOT EXISTS por_id ON itens (id)"]) == []
    assert "Só vale criar" in conferir_banco(["DROP TABLE itens"])[0]
    assert conferir_banco(["CREATE TABLE IF NOT EXISTS itens (id INTEGER,,)"])
    assert rotas_em_ordem(ensaio.PLANO["rotas"]) and not rotas_em_ordem([]) and not rotas_em_ordem([{**ensaio.PLANO["rotas"][1], "exemplo_corpo": "{nome}"}])


def test_monitoramento_conta_so_o_que_viu():
    from publicar import vigiar

    def app(p):
        if p.url.path == "/api/itens":
            return httpx.Response(500)
        return httpx.Response(404) if p.url.path.startswith("/api/") else httpx.Response(200, headers={"Content-Security-Policy": "default-src 'self'"})

    visto = vigiar("http://app", ensaio.PLANO["rotas"], "Abrir", httpx.Client(transport=httpx.MockTransport(app)))
    assert [(t, certo) for t, certo, _ in visto] == [("Abrir", True), ("Chamar GET /api/itens", False), ("Conferir a proteção do navegador", True), ("Pedir um endereço que não existe", True)]


def test_fluxo_fora_do_ar_nao_para_a_equipe():
    grupo = Grupo(cliente=httpx.Client(base_url="http://grupo", transport=httpx.MockTransport(lambda p: httpx.Response(404))))
    grupo.fluxo({"passo": 1})


def test_marta_desempata_quando_o_teste_cobra_o_que_o_plano_nao_diz():
    """O que travou o primeiro teste de verdade: a culpa ia sempre para o back-end, com testes novos a cada volta."""
    exagero = """test('id que não é número', async () => {
  const { chamar } = await novaApi()
  assert.equal((await chamar('DELETE', '/api/itens/abc')).status, 400)
})"""
    juizes, escritas = [], []

    class Disputa(ensaio.IaDeEnsaio):
        def pedir(self, agente, sistema, mensagem, formato, teto=0, **_):
            r = super().pedir(agente, sistema, mensagem, formato, teto)
            if formato is a.BACK:
                r["api_js"] = API_BOA
            if formato is a.TESTES:
                escritas.append(1)
                r["testes"] += exagero if len(escritas) == 1 else ""
            if formato is a.CULPA:
                juizes.append(agente)
                assert "chamada: DELETE /api/itens/abc null => 404" in mensagem
                return {"quem": "bento" if agente == "teo" else "teo", "correcao": "Tire o teste de id abc.", "mensagem": "Decidido."}
            return r

    fim, _, _ = rodar(Disputa())
    assert juizes == ["teo", "marta"] and len(escritas) == 2 and fim["fim"] == "entregue"


def test_rota_que_recusa_o_exemplo_do_plano_volta_antes_do_qa():
    from grafo import conferir_rotas

    assert conferir_rotas(ensaio.PLANO, APP) == []
    recusa = {**APP, "api.js": API_BOA.replace("if (!nome)", "if (nome)")}
    assert "POST /api/itens" in conferir_rotas(ensaio.PLANO, recusa)[0]


def test_data_valida_passa_no_fuso_do_brasil(monkeypatch):
    monkeypatch.setenv("TZ", "America/Fortaleza")
    fuso = "import test from 'node:test'\nimport assert from 'node:assert/strict'\ntest('dia', () => assert.equal(new Date('2026-12-26').getDate(), 26))"
    with Oficina({"api.teste.mjs": fuso}) as o:
        assert o.testar()[0]


def test_ia_aguenta_queda_curta_da_internet(monkeypatch):
    monkeypatch.setenv("IA_CHAVE", "x")
    monkeypatch.setattr(modulo_ia.time, "sleep", lambda s: None)
    vezes = []

    def responder(pedido):
        vezes.append(1)
        if len(vezes) < 5:
            raise httpx.ConnectError("caiu")
        return fala('{"mensagem": "voltei"}')

    ia = modulo_ia.Ia(cliente=httpx.Client(transport=httpx.MockTransport(responder)))
    assert ia.pedir("marta", "s", "m", modulo_ia.objeto(mensagem=modulo_ia.TEXTO)) == {"mensagem": "voltei"}


def test_navegador_acusa_caixa_que_nao_desmarca():
    """O defeito que o QA deixou passar na primeira entrega de verdade."""
    presa = {**APP, "tela.js": APP["tela.js"].replace("comprado: caixa.checked", "comprado: true")}
    with Oficina(presa) as o:
        problemas, _ = o.usar_no_navegador(ensaio.ROTEIRO)
    assert "#item-1 desmarcado" in problemas[0]


def test_so_publica_quando_o_dono_manda(monkeypatch):
    from main import atender

    monkeypatch.delenv("PUBLICAR_SOZINHO")
    fim, grupo, publicados = rodar(ensaio.IaDeEnsaio())
    assert fim["fim"] == "entregue" and not publicados
    assert "Quer publicar?" in grupo.falas[-1][3] and grupo.extras[-1]["opcoes"] == ["Publicar", "Não publicar"]

    grupo.projeto = lambda: fim
    guardados = []
    grupo.guardar_projeto = guardados.append
    equipe = Equipe(None, grupo, lambda *_: ("https://exemplo.workers.dev", "No ar."), vigiar=no_ar)
    atender(None, equipe, grupo, ["Publicar!"])
    assert guardados[0]["endereco"] == "https://exemplo.workers.dev" and grupo.falas[-1][1] == "entrega"


def test_colocar_na_nuvem_guarda_os_segredos_cifrados(tmp_path, monkeypatch):
    from base64 import b64encode, b64decode

    from nacl.public import PrivateKey, SealedBox

    sys.path.insert(0, str(Path(__file__).parent.parent))
    import colocar_na_nuvem as nuvem

    chave, recebidos = PrivateKey.generate(), {}

    def github(pedido):
        if pedido.url.path.endswith("public-key"):
            return httpx.Response(200, json={"key": b64encode(bytes(chave.public_key)).decode(), "key_id": "1"})
        if pedido.method == "PATCH":
            return httpx.Response(404)
        recebidos[pedido.url.path] = json.loads(pedido.content)
        return httpx.Response(201)

    gh = nuvem.GitHub("t", httpx.Client(base_url="https://api.github.com", transport=httpx.MockTransport(github)))
    gh.guardar_segredos("eu/equipe", {"IA_CHAVE": "valor"})
    gh.guardar_variavel("eu/equipe", "GRUPO_URL", "https://x")
    cifrado = recebidos["/repos/eu/equipe/actions/secrets/IA_CHAVE"]["encrypted_value"]
    assert SealedBox(chave).decrypt(b64decode(cifrado)) == b"valor"
    assert recebidos["/repos/eu/equipe/actions/variables"] == {"name": "GRUPO_URL", "value": "https://x"}

    monkeypatch.setattr(nuvem, "RAIZ", tmp_path)
    (tmp_path / ".env").write_text("# A=1\nIA_CHAVE=a=b\n", encoding="utf-8")
    nuvem.guardar("IA_CHAVE", "c")
    nuvem.guardar("NOVA", "d")
    assert nuvem.ler_env() == {"IA_CHAVE": "c", "NOVA": "d"}


def test_pergunta_do_dono_tem_resposta_e_nao_mexe_no_app():
    fim, grupo, _ = rodar(ensaio.IaDeEnsaio(), ordens=["Como está o projeto?"])
    respostas = [f for f in grupo.falas if f[:3] == ("marta", "fala", "dono")]
    assert respostas and "Em andamento" in respostas[0][3]
    assert fim["pedidos"] == ["Quero uma lista"]

    grupo = GrupoFalso(["E agora, como está?", "publicar"])
    equipe = Equipe(ensaio.IaDeEnsaio(), grupo, None)
    assert equipe.ordens(fim) == [] and "no ar" in grupo.falas[-1][3]
    assert equipe.ordens(fim, com_publicar=False) == [] and equipe.ordens(fim) == ["publicar"]
    grupo.ordens = ["Oi, tudo bem?"]
    assert equipe.ordens({}) == [] and grupo.falas


def test_estante_guarda_consulta_e_reabre_apps(tmp_path):
    from estante import Estante

    class Marta(ensaio.IaDeEnsaio):
        plano = {}

        def pedir(self, agente, sistema, mensagem, formato, teto=0, **_):
            r = super().pedir(agente, sistema, mensagem, formato, teto)
            vistas.append(mensagem)
            return {**r, **self.plano} if formato is a.PLANO else r

    vistas, ia, estante = [], Marta(), Estante(tmp_path)
    equipe = Equipe(ia, GrupoFalso(), lambda *_: ("", ""), estante)
    fazer = lambda estado: montar(equipe).invoke(estado, {"recursion_limit": 80})  # noqa: E731
    primeiro = fazer({"pedidos": ["Quero uma lista"], "plano": {}, "arquivos": {}})
    assert estante.abrir("lista-de-compras")["arquivos"] == primeiro["arquivos"]

    ia.plano, vistas[:] = {"base": "lista-de-compras"}, []  # app novo, parecido: não ocupa a pasta do outro
    segundo = fazer({"pedidos": ["Quero outra lista"], "plano": primeiro["plano"], "arquivos": primeiro["arquivos"]})
    assert "Apps guardados:\nlista-de-compras" in vistas[0] and any("API de um app anterior" in v for v in vistas)
    assert segundo["plano"]["apelido"] == "lista-de-compras-2" and len(estante.lista()) == 2

    ia.plano = {"novo": False, "base": "lista-de-compras"}  # o dono volta ao primeiro app
    terceiro = fazer({"pedidos": ["Mude a primeira"], "plano": segundo["plano"], "arquivos": segundo["arquivos"]})
    assert terceiro["plano"]["apelido"] == "lista-de-compras" and terceiro["pedidos"] == ["Quero uma lista", "Mude a primeira"]
    assert not estante.tem("../fora")

    estante.guardar({**segundo, "endereco": "https://dois.workers.dev"})
    estante.guardar({**segundo, "endereco": ""})  # nova versão ainda não publicada: a antiga segue no ar
    assert {p["endereco"] for p in estante.projetos()} == {"", "https://dois.workers.dev"}


def test_botoes_de_resposta():
    class Marta(ensaio.IaDeEnsaio):
        def pedir(self, agente, sistema, mensagem, formato, teto=0, **_):
            assert "Quer fundo azul?" in mensagem  # ela lê a conversa antes de entender um "sim"
            if "Que cor" in mensagem:
                return {"tipo": "pergunta", "mensagem": "Quer azul?", "opcoes": ["Sim", "Não"]}
            return {"tipo": "ordem", "mensagem": "Deixar o fundo azul.", "opcoes": []}

    grupo = GrupoFalso(["Não publicar", "Que cor você sugere?", "Sim"])
    equipe = Equipe(Marta(), grupo, None)
    assert equipe.ordens({}) == [] and "Combinado" in grupo.falas[-1][3]
    assert equipe.ordens({}) == [] and grupo.extras[-1]["opcoes"] == ["Sim", "Não"]
    assert equipe.ordens({}) == ["Sim (Deixar o fundo azul.)"]


def test_marta_nunca_responde_so_nao_sei():
    class Seca(ensaio.IaDeEnsaio):
        def pedir(self, *_, **__):
            return {"tipo": "pergunta", "mensagem": "Não sei.", "opcoes": []}

    grupo = GrupoFalso(["Quanto custa?"])
    assert Equipe(Seca(), grupo, None).ordens({}) == [] and "Posso dizer" in grupo.falas[-1][3]


def test_esperar_a_vez_na_cota_nao_e_erro(monkeypatch):
    monkeypatch.setenv("IA_CHAVE", "x")
    dormidas = []
    monkeypatch.setattr(modulo_ia.time, "sleep", dormidas.append)
    respostas = [httpx.Response(429, headers={"retry-after": "20"})] * 15 + [httpx.Response(200, json={"choices": [{"message": {"content": '{"a": "ok"}'}}]})]
    ia = modulo_ia.Ia(cliente=httpx.Client(transport=httpx.MockTransport(lambda _: respostas.pop(0))))
    assert ia.pedir("marta", "s", "m", modulo_ia.objeto(a=modulo_ia.TEXTO)) == {"a": "ok"} and len(dormidas) == 15
