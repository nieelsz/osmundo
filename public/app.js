const $ = (s) => document.querySelector(s);
let relacionadas = '';   // ids das fotos que o recado de áudio comenta
let substitui = '';      // id do áudio que está sendo regravado
let ultimoAudio = '';

function show(id) {
  document.querySelectorAll('section').forEach((s) => { s.hidden = s.id !== id; });
  document.querySelectorAll('.erro').forEach((e) => { e.hidden = true; });
  window.scrollTo(0, 0);
  if (id === 'inicio') atualizarContador();
  else if (history.state !== 'tela') history.pushState('tela', '');
}
// botão "voltar" do celular volta pro início em vez de sair do app
window.onpopstate = () => { pararGravacao(true); show('inicio'); };
document.querySelectorAll('.voltar').forEach((b) => { b.onclick = () => { pararGravacao(true); show('inicio'); }; });

function erro(msg) {
  const e = $('section:not([hidden]) .erro');
  e.textContent = msg;
  e.hidden = false;
}
function ocupado(msg) { $('#espera-msg').textContent = msg; $('#espera').hidden = false; }
function livre() { $('#espera').hidden = true; }

async function api(url, opts) {
  let r;
  try { r = await fetch(url, opts); } catch { throw new Error('Sem internet agora. Tente de novo.'); }
  if (r.status === 401) { location.href = '/entrar'; throw new Error('Entre de novo.'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.erro || 'Não deu certo. Tente de novo.');
  return j;
}

async function atualizarContador() {
  try {
    const { fotos, audios } = await api('/api/resumo');
    $('#contador').textContent = `Guardado até agora: ${fotos} ${fotos === 1 ? 'foto' : 'fotos'} · ${audios} ${audios === 1 ? 'áudio' : 'áudios'}`;
  } catch { /* contador é só informativo */ }
}

// ---------- Fotos ----------
$('#input-foto').onchange = async (e) => {
  const files = [...e.target.files];
  e.target.value = '';
  if (!files.length) return;
  const fd = new FormData();
  files.forEach((f) => fd.append('fotos', f));
  ocupado(files.length > 1 ? 'Guardando as fotos…' : 'Guardando a foto…');
  try {
    const r = await api('/api/fotos', { method: 'POST', body: fd });
    relacionadas = r.map((x) => x.id).join(',');
    $('#miniaturas').replaceChildren(...r.map((x) => Object.assign(document.createElement('img'), { src: `/api/arquivos/${x.id}`, alt: 'Foto guardada' })));
    $('#foto-msg').textContent = r.every((x) => x.duplicada)
      ? (r.length > 1 ? '✅ Essas fotos já estavam guardadas.' : '✅ Essa foto já estava guardada.')
      : '✅ Guardado!';
    show('foto-ok');
  } catch (err) { erro(err.message); } finally { livre(); }
};
$('#falar-foto').onclick = () => { substitui = ''; show('audio'); };

// ---------- Áudio ----------
let rec, stream, timer, comeco, descartar = false;

$('#ir-audio').onclick = () => { relacionadas = ''; substitui = ''; show('audio'); };

function visual(gravando) {
  $('#gravar').classList.toggle('gravando', gravando);
  $('#gravar').textContent = gravando ? '⏹' : '🎤';
  $('#gravar').setAttribute('aria-label', gravando ? 'Parar de gravar' : 'Começar a gravar');
  $('#estado').textContent = gravando ? 'Gravando… toque de novo para parar' : 'Toque no botão para começar';
  if (!gravando) $('#cronometro').textContent = '0:00';
}

function pararGravacao(semEnviar) {
  if (rec?.state === 'recording') { descartar = semEnviar; rec.stop(); }
}

$('#gravar').onclick = async () => {
  if (rec?.state === 'recording') return pararGravacao(false);
  if (!window.MediaRecorder) return erro('Este navegador não grava áudio. Use o Chrome ou o Safari atualizado.');
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    return erro('Não consegui usar o microfone. Permita o microfone nas configurações do navegador.');
  }
  const tipo = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'].find((t) => MediaRecorder.isTypeSupported(t));
  rec = new MediaRecorder(stream, tipo ? { mimeType: tipo } : undefined);
  const pedacos = [];
  descartar = false;
  rec.ondataavailable = (e) => { if (e.data.size) pedacos.push(e.data); };
  rec.onstop = () => {
    stream.getTracks().forEach((t) => t.stop());
    clearInterval(timer);
    visual(false);
    if (!descartar && pedacos.length) enviarAudio(new Blob(pedacos, { type: rec.mimeType }));
  };
  rec.start();
  comeco = Date.now();
  timer = setInterval(() => {
    const s = Math.floor((Date.now() - comeco) / 1000);
    $('#cronometro').textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }, 500);
  visual(true);
};

async function enviarAudio(blob) {
  const fd = new FormData();
  fd.append('audio', blob, 'audio');
  fd.append('fotos', relacionadas);
  fd.append('substitui', substitui);
  ocupado('Guardando e ouvindo o que você falou…');
  try {
    const r = await api('/api/audios', { method: 'POST', body: fd });
    ultimoAudio = r.id;
    $('#transcricao').textContent = r.transcricao
      || 'Seu áudio foi guardado. Não consegui entender agora, mas vou tentar de novo mais tarde.';
    show('confirma');
  } catch (err) { erro(err.message); } finally { livre(); }
}

$('#ta-certo').onclick = () => { relacionadas = ''; substitui = ''; show('guardado'); };
$('#de-novo').onclick = () => { substitui = ultimoAudio; show('audio'); };

// ---------- Meus dados ----------
const CAMPOS = ['relator_nome', 'relator_endereco', 'local_ocorrencia'];
let depoisDosDados = null; // quando veio do "Gerar PDF", gera o relatório ao guardar

async function abrirDados(aviso) {
  ocupado('Abrindo…');
  try {
    const d = await api('/api/dados');
    CAMPOS.forEach((c) => { $('#' + c).value = d[c]; });
    $('#dados-aviso').hidden = !aviso;
    show('dados');
    return d;
  } finally { livre(); }
}
$('#ir-dados').onclick = () => { depoisDosDados = null; abrirDados(false).catch((e) => erro(e.message)); };

$('#form-dados').onsubmit = async (e) => {
  e.preventDefault();
  ocupado('Guardando…');
  try {
    await api('/api/dados', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(CAMPOS.map((c) => [c, $('#' + c).value]))),
    });
    livre();
    if (depoisDosDados) { const f = depoisDosDados; depoisDosDados = null; return f(); }
    show('guardado');
  } catch (err) { erro(err.message); } finally { livre(); }
};

// ---------- PDF ----------
$('#ir-pdf').onclick = async () => {
  try {
    const d = await api('/api/dados');
    if (CAMPOS.some((c) => !d[c])) { depoisDosDados = gerarPdf; await abrirDados(true); return; }
  } catch (err) { return erro(err.message); }
  gerarPdf();
};

async function gerarPdf() {
  show('pdf');
  $('#pdf-pronto').hidden = true;
  ocupado('Preparando o relatório. Pode levar um minuto…');
  try {
    const r = await api('/api/relatorios', { method: 'POST' });
    const url = `/api/relatorios/${r.id}`;
    $('#baixar').href = url;
    $('#baixar').download = r.nome;
    const blob = await (await fetch(url)).blob();
    const arquivo = new File([blob], r.nome, { type: 'application/pdf' });
    $('#whats').hidden = !navigator.canShare?.({ files: [arquivo] });
    $('#whats').onclick = () => navigator.share({ files: [arquivo], title: 'Relatório de ocorrências' }).catch(() => {});
    $('#pdf-pronto').hidden = false;
  } catch (err) { erro(err.message); } finally { livre(); }
}

atualizarContador();
