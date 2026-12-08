# Cofre de Provas

App simples (celular) para guardar fotos e áudios sobre quedas numa calçada e gerar um PDF organizado.
Node + Express, PostgreSQL, HTML/CSS/JS puro. Os dados ficam no Postgres; fotos, áudios e PDFs ficam em disco, em `/data`.

## Rodar localmente

```bash
npm install
cp .env.example .env        # preencha
# no Windows, aponte para o Edge/Chrome:  CHROMIUM_PATH="C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe"
DATA_DIR=./data node --env-file=.env server.js
npm test   # sobe um Postgres embutido (PGlite) só para o teste; ou TEST_DATABASE_URL=postgres://... npm test
```
Para rodar o app localmente você precisa de um Postgres, por exemplo:
`docker run -d --name cofre-pg -e POSTGRES_USER=cofre -e POSTGRES_PASSWORD=dev -e POSTGRES_DB=cofre -p 5432:5432 postgres:17`
e `DATABASE_URL=postgres://cofre:dev@localhost:5432/cofre`. As tabelas são criadas sozinhas ao subir.
Abra http://localhost:3000 (o cookie `secure` funciona em `localhost`).

## Subir no Coolify

1. **New Resource → Docker Compose** (ou Dockerfile) apontando para este repositório.
2. **Variáveis de ambiente** (aba Environment Variables):
   | Variável | O que é |
   |---|---|
   | `APP_PASSWORD` | senha que o tio vai digitar uma vez |
   | `DATABASE_URL` | URL **interna** do Postgres da Coolify: `postgres://USUARIO:SENHA@<nome-do-container>:5432/BANCO` |
   | `SESSION_SECRET` | texto aleatório longo (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`). Trocar desloga todo mundo |
   | `GROQ_API_KEY` | chave em console.groq.com |
   | `GROQ_TEXT_MODEL` | opcional; padrão `openai/gpt-oss-120b` |
3. **Rede**: se o app usar o build pack Docker Compose, ative **Connect To Predefined Network**, senão ele não enxerga o Postgres.
4. **Volume**: o compose já cria o volume `cofre-data` montado em `/data`. Se usar só o Dockerfile, adicione em *Storages* um volume persistente com destino `/data`. **Sem volume, tudo some no próximo deploy.**
5. **Domínio**: em *Domains*, ponha `https://provas.seudominio.com.br` com porta `3000` (no compose: `https://provas.seudominio.com.br:3000`). Crie o registro DNS A apontando para a VPS. O Coolify emite o HTTPS; **o app exige HTTPS** (cookie `secure`).
6. Deploy. Abra no celular do tio, entre com a senha e use "Adicionar à tela inicial".

## Como funciona

- Nome, endereço do relator e local da calçada são preenchidos no próprio app, em **Meus dados** (o app pede antes do primeiro PDF).
- Cada arquivo é gravado exatamente como chegou, com SHA-256, data/hora de recebimento (America/Fortaleza) e data EXIF da foto. Tipo conferido pelos bytes do arquivo (só imagem e áudio, até 25 MB).
- Não há botão de excluir; o banco também recusa `DELETE`, `TRUNCATE` e mudança de hash (triggers). "Gravar de novo" **não apaga** o áudio anterior: ele fica marcado como regravado e aparece no PDF só nos anexos e nas transcrições.
- Foto repetida (mesmo hash) não é guardada duas vezes.
- Áudios sem transcrição são tentados de novo a cada 10 min e antes de gerar o PDF.
- O texto do relatório vem da Groq em JSON e é validado (datas, horas, ids de anexos) antes do PDF. Cada PDF fica em `/data/reports`, junto com o JSON usado.
- **Privacidade:** áudios e transcrições são enviados à Groq para transcrição e redação.

## Backup

- **Banco:** na Coolify, abra o Postgres, aba **Backups**, e crie um backup agendado (diário). Confira se o banco do Cofre está em *Databases To Backup*.
- **Arquivos (opcional):** `scripts/backup.sh` copia o `/data` para o Google Drive com `rclone copy` (nunca apaga nada no Drive).
Na VPS: instale `rclone`, rode `rclone config` (remoto `gdrive`), descubra o caminho do volume com
`docker volume inspect <nome-do-volume>` e agende:

```
0 3 * * * /opt/cofre/backup.sh /var/lib/docker/volumes/<volume>/_data gdrive:cofre-de-provas >> /var/log/cofre-backup.log 2>&1
```
