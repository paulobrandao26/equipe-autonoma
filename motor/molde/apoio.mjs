// Liga a API do app a um banco SQLite na memória. Usado pelos testes do QA e pelo servidor de teste.
import { DatabaseSync } from 'node:sqlite'
import { api, criarTabelas } from './api.js'

export async function novaApi({ registrar = true } = {}) {
  const banco = new DatabaseSync(':memory:')
  const sql = (texto, ...valores) => banco.prepare(texto).all(...valores).map((linha) => ({ ...linha }))
  criarTabelas(sql)
  const servico = {
    sql,
    async chamar(metodo, caminho, corpo = null) {
      const r = await servico.responder(metodo, caminho, corpo)
      // Mostra o que aconteceu de verdade: sem isso, quem lê o erro só adivinha.
      if (registrar) console.log(`chamada: ${metodo} ${caminho} ${JSON.stringify(corpo)} => ${r.status} ${JSON.stringify(r.corpo)}`.slice(0, 260))
      return r
    },
    async responder(metodo, caminho, corpo) {
      const url = new URL(caminho, 'http://app')
      try {
        const r = await api({ metodo, caminho: url.pathname, busca: Object.fromEntries(url.searchParams), corpo }, sql)
        return { status: r.status, corpo: r.corpo ?? null }
      } catch (erro) {
        return { status: 500, corpo: { erro: String(erro?.stack ?? erro).slice(0, 600) } }
      }
    },
  }
  return servico
}
