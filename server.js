for (const k of ['APP_PASSWORD', 'SESSION_SECRET', 'DATABASE_URL']) {
  if (!process.env[k]) { console.error(`Falta a variável ${k} no .env`); process.exit(1); }
}
const { initDb } = require('./src/db');
const { app, transcribePending } = require('./src/app');

initDb().then(() => {
  const port = Number(process.env.PORT) || 3000;
  app.listen(port, () => console.log(`Cofre de Provas na porta ${port}`));
  setInterval(() => transcribePending().catch((e) => console.error(e)), 10 * 60 * 1000);
}).catch((e) => { console.error('Não consegui preparar o banco:', e.message); process.exit(1); });
