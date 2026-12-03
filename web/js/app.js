/* Controle de Guinchos — site. Login, primeiro gestor, troca de senha, sessão e usuários. */
(() => {
'use strict';
const CFG = window.GUINCHOS_CONFIG;
const sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'guinchos-sessao' }
});
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const USUARIO_RE = /^[a-z0-9][a-z0-9._-]{2,29}$/;
const K_ATIV = 'guinchos-ultima-atividade';

/* rótulos das colunas nas tabelas empilhadas (celular): cada célula recebe o nome da sua coluna */
new MutationObserver(() => {
  for (const c of document.querySelectorAll('.stack td:not([data-l])')) {
    let i = 0, p = c; while ((p = p.previousElementSibling)) i += p.colSpan;
    c.dataset.l = c.closest('table')?.tHead?.rows[0]?.cells[i]?.textContent || '';
  }
}).observe(document.body, { childList: true, subtree: true });

/* ---------- utilidades de tela ---------- */
let tt;
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), 3000); }
function dialog(title, bodyHtml, actions) {
  $('#dlgT').textContent = title; $('#dlgB').innerHTML = bodyHtml; const a = $('#dlgA'); a.innerHTML = '';
  return new Promise(res => {
    for (const [lab, val, cls] of actions) {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'btn ' + (cls || ''); b.textContent = lab;
      b.onclick = () => { $('#ov').classList.remove('on'); res(val); }; a.appendChild(b);
    }
    $('#ov').classList.add('on'); a.lastChild?.focus();
  });
}
$('#ov').addEventListener('click', e => { if (e.target.id === 'ov') $('#dlgA').firstChild?.click(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('#ov').classList.contains('on')) $('#dlgA').firstChild?.click(); });
const ls = { get: k => { try { return localStorage.getItem(k); } catch (_) { return null; } }, set: (k, v) => { try { localStorage.setItem(k, v); } catch (_) {} }, del: k => { try { localStorage.removeItem(k); } catch (_) {} } };
const quando = iso => iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—';
const emailDe = usuario => `${usuario}@${CFG.dominioUsuarios}`;
function gerarSenha() {
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  for (;;) {
    const r = crypto.getRandomValues(new Uint32Array(10));
    const s = Array.from(r, x => A[x % A.length]).join('');
    if (/[A-Za-z]/.test(s) && /\d/.test(s) && !senhaFraca(s)) return s;
  }
}
function copiar(t) { try { navigator.clipboard.writeText(t).then(() => toast('Copiado'), () => {}); } catch (_) {} }
function pwToggle(root) {
  root.querySelectorAll('.pw button').forEach(b => b.onclick = () => {
    const i = b.previousElementSibling; const show = i.type === 'password';
    i.type = show ? 'text' : 'password'; b.textContent = show ? 'Ocultar' : 'Mostrar';
  });
}
function senhaFraca(senha) {   // mesma regra da função do servidor
  const s = senha.toLowerCase();
  if (['senha', 'password', 'qwerty', 'guincho', 'admin', 'mudar', 'trocar'].some(c => s.includes(c))) return true;
  let seq = 1, rep = 1;
  for (let i = 1; i < s.length; i++) {
    const d = s.charCodeAt(i) - s.charCodeAt(i - 1);
    seq = Math.abs(d) === 1 && (i < 2 || s.charCodeAt(i - 1) - s.charCodeAt(i - 2) === d) ? seq + 1 : (Math.abs(d) === 1 ? 2 : 1);
    rep = d === 0 ? rep + 1 : 1;
    if (seq >= 4 || rep >= 4) return true;
  }
  return false;
}
function regrasSenha(s, usuario) {
  return [
    [s.length >= 8, 'Pelo menos 8 caracteres'],
    [s.length <= 72, 'No máximo 72 caracteres'],
    [!usuario || !s.toLowerCase().includes(usuario.toLowerCase()), 'Não pode conter o nome de usuário'],
    [/[A-Za-z]/.test(s) && /\d/.test(s), 'Letras e números'],
    [!!s && !senhaFraca(s), 'Sem sequências (1234, abcd) ou repetições (1111)']
  ];
}
async function chamarFuncao(body) {
  const { data, error } = await sb.functions.invoke('admin-usuarios', { body });
  if (!error) return { ok: true, ...data };
  let msg = 'Não foi possível concluir. Verifique a internet e tente de novo.';
  try { const j = await error.context.json(); if (j?.erro) msg = j.erro; } catch (_) {}
  return { ok: false, erro: msg };
}
function erroLogin(e) {
  const m = String(e?.message || '').toLowerCase(), st = e?.status;
  if (st === 429 || m.includes('rate limit') || m.includes('too many')) return 'Muitas tentativas. Aguarde alguns minutos e tente de novo.';
  if (m.includes('banned')) return 'Usuário bloqueado. Fale com o gestor.';
  if (m.includes('invalid login') || m.includes('invalid credentials')) return 'Usuário ou senha incorretos.';
  if (m.includes('fetch') || m.includes('network')) return 'Sem conexão com a internet.';
  return 'Não foi possível entrar. Tente de novo.';
}

/* ---------- conexão ---------- */
function atualizarRede() {
  const n = $('#net');
  n.classList.toggle('hidden', navigator.onLine);
  n.textContent = 'Sem internet. Quem já está conectado continua vendo o que foi carregado; o login precisa de internet.';
}
addEventListener('online', atualizarRede); addEventListener('offline', atualizarRede); atualizarRede();

/* ---------- sessão (expira após X horas sem uso) ---------- */
let horasSessao = 3, perfil = null, timerSessao = null, timerAcesso = null;
const marcarAtividade = (() => { let ult = 0; return () => { const t = Date.now(); if (t - ult > 30000) { ult = t; ls.set(K_ATIV, String(t)); } }; })();
['pointerdown', 'keydown', 'scroll', 'touchstart'].forEach(ev => addEventListener(ev, () => perfil && marcarAtividade(), { passive: true }));
function sessaoVencida() { const t = +ls.get(K_ATIV) || 0; return !t || Date.now() - t > horasSessao * 3600e3; }
function vigiarSessao() {
  clearInterval(timerSessao); clearInterval(timerAcesso);
  timerSessao = setInterval(() => { if (perfil && sessaoVencida()) sair('sessao_expirada'); }, 60000);
  timerAcesso = setInterval(() => {   // marca o dia como trabalhado enquanto há uso
    if (perfil && navigator.onLine && Date.now() - (+ls.get(K_ATIV) || 0) < 10 * 60000) sb.rpc('registrar_acesso').then(() => {}, () => {});
  }, 10 * 60000);
}
async function sair(motivo) {
  if (motivo !== 'sessao_expirada' && window.Dados && Dados.pendentes) {
    const ok = await dialog('Há registros não enviados', `<p>${Dados.pendentes} registro(s) ainda não foram enviados porque está sem internet. Se sair agora, eles ficam guardados neste aparelho e são enviados quando você entrar de novo aqui.</p>`, [['Continuar aqui', false], ['Sair mesmo assim', true, 'pri']]);
    if (!ok) return;
  }
  clearInterval(timerSessao); clearInterval(timerAcesso);
  if (perfil && navigator.onLine) await sb.rpc('registrar_evento', { acao: motivo === 'sessao_expirada' ? 'sessao_expirada' : 'saiu', detalhe: {} }).then(() => {}, () => {});
  perfil = null; ls.del(K_ATIV); ls.del('guinchos-perfil');
  if (window.Dados) await Dados.encerrar(true);   // apaga a cópia local (computador compartilhado)
  await sb.auth.signOut({ scope: 'local' }).catch(() => {});
  telaLogin(motivo === 'sessao_expirada' ? `Sua sessão terminou após ${horasSessao} horas sem uso. Entre novamente.` : '');
}

/* ---------- layout das telas sem login ---------- */
function moldura(conteudo) {
  $('#app').innerHTML = `<div class="auth"><header class="band"><div class="wrap"><h1>Controle de Guinchos</h1></div></header>
    <main class="auth-main"><div class="card auth-card">${conteudo}</div></main></div>`;
  pwToggle($('#app'));
}
const campoSenha = (id, label, ac) => `<label>${label}<div class="pw"><input type="password" id="${id}" autocomplete="${ac}" required maxlength="72"><button type="button">Mostrar</button></div></label>`;

function telaLogin(aviso = '', erro = '') {
  moldura(`<h2>Entrar</h2>
    ${aviso ? `<div class="msg info">${esc(aviso)}</div>` : ''}
    <div class="msg err ${erro ? '' : 'hidden'}" id="lErr" role="alert">${esc(erro)}</div>
    <form id="fLogin" novalidate>
      <label>Usuário<input id="lUser" autocomplete="username" autocapitalize="none" spellcheck="false" required maxlength="30"></label>
      ${campoSenha('lPass', 'Senha', 'current-password')}
      <button class="btn pri" type="submit" id="lBtn">Entrar</button>
    </form>
    <p class="note">Esqueceu a senha? Peça ao gestor para criar uma senha provisória.</p>`);
  const ultimo = ls.get('guinchos-ultimo-usuario'); if (ultimo) $('#lUser').value = ultimo;
  (ultimo ? $('#lPass') : $('#lUser')).focus();
  $('#fLogin').onsubmit = async e => {
    e.preventDefault();
    const u = $('#lUser').value.trim().toLowerCase(), p = $('#lPass').value, err = $('#lErr');
    const falha = m => { err.textContent = m; err.classList.remove('hidden'); };
    if (!USUARIO_RE.test(u)) return falha('Usuário inválido.');
    if (!p) return falha('Informe a senha.');
    if (!navigator.onLine) return falha('Sem internet: o login precisa de conexão.');
    $('#lBtn').disabled = true; $('#lBtn').textContent = 'Entrando…';
    const { error } = await sb.auth.signInWithPassword({ email: emailDe(u), password: p });
    $('#lBtn').disabled = false; $('#lBtn').textContent = 'Entrar';
    if (error) { $('#lPass').value = ''; $('#lPass').focus(); return falha(erroLogin(error)); }
    ls.set('guinchos-ultimo-usuario', u); ls.set(K_ATIV, String(Date.now()));
    await sb.rpc('registrar_evento', { acao: 'entrou', detalhe: {} }).then(() => {}, () => {});
    entrar();
  };
}

function telaPrimeiroGestor() {
  moldura(`<h2>Instalação: criar o gestor</h2>
    <p class="note" style="margin:0">Esta tela aparece uma única vez. O gestor criado aqui administra o sistema e cria os outros usuários.</p>
    <div class="msg err hidden" id="pErr" role="alert"></div>
    <form id="fPrim" novalidate>
      ${campoSenha('pCod', 'Código de instalação', 'off')}
      <label>Seu nome<input id="pNome" autocomplete="name" required maxlength="60"></label>
      <label>Usuário (para entrar)<input id="pUser" autocomplete="username" autocapitalize="none" spellcheck="false" required maxlength="30" placeholder="ex.: charles"></label>
      ${campoSenha('pPass', 'Senha', 'new-password')}
      ${campoSenha('pPass2', 'Repita a senha', 'new-password')}
      <ul class="req-list" id="pReq"></ul>
      <button class="btn pri" type="submit" id="pBtn">Criar gestor</button>
    </form>`);
  const req = () => { const u = $('#pUser').value.trim().toLowerCase(), s = $('#pPass').value;
    $('#pReq').innerHTML = regrasSenha(s, u).map(([ok, t]) => `<li class="${ok ? 'ok' : ''}">${ok ? '✓' : '•'} ${t}</li>`).join(''); };
  $('#fPrim').oninput = req; req(); $('#pCod').focus();
  $('#pUser').addEventListener('input', e => { e.target.value = e.target.value.toLowerCase().replace(/\s/g, ''); });
  $('#fPrim').onsubmit = async e => {
    e.preventDefault();
    const err = $('#pErr'), falha = m => { err.textContent = m; err.classList.remove('hidden'); };
    const usuario = $('#pUser').value.trim().toLowerCase(), nome = $('#pNome').value.trim(), senha = $('#pPass').value;
    if (!$('#pCod').value.trim()) return falha('Informe o código de instalação.');
    if (nome.length < 2) return falha('Informe seu nome.');
    if (!USUARIO_RE.test(usuario)) return falha('Usuário: 3 a 30 letras minúsculas, números, ponto, hífen ou sublinhado (sem espaço).');
    if (!regrasSenha(senha, usuario).every(r => r[0])) return falha('A senha não atende às regras.');
    if (senha !== $('#pPass2').value) return falha('As senhas não conferem.');
    $('#pBtn').disabled = true;
    const r = await chamarFuncao({ acao: 'primeiro_gestor', codigo: $('#pCod').value.trim(), usuario, nome, senha });
    $('#pBtn').disabled = false;
    if (!r.ok) { $('#pCod').value = ''; return falha(r.erro); }
    ls.set('guinchos-ultimo-usuario', usuario);
    telaLogin('Gestor criado. Entre com o usuário e a senha que você acabou de definir.');
  };
}

function telaTrocarSenha() {
  moldura(`<h2>Crie sua senha</h2>
    <p class="note" style="margin:0">Olá, ${esc(perfil.nome)}. Você entrou com uma senha provisória. Crie uma senha só sua para continuar.</p>
    <div class="msg err hidden" id="tErr" role="alert"></div>
    <form id="fTroca" novalidate>
      <input type="text" autocomplete="username" value="${esc(perfil.usuario)}" hidden>
      ${campoSenha('tPass', 'Nova senha', 'new-password')}
      ${campoSenha('tPass2', 'Repita a nova senha', 'new-password')}
      <ul class="req-list" id="tReq"></ul>
      <button class="btn pri" type="submit" id="tBtn">Salvar senha</button>
      <button class="btn" type="button" id="tSair">Sair</button>
    </form>`);
  const req = () => { $('#tReq').innerHTML = regrasSenha($('#tPass').value, perfil.usuario).map(([ok, t]) => `<li class="${ok ? 'ok' : ''}">${ok ? '✓' : '•'} ${t}</li>`).join(''); };
  $('#fTroca').oninput = req; req(); $('#tPass').focus();
  $('#tSair').onclick = () => sair('saiu');
  $('#fTroca').onsubmit = async e => {
    e.preventDefault();
    const err = $('#tErr'), falha = m => { err.textContent = m; err.classList.remove('hidden'); };
    const s = $('#tPass').value;
    if (!regrasSenha(s, perfil.usuario).every(r => r[0])) return falha('A senha não atende às regras.');
    if (s !== $('#tPass2').value) return falha('As senhas não conferem.');
    $('#tBtn').disabled = true;
    const { error } = await sb.auth.updateUser({ password: s });
    $('#tBtn').disabled = false;
    if (error) {
      const m = String(error.message || '').toLowerCase();
      return falha(m.includes('different from the old') || m.includes('same') ? 'A nova senha precisa ser diferente da provisória.' : 'Não foi possível salvar a senha. Tente de novo.');
    }
    toast('Senha criada');
    entrar();
  };
}

/* ---------- área logada ---------- */
async function carregarPerfil() {
  const { data: ss } = await sb.auth.getSession();
  const id = ss.session?.user?.id; if (!id) return null;
  if (!navigator.onLine) {   // sem internet: usa o perfil guardado deste mesmo usuário
    try { const c = JSON.parse(ls.get('guinchos-perfil') || 'null'); if (c?.id === id) return c; } catch (_) {}
    throw new Error('offline');
  }
  const { data: u } = await sb.auth.getUser();
  if (!u?.user) return null;
  const { data, error } = await sb.from('perfis').select('id, usuario, nome, papel, ativo, trocar_senha').eq('id', u.user.id).maybeSingle();
  if (error) throw error;
  if (data) ls.set('guinchos-perfil', JSON.stringify(data));
  return data;
}

/* contexto compartilhado com as telas */
const App = window.App = {
  sb, esc, toast, dialog, ls,
  get perfil() { return perfil; },
  cad: { guinchos: [], motoristas: [], perfis: [], config: {}, fila: [] },
  hoje: () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); },
  quando: iso => iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '—',
  nm(id) { if (!id) return '—'; if (perfil && id === perfil.id) return 'você'; return App.cad.perfis.find(p => p.id === id)?.nome || 'alguém'; },
  nomeGuincho: id => App.cad.guinchos.find(g => g.id === id)?.nome || '',
  nomeMotorista: id => App.cad.motoristas.find(m => m.id === id)?.nome || '',
  baixar(nome, dados, tipo) {
    const url = URL.createObjectURL(new Blob([dados], { type: tipo }));
    const a = document.createElement('a'); a.href = url; a.download = nome; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  },
  _xlsx: null,
  carregarXlsx() {
    return App._xlsx ??= new Promise((ok, no) => {
      if (window.XLSX) return ok(window.XLSX);
      const s = document.createElement('script'); s.src = 'vendor/xlsx.full.min.js';
      s.onload = () => ok(window.XLSX); s.onerror = () => { App._xlsx = null; no(); }; document.head.appendChild(s);
    });
  },
  async recarregarCadastros() {
    if (!navigator.onLine) return;
    const [g, m, p, c, f] = await Promise.all([
      sb.from('guinchos').select('*').order('nome'), sb.from('motoristas').select('*').order('ordem'),
      sb.from('perfis').select('id, usuario, nome, papel, ativo, ultimo_acesso').order('nome'),
      sb.from('config').select('chave, valor'), sb.from('fila_proximos').select('*')]);
    if ([g, m, p, c, f].some(x => x.error)) return;
    App.cad = { guinchos: g.data, motoristas: m.data, perfis: p.data, config: Object.fromEntries(c.data.map(x => [x.chave, x.valor])), fila: f.data };
    ls.set('guinchos-cad:' + perfil?.id, JSON.stringify(App.cad));
    if (+App.cad.config.sessao_inatividade_horas > 0) horasSessao = +App.cad.config.sessao_inatividade_horas;
    window.TelaAtendimentos?.cadastrosMudaram(); telaAtual?.atualizar?.();
  }
};
const recarregarFila = (() => { let t; return () => { clearTimeout(t); t = setTimeout(async () => {
  if (!navigator.onLine || !perfil) return;
  const { data } = await sb.from('fila_proximos').select('*'); if (data) { App.cad.fila = data; window.TelaAtendimentos?.cadastrosMudaram(); telaAtual?.atualizar?.(); }
}, 600); }; })();
addEventListener('guinchos:fila', recarregarFila);
addEventListener('guinchos:cadastros', () => App.recarregarCadastros());

let telaAtual = null;
function barraEstado() {
  const b = $('#estado'); if (!b) return;
  const pend = Dados.pendentes, probs = Dados.problemas.length;
  b.className = 'estado ' + (!navigator.onLine ? 'off' : pend || probs ? 'warn' : 'on');
  b.innerHTML = !navigator.onLine ? `<span class="dot"></span>Sem internet${pend ? ` · <b>${pend}</b> registro(s) guardado(s) neste aparelho, serão enviados quando a conexão voltar` : ' · você pode continuar registrando'}`
    : pend ? `<span class="dot"></span>Enviando ${pend} registro(s)…` : `<span class="dot on"></span>Ao vivo · alterações de outras pessoas aparecem sozinhas`;
}

async function entrar() {
  let p;
  try { p = await carregarPerfil(); }
  catch (e) { return telaErro(e?.message === 'offline' ? 'Sem internet e sem dados guardados neste aparelho. Conecte-se para entrar.' : 'Não foi possível carregar seus dados. Verifique a internet.'); }
  if (!p) { await sb.auth.signOut({ scope: 'local' }); return telaLogin('', 'Usuário sem cadastro no sistema. Fale com o gestor.'); }
  if (!p.ativo) { await sb.auth.signOut({ scope: 'local' }); return telaLogin('', 'Usuário bloqueado. Fale com o gestor.'); }
  perfil = p;
  if (p.trocar_senha) return telaTrocarSenha();
  try { const c = JSON.parse(ls.get('guinchos-cad:' + p.id) || 'null'); if (c) App.cad = c; } catch (_) {}
  if (+App.cad.config?.sessao_inatividade_horas > 0) horasSessao = +App.cad.config.sessao_inatividade_horas;
  marcarAtividade(); vigiarSessao();
  if (navigator.onLine) sb.rpc('registrar_acesso').then(() => {}, () => {});
  rota();
  await App.recarregarCadastros();
  await Dados.iniciar(sb, p.id, () => { window.TelaAtendimentos?.atualizar(); telaAtual?.atualizar?.(); barraEstado(); });
  addEventListener('online', () => App.recarregarCadastros());
}
function telaErro(m) { moldura(`<h2>Ops</h2><div class="msg err">${esc(m)}</div><button class="btn pri" id="eTent">Tentar de novo</button>`); $('#eTent').onclick = iniciar; }

const ROTAS = {
  painel: { nome: 'Painel', gestor: true, render: el => TelasGestor.painel(el, App) },
  atendimentos: { nome: 'Atendimentos', render: el => { TelaAtendimentos.montar(el, App); return null; } },
  dias: { nome: 'Dias trabalhados', gestor: true, render: el => TelasGestor.dias(el, App) },
  cadastros: { nome: 'Cadastros', gestor: true, render: el => TelasGestor.cadastros(el, App) },
  usuarios: { nome: 'Usuários', gestor: true, render: el => { telaUsuarios(el); return null; } },
  auditoria: { nome: 'Auditoria', gestor: true, render: el => TelasGestor.auditoria(el, App) }
};
let rotaAtual = null;
async function rota() {
  if (!perfil) return;
  let r = (location.hash || '#atendimentos').slice(1);
  if (!ROTAS[r] || (ROTAS[r].gestor && perfil.papel !== 'gestor')) r = 'atendimentos';
  if (rotaAtual === 'atendimentos' && r !== 'atendimentos' && window.TelaAtendimentos?.temAlteracao()) {
    if (!await dialog('Sair sem salvar?', '<p>O formulário de atendimento tem alterações que ainda não foram salvas.</p>', [['Continuar no formulário', false], ['Sair sem salvar', true, 'pri']])) {
      history.replaceState(null, '', '#atendimentos'); return;
    }
  }
  rotaAtual = r;
  const links = Object.entries(ROTAS).filter(([, v]) => !v.gestor || perfil.papel === 'gestor')
    .map(([k, v]) => `<a href="#${k}" ${k === r ? 'aria-current="page"' : ''}>${v.nome}</a>`).join('');
  $('#app').innerHTML = `<header class="band"><div class="wrap" style="display:block">
      <h1>Controle de Guinchos</h1>
      <nav class="topnav">${links}<span class="sp"></span>
        <span class="who">${esc(perfil.nome)} <span class="pill ${perfil.papel === 'gestor' ? 'g' : 'a'}">${perfil.papel === 'gestor' ? 'Gestor' : 'Atendente'}</span></span>
        <button class="btn sm" id="bSair" type="button" style="background:transparent;border-color:#17191b;color:#17191b">Sair</button></nav>
      <div id="estado" class="estado"></div>
    </div></header><main id="tela"></main>`;
  $('#bSair').onclick = () => sair('saiu');
  telaAtual = ROTAS[r].render($('#tela')) || null;
  barraEstado();
  scrollTo(0, 0);
}
addEventListener('hashchange', rota);
addEventListener('online', () => barraEstado()); addEventListener('offline', () => barraEstado());

/* ---------- Usuários (gestor) ---------- */
async function telaUsuarios(el) {
  el.innerHTML = `<section class="band"><div class="wrap">
    <h2 style="font-size:34px;margin-bottom:14px">Usuários</h2>
    <form class="card" id="fNovo" novalidate style="margin-bottom:18px">
      <fieldset style="margin:0"><legend>Novo usuário</legend>
      <div class="form-row">
        <label>Nome<input id="nNome" required maxlength="60" autocomplete="off"></label>
        <label>Usuário (para entrar)<input id="nUser" required maxlength="30" autocapitalize="none" spellcheck="false" autocomplete="off" placeholder="ex.: maria.silva"></label>
        <label>Papel<select id="nPapel"><option value="atendente">Atendente</option><option value="gestor">Gestor</option></select></label>
        <label>Senha provisória<div class="pw"><input id="nSenha" type="text" maxlength="72" autocomplete="off" spellcheck="false"><button type="button" id="nGerar">Gerar</button></div></label>
      </div>
      <div class="row" style="margin-top:12px"><button class="btn pri" type="submit" id="nBtn">Criar usuário</button>
        <span class="note">A pessoa entra com essa senha e é obrigada a criar a própria no primeiro acesso.</span></div>
      <div class="msg err hidden" id="nErr" role="alert" style="margin-top:10px"></div>
      </fieldset>
    </form>
    <div class="card tbl" style="padding:6px 10px"><div class="scroll"><table class="stack">
      <thead><tr><th>Nome</th><th>Usuário</th><th>Papel</th><th>Situação</th><th>Último acesso</th><th>Ações</th></tr></thead>
      <tbody id="uTb"><tr><td colspan="6" class="empty">Carregando…</td></tr></tbody></table></div></div>
  </div></section>`;
  $('#nSenha').value = gerarSenha();
  $('#nGerar').onclick = () => { $('#nSenha').value = gerarSenha(); };
  $('#nUser').addEventListener('input', e => { e.target.value = e.target.value.toLowerCase().replace(/\s/g, ''); });
  $('#fNovo').onsubmit = async e => {
    e.preventDefault();
    const err = $('#nErr'), falha = m => { err.textContent = m; err.classList.remove('hidden'); };
    err.classList.add('hidden');
    const nome = $('#nNome').value.trim(), usuario = $('#nUser').value.trim().toLowerCase(), papel = $('#nPapel').value, senha = $('#nSenha').value;
    if (nome.length < 2) return falha('Informe o nome.');
    if (!USUARIO_RE.test(usuario)) return falha('Usuário: 3 a 30 letras minúsculas, números, ponto, hífen ou sublinhado (sem espaço).');
    if (!regrasSenha(senha, usuario).every(r => r[0])) return falha('Senha provisória: pelo menos 8 caracteres, com letras e números, sem o nome de usuário.');
    $('#nBtn').disabled = true;
    const r = await chamarFuncao({ acao: 'criar', nome, usuario, papel, senha });
    $('#nBtn').disabled = false;
    if (!r.ok) return falha(r.erro);
    await mostrarCredenciais('Usuário criado', nome, usuario, senha);
    $('#fNovo').reset(); $('#nSenha').value = gerarSenha();
    carregarUsuarios();
  };
  $('#uTb').addEventListener('click', acaoUsuario);
  carregarUsuarios();
}
let usuariosCache = [];
async function carregarUsuarios() {
  const { data, error } = await sb.from('perfis').select('id, usuario, nome, papel, ativo, trocar_senha, ultimo_acesso, criado_em').order('nome');
  const tb = $('#uTb'); if (!tb) return;
  if (error) { tb.innerHTML = `<tr><td colspan="6" class="empty">Não foi possível carregar. Verifique a internet.</td></tr>`; return; }
  usuariosCache = data;
  App.recarregarCadastros();
  tb.innerHTML = data.map(u => {
    const eu = u.id === perfil.id;
    const sit = !u.ativo ? '<span class="pill off">Bloqueado</span>' : u.trocar_senha ? '<span class="pill warn">Aguardando 1º acesso</span>' : '<span class="pill a">Ativo</span>';
    return `<tr data-id="${esc(u.id)}">
      <td><b>${esc(u.nome)}</b>${eu ? '<div class="note">você</div>' : ''}</td>
      <td>${esc(u.usuario)}</td>
      <td><span class="pill ${u.papel === 'gestor' ? 'g' : 'a'}">${u.papel === 'gestor' ? 'Gestor' : 'Atendente'}</span></td>
      <td>${sit}</td>
      <td style="white-space:nowrap">${esc(quando(u.ultimo_acesso))}</td>
      <td><div class="acts">
        <button class="btn sm" data-a="editar">Editar</button>
        ${eu ? '' : '<button class="btn sm" data-a="senha">Nova senha</button>'}
        ${eu ? '' : u.ativo ? '<button class="btn sm danger" data-a="bloquear">Bloquear</button>' : '<button class="btn sm" data-a="desbloquear">Desbloquear</button>'}
      </div></td></tr>`;
  }).join('') || `<tr><td colspan="6" class="empty">Nenhum usuário.</td></tr>`;
}
async function mostrarCredenciais(titulo, nome, usuario, senha) {
  const texto = `Controle de Guinchos\nUsuário: ${usuario}\nSenha provisória: ${senha}\n(no primeiro acesso você vai criar sua própria senha)`;
  const r = await dialog(titulo, `<p>Passe estes dados para <b>${esc(nome)}</b>. A senha provisória não será mostrada de novo.</p>
    <p class="note" style="margin-bottom:4px">Usuário</p><div class="secret">${esc(usuario)}</div>
    <p class="note" style="margin-bottom:4px">Senha provisória</p><div class="secret">${esc(senha)}</div>`,
    [['Copiar dados', 'copiar'], ['Fechar', 'fechar', 'pri']]);
  if (r === 'copiar') copiar(texto);
}
async function acaoUsuario(e) {
  const b = e.target.closest('button[data-a]'); if (!b) return;
  const u = usuariosCache.find(x => x.id === b.closest('tr').dataset.id); if (!u) return;
  const a = b.dataset.a;
  if (a === 'senha') {
    const ok = await dialog('Criar senha provisória?', `<p>Uma nova senha provisória será criada para <b>${esc(u.nome)}</b>. A senha atual deixa de funcionar e a pessoa terá que criar uma nova no próximo acesso.</p>`, [['Cancelar', false], ['Criar senha provisória', true, 'pri']]);
    if (!ok) return;
    const senha = gerarSenha();
    const r = await chamarFuncao({ acao: 'redefinir_senha', id: u.id, senha });
    if (!r.ok) return toast(r.erro);
    await mostrarCredenciais('Senha provisória criada', u.nome, u.usuario, senha);
  } else if (a === 'bloquear' || a === 'desbloquear') {
    const bloq = a === 'bloquear';
    const ok = await dialog(bloq ? 'Bloquear usuário?' : 'Desbloquear usuário?', bloq
      ? `<p><b>${esc(u.nome)}</b> perde o acesso na hora, em todos os aparelhos. O histórico do que essa pessoa fez continua guardado.</p>`
      : `<p><b>${esc(u.nome)}</b> volta a poder entrar com a senha atual.</p>`, [['Cancelar', false], [bloq ? 'Bloquear' : 'Desbloquear', true, bloq ? 'pri danger' : 'pri']]);
    if (!ok) return;
    const r = await chamarFuncao({ acao: 'bloquear', id: u.id, ativo: !bloq });
    if (!r.ok) return toast(r.erro);
    toast(bloq ? 'Usuário bloqueado' : 'Usuário desbloqueado');
  } else if (a === 'editar') {
    const ok = await dialog('Editar usuário', `<div style="display:flex;flex-direction:column;gap:12px">
      <label>Nome<input id="eNome" value="${esc(u.nome)}" maxlength="60"></label>
      <label>Papel<select id="ePapel"><option value="atendente" ${u.papel === 'atendente' ? 'selected' : ''}>Atendente</option><option value="gestor" ${u.papel === 'gestor' ? 'selected' : ''}>Gestor</option></select></label>
      <p class="note" style="margin:0">Usuário para entrar: <b>${esc(u.usuario)}</b> (não pode ser alterado).</p></div>`, [['Cancelar', false], ['Salvar', true, 'pri']]);
    if (!ok) return;
    const nome = $('#eNome').value.trim(), papel = $('#ePapel').value, body = { acao: 'alterar', id: u.id };
    if (nome && nome.toUpperCase() !== u.nome) body.nome = nome;
    if (papel !== u.papel) body.papel = papel;
    if (!body.nome && !body.papel) return;
    const r = await chamarFuncao(body);
    if (!r.ok) return toast(r.erro);
    toast('Usuário atualizado');
    if (u.id === perfil.id) { perfil = await carregarPerfil(); return rota(); }
  }
  carregarUsuarios();
}

/* ---------- início ---------- */
async function iniciar() {
  const { data } = await sb.auth.getSession();
  if (data.session) {
    if (sessaoVencida()) { perfil = { id: 'x' }; return sair('sessao_expirada'); }
    return entrar();
  }
  if (!navigator.onLine) return telaLogin('', 'Sem internet: o login precisa de conexão.');
  const r = await chamarFuncao({ acao: 'situacao' });
  if (r.ok && r.precisa_primeiro_gestor) return telaPrimeiroGestor();
  telaLogin();
}
sb.auth.onAuthStateChange(ev => { if (ev === 'SIGNED_OUT' && perfil) { perfil = null; telaLogin(); } });
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
iniciar();
})();
