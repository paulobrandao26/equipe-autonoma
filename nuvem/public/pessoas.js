// Quem é quem nos dois grupos. O servidor e a tela usam este mesmo arquivo.
// O papel de cada um não muda. O nome, o rosto e o jeito de falar (o ou a) o dono escolhe.
export const PESSOAS = {
  marta: { nome: 'Marta', trato: 'a', papel: 'Tech Lead', curto: 'Lead', faz: 'Recebe o seu pedido, divide o trabalho e confere tudo.', grupo: 'dev' },
  bento: { nome: 'Bento', trato: 'o', papel: 'back-end', curto: 'Back', faz: 'Faz a parte de dentro do app, que guarda e busca os dados.', grupo: 'dev' },
  lia: { nome: 'Lia', trato: 'a', papel: 'front-end', curto: 'Front', faz: 'Faz as telas, a parte do app que você vê e toca.', grupo: 'dev' },
  teo: { nome: 'Téo', trato: 'o', papel: 'QA', faz: 'Usa o app de verdade para achar defeitos antes de você.', grupo: 'dev' },
  iris: { nome: 'Íris', trato: 'a', papel: 'CyberSec', curto: 'Cyber', faz: 'Procura falhas que deixariam alguém invadir ou estragar o app.', grupo: 'dev' },
  raul: { nome: 'Raul', trato: 'o', papel: 'DevOps', faz: 'Guarda o código e coloca o app no ar quando você manda.', grupo: 'dev' },
  olivia: { nome: 'Olívia', trato: 'a', papel: 'produto', rosto: '20', faz: 'Escreve o que o app precisa fazer e como saber que ficou pronto.', grupo: 'dev' },
  hugo: { nome: 'Hugo', trato: 'o', papel: 'arquiteto', curto: 'Arq.', rosto: '10', faz: 'Confere se as partes do sistema atendem a tudo o que foi pedido.', grupo: 'dev' },
  nara: { nome: 'Nara', trato: 'a', papel: 'UX', rosto: '13', faz: 'Desenha a tela antes de alguém programar.', grupo: 'dev' },
  igor: { nome: 'Igor', trato: 'o', papel: 'banco de dados', curto: 'Dados', rosto: '04', faz: 'Monta o banco e protege o que ele guarda.', grupo: 'dev' },
  elisa: { nome: 'Elisa', trato: 'a', papel: 'código limpo', curto: 'Revisão', rosto: '14', faz: 'Lê o código e devolve o que está repetido ou confuso.', grupo: 'dev' },
  caio: { nome: 'Caio', trato: 'o', papel: 'documentação', curto: 'Docs', rosto: '05', faz: 'Escreve o guia de uso do app.', grupo: 'dev' },
  otto: { nome: 'Otto', trato: 'o', papel: 'monitoramento', curto: 'Monitor', rosto: '08', faz: 'Abre o app publicado e mede se tudo responde.', grupo: 'dev' },
  clara: { nome: 'Clara', trato: 'a', papel: 'gerente', faz: 'Fala com você, confere a equipe e traz as propostas.', grupo: 'loja' },
  davi: { nome: 'Davi', trato: 'o', papel: 'estoque', faz: 'Vê o que vai faltar, vencer ou encalhar.', grupo: 'loja' },
  nina: { nome: 'Nina', trato: 'a', papel: 'compras', faz: 'Compara preço e prazo dos fornecedores.', grupo: 'loja' },
}
export const ROSTO_DO_DONO = '01'

// A galeria: cada desenho tem uma versão com coroa, só para o dono. Os rostos de fábrica dos agentes também podem ser escolhidos.
const GALERIA = {
  '01': ['o', 'barba cheia e paletó', '#3f7f8c'], '02': ['o', 'cabelo crespo e camiseta clara', '#e8b23a'], '03': ['o', 'bigode, cavanhaque e camisa verde', '#a9c4f5'], '04': ['o', 'cabelo raspado, óculos e moletom', '#f0a27c'],
  '05': ['o', 'topete loiro e camisa listrada', '#8fc7b5'], '06': ['o', 'cabelo preto, óculos e jaleco', '#c9b6e8'], '07': ['o', 'careca, barba e macacão', '#b9d468'], '08': ['o', 'bigode grisalho e camisa', '#5fc3cf'],
  '09': ['o', 'cabelo e barba ruivos', '#f3a7b8'], 10: ['o', 'cabelo branco, óculos e paletó', '#d9dce3'], 11: ['a', 'tranças e brincos', '#5fc3cf'], 12: ['a', 'cabelo loiro comprido', '#f3a7b8'],
  13: ['a', 'cabelo cacheado e brincos', '#e8b23a'], 14: ['a', 'cabelo preto com franja e jaleco', '#8fc7b5'], 15: ['a', 'cabelo black power, óculos e paletó', '#a9c4f5'], 16: ['a', 'rabo de cavalo ruivo e macacão', '#b9d468'],
  17: ['a', 'lenço verde', '#c9b6e8'], 18: ['a', 'cabelo branco e óculos', '#f0a27c'], 19: ['a', 'coque e blusa listrada', '#3f7f8c'], 20: ['a', 'cabelo castanho comprido e óculos', '#d9dce3'],
}
const DE_FABRICA = {
  marta: ['cabelo grisalho e óculos', '#f7c531'], bento: ['gorro e barba', '#8fc7b5'], lia: ['cabelo black power e blusa azul', '#f3a7b8'], teo: ['cabelo ruivo e fone', '#a9c4f5'], iris: ['lenço claro', '#5b4b9a'], raul: ['capacete e bigode', '#f08a4b'],
  clara: ['cabelo castanho e blusa vinho', '#5fc3cf'], davi: ['cabelo crespo e avental', '#b9d468'], nina: ['coque e fone', '#f2938c'],
}
export function rostos(quem) {
  const galeria = Object.keys(GALERIA).sort().map((id) => ({ id, trato: GALERIA[id][0], como: GALERIA[id][1] }))
  if (quem === 'dono') return galeria
  const todos = Object.keys(DE_FABRICA).map((id) => ({ id, trato: PESSOAS[id].trato, como: DE_FABRICA[id][0] }))
  return [...todos.filter((r) => r.id === quem), ...galeria, ...todos.filter((r) => r.id !== quem)]
}
export const desenhoDe = (quem, rosto) => (quem === 'dono' ? `fotos/galeria/rei-${rosto}.svg` : /^\d/.test(rosto) ? `fotos/galeria/${rosto}.svg` : `fotos/${rosto}.svg`)

// Onde começa a cabeça (cabelo, chapéu ou coroa) em cada desenho, em fração da altura. A etiqueta da função fica sempre acima disso.
const TOPO = {
  marta: 0.155, bento: 0.145, lia: 0.08, teo: 0.09, iris: 0.145, raul: 0.125, clara: 0.145, davi: 0.15, nina: 0.07,
  '01': 0.195, '02': 0.185, '03': 0.18, '04': 0.215, '05': 0.135, '06': 0.195, '07': 0.24, '08': 0.24, '09': 0.195, 10: 0.24,
  11: 0.155, 12: 0.145, 13: 0.115, 14: 0.145, 15: 0.08, 16: 0.165, 17: 0.145, 18: 0.155, 19: 0.07, 20: 0.145,
}
export const topoDe = (quem, rosto) => (quem === 'dono' ? 0.07 : TOPO[rosto] ?? 0.07)

export const corDe = (rosto) => GALERIA[rosto]?.[2] ?? DE_FABRICA[rosto]?.[1]

// O jeito de cada um agora: o de fábrica, com o que o dono mudou por cima.
export const pessoa = (perfis, quem) => (quem === 'dono' ? { rosto: ROSTO_DO_DONO, ...perfis.dono } : { rosto: quem, ...PESSOAS[quem], ...perfis[quem] })

const TROCA = { o: 'a', do: 'da', no: 'na', pelo: 'pela', ao: 'à' }
const PAR = { ...TROCA, ...Object.fromEntries(Object.entries(TROCA).map(([o, a]) => [a, o])) }
const porNome = Object.fromEntries(Object.entries(PESSOAS).map(([id, p]) => [p.nome, id]))
const CITADO = new RegExp(`(?<![\\p{L}])(?:([oa]|[dn][oa]|pel[oa]|ao|à)(\\s+))?(${Object.keys(porNome).join('|')})(?![\\p{L}])`, 'giu')

// Os textos prontos usam os nomes de fábrica. Aqui eles viram os que o dono escolheu, com o artigo certo: "a Marta" vira "o Caio".
export function nomear(perfis, texto) {
  return texto.replace(CITADO, (tudo, artigo, espaco, nome) => {
    const id = porNome[nome]
    if (!id || !perfis[id]) return tudo
    const p = pessoa(perfis, id)
    if (!artigo) return p.nome
    const outro = p.trato === PESSOAS[id].trato ? artigo : PAR[artigo.toLowerCase()]
    return `${/^\p{Lu}/u.test(artigo) ? outro[0].toUpperCase() + outro.slice(1) : outro}${espaco}${p.nome}`
  })
}

// O nome entra nas instruções da IA: só letras, espaço, hífen e apóstrofo, e nunca igual ao de outra pessoa do grupo.
const simples = (nome) => nome.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
export function conferirNome(perfis, dono, quem, nome) {
  if (!/^\p{L}(?:[ '’-]?\p{L})*$/u.test(nome)) return 'Use só letras no nome. Pode ter espaço, hífen e apóstrofo.'
  if (nome.length < 2 || nome.length > 20) return 'O nome precisa ter de 2 a 20 letras.'
  if (['dono', 'dona', 'loja', 'equipe', 'grupo', 'sistema'].includes(simples(nome))) return 'Este nome confunde a conversa. Escolha outro.'
  const outros = Object.keys(PESSOAS).filter((id) => id !== quem && (quem === 'dono' || PESSOAS[id].grupo === PESSOAS[quem].grupo)).map((id) => pessoa(perfis, id).nome)
  if (quem !== 'dono') outros.push(dono)
  if (outros.some((o) => simples(o) === simples(nome))) return `Já existe ${nome} no grupo. Escolha outro nome.`
  return ''
}
