const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.DATA_DIR || '/data';
for (const d of ['files', 'reports']) fs.mkdirSync(path.join(DATA_DIR, d), { recursive: true });

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const q = (sql, params) => pool.query(sql, params);

async function initDb() {
  await q(`
CREATE TABLE IF NOT EXISTS files (
  id SERIAL PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('foto','audio')),
  original_name TEXT,
  stored_name TEXT NOT NULL UNIQUE,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  received_at TEXT NOT NULL,
  exif_date TEXT,
  related_ids TEXT,
  transcript TEXT,
  transcript_error TEXT,
  replaced_by INTEGER REFERENCES files(id),
  UNIQUE (sha256, kind)
);
CREATE TABLE IF NOT EXISTS config (
  chave TEXT PRIMARY KEY,
  valor TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS reports (
  id SERIAL PRIMARY KEY,
  created_at TEXT NOT NULL,
  filename TEXT NOT NULL UNIQUE,
  sha256 TEXT NOT NULL
);
-- prova não se apaga nem se altera: o próprio banco recusa
CREATE OR REPLACE FUNCTION cofre_proibido() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN RAISE EXCEPTION 'proibido %', TG_ARGV[0]; END $$;
CREATE OR REPLACE TRIGGER files_no_delete BEFORE DELETE ON files
  FOR EACH ROW EXECUTE FUNCTION cofre_proibido('apagar provas');
CREATE OR REPLACE TRIGGER files_no_truncate BEFORE TRUNCATE ON files
  FOR EACH STATEMENT EXECUTE FUNCTION cofre_proibido('apagar provas');
CREATE OR REPLACE TRIGGER files_no_change BEFORE UPDATE OF kind, stored_name, mime, size, sha256, received_at ON files
  FOR EACH ROW EXECUTE FUNCTION cofre_proibido('alterar provas');
CREATE OR REPLACE TRIGGER reports_no_delete BEFORE DELETE ON reports
  FOR EACH ROW EXECUTE FUNCTION cofre_proibido('apagar relatórios');
`);
}

module.exports = { q, pool, initDb, DATA_DIR };
