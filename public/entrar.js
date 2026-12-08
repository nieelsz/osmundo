document.getElementById('form').onsubmit = async (e) => {
  e.preventDefault();
  const erro = document.querySelector('.erro');
  const botao = e.target.querySelector('button');
  botao.disabled = true;
  try {
    const r = await fetch('/api/entrar', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ senha: document.getElementById('senha').value }),
    });
    if (r.ok) return location.replace('/');
    erro.textContent = (await r.json().catch(() => ({}))).erro || 'Não deu certo. Tente de novo.';
  } catch {
    erro.textContent = 'Sem internet agora. Tente de novo.';
  }
  erro.hidden = false;
  botao.disabled = false;
};
