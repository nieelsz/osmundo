const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer-core');
const { DATA_DIR } = require('./db');
const { NI } = require('./groq');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const pad = (n) => String(n).padStart(2, '0');
const br = (d) => (/^\d{4}-\d{2}-\d{2}/.test(d || '') ? d.slice(0, 10).split('-').reverse().join('/') : d || NI);
const brDateTime = (iso) => `${br(iso)} ${iso.slice(11, 16)}`;

// Template fixo do relatório. Só os dados variam.
function reportHtml({ report, fotos, audios, generatedAt, dados }) {
  const fotoN = new Map(fotos.map((f, i) => [f.id, pad(i + 1)]));
  const audioN = new Map(audios.map((a, i) => [a.id, pad(i + 1)]));
  const datas = report.ocorrencias.map((o) => o.data).filter((d) => d !== NI).sort();
  const recebidos = [...fotos, ...audios].map((f) => f.received_at).sort();
  const periodo = datas.length
    ? `${br(datas[0])} a ${br(datas.at(-1))}`
    : `${br(recebidos[0])} a ${br(recebidos.at(-1))} (datas de recebimento dos arquivos)`;

  const fontes = (ids) => {
    const a = ids.filter((id) => audioN.has(id)).map((id) => audioN.get(id));
    const f = ids.filter((id) => fotoN.has(id)).map((id) => fotoN.get(id));
    const parts = [];
    if (a.length) parts.push(`${a.length > 1 ? 'áudios' : 'áudio'} ${a.join(', ')}`);
    if (f.length) parts.push(`${f.length > 1 ? 'fotos' : 'foto'} ${f.join(', ')}`);
    return parts.join('; ') || NI;
  };

  const ocorrencias = report.ocorrencias.map((o, i) => `
    <div class="card">
      <h3>${i + 1}. ${esc(o.titulo)}</h3>
      <p class="meta">Data: <b>${esc(br(o.data))}</b> · Hora: <b>${esc(o.hora)}</b></p>
      <p>${esc(o.relato)}</p>
      <div class="fotos">${o.anexos.filter((id) => fotoN.has(id)).map((id) =>
        `<figure><img data-resize src="/f/${id}" alt=""><figcaption>Foto ${fotoN.get(id)}</figcaption></figure>`).join('')}</div>
      <p class="fontes">Fontes: ${esc(fontes(o.anexos))}</p>
    </div>`).join('');

  const linhaAnexo = (label, f) => `<tr><td>${label}</td><td>${esc(f.original_name || '')}<br><small>${esc(f.stored_name)}</small></td>
    <td>${esc(brDateTime(f.received_at))}${f.exif_date ? `<br><small>foto tirada em ${esc(brDateTime(f.exif_date.replace(' ', 'T')))}</small>` : ''}</td>
    <td class="hash">${f.sha256}</td></tr>`;

  const transcricoes = audios.map((a) => `
    <div class="transc">
      <h4>Áudio ${audioN.get(a.id)} · recebido em ${esc(brDateTime(a.received_at))}${a.replaced_by ? ` · regravado (substituído pelo áudio ${audioN.get(a.replaced_by) ?? '?'})` : ''}</h4>
      <p>${a.transcript ? esc(a.transcript) : '<i>(transcrição indisponível; ouvir o arquivo original)</i>'}</p>
    </div>`).join('') || '<p>Nenhum áudio.</p>';

  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><style>
    body { font-family: 'DejaVu Sans', Arial, sans-serif; font-size: 11pt; color: #111; line-height: 1.45; }
    h1 { font-size: 18pt; margin: 0 0 4pt; } h2 { font-size: 13pt; border-bottom: 1px solid #999; padding-bottom: 2pt; margin-top: 18pt; }
    h3 { font-size: 12pt; margin: 0 0 4pt; } h4 { font-size: 10.5pt; margin: 8pt 0 2pt; }
    .card { border: 1px solid #bbb; border-radius: 4pt; padding: 8pt 10pt; margin: 8pt 0; }
    .meta, .fontes { color: #333; font-size: 10pt; } .fontes { font-style: italic; margin-bottom: 0; }
    .fotos { display: flex; flex-wrap: wrap; gap: 6pt; }
    figure { margin: 0; break-inside: avoid; } figure img { max-width: 82mm; max-height: 70mm; display: block; }
    figcaption { font-size: 9pt; color: #444; }
    table { width: 100%; border-collapse: collapse; font-size: 9pt; } td, th { border: 1px solid #bbb; padding: 3pt; vertical-align: top; text-align: left; }
    tr { break-inside: avoid; } .hash { font-family: 'DejaVu Sans Mono', monospace; font-size: 7.5pt; word-break: break-all; width: 34%; }
    .transc { break-inside: avoid; } .nota { font-size: 9pt; color: #444; }
    .assinatura { margin-top: 40pt; break-inside: avoid; } .linha { border-top: 1px solid #000; width: 80mm; margin-top: 40pt; padding-top: 2pt; }
  </style></head><body>
    <h1>Relatório de ocorrências</h1>
    <p>Local: ${esc(dados.local_ocorrencia || NI)} · Gerado em ${esc(brDateTime(generatedAt))}</p>

    <h2>1. Dados</h2>
    <p><b>Relator:</b> ${esc(dados.relator_nome || NI)}<br><b>Endereço do relator:</b> ${esc(dados.relator_endereco || NI)}<br>
    <b>Local das ocorrências:</b> ${esc(dados.local_ocorrencia || NI)}<br><b>Período:</b> ${esc(periodo)}<br>
    <b>Arquivos:</b> ${fotos.length} foto(s) e ${audios.length} áudio(s)</p>

    <h2>2. Resumo</h2>
    <p>${esc(report.resumo)}</p>
    <p class="nota">Os relatos abaixo foram reescritos em linguagem formal com auxílio de ferramenta automática, a partir das transcrições integrais da seção 5, que devem prevalecer em caso de divergência.</p>

    <h2>3. Linha do tempo</h2>
    ${ocorrencias}

    <h2>4. Lista de anexos</h2>
    <p class="nota">Os arquivos originais estão guardados sem nenhuma alteração. O código SHA-256 permite conferir que cada arquivo é exatamente o que foi recebido.</p>
    <table><thead><tr><th>Nº</th><th>Arquivo</th><th>Recebido em</th><th>SHA-256</th></tr></thead>
      ${fotos.map((f) => linhaAnexo(`Foto ${fotoN.get(f.id)}`, f)).join('')}
      ${audios.map((a) => linhaAnexo(`Áudio ${audioN.get(a.id)}`, a)).join('')}
    </table>

    <h2>5. Transcrição integral dos áudios</h2>
    <p class="nota">Transcrição automática, sem edição, para conferência com os áudios originais.</p>
    ${transcricoes}

    <h2>6. Declaração</h2>
    <p>Declaro que as fotos e os áudios listados neste relatório foram produzidos ou fornecidos por mim e que os relatos correspondem ao que presenciei ou tomei conhecimento.</p>
    <div class="assinatura">
      <p>Local e data: ______________________________________</p>
      <div class="linha">${esc(dados.relator_nome || 'Relator')}</div>
    </div>
  </body></html>`;
}

async function buildReportPdf({ report, fotos, audios, generatedAt, dados }) {
  const html = reportHtml({ report, fotos, audios, generatedAt, dados });
  const byId = new Map(fotos.map((f) => [f.id, f]));
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROMIUM_PATH || '/usr/bin/chromium',
    args: ['--no-sandbox', '--disable-dev-shm-usage'],
  });
  try {
    const page = await browser.newPage();
    // Página e fotos servidas por uma origem falsa: assim o canvas pode reduzir as fotos sem "contaminar".
    await page.setRequestInterception(true);
    page.on('request', (r) => {
      const u = new URL(r.url());
      if (u.host !== 'relatorio.local') return r.abort();
      if (u.pathname === '/') return r.respond({ contentType: 'text/html; charset=utf-8', body: html });
      const f = byId.get(Number(u.pathname.replace('/f/', '')));
      if (!f) return r.respond({ status: 404, body: '' });
      r.respond({ contentType: f.mime, body: fs.readFileSync(path.join(DATA_DIR, 'files', f.stored_name)) });
    });
    await page.goto('http://relatorio.local/', { waitUntil: 'load' });
    await page.evaluate(async () => {
      for (const img of document.querySelectorAll('img[data-resize]')) {
        await img.decode().catch(() => {});
        if (!img.naturalWidth) {
          img.replaceWith(Object.assign(document.createElement('p'), { textContent: '(formato de foto que não pode ser exibido aqui; ver arquivo original)' }));
          continue;
        }
        const s = Math.min(1, 1200 / Math.max(img.naturalWidth, img.naturalHeight));
        const c = Object.assign(document.createElement('canvas'), { width: Math.round(img.naturalWidth * s), height: Math.round(img.naturalHeight * s) });
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        img.src = c.toDataURL('image/jpeg', 0.8);
        await img.decode().catch(() => {});
      }
    });
    const local = esc(dados.local_ocorrencia || '');
    return Buffer.from(await page.pdf({
      format: 'A4', printBackground: true, displayHeaderFooter: true,
      headerTemplate: `<div style="font-size:8px;width:100%;margin:0 15mm;display:flex;justify-content:space-between;color:#444;font-family:sans-serif">
        <span>Relatório de ocorrências · ${local}</span>
        <span>Gerado em ${esc(brDateTime(generatedAt))} · página <span class="pageNumber"></span> de <span class="totalPages"></span></span></div>`,
      footerTemplate: '<span></span>',
      margin: { top: '20mm', bottom: '15mm', left: '15mm', right: '15mm' },
    }));
  } finally {
    await browser.close();
  }
}

module.exports = { buildReportPdf, reportHtml };
