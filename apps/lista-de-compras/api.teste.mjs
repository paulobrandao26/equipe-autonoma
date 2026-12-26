import test from 'node:test'
import assert from 'node:assert/strict'
import { novaApi } from './apoio.mjs'

// Teste 1: POST válido
await test('POST válido', async () => {
  const { chamar } = await novaApi()
  const r = await chamar('POST', '/api/itens', { descricao: 'Pão', concluido: 0, criado_em: '2026-12-26' })
  assert.strictEqual(r.status, 201)
  assert.deepStrictEqual(r.corpo, { id: 1, descricao: 'Pão', concluido: 0, criado_em: '2026-12-26' })
})

// Teste 2: Campo obrigatório faltando (descricao)
await test('Campo obrigatório faltando', async () => {
  const { chamar } = await novaApi()
  const r = await chamar('POST', '/api/itens', { concluido: 0, criado_em: '2026-12-26' })
  assert.strictEqual(r.status, 400)
  assert.deepStrictEqual(r.corpo, { erro: 'Descrição inválida' })
})

// Teste 3: Corpo null
await test('Corpo null', async () => {
  const { chamar } = await novaApi()
  const r = await chamar('POST', '/api/itens', null)
  assert.strictEqual(r.status, 400)
  assert.deepStrictEqual(r.corpo, { erro: 'Corpo inválido' })
})

// Teste 4: Rota desconhecida
await test('Rota desconhecida', async () => {
  const { chamar } = await novaApi()
  const r = await chamar('GET', '/api/unknown', null)
  assert.strictEqual(r.status, 404)
  assert.strictEqual(r.corpo, null)
})

// Teste 5: GET vazio
await test('GET vazio', async () => {
  const { chamar } = await novaApi()
  const r = await chamar('GET', '/api/itens', null)
  assert.strictEqual(r.status, 200)
  assert.deepStrictEqual(r.corpo, [])
})