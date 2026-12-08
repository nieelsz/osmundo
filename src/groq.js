const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./db');

const BASE = 'https://api.groq.com/openai/v1';
const NI = '[não informado]';
const key = () => {
  if (!process.env.GROQ_API_KEY) throw new Error('GROQ_API_KEY não configurada');
  return process.env.GROQ_API_KEY;
};

async function transcribe(file) {
  const form = new FormData();
  const ext = path.extname(file.stored_name);
  form.append('file', new Blob([fs.readFileSync(path.join(DATA_DIR, 'files', file.stored_name))], { type: file.mime }), `audio${ext}`);
  form.append('model', 'whisper-large-v3-turbo');
  form.append('language', 'pt');
  form.append('response_format', 'json');
  const r = await fetch(`${BASE}/audio/transcriptions`, {
    method: 'POST', headers: { Authorization: `Bearer ${key()}` }, body: form, signal: AbortSignal.timeout(120000),
  });
  if (!r.ok) throw new Error(`Groq transcrição ${r.status}: ${(await r.text()).slice(0, 300)}`);
  return (await r.json()).text.trim();
}

const SYSTEM = `Você organiza relatos para um relatório formal sobre quedas de pessoas numa calçada. O material será levado à prefeitura, à Defensoria Pública ou à delegacia.

Regras obrigatórias:
1. Reescreva cada relato em português formal, claro e neutro, na terceira pessoa ("O relator informa que...").
2. NÃO INVENTE NENHUM FATO. Não crie datas, horários, nomes, idades, ferimentos, testemunhas, causas ou consequências que não estejam escritos nos relatos. Não classifique gravidade (ex.: "leve", "grave") nem generalize (ex.: plural quando houve um caso só): use as palavras do relato. Se uma informação faltar, escreva exatamente "${NI}".
3. Datas: use a data dita no relato. Se o relato disser "hoje", "ontem" ou "anteontem", calcule a partir de "recebido_em" daquele relato. Sem nenhuma referência, use "${NI}". Formato AAAA-MM-DD.
4. Horário: só se o relato disser. Formato HH:MM, senão "${NI}".
5. Agrupe os relatos que tratam do mesmo episódio (mesma data) numa única ocorrência, em ordem cronológica.
6. Fotos: ligue uma foto a uma ocorrência só se ela estiver em "fotos_relacionadas" de um relato daquela ocorrência, ou se a "data_exif" (ou, sem EXIF, "recebida_em") for do mesmo dia da ocorrência. Fotos que não se encaixam em nenhum relato viram uma ocorrência própria com título "Registro fotográfico", data da foto e relato "Registro fotográfico sem relato em áudio."
7. Não faça acusações, não atribua culpa a ninguém e não tire conclusões jurídicas. Apenas descreva o que foi relatado.
8. "anexos" de cada ocorrência deve conter SEMPRE o id de cada relato (áudio) usado nela e o id de cada foto ligada a ela. Use somente ids que existem na entrada.
9. Dentro dos textos (resumo e relato), escreva datas no formato DD/MM/AAAA (ex.: 08/12/2026); o formato AAAA-MM-DD é só para o campo "data".

Responda APENAS com um JSON neste formato exato:
{"resumo": "um parágrafo curto e neutro sobre o conjunto das ocorrências",
 "ocorrencias": [{"data": "AAAA-MM-DD ou ${NI}", "hora": "HH:MM ou ${NI}", "titulo": "título curto", "relato": "texto reescrito", "anexos": [ids numéricos]}]}`;

function validateReport(o, validIds) {
  const str = (s) => typeof s === 'string' && s.trim() !== '';
  if (!o || typeof o !== 'object' || Array.isArray(o)) throw new Error('resposta não é um objeto');
  if (!str(o.resumo)) throw new Error('falta o resumo');
  if (!Array.isArray(o.ocorrencias) || o.ocorrencias.length === 0) throw new Error('falta a lista de ocorrências');
  for (const x of o.ocorrencias) {
    if (!x || typeof x !== 'object') throw new Error('ocorrência inválida');
    for (const k of ['data', 'hora', 'titulo', 'relato']) if (!str(x[k])) throw new Error(`ocorrência sem ${k}`);
    if (x.data !== NI && !/^\d{4}-\d{2}-\d{2}$/.test(x.data)) throw new Error(`data inválida: ${x.data}`);
    if (x.hora !== NI && !/^\d{2}:\d{2}$/.test(x.hora)) throw new Error(`hora inválida: ${x.hora}`);
    if (!Array.isArray(x.anexos) || x.anexos.some((id) => !validIds.has(id))) throw new Error('anexos inválidos');
  }
  return o;
}

async function writeReport(fotos, audios) {
  const input = {
    relatos: audios.map((a) => ({
      id: a.id, recebido_em: a.received_at, texto: a.transcript ?? NI,
      fotos_relacionadas: a.related_ids ? a.related_ids.split(',').map(Number) : [],
    })),
    fotos: fotos.map((f) => ({ id: f.id, recebida_em: f.received_at, data_exif: f.exif_date })),
  };
  const validIds = new Set([...fotos, ...audios].map((f) => f.id));
  let lastErr;
  for (let tentativa = 0; tentativa < 2; tentativa++) {
    const r = await fetch(`${BASE}/chat/completions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: process.env.GROQ_TEXT_MODEL || 'openai/gpt-oss-120b',
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: JSON.stringify(input) }],
      }),
      signal: AbortSignal.timeout(120000),
    });
    if (!r.ok) throw new Error(`Groq texto ${r.status}: ${(await r.text()).slice(0, 300)}`);
    try {
      return validateReport(JSON.parse((await r.json()).choices[0].message.content), validIds);
    } catch (e) { lastErr = e; }
  }
  throw new Error(`A IA devolveu um JSON inválido: ${lastErr.message}`);
}

module.exports = { transcribe, writeReport, validateReport, NI };
