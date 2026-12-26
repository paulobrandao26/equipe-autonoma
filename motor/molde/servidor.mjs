// Roda a API do app sem rede: recebe um pedido por linha e devolve uma resposta por linha.
import { createInterface } from 'node:readline'
import { novaApi } from './apoio.mjs'

const { chamar } = await novaApi({ registrar: false })
for await (const linha of createInterface({ input: process.stdin })) {
  const { metodo, caminho, corpo } = JSON.parse(linha)
  process.stdout.write(JSON.stringify(await chamar(metodo, caminho, corpo)) + '\n')
}
