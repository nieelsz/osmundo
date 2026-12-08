const { test, before, after } = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cofre-test-'));
process.env.APP_PASSWORD = 'senha-teste';
process.env.SESSION_SECRET = 'segredo-teste';

// Postgres de verdade (PGlite) servido por socket na porta 5499, para testar sem Docker.
// Para usar um Postgres seu: TEST_DATABASE_URL=postgres://... npm test
let app, validateReport, q, pool, initDb, pgServer, server, base, cookie;
before(async () => {
  if (process.env.TEST_DATABASE_URL) {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  } else {
    const { PGlite } = await import('@electric-sql/pglite');
    const { PGLiteSocketServer } = await import('@electric-sql/pglite-socket');
    pgServer = new PGLiteSocketServer({ db: await PGlite.create(), port: 5499, host: '127.0.0.1' });
    await pgServer.start();
    process.env.DATABASE_URL = 'postgres://postgres:postgres@127.0.0.1:5499/postgres?sslmode=disable';
  }
  ({ q, pool, initDb } = require('../src/db'));
  await initDb();
  ({ app } = require('../src/app'));
  ({ validateReport } = require('../src/groq'));
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { server.close(); await pool.end(); await pgServer?.stop(); });

const post = (url, body, headers = {}) => fetch(base + url, { method: 'POST', body, headers: { Origin: base, ...headers } });

// PNG 1x1 válido
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');

test('rota sem sessão devolve 401', async () => {
  assert.strictEqual((await fetch(`${base}/api/resumo`)).status, 401);
  assert.strictEqual((await fetch(`${base}/api/arquivos/1`)).status, 401);
});

test('POST de outra origem é recusado', async () => {
  const r = await post('/api/entrar', JSON.stringify({ senha: 'senha-teste' }), { 'Content-Type': 'application/json', Origin: 'https://malicioso.com' });
  assert.strictEqual(r.status, 403);
});

test('login certo cria cookie de sessão seguro (HTTPS pelo proxy)', async () => {
  const r = await post('/api/entrar', JSON.stringify({ senha: 'senha-teste' }), { 'Content-Type': 'application/json', 'X-Forwarded-Proto': 'https' });
  assert.strictEqual(r.status, 200);
  const sc = r.headers.get('set-cookie');
  assert.match(sc, /HttpOnly/); assert.match(sc, /Secure/); assert.match(sc, /SameSite=Lax/);
  cookie = sc.split(';')[0];
});

test('upload de imagem guarda o original e o SHA-256 certo', async () => {
  const fd = new FormData();
  fd.append('fotos', new Blob([PNG], { type: 'image/png' }), 'calcada.png');
  const r = await post('/api/fotos', fd, { Cookie: cookie });
  assert.strictEqual(r.status, 200);
  const [foto] = await r.json();
  const esperado = crypto.createHash('sha256').update(PNG).digest('hex');
  assert.strictEqual(foto.sha256, esperado);
  const baixado = Buffer.from(await (await fetch(`${base}/api/arquivos/${foto.id}`, { headers: { Cookie: cookie } })).arrayBuffer());
  assert.strictEqual(crypto.createHash('sha256').update(baixado).digest('hex'), esperado);
});

test('arquivo que não é imagem é recusado', async () => {
  const fd = new FormData();
  fd.append('fotos', new Blob(['<script>alert(1)</script>'], { type: 'image/png' }), 'falsa.png');
  assert.strictEqual((await post('/api/fotos', fd, { Cookie: cookie })).status, 415);
});

test('JSON inválido da IA é recusado', () => {
  const ids = new Set([1, 2]);
  const ok = { resumo: 'Resumo.', ocorrencias: [{ data: '2026-12-01', hora: '[não informado]', titulo: 'Queda', relato: 'O relator informa que...', anexos: [1] }] };
  assert.doesNotThrow(() => validateReport(ok, ids));
  assert.throws(() => validateReport({ ocorrencias: [] }, ids));
  assert.throws(() => validateReport({ ...ok, ocorrencias: [{ ...ok.ocorrencias[0], data: 'ontem' }] }, ids));
  assert.throws(() => validateReport({ ...ok, ocorrencias: [{ ...ok.ocorrencias[0], anexos: [99] }] }, ids));
});

test('banco recusa apagar ou alterar prova', async () => {
  // o PGlite-socket derruba a conexão depois de um erro de SQL; um Postgres real não. Repete uma vez.
  const qq = (sql) => q(sql).catch((e) => (e.code === 'ECONNRESET' ? q(sql) : Promise.reject(e)));
  await assert.rejects(qq('DELETE FROM files'), /proibido apagar/);
  await assert.rejects(qq('TRUNCATE files'), /proibido apagar/);
  await assert.rejects(qq("UPDATE files SET sha256 = 'x'"), /proibido alterar/);
  await qq('SELECT 1'); // deixa uma conexão boa para o próximo teste
});

test('meus dados: guarda, devolve e recusa formato errado', async () => {
  const h = { Cookie: cookie, 'Content-Type': 'application/json' };
  const dados = { relator_nome: ' Fulano de Tal ', relator_endereco: 'Rua A, 1', local_ocorrencia: 'Calçada da Rua B, 2' };
  const r = await post('/api/dados', JSON.stringify(dados), h);
  assert.strictEqual(r.status, 200);
  assert.strictEqual((await r.json()).relator_nome, 'Fulano de Tal');
  const lido = await (await fetch(`${base}/api/dados`, { headers: { Cookie: cookie } })).json();
  assert.strictEqual(lido.local_ocorrencia, 'Calçada da Rua B, 2');
  assert.strictEqual((await post('/api/dados', JSON.stringify({ relator_nome: 1 }), h)).status, 400);
});

test('mesma foto enviada de novo não duplica', async () => {
  const fd = new FormData();
  fd.append('fotos', new Blob([PNG], { type: 'image/png' }), 'de-novo.png');
  const [foto] = await (await post('/api/fotos', fd, { Cookie: cookie })).json();
  assert.strictEqual(foto.duplicada, true);
  const r = await (await fetch(`${base}/api/resumo`, { headers: { Cookie: cookie } })).json();
  assert.deepStrictEqual(r, { fotos: 1, audios: 0 });
});
