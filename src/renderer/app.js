/* Interface. Regras de negócio ficam em core.js; dados chegam pelo window.api (preload). */
(() => {
'use strict';
const C = window.Core, api = window.api;
const { TXT, NUM, LBL, MONEY, CONF, R, N, dBR, parseBR, total, dist, media, l100, custo, isCol, pend } = C;
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };
const PAGE = 300;

/* ---------- estado ---------- */
let uid = null, papel = 'leitor', membros = {}, rows = [], ready = false;
let editId = null, editStamp = null, editOrig = null, formConf = {}, showPend = false, showLix = false, limit = PAGE, dirty = false;
const canWrite = () => ready && papel !== 'leitor';
const isAdmin = () => ready && papel === 'admin';
const nm = id => id ? (id === uid ? 'você' : (membros[id]?.nome || 'alguém')) : '—';

/* ---------- UI helpers ---------- */
let tt;
function toast(m) { const t = $('#toast'); t.textContent = m; t.classList.add('on'); clearTimeout(tt); tt = setTimeout(() => t.classList.remove('on'), 2800); }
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
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('#ov').classList.contains('on')) $('#dlgA').firstChild?.click();
  if (e.key === 'Enter' && e.ctrlKey && !$('#ov').classList.contains('on')) frm.requestSubmit();
});
/* rótulos das células para o layout empilhado (telas estreitas) */
new MutationObserver(() => {
  for (const c of document.querySelectorAll('.stack td:not([data-l])')) {
    let i = 0, p = c; while ((p = p.previousElementSibling)) i += p.colSpan;
    c.dataset.l = c.closest('table').rows[0].cells[i]?.textContent || '';
  }
}).observe(document.body, { childList: true, subtree: true });

/* Resultado das chamadas ao processo principal: {ok, v} ou {ok:false, code, msg} */
async function run(p, okMsg) {
  const r = await p;
  if (r.ok) { if (okMsg) toast(okMsg); return r; }
  if (r.code === 'sem_permissao') toast('Sem permissão para essa ação');
  else if (r.code === 'ocupado') toast(r.msg);
  else if (r.code === 'nao_encontrado') toast('Esse atendimento não existe mais');
  else if (r.code !== 'conflito') toast('Não foi possível salvar. Seus dados continuam no formulário — tente de novo.');
  return r;
}

/* ---------- formulário ---------- */
const frm = $('#frm');
function readForm() {
  const r = { data: $('#data').value, tipo: $('#tipo').value }, numErrs = {};
  for (const k of TXT) r[k] = $('#' + k).value.trim().toUpperCase();
  for (const k of NUM) { const p = parseBR($('#' + k).value); if (!p.ok) numErrs[k] = p.msg; r[k] = p.ok ? p.v : null; }
  r.conf = { ...formConf };
  return { r, errs: C.validate(r, numErrs) };
}
let touched = false;
function updateTicket() {
  const { r, errs } = readForm();
  for (const k of NUM) {
    const el = $('#' + k), h = document.querySelector(`.hint[data-for=${k}]`), p = parseBR(el.value);
    el.classList.toggle('bad', !!errs[k]); h.className = 'hint';
    if (errs[k]) { h.textContent = errs[k]; h.classList.add('bad'); }
    else if (p.v == null) h.textContent = '';
    else { h.textContent = '= ' + (MONEY.has(k) ? R(p.v) : N(p.v, 3)) + (p.amb ? ' (confira)' : ''); if (p.amb) h.classList.add('amb'); }
  }
  for (const k of ['data', 'placa']) {
    const h = document.querySelector(`.hint[data-for=${k}]`), bad = touched && errs[k];
    $('#' + k).classList.toggle('bad', !!bad); h.className = 'hint' + (bad ? ' bad' : ''); h.textContent = bad ? errs[k] : '';
  }
  $('#tTotal').textContent = R(total(r));
  $('#tFormula').textContent = `${N(r.kmTotal || 0, 3)} km × ${R(r.valorKm || 0)} + ${R(r.saida || 0)}`;
  $('#tDist').textContent = N(dist(r), 1); $('#tMedia').textContent = N(media(r), 2); $('#tL100').textContent = N(l100(r), 1);
  $('#tCusto').textContent = R(custo(r)); $('#tBruto').textContent = R(r.bruto);
  const al = [];
  for (const [k, m] of Object.entries(errs)) if (touched || NUM.includes(k)) al.push(['err', `${LBL[k]}: ${m}`]);
  for (const m of C.alerts(r, rows, editId)) al.push(['', m]);
  $('#tAlerts').innerHTML = al.map(([c, m]) => `<div class="al ${c}">${esc(m)}</div>`).join('');
  renderFormConf(r);
}
function renderFormConf(r) {
  $('#fConf').innerHTML = CONF.map(([k, l]) => {
    const app = k !== 'sga' || isCol(r);
    return app ? `<button type="button" class="chip ${formConf[k] ? 'ok' : ''}" data-k="${k}" aria-pressed="${!!formConf[k]}">${l}</button>`
      : `<span class="chip na" title="Só em caso de colisão">SGA (só colisão)</span>`;
  }).join('');
}
$('#fConf').addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (!b) return; formConf[b.dataset.k] = !formConf[b.dataset.k]; dirty = true; updateTicket(); });
frm.addEventListener('input', e => {
  if (TXT.includes(e.target.id)) { const p = e.target.selectionStart; e.target.value = e.target.value.toUpperCase(); try { e.target.setSelectionRange(p, p); } catch (_) {} }
  dirty = true; updateTicket();
});
frm.addEventListener('change', updateTicket);

function lastRef() { return rows.filter(x => !x.excluido).sort((a, b) => (b.criadoEm || '').localeCompare(a.criadoEm || ''))[0]; }
function resetForm(keepData) {
  const keep = keepData && $('#data').value ? $('#data').value : today();
  frm.reset(); $('#data').value = keep;
  const L = lastRef();
  $('#plantonista').value = L?.plantonista || '';
  $('#valorKm').value = C.numToInput(L?.valorKm ?? 4);
  $('#saida').value = C.numToInput(L?.saida ?? 250);
  if (L?.precoLitro) $('#precoLitro').value = C.numToInput(L.precoLitro);
  formConf = {}; editId = null; editStamp = null; editOrig = null; touched = false; dirty = false;
  $('#frmTitle').textContent = 'Novo atendimento'; $('#saveBtn').textContent = 'Adicionar atendimento'; $('#cancelBtn').classList.add('hidden');
  updateTicket();
}
function fill(r) {
  $('#data').value = r.data || ''; $('#tipo').value = r.tipo || '';
  for (const k of TXT) $('#' + k).value = r[k] || '';
  for (const k of NUM) $('#' + k).value = C.numToInput(r[k]);
  formConf = { ...(r.conf || {}) };
}
function startEdit(id, fromRow) {
  const r = fromRow || rows.find(x => x.id === id); if (!r) return;
  fill(r); editOrig = r; editId = id; editStamp = r.atualizadoEm || r.criadoEm || null; touched = false; dirty = false;
  $('#frmTitle').textContent = `Editando atendimento · ${r.placa}`; $('#saveBtn').textContent = 'Salvar alteração'; $('#cancelBtn').classList.remove('hidden');
  updateTicket(); $('#formBand').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); $('#placa').focus();
}
$('#cancelBtn').onclick = () => resetForm();
$('#clearBtn').onclick = () => resetForm(!editId);

frm.addEventListener('submit', async e => {
  e.preventDefault(); if (!canWrite()) return;
  touched = true;
  const { r, errs } = readForm();
  if (Object.keys(errs).length) { updateTicket(); toast('Corrija os campos em vermelho'); $('#' + Object.keys(errs)[0])?.focus(); return; }
  const btn = $('#saveBtn'); btn.disabled = true;
  try {
    if (editId) {
      let res = await run(api.save(editId, r, editStamp, false));
      if (!res.ok && res.code === 'conflito') {
        const mine = editOrig || {};
        const ch = await dialog('Alguém alterou este atendimento',
          `<p>${esc(nm(res.cur.atualizadoPor))} salvou mudanças enquanto você editava:</p><p class="note">${esc(C.diff(mine, res.cur) || 'detalhes indisponíveis')}</p><p>O que fazer?</p>`,
          [['Cancelar', 0], ['Carregar a versão dessa pessoa', 1], ['Salvar a minha por cima', 2, 'pri']]);
        if (ch === 0) return;
        if (ch === 1) { startEdit(editId, res.cur); return; }
        res = await run(api.save(editId, r, null, true));
      }
      if (res.ok) { toast('Alteração salva'); resetForm(true); }
      else if (res.code === 'nao_encontrado') resetForm();
    } else {
      const res = await run(api.create(r));
      if (res.ok) { toast('Atendimento adicionado'); resetForm(true); $('#placa').focus(); }
    }
  } finally { btn.disabled = false; }
});

/* ---------- ações na tabela ---------- */
async function softDel(id) {
  const r = rows.find(x => x.id === id); if (!r) return;
  const ok = await dialog('Mover para a lixeira?', `<p>Atendimento <b>${esc(r.placa)}</b> de ${esc(dBR(r.data))} (${esc(R(total(r)))}). Ele pode ser restaurado depois pela Lixeira.</p>`, [['Cancelar', false], ['Mover para a lixeira', true, 'pri']]);
  if (!ok) return;
  const res = await run(api.trash(id), 'Movido para a lixeira');
  if (res.ok && editId === id) resetForm();
}
async function hardDel(id) {
  const r = rows.find(x => x.id === id); if (!r || !isAdmin()) return;
  const ok = await dialog('Excluir definitivamente?', `<p>O atendimento <b>${esc(r.placa)}</b> será apagado para sempre, junto com o histórico. Não há como desfazer (exceto pelos backups diários).</p>`, [['Cancelar', false], ['Excluir para sempre', true, 'pri danger']]);
  if (ok) run(api.remove(id), 'Excluído definitivamente');
}
function showHist(id) {
  const r = rows.find(x => x.id === id); if (!r) return;
  const H = { criou: 'criou', editou: 'editou', excluiu: 'mandou para a lixeira', restaurou: 'restaurou', confirmou: 'marcou', desmarcou: 'desmarcou' };
  const li = [...(r.hist || [])].reverse().map(h => `<li><b>${esc(nm(h.u))}</b> ${esc(H[h.a] || h.a)} <span class="note">· ${esc(new Date(h.t).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }))}</span>${h.d ? `<div class="note">${esc(h.d)}</div>` : ''}</li>`).join('');
  dialog(`Histórico · ${r.placa}`, `<ul class="hist" style="list-style:none;padding:0;margin:0">${li || '<li>Sem registros</li>'}</ul>`, [['Fechar', 0, 'pri']]);
}
function copyMsg(id) {
  const r = rows.find(x => x.id === id); if (!r) return;
  const t = C.whatsappMsg(r);
  const fallback = () => dialog('Copie a mensagem', `<pre class="msg">${esc(t)}</pre>`, [['Fechar', 0, 'pri']]);
  try { navigator.clipboard.writeText(t).then(() => toast('Mensagem copiada — cole no WhatsApp'), fallback); } catch (_) { fallback(); }
}
async function confirmLeaveEdit() {
  if (!dirty) return true;
  return dialog('Descartar o que está no formulário?', '<p>Há alterações no formulário que ainda não foram salvas.</p>', [['Continuar editando', false], ['Descartar', true, 'pri']]);
}
$('#tb').addEventListener('click', async e => {
  const b = e.target.closest('button'); if (!b) return; const id = b.closest('tr').dataset.id;
  if (b.dataset.k) { if (canWrite()) run(api.toggleConf(id, b.dataset.k)); return; }
  switch (b.dataset.a) {
    case 'hist': return showHist(id);
    case 'msg': return copyMsg(id);
    case 'edit': if (canWrite() && await confirmLeaveEdit()) startEdit(id); return;
    case 'trash': if (canWrite()) softDel(id); return;
    case 'restore': if (canWrite()) run(api.restore(id), 'Restaurado'); return;
    case 'remove': hardDel(id); return;
  }
});

/* ---------- filtros e render ---------- */
const filters = () => ({ q: $('#q').value, de: $('#de').value, ate: $('#ate').value, showPend, showLix });
const filtered = () => C.filterRows(rows, filters());
function render() {
  const list = filtered(), act = rows.filter(r => !r.excluido);
  const sT = list.reduce((s, r) => s + total(r), 0), sB = list.reduce((s, r) => s + (r.bruto || 0), 0), sKm = list.reduce((s, r) => s + (r.kmTotal || 0), 0);
  const fuel = list.filter(r => dist(r) != null && r.litros > 0), fd = fuel.reduce((s, r) => s + dist(r), 0), fl = fuel.reduce((s, r) => s + r.litros, 0), fc = list.reduce((s, r) => s + (custo(r) || 0), 0);
  $('#kCount').textContent = ready ? N(list.length, 0) : '—'; $('#kTotal').textContent = ready ? R(sT) : '—'; $('#kBruto').textContent = ready ? R(sB) : '—';
  const np = act.filter(pend).length; $('#kPend').textContent = !ready ? '—' : np ? N(np, 0) : 'Tudo confirmado'; $('#kPendBox').classList.toggle('alert', np > 0);
  $('#sum').innerHTML = ready ? `<span><b>${N(list.length, 0)}</b> no filtro</span><span>KM cobrados <b>${N(sKm)}</b></span><span>Rodados (odômetro) <b>${N(fd)}</b></span><span>Óleo <b>${N(fl)} L</b></span><span>Média <b>${fl ? N(fd / fl, 2) : '—'} km/l</b></span><span>Custo combustível <b>${R(fc || null)}</b></span>` : '';
  const wr = canWrite();
  $('#tb').innerHTML = list.slice(0, limit).map(r => {
    const p = pend(r), c = r.conf || {};
    const chips = CONF.map(([k, l]) => (k !== 'sga' || isCol(r))
      ? `<button type="button" class="chip ${c[k] ? 'ok' : ''}" data-k="${k}" ${wr && !r.excluido ? '' : 'disabled'} title="${l}">${l.replace('Enviado p/ ', '').replace('Registrado no ', '')}</button>` : '').join('');
    const acts = r.excluido
      ? `${wr ? '<button class="btn sm" data-a="restore">Restaurar</button>' : ''}${isAdmin() ? '<button class="btn sm danger" data-a="remove">Apagar</button>' : ''}<button class="btn sm" data-a="hist">Histórico</button>`
      : `${wr ? '<button class="btn sm" data-a="edit">Editar</button>' : ''}<button class="btn sm" data-a="msg">Copiar msg</button><button class="btn sm" data-a="hist">Histórico</button>${wr ? '<button class="btn sm danger" data-a="trash">Excluir</button>' : ''}`;
    return `<tr data-id="${esc(r.id)}" class="${r.excluido ? '' : p ? 'pend' : 'ok'}">
      <td style="white-space:nowrap">${esc(dBR(r.data))}</td>
      <td><span class="plate">${esc(r.placa)}</span>${r.tipo ? `<div class="note">${esc(r.tipo)}</div>` : ''}</td>
      <td>${esc(r.evento)}${r.associado ? `<div class="note">${esc(r.associado)}</div>` : ''}</td>
      <td>${esc(r.origem)}${r.destino ? ' → ' + esc(r.destino) : ''}</td>
      <td>${esc(r.prestador)}${r.base ? `<div class="note">${esc(r.base)}</div>` : ''}</td>
      <td class="n">${esc(N(r.kmTotal))}</td><td class="n"><b>${esc(R(total(r)))}</b></td><td class="n">${esc(R(r.bruto))}</td><td class="n">${esc(N(media(r), 2))}</td>
      <td><div class="chk">${chips}</div>${r.excluido ? `<div class="note">Excluído por ${esc(nm(r.excluidoPor))}</div>` : ''}</td>
      <td><div class="acts">${acts}</div></td></tr>`;
  }).join('');
  $('#moreRow').classList.toggle('hidden', list.length <= limit);
  $('#moreBtn').textContent = `Mostrar mais (${N(list.length - limit, 0)} restantes)`;
  const em = $('#empty');
  em.classList.toggle('hidden', ready && list.length > 0);
  if (ready && !list.length) em.textContent = showLix ? 'A lixeira está vazia.' : rows.length ? 'Nenhum atendimento com esses filtros.' : 'Nenhum atendimento ainda. Registre o primeiro acima ou importe o CSV do app antigo.';
  renderReport(list); fillLists();
}
function renderReport(list) {
  const g = $('#grp').value, e = C.groupReport(list, g).slice(0, 15);
  const mx = Math.max(1, ...e.map(x => x[1].t));
  const lab = k => g === 'mes' && k ? new Date(k + '-15T12:00').toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' }) : k;
  $('#rep').innerHTML = e.length ? e.map(([k, v]) => `<div class="b"><span class="k" title="${esc(lab(k))}">${esc(lab(k))}</span><div class="track"><div class="fill" style="width:${(v.t / mx * 100).toFixed(1)}%"></div></div><span class="v">${esc(R(v.t))} · ${v.n} at. · ${esc(N(v.km, 0))} km</span></div>`).join('') : '<div class="empty">Sem dados no filtro atual.</div>';
}
let listsKey = '';
function fillLists() {
  const act = rows.filter(r => !r.excluido), key = act.length + '|' + (lastRef()?.atualizadoEm || '');
  if (key === listsKey) return; listsKey = key;
  for (const k of TXT) {
    const s = [...new Set(act.map(r => r[k]).filter(Boolean))].slice(0, 300);
    $('#dl-' + k).innerHTML = s.map(v => `<option value="${esc(v)}">`).join('');
  }
}
for (const id of ['q', 'de', 'ate']) $('#' + id).addEventListener('input', () => { limit = PAGE; render(); });
$('#grp').addEventListener('change', render);
$('#moreBtn').onclick = () => { limit += PAGE; render(); };
$('#tgPend').onclick = e => { showPend = !showPend; e.currentTarget.setAttribute('aria-pressed', showPend); limit = PAGE; render(); };
$('#tgLix').onclick = e => { showLix = !showLix; e.currentTarget.setAttribute('aria-pressed', showLix); limit = PAGE; render(); };

/* ---------- exportação ---------- */
async function saveFile(filename, data) {
  const r = await api.saveFile(filename, data);
  if (r.ok) { toast('Arquivo salvo'); api.showInFolder(r.path); }
  else if (r.code !== 'declined') toast('Não foi possível salvar o arquivo: ' + (r.msg || ''));
}
$('#expCsv').onclick = () => {
  const rs = C.exportRows(filtered()); if (!rs.length) return toast('Nada para exportar');
  saveFile(`atendimentos-${today()}.csv`, C.toCSV(rs));
};
let xlsxP = null;
const loadXlsx = () => xlsxP ??= new Promise((ok, no) => {
  if (window.XLSX) return ok(window.XLSX);
  const s = document.createElement('script'); s.src = 'vendor/xlsx.full.min.js';
  s.onload = () => ok(window.XLSX); s.onerror = () => { xlsxP = null; no(); }; document.head.appendChild(s);
});
$('#expXlsx').onclick = async () => {
  const rs = C.exportRows(filtered()); if (!rs.length) return toast('Nada para exportar');
  try {
    const X = await loadXlsx();
    const ws = X.utils.json_to_sheet(rs);
    ws['!cols'] = Object.keys(rs[0]).map(k => ({ wch: Math.max(10, k.length + 2) }));
    const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, 'Atendimentos');
    await saveFile(`atendimentos-${today()}.xlsx`, new Uint8Array(X.write(wb, { type: 'array', bookType: 'xlsx' })));
  } catch (_) { toast('Não foi possível gerar o Excel. Use o CSV.'); }
};

/* ---------- importação ---------- */
$('#impBtn').onclick = () => { if (canWrite()) $('#impFile').click(); };
$('#impFile').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  let t; try { t = await f.text(); } catch (_) { return toast('Não consegui ler o arquivo'); }
  const res = C.parseImport(t, rows);
  if (res.error === 'vazio') return toast('CSV vazio');
  if (res.error === 'semPlaca') return dialog('Não reconheci o arquivo', '<p>Não encontrei a coluna “Placa”. Use o CSV exportado pelo app antigo (botão “Exportar para Excel”) ou por este app.</p>', [['Fechar', 0, 'pri']]);
  const { novos, dup, erros, sep } = res;
  const errHtml = erros.length ? `<p class="note">${erros.length} linha(s) ignorada(s):</p><ul class="errlist">${erros.slice(0, 50).map(x => `<li>Linha ${x.linha}: ${esc(x.motivo)}</li>`).join('')}${erros.length > 50 ? '<li>…</li>' : ''}</ul>` : '';
  const go = await dialog('Importar atendimentos',
    `<p><b>${novos.length}</b> novos para importar.</p><p class="note">${dup} já existem aqui (ignorados). Números lidos no padrão ${sep === ';' ? 'brasileiro (1.250,50)' : 'com ponto decimal (1250.50)'}.</p>${errHtml}`,
    novos.length ? [['Cancelar', false], [`Importar ${novos.length}`, true, 'pri']] : [['Fechar', false, 'pri']]);
  if (!go) return;
  const r = await run(api.importMany(novos));
  if (r.ok) toast(`${r.v} atendimentos importados`);
};

/* ---------- usuários ---------- */
async function usersDialog() {
  if (!ready) return;
  const admin = isAdmin();
  const list = Object.entries(membros).sort((a, b) => (a[1].nome || '').localeCompare(b[1].nome || ''));
  const opts = p => ['leitor', 'colaborador', 'admin'].map(x => `<option value="${x}" ${x === p ? 'selected' : ''}>${{ leitor: 'Leitor', colaborador: 'Colaborador', admin: 'Administrador' }[x]}</option>`).join('');
  const html = `<p class="note">Cada computador que abre o app vira um usuário. O primeiro é administrador; os seguintes entram como colaboradores.</p>
    <table class="users"><thead><tr><th>Nome</th><th>Papel</th></tr></thead><tbody>${list.map(([id, m]) => `<tr data-id="${esc(id)}">
      <td>${id === uid || admin ? `<input data-f="nome" value="${esc(m.nome)}" maxlength="60" aria-label="Nome">` : esc(m.nome)}${id === uid ? '<div class="note">você</div>' : ''}</td>
      <td>${admin ? `<select data-f="papel" aria-label="Papel">${opts(m.papel)}</select>` : esc(m.papel)}</td></tr>`).join('')}</tbody></table>`;
  const ok = await dialog('Usuários', html, [['Cancelar', false], ['Salvar', true, 'pri']]);
  if (!ok) return;
  for (const tr of $('#dlgB').querySelectorAll('tr[data-id]')) {
    const id = tr.dataset.id, m = membros[id], patch = {};
    const n = tr.querySelector('[data-f=nome]')?.value.trim(); if (n && n !== m.nome) patch.nome = n;
    const p = tr.querySelector('[data-f=papel]')?.value; if (p && p !== m.papel) patch.papel = p;
    if (Object.keys(patch).length) {
      const r = await api.setMember(id, patch);
      if (!r.ok) { toast(r.msg || 'Não foi possível salvar'); return; }
    }
  }
  toast('Usuários atualizados');
}
$('#usersBtn').onclick = usersDialog;
api.onMenuUsers(usersDialog);

/* ---------- conexão com os dados ---------- */
function setStatus(on, txt) { $('#status').innerHTML = `<span class="dot ${on ? 'on' : ''}"></span>`; $('#status').append(txt); }
function applyAccess() {
  const ro = ready && !canWrite();
  $('#roBanner').classList.toggle('hidden', !ro);
  $('#formGrid').classList.toggle('hidden', !ready || ro);
  $('#impBtn').classList.toggle('hidden', !canWrite());
  const me = membros[uid];
  $('#who').textContent = me ? `· ${me.nome}${papel === 'admin' ? ' (admin)' : papel === 'leitor' ? ' (leitura)' : ''}` : '';
}
function applySnap(snap) {
  const firstLoad = !rows.length && snap.rows.length;
  rows = snap.rows; membros = snap.membros || {};
  papel = membros[uid]?.papel || 'leitor';
  applyAccess(); render(); updateTicket();
  if (firstLoad && !editId && !dirty) resetForm(true);
  if (editId && !rows.some(r => r.id === editId && !r.excluido)) { toast('O atendimento em edição foi excluído por outra pessoa'); resetForm(); }
}
async function boot() {
  const s = await api.session();
  if (s.error) {
    ready = false; setStatus(false, 'Dados indisponíveis');
    $('#fatal').textContent = s.error + ' Use o menu Arquivo › Escolher pasta de dados.'; $('#fatal').classList.remove('hidden');
    $('#formGrid').classList.add('hidden'); $('#empty').textContent = 'Sem dados.'; render(); return;
  }
  $('#fatal').classList.add('hidden');
  uid = s.uid; ready = true;
  setStatus(true, 'Salvo automaticamente · alterações de outros computadores aparecem sozinhas');
  $('#status').title = 'Pasta de dados: ' + s.dataDir;
  rows = []; applySnap(s); resetForm();
}
api.onChange(snap => { if (ready) applySnap(snap); });
api.onReload(() => boot());
resetForm();
boot();
})();
