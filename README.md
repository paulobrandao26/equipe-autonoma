# Devs Agentes: duas equipes de agentes de IA, com LangGraph

São nove agentes em um aplicativo de conversa. Uma equipe cria aplicativos sozinha. A outra cuida do estoque e das compras de uma loja fictícia. O dono manda, acompanha tudo e aprova com um botão.

O aplicativo está [no ar](https://equipe-autonoma.estudos-ia.workers.dev), mas só o dono entra. Há um vídeo dele por dentro no [portfólio](https://paulobrandao26.github.io/portifolio-FrontEnd/#projects).

## Equipe de desenvolvimento

![A conversa da equipe de desenvolvimento](docs/desenvolvimento.png)

O dono manda uma ordem num grupo de mensagens. A tech lead planeja, e back-end, front-end, QA, segurança e DevOps constroem o app, conversando no grupo. Quando algo está errado, o trabalho volta para quem errou.

![O caminho de um pedido](docs/fluxo.png)

## Equipe de estoque e compras

![O painel da loja, com vendas e prazo dos fornecedores](docs/estoque.png)

Davi vê o que vai faltar, vencer ou encalhar. Nina lê os recados dos fornecedores e compara preço e prazo. Clara revisa e leva as propostas ao dono. As contas são do programa; a IA pesa as opções, decide e explica.

Recado de fornecedor é tratado como informação, nunca como ordem. Uma prova com 10 problemas escondidos nos dados mede a equipe: com IA de verdade ela acertou de 7 a 9, e a regra comum, sem IA, acertou 6.

## Ver funcionando

Precisa de Python 3.11 e Node.js 22, ou mais novos. No Windows, dê dois cliques em `1 - Ver o ensaio.bat`. Em outro sistema, rode no terminal, dentro desta pasta:

```
python iniciar.py --ensaio
```

O ensaio usa respostas prontas no lugar da IA, com erros de propósito. O resto é de verdade: LangGraph, revisões, testes e navegador. Para abrir também no celular, no mesmo Wi-Fi, acrescente `--celular`.

Para a equipe de verdade, dê dois cliques em `2 - Ligar a equipe.bat` ou rode `python iniciar.py`. Na primeira vez ele abre a página da Groq para você criar a chave grátis e pede para colar.

## Como funciona

Cada agente é um pedido ao modelo de IA com um papel, regras e um formato de resposta próprios. A IA pensa e escreve; o programa decide o caminho, roda os testes e publica. Por isso ele precisa de um modelo de IA, que pode ser qualquer um: basta trocar as linhas `IA_` do `.env`.

| Parte | Onde está |
|---|---|
| Caminho do trabalho e as voltas (LangGraph) | `motor/grafo.py` |
| Quem a tech lead chama em cada projeto | `CHAMAVEIS` em `motor/agentes.py` e `ORDEM` em `motor/grafo.py` |
| Ver a equipe fazer um app com a IA de verdade, sem publicar | `testes/equipe_ao_vivo.py` |
| O que a tela Fluxo mostra ao vivo | `motor/passos.py` e `nuvem/public/fluxo.js` |
| A equipe da loja (LangGraph) | `motor/loja.py` |
| Papel e regras de cada agente | `motor/agentes.py` |
| Conversa com o modelo de IA | `motor/ia.py` |
| Regras fixas, testes isolados e navegador | `motor/oficina.py` |
| Publicação na Cloudflare | `motor/publicar.py` |
| Aplicativo do grupo | `nuvem/` |

## Documentos dos agentes

Cada agente lê o seu arquivo em `documentos/` antes de cada tarefa, e todos leem o `todos.md`. É texto comum: edite, salve, e a próxima tarefa já usa.

A Íris responde cada item numerado do `seguranca.md` com passou, falhou, não se aplica ou pendente, e com a prova. O programa confere se ela respondeu todos, e no fim gera o `relatorio.md`. O Raul não tem documento porque não usa IA: publicar é sempre a mesma sequência de passos.

## Segurança

- Os agentes só escrevem cinco arquivos, com nomes fixos, conferidos por regras antes de rodar.
- Na nuvem, o código deles roda no Docker, sem rede e sem as chaves. Sem Docker, no computador, o Node bloqueia arquivos e comandos fora da pasta temporária, mas não bloqueia a internet nas versões antes da 25.
- O grupo tem uma conta só, a do dono. O primeiro cadastro pede o código do dono, e depois o cadastro fecha. A senha não sai do aparelho: o navegador manda uma chave feita com PBKDF2 (600 mil voltas), guardada assinada. Oito erros bloqueiam a origem por 15 minutos. O código do dono recupera o acesso.
- `pare` no grupo interrompe a equipe antes do próximo passo.

## Na nuvem

O grupo roda na Cloudflare, sempre no ar. A equipe roda no GitHub Actions, que liga quando chega uma ordem e desliga no fim.

Dê dois cliques em `3 - Colocar na nuvem.bat` (ou `python colocar_na_nuvem.py`). Ele abre as páginas para criar as chaves da Cloudflare e do GitHub, publica o grupo e mostra o endereço e o código do dono. A chave do GitHub vale 90 dias: quando vencer, rode de novo.

Os apps só vão ao ar quando o dono escreve `publicar` no grupo. Eles não têm login: quem tiver o endereço abre.

Todo app pronto fica guardado em `apps/`, neste repositório, com o código, o plano, os testes e o relatório de segurança. A equipe consulta essa pasta: dá para pedir uma mudança em um app antigo ou um app novo parecido.

## Limites desta versão

- Os apps têm uma tela, uma tabela, e não têm login.
- Cada conversa cuida de um projeto. Todas dividem a mesma cota da IA.
- No plano grátis da Groq a equipe espera cerca de um minuto entre os passos.

## Testes

```
.venv\Scripts\python -m pytest testes
cd nuvem && npm test
```
