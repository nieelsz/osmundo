const http = require('http');
const { initDb } = require('./src/db');
const { app, transcribePending } = require('./src/app');

// Não derruba o container se algo faltar: responde 503 com o motivo e tenta de novo a cada 10 s.
// Assim o problema aparece no navegador, sem precisar abrir os logs.
let ready = false;
let motivo = 'iniciando…';

async function preparar() {
  const falta = ['APP_PASSWORD', 'SESSION_SECRET', 'DATABASE_URL'].filter((k) => !process.env[k]);
  if (falta.length) {
    motivo = `Falta preencher a variável ${falta.join(', ')} na Coolify (e fazer Redeploy).`;
    return console.error(motivo); // variável só muda com novo deploy; não adianta tentar de novo
  }
  try {
    await initDb();
    ready = true;
    console.log('banco pronto');
    setInterval(() => transcribePending().catch((e) => console.error(e)), 10 * 60 * 1000);
  } catch (e) {
    motivo = `Não consegui preparar o banco: ${e.code || ''} ${e.message}`;
    console.error(motivo);
    setTimeout(preparar, 10000);
  }
}

const port = Number(process.env.PORT) || 3000;
http.createServer((req, res) => {
  if (ready) return app(req, res);
  res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(`Cofre de Provas ainda não está pronto.\n\n${motivo}\n`);
}).listen(port, () => console.log(`Cofre de Provas na porta ${port}`));
preparar();
