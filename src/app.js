const express = require('express');
const helmet = require('helmet');
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { q, DATA_DIR } = require('./db');
const { sniff, saveUpload, nowFortaleza, httpError } = require('./files');
const groq = require('./groq');
const { buildReportPdf } = require('./pdf');

const ONE_YEAR = 365 * 24 * 3600 * 1000;
const PUBLIC = path.join(__dirname, '..', 'public');
const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');
const idParam = (req) => (/^\d{1,9}$/.test(req.params.id) ? Number(req.params.id) : 0);

const app = express();
app.set('trust proxy', 1); // atrás do proxy do Coolify (Traefik/Caddy)
app.use(helmet({ contentSecurityPolicy: { directives: { imgSrc: ["'self'", 'data:', 'blob:'], mediaSrc: ["'self'", 'blob:'] } } }));
app.use(express.json({ limit: '10kb' }));

// CSRF: além do sameSite=lax, todo POST precisa vir da própria origem.
app.use((req, res, next) => {
  if (req.method === 'GET' || req.method === 'HEAD') return next();
  try { if (new URL(req.get('origin')).host === req.get('host')) return next(); } catch {}
  res.status(403).json({ erro: 'Origem não permitida.' });
});

// Sessão sem estado: "validade.assinatura HMAC".
const sign = (v) => crypto.createHmac('sha256', process.env.SESSION_SECRET).update(v).digest('hex');
function hasSession(req) {
  const tok = /(?:^|;\s*)sessao=([^;]+)/.exec(req.headers.cookie || '')?.[1];
  const [exp, mac] = (tok || '').split('.');
  if (!mac || !(Number(exp) > Date.now())) return false;
  const a = Buffer.from(mac), b = Buffer.from(sign(exp));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const failures = new Map(); // ip -> horários das tentativas erradas
app.post('/api/entrar', (req, res) => {
  const now = Date.now();
  const recent = (failures.get(req.ip) || []).filter((t) => now - t < 15 * 60e3);
  if (recent.length >= 5) return res.status(429).json({ erro: 'Muitas tentativas erradas. Espere 15 minutos e tente de novo.' });
  const h = (s) => crypto.createHash('sha256').update(String(s ?? '')).digest();
  if (!crypto.timingSafeEqual(h(req.body?.senha), h(process.env.APP_PASSWORD))) {
    failures.set(req.ip, [...recent, now]);
    return res.status(401).json({ erro: 'Senha errada. Tente de novo.' });
  }
  failures.delete(req.ip);
  const exp = String(now + ONE_YEAR);
  // secure sempre que o acesso for HTTPS; em http (ex.: domínio sslip de teste) o login ainda funciona
  res.cookie('sessao', `${exp}.${sign(exp)}`, { httpOnly: true, secure: req.secure, sameSite: 'lax', maxAge: ONE_YEAR });
  res.json({ ok: true });
});

app.get('/', (req, res) => (hasSession(req) ? res.sendFile(path.join(PUBLIC, 'index.html')) : res.redirect('/entrar')));
app.get('/entrar', (req, res) => res.sendFile(path.join(PUBLIC, 'entrar.html')));
app.use(express.static(PUBLIC, { index: false }));

app.use('/api', (req, res, next) => (hasSession(req) ? next() : res.status(401).json({ erro: 'Entre com a senha.' })));

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 20 } });

app.get('/api/resumo', async (req, res) => {
  const { rows: [c] } = await q(`SELECT
    count(*) FILTER (WHERE kind = 'foto')::int AS fotos,
    count(*) FILTER (WHERE kind = 'audio' AND replaced_by IS NULL)::int AS audios FROM files`);
  res.json(c);
});

app.post('/api/fotos', upload.array('fotos', 20), async (req, res) => {
  if (!req.files?.length) throw httpError(400, 'Nenhuma foto chegou. Tente de novo.');
  // confere todas antes de guardar qualquer uma
  if (req.files.some((f) => sniff(f.buffer)?.kind !== 'foto')) throw httpError(415, 'Um dos arquivos não é uma foto.');
  const out = [];
  for (const f of req.files) out.push(await saveUpload(f, 'foto'));
  res.json(out.map((r) => ({ id: r.id, sha256: r.sha256, duplicada: r.duplicada })));
});

// Dados do relator: o tio preenche na tela "Meus dados"; vão para o PDF.
const CAMPOS = ['relator_nome', 'relator_endereco', 'local_ocorrencia'];
async function getDados() {
  const { rows } = await q('SELECT chave, valor FROM config WHERE chave = ANY($1)', [CAMPOS]);
  return Object.fromEntries(CAMPOS.map((c) => [c, rows.find((r) => r.chave === c)?.valor ?? '']));
}
app.get('/api/dados', async (req, res) => res.json(await getDados()));
app.post('/api/dados', async (req, res) => {
  const body = req.body || {};
  if (CAMPOS.some((c) => typeof body[c] !== 'string' || body[c].length > 300)) throw httpError(400, 'Dados inválidos.');
  for (const c of CAMPOS) {
    await q('INSERT INTO config (chave, valor) VALUES ($1, $2) ON CONFLICT (chave) DO UPDATE SET valor = EXCLUDED.valor', [c, body[c].trim()]);
  }
  res.json(await getDados());
});

async function transcribeRow(row) {
  try {
    const text = await groq.transcribe(row);
    await q('UPDATE files SET transcript = $1, transcript_error = NULL WHERE id = $2', [text, row.id]);
    return text;
  } catch (e) {
    console.error(`transcrição do arquivo ${row.id} falhou:`, e.message);
    await q('UPDATE files SET transcript_error = $1 WHERE id = $2', [e.message, row.id]);
    return null;
  }
}

app.post('/api/audios', upload.single('audio'), async (req, res) => {
  if (!req.file) throw httpError(400, 'Nenhum áudio chegou. Tente de novo.');
  const fotos = String(req.body.fotos || '').split(',').map(Number).filter((n) => Number.isInteger(n) && n > 0);
  const row = await saveUpload(req.file, 'audio', { related_ids: fotos.join(',') });
  const substitui = /^\d{1,9}$/.test(req.body.substitui) ? Number(req.body.substitui) : 0;
  if (substitui && substitui !== row.id) {
    await q("UPDATE files SET replaced_by = $1 WHERE id = $2 AND kind = 'audio' AND replaced_by IS NULL", [row.id, substitui]);
  }
  res.json({ id: row.id, transcricao: row.transcript ?? (await transcribeRow(row)) });
});

app.get('/api/arquivos/:id', async (req, res) => {
  const { rows: [f] } = await q('SELECT stored_name, mime FROM files WHERE id = $1', [idParam(req)]);
  if (!f) return res.status(404).json({ erro: 'Arquivo não encontrado.' });
  res.type(f.mime).sendFile(path.join(DATA_DIR, 'files', f.stored_name));
});

app.post('/api/relatorios', async (req, res) => {
  const fotos = (await q("SELECT * FROM files WHERE kind = 'foto' ORDER BY id")).rows;
  const audios = (await q("SELECT * FROM files WHERE kind = 'audio' ORDER BY id")).rows;
  if (!fotos.length && !audios.length) throw httpError(400, 'Ainda não tem nada guardado.');
  for (const a of audios) if (a.transcript == null) a.transcript = await transcribeRow(a);

  let report;
  try {
    report = await groq.writeReport(fotos, audios.filter((a) => !a.replaced_by));
  } catch (e) {
    console.error('redação do relatório falhou:', e.message);
    throw httpError(502, 'Não consegui montar o relatório agora. Tente de novo daqui a pouco.');
  }
  const generatedAt = nowFortaleza();
  const pdf = await buildReportPdf({ report, fotos, audios, generatedAt, dados: await getDados() });
  const filename = `relatorio-${generatedAt.slice(0, 19).replace(/[T:]/g, '-')}.pdf`;
  fs.writeFileSync(path.join(DATA_DIR, 'reports', filename), pdf, { flag: 'wx' });
  fs.writeFileSync(path.join(DATA_DIR, 'reports', filename.replace('.pdf', '.json')), JSON.stringify(report, null, 2), { flag: 'wx' });
  const { rows: [r] } = await q('INSERT INTO reports (created_at, filename, sha256) VALUES ($1, $2, $3) RETURNING id', [generatedAt, filename, sha256(pdf)]);
  res.json({ id: r.id, nome: filename });
});

app.get('/api/relatorios/:id', async (req, res) => {
  const { rows: [r] } = await q('SELECT filename FROM reports WHERE id = $1', [idParam(req)]);
  if (!r) return res.status(404).json({ erro: 'Relatório não encontrado.' });
  res.download(path.join(DATA_DIR, 'reports', r.filename), r.filename);
});

app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    const big = err.code === 'LIMIT_FILE_SIZE';
    return res.status(big ? 413 : 400).json({ erro: big ? 'Arquivo grande demais (máximo 25 MB).' : 'Envio inválido. Tente de novo.' });
  }
  if (err.status) return res.status(err.status).json({ erro: err.message });
  console.error(err);
  res.status(500).json({ erro: 'Deu um problema aqui. Tente de novo daqui a pouco.' });
});

// Tenta de novo os áudios que ficaram sem transcrição.
async function transcribePending() {
  for (const row of (await q("SELECT * FROM files WHERE kind = 'audio' AND transcript IS NULL")).rows) await transcribeRow(row);
}

module.exports = { app, transcribePending };
