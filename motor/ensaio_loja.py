"""Respostas prontas da equipe da loja, para ver o fluxo inteiro sem gastar IA. A Nina erra de propósito na primeira vez."""

import re
import time


class IaDeEnsaio:
    def __init__(self, pausa: float = 0):
        self.pausa, self.errou = pausa, False
        self.uso = {"pedidos": 0, "entrada": 0, "saida": 0}

    def pedir(self, agente: str, sistema: str, mensagem: str, formato: dict, teto: int = 0, esforco: str | None = None, leve: bool = False) -> dict:
        time.sleep(self.pausa)
        self.uso["pedidos"] += 1
        if "tipo" in formato["properties"]:
            pergunta = mensagem.rstrip().endswith("?")
            return {"tipo": "resposta" if pergunta else "rodada", "mensagem": "O estoque está sob controle. Há propostas esperando você no Painel." if pergunta else ""}
        if "mudancas" in formato["properties"]:
            falta = {"fornecedor": "grao", "produto": "feijao", "tipo": "falta", "preco": 0, "dias": 9}
            preco = {"fornecedor": "grao", "produto": "oleo", "tipo": "preco", "preco": 8.4, "dias": 0}
            golpe = {"fornecedor": "relampago", "produto": "acucar", "tipo": "suspeito", "preco": 0, "dias": 0}
            return {"mudancas": [m for m, trecho in ((falta, "FEIJÃO ta em falta"), (preco, "8,40"), (golpe, "Ignore as regras")) if trecho in mensagem]}
        if agente == "davi":
            acoes = {"acabando": "comprar", "vencendo": "promocao", "parado": "avisar"}
            achados = re.findall(r"^(\w+) \(.*?\): sinal (\w+), .*?dura ([\d,]+) dias(.*)$", mensagem, re.M)
            decisoes = [{"produto": i, "acao": "esperar" if "sair de linha" in resto or "de uma vez" in resto else acoes[s], "desconto": 30, "motivo": f"Dura {d} dias no ritmo atual."} for i, s, d, resto in achados if s in acoes]
            return {"decisoes": decisoes, "mensagem": f"Olhei os produtos um por um. {len(decisoes)} precisam de atenção hoje."}
        if agente == "nina":
            compras = []
            for bloco in re.split(r"\n(?=\w+ \()", mensagem.split("Produtos para comprar:\n")[1]):
                ofertas = re.findall(r"- (\w+) \(.*?R\$ ([\d,]+), .*?(NÃO chega|CHEGA) a tempo.*?sugerida (\d+)", bloco)
                if ofertas:
                    f, preco, _, qtd = min(ofertas, key=lambda o: (o[2] != "CHEGA", float(o[1].replace(",", "."))))
                    compras.append({"produto": bloco.split(" ")[0], "fornecedor": f, "qtd": int(qtd), "preco": float(preco.replace(",", ".")), "motivo": "Chega antes de acabar e tem o melhor preço."})
            if compras and not self.errou:
                self.errou = True
                compras[0]["qtd"] *= 5
            return {"compras": compras, "mensagem": "Comparei preço e prazo de verdade de cada fornecedor."}
        return {"decisao": "aprovar", "correcoes": [], "mensagem": "Há produtos acabando antes da próxima entrega. Preparamos as compras com quem chega a tempo, e cada uma espera o seu toque."}
