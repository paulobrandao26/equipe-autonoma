import test, { before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const URL_BASE = 'http://127.0.0.1:8799'
let servidor
let cookie

before(async () => {
  servidor = spawn(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'dev', '--local', '--port', '8799', '--ip', '127.0.0.1',
    '--persist-to', mkdtempSync(join(tmpdir(), 'grupo-')), '--var', 'CODIGO_DONO:dono-de-teste', '--var', 'TOKEN_MOTOR:motor-de-teste'],
  { cwd: join(import.meta.dirname, '..'), stdio: 'ignore' })
  for (let i = 0; i < 80; i++) {
    if (await fetch(URL_BASE).then((r) => r.ok, () => false)) return
    await new Promise((r) => setTimeout(r, 500))
  }
  throw new Error('o wrangler não subiu')
})
after(() => servidor.kill())

const pedir = (metodo, caminho, { corpo, ...headers } = {}) =>
  fetch(URL_BASE + caminho, { method: metodo, headers, body: corpo && JSON.stringify(corpo) })
const motor = { Authorization: 'Bearer motor-de-teste' }

test('sem código ninguém lê nem escreve', async () => {
  for (const [m, c] of [['GET', '/api/mensagens'], ['POST', '/api/mensagens'], ['GET', '/ws'], ['GET', '/api/projeto'], ['GET', '/api/arquivos/api.js']]) {
    assert.equal((await pedir(m, c)).status, 401, c)
  }
  assert.equal((await pedir('GET', '/api/projeto', { Authorization: 'Bearer errado' })).status, 401)
  assert.equal((await pedir('GET', '/api/mensagens', { Cookie: `sessao=${Date.now() + 9e9}.${'a'.repeat(64)}` })).status, 401)
})

test('o dono entra, manda a ordem e o motor recebe uma vez só', async () => {
  const r = await pedir('POST', '/api/entrar', { corpo: { codigo: 'dono-de-teste' } })
  assert.match(r.headers.get('set-cookie'), /HttpOnly.*SameSite=Strict/)
  cookie = { Cookie: r.headers.get('set-cookie').split(';')[0] }
  assert.equal((await pedir('POST', '/api/mensagens', { ...cookie, corpo: { texto: 'Quero um app', quem: 'marta' } })).status, 201)
  const ordens = await (await pedir('GET', '/api/ordens', motor)).json()
  assert.deepEqual(ordens.map((o) => o.texto), ['Quero um app'])
  await pedir('PUT', '/api/ordens', { ...motor, corpo: { ate: ordens[0].id } })
  assert.deepEqual(await (await pedir('GET', '/api/ordens', motor)).json(), [])
})

test('o dono não usa as rotas do motor, e o motor não fala como dono', async () => {
  assert.equal((await pedir('GET', '/api/projeto', cookie)).status, 404)
  assert.equal((await pedir('PUT', '/api/situacao', { ...cookie, corpo: { quem: 'lia' } })).status, 404)
  assert.equal((await pedir('POST', '/api/mensagens', { ...motor, corpo: { quem: 'dono', texto: 'oi', tipo: 'ordem' } })).status, 400)
})

test('recusa pedido vindo de outro site', async () => {
  assert.equal((await pedir('POST', '/api/mensagens', { ...cookie, Origin: 'https://outro.com', corpo: { texto: 'oi' } })).status, 403)
})

test('bloqueia quem fica chutando o código', async () => {
  const respostas = []
  for (let i = 0; i < 9; i++) respostas.push((await pedir('POST', '/api/entrar', { corpo: { codigo: `chute${i}` } })).status)
  assert.deepEqual(respostas, [...Array(8).fill(401), 429])
})

test('o áudio exige entrada, tem limite e avisa quando a transcrição não está disponível', async () => {
  const mandar = (body, headers) => fetch(`${URL_BASE}/api/audio`, { method: 'POST', headers, body })
  assert.equal((await mandar('A'.repeat(200))).status, 401)
  assert.equal((await mandar('A'.repeat(3_000_001), motor)).status, 413)
  assert.equal((await mandar('nao e audio', motor)).status, 400)
  assert.equal((await mandar('A'.repeat(200), motor)).status, 502) // no computador não há Whisper
})

test('a lista de projetos: a equipe grava, o dono lê e não altera', async () => {
  const feitos = [{ nome: 'Lista', codigo: 'https://github.com/x', endereco: '' }]
  assert.equal((await pedir('GET', '/api/projetos')).status, 401)
  assert.equal((await pedir('PUT', '/api/projetos', { ...cookie, corpo: [] })).status, 404)
  assert.equal((await pedir('PUT', '/api/projetos', { ...motor, corpo: feitos })).status, 200)
  assert.deepEqual(await (await pedir('GET', '/api/projetos', cookie)).json(), feitos)
})
