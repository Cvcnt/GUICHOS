/* Tela de atendimentos: formulário, fila de motoristas, tabela, histórico, exportação e importação. */
(() => {
'use strict';
const C = window.Core;
const { TXT, NUM, LBL, MONEY, CONF, R, N, dBR, parseBR, total, dist, media, l100, custo, isCol, pend } = C;
const TXT_FORM = TXT.filter(k => k !== 'base');   // base vem do guincho selecionado
const PAGE = 300;
const ROTULO_HIST = {
  data: 'Data', plantonista: 'Plantonista', placa: 'Placa', evento: 'Evento', associado: 'Associado', origem: 'Origem',
  destino: 'Destino', prestador: 'Prestador', base: 'Base', tipo: 'Tipo', km_total: 'KM total', valor_km: 'R$/KM', saida: 'Saída',
  bruto: 'Bruto', km_ini: 'KM inicial', km_fim: 'KM final', litros: 'Litros', preco_litro: 'Preço/L', guincho_id: 'Guincho',
  motorista_id: 'Motorista', motivo_troca: 'Motivo da troca', conf_guilherme: 'Enviado p/ Guilherme', conf_grupo: 'Enviado p/ grupo',
  conf_planilha: 'Na planilha', conf_sga: 'Registrado no SGA'
};
const MONEY_DB = new Set(['valor_km', 'saida', 'bruto', 'preco_litro']);

let A, el, $, editId = null, editOrig = null, formConf = {}, showPend = false, showLix = false, soMeus = false, soEdit = false, limit = PAGE, dirty = false, touched = false;
const podeEditar = r => !!A.perfil && (r.criadoPor === A.perfil.id || A.perfil.papel === 'gestor');
const nomeGuincho = id => A.cad.guinchos.find(g => g.id === id)?.nome || '';
const nomeMotorista = id => A.cad.motoristas.find(m => m.id === id)?.nome || '';

/* ---------- sugestões clicáveis (substituem o datalist) ---------- */
function sugestoes(input, campo) {
  const box = document.createElement('div'); box.className = 'sug hidden'; box.setAttribute('role', 'listbox');
  input.after(box); input.setAttribute('autocomplete', 'off'); input.setAttribute('aria-autocomplete', 'list');
  let itens = [], ativo = -1;
  const fechar = () => { box.classList.add('hidden'); ativo = -1; };
  const mostrar = () => {
    const q = input.value.trim().toUpperCase();
    const cont = new Map();
    for (const r of Dados.lista()) { if (r.excluido) continue; const v = r[campo]; if (v) cont.set(v, (cont.get(v) || 0) + 1); }
    itens = [...cont.entries()].filter(([v]) => !q || v.includes(q)).filter(([v]) => v !== q)
      .sort((a, b) => (b[0].startsWith(q) - a[0].startsWith(q)) || b[1] - a[1]).slice(0, 8).map(([v]) => v);
    if (!itens.length) return fechar();
    box.innerHTML = itens.map((v, i) => `<button type="button" role="option" data-i="${i}" class="${i === ativo ? 'on' : ''}">${A.esc(v)}</button>`).join('');
    box.classList.remove('hidden');
  };
  const escolher = i => { input.value = itens[i]; fechar(); input.dispatchEvent(new Event('input', { bubbles: true })); };
  input.addEventListener('focus', mostrar);
  input.addEventListener('input', () => { ativo = -1; mostrar(); });
  input.addEventListener('blur', () => setTimeout(fechar, 150));
  input.addEventListener('keydown', e => {
    if (box.classList.contains('hidden')) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); ativo = (ativo + (e.key === 'ArrowDown' ? 1 : -1) + itens.length) % itens.length; mostrar(); }
    else if (e.key === 'Enter' && ativo >= 0) { e.preventDefault(); escolher(ativo); }
    else if (e.key === 'Escape') fechar();
  });
  box.addEventListener('mousedown', e => { const b = e.target.closest('[data-i]'); if (b) { e.preventDefault(); escolher(+b.dataset.i); } });
}

/* ---------- fila de motoristas ---------- */
function proximo(gid) { return A.cad.fila.find(f => f.guincho_id === gid) || null; }
function renderQuadroFila() {
  const q = $('#quadroFila'); if (!q) return;
  const gs = A.cad.guinchos.filter(g => g.ativo);
  q.classList.toggle('hidden', !gs.length && A.perfil.papel !== 'gestor');
  if (!gs.length) { q.innerHTML = '<p class="note" style="margin:0">Cadastre as bases de guincho e os motoristas em <a href="#cadastros">Cadastros</a> para a fila aparecer aqui.</p>'; return; }
  q.innerHTML = `<div class="fila-tit">Próximo motorista</div><div class="fila">${gs.map(g => {
    const f = proximo(g.id);
    return `<div class="fila-i"><span class="note">${A.esc(g.nome)}</span><b>${A.esc(f?.proximo_motorista || '—')}</b>
      <span class="note">${f?.ultimo_motorista ? 'último: ' + A.esc(f.ultimo_motorista) : 'sem serviços ainda'}</span></div>`;
  }).join('')}</div>${navigator.onLine ? '' : '<p class="note">Sem internet: a fila pode estar desatualizada.</p>'}`;
}
function opcoesMotorista(gid, sel) {
  const ms = A.cad.motoristas.filter(m => m.guincho_id === gid && (m.ativo || m.id === sel)).sort((a, b) => a.ordem - b.ordem || a.nome.localeCompare(b.nome));
  return '<option value="">—</option>' + ms.map(m => `<option value="${A.esc(m.id)}" ${m.id === sel ? 'selected' : ''}>${A.esc(m.nome)}</option>`).join('');
}
function atualizarMotorista(sugerir) {
  const gid = $('#guincho').value, cur = $('#motorista').value;
  const f = gid ? proximo(gid) : null;
  const sel = sugerir ? (f?.proximo_motorista_id || '') : cur;
  $('#motorista').innerHTML = opcoesMotorista(gid, sel);
  $('#motorista').disabled = !gid;
  $('#motorista').dataset.sugerido = f?.proximo_motorista_id || '';
  atualizarTroca();
}
function atualizarTroca() {
  const sug = $('#motorista').dataset.sugerido, m = $('#motorista').value;
  const troca = !!(sug && m && m !== sug && !editId);
  $('#trocaBox').classList.toggle('hidden', !troca);
  $('#fFilaHint').textContent = $('#guincho').value ? (sug ? (m === sug ? 'Motorista da vez pela fila.' : '') : 'Sem motoristas ativos neste guincho.') : '';
}

/* ---------- formulário ---------- */
function readForm() {
  const r = { data: $('#data').value, tipo: $('#tipo').value }, numErrs = {};
  for (const k of TXT_FORM) r[k] = $('#' + k).value.trim().toUpperCase();
  for (const k of NUM) { const p = parseBR($('#' + k).value); if (!p.ok) numErrs[k] = p.msg; r[k] = p.ok ? p.v : null; }
  r.conf = { ...formConf };
  r.guinchoId = $('#guincho').value || null; r.motoristaId = $('#motorista').value || null;
  r.base = r.guinchoId ? nomeGuincho(r.guinchoId) : (editOrig?.base || '');
  if (editId) {   // na edição, a fila não é recalculada: mantém o que foi registrado
    r.motoristaSugeridoId = editOrig?.motoristaSugeridoId || null;
    r.motivoTroca = r.motoristaId === editOrig?.motoristaId ? (editOrig?.motivoTroca || '') : '';
  } else {
    r.motoristaSugeridoId = $('#motorista').dataset.sugerido || null;
    r.motivoTroca = $('#trocaBox').classList.contains('hidden') ? '' : $('#motivoTroca').value.trim();
  }
  const errs = C.validate(r, numErrs);
  if (!$('#trocaBox').classList.contains('hidden') && !r.motivoTroca) errs.motivoTroca = 'Informe por que não foi o motorista da vez';
  return { r, errs };
}
function updateTicket() {
  const { r, errs } = readForm();
  for (const k of NUM) {
    const e = $('#' + k), h = el.querySelector(`.hint[data-for=${k}]`), p = parseBR(e.value);
    e.classList.toggle('bad', !!errs[k]); h.className = 'hint';
    if (errs[k]) { h.textContent = errs[k]; h.classList.add('bad'); }
    else if (p.v == null) h.textContent = '';
    else { h.textContent = '= ' + (MONEY.has(k) ? R(p.v) : N(p.v, 3)) + (p.amb ? ' (confira)' : ''); if (p.amb) h.classList.add('amb'); }
  }
  for (const k of ['data', 'placa']) {
    const h = el.querySelector(`.hint[data-for=${k}]`), bad = touched && errs[k];
    $('#' + k).classList.toggle('bad', !!bad); h.className = 'hint' + (bad ? ' bad' : ''); h.textContent = bad ? errs[k] : '';
  }
  $('#tTotal').textContent = R(total(r));
  $('#tFormula').textContent = `${N(r.kmTotal || 0, 3)} km × ${R(r.valorKm || 0)} + ${R(r.saida || 0)}`;
  $('#tDist').textContent = N(dist(r), 1); $('#tMedia').textContent = N(media(r), 2); $('#tL100').textContent = N(l100(r), 1);
  $('#tCusto').textContent = R(custo(r)); $('#tBruto').textContent = R(r.bruto);
  const al = [];
  for (const [k, m] of Object.entries(errs)) if (touched || NUM.includes(k)) al.push(['err', `${LBL[k] || 'Motorista'}: ${m}`]);
  for (const m of C.alerts(r, Dados.lista(), editId)) al.push(['', m]);
  $('#tAlerts').innerHTML = al.map(([c, m]) => `<div class="al ${c}">${A.esc(m)}</div>`).join('');
  $('#fConf').innerHTML = CONF.map(([k, l]) => (k !== 'sga' || isCol(r))
    ? `<button type="button" class="chip ${formConf[k] ? 'ok' : 'neutro'}" data-k="${k}" aria-pressed="${!!formConf[k]}">${l}</button>`
    : `<span class="chip na" title="Só em caso de colisão">SGA (só colisão)</span>`).join('');
}
function ultimoMeu() { return Dados.lista().filter(x => !x.excluido && x.criadoPor === A.perfil.id).sort((a, b) => (b.criadoEm || '').localeCompare(a.criadoEm || ''))[0]; }
function resetForm(keepData) {
  const keep = keepData && $('#data').value ? $('#data').value : A.hoje();
  $('#frm').reset(); $('#data').value = keep;
  const L = ultimoMeu();
  $('#plantonista').value = L?.plantonista || '';
  $('#valorKm').value = C.numToInput(+A.cad.config.valor_km_padrao || 4);
  $('#saida').value = C.numToInput(+A.cad.config.saida_padrao || 250);
  if (L?.precoLitro) $('#precoLitro').value = C.numToInput(L.precoLitro);
  $('#guincho').value = ''; atualizarMotorista(true);
  formConf = {}; editId = null; editOrig = null; touched = false; dirty = false;
  $('#frmTitle').textContent = 'Novo atendimento'; $('#saveBtn').textContent = 'Adicionar atendimento'; $('#cancelBtn').classList.add('hidden');
  updateTicket();
}
function fill(r) {
  $('#data').value = r.data || ''; $('#tipo').value = r.tipo || '';
  for (const k of TXT_FORM) $('#' + k).value = r[k] || '';
  for (const k of NUM) $('#' + k).value = C.numToInput(r[k]);
  formConf = { ...(r.conf || {}) };
  $('#guincho').innerHTML = opcoesGuincho(r.guinchoId); $('#guincho').value = r.guinchoId || '';
  $('#motorista').innerHTML = opcoesMotorista(r.guinchoId, r.motoristaId); $('#motorista').disabled = !r.guinchoId;
  $('#motorista').dataset.sugerido = ''; $('#motivoTroca').value = r.motivoTroca || ''; atualizarTroca();
}
function startEdit(id, deServidor) {
  const r = deServidor || Dados.lista().find(x => x.id === id); if (!r) return;
  fill(r); editOrig = r; editId = id; touched = false; dirty = false;
  $('#frmTitle').textContent = `Editando · ${r.placa}`; $('#saveBtn').textContent = 'Salvar alteração'; $('#cancelBtn').classList.remove('hidden');
  updateTicket(); $('#formBand').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth' }); $('#placa').focus();
}
const opcoesGuincho = sel => '<option value="">—</option>' + A.cad.guinchos.filter(g => g.ativo || g.id === sel)
  .map(g => `<option value="${A.esc(g.id)}" ${g.id === sel ? 'selected' : ''}>${A.esc(g.nome)}</option>`).join('');

async function aposEnvio(f, okMsg) {
  if (f.estado === 'feito') { A.toast(okMsg); return true; }
  if (f.estado === 'aguardando') { A.toast('Sem internet: salvo neste aparelho, será enviado quando a conexão voltar'); return true; }
  if (f.estado === 'erro') { await A.dialog('Não foi possível salvar', `<p>${A.esc(f.erro || 'O servidor recusou.')}</p>`, [['Fechar', 0, 'pri']]); await Dados.descartar(f); return false; }
  if (f.estado === 'conflito') return resolverConflito(f);
  return false;
}
async function resolverConflito(f) {
  const atual = f.atual || Dados.servidor(f.id) || {};
  const ch = await A.dialog('Alguém alterou este atendimento',
    `<p>${A.esc(A.nm(atual.atualizadoPor))} salvou mudanças antes de você:</p><p class="note">${A.esc(C.diff(editOrig || {}, atual) || 'detalhes indisponíveis')}</p><p>O que fazer?</p>`,
    [['Descartar a minha', 0], ['Ver a versão atual', 1], ['Salvar a minha por cima', 2, 'pri']]);
  if (ch === 2) { const g = await Dados.refazer(f, true); return aposEnvio(g, 'Alteração salva'); }
  await Dados.descartar(f);
  if (ch === 1) startEdit(f.id, atual);
  return false;
}
async function salvar(e) {
  e.preventDefault();
  touched = true;
  const { r, errs } = readForm();
  if (Object.keys(errs).length) { updateTicket(); A.toast('Corrija os campos em vermelho'); $('#' + (Object.keys(errs)[0] === 'motivoTroca' ? 'motivoTroca' : Object.keys(errs)[0]))?.focus(); return; }
  const btn = $('#saveBtn'); btn.disabled = true;
  try {
    if (editId) {
      const f = await Dados.salvar(editId, r, editOrig?.versao);
      if (await aposEnvio(f, 'Alteração salva')) resetForm(true);
    } else {
      const f = await Dados.criar(r);
      if (await aposEnvio(f, 'Atendimento adicionado')) { resetForm(true); $('#placa').focus(); }
    }
  } finally { btn.disabled = false; }
}

/* ---------- histórico ---------- */
function valorHist(campo, v) {
  if (v == null || v === '') return 'vazio';
  if (campo === 'guincho_id') return nomeGuincho(v) || '?';
  if (campo === 'motorista_id') return nomeMotorista(v) || '?';
  if (campo.startsWith('conf_')) return v ? 'marcado' : 'desmarcado';
  if (campo === 'data') return dBR(v);
  if (MONEY_DB.has(campo)) return R(+v);
  if (typeof v === 'number') return N(v, 3);
  return String(v);
}
async function showHist(id) {
  const r = Dados.lista().find(x => x.id === id); if (!r) return;
  if (!navigator.onLine) return A.toast('O histórico precisa de internet');
  const { data, error } = await A.sb.from('atendimento_historico').select('acao, usuario_id, em, mudancas').eq('atendimento_id', id).order('em', { ascending: false });
  if (error) return A.toast('Não foi possível carregar o histórico');
  const H = { criou: 'criou', editou: 'editou', confirmou: 'alterou confirmações', excluiu: 'mandou para a lixeira', restaurou: 'restaurou', revisou: 'marcou como revisado' };
  const li = data.map(h => {
    const muds = h.acao === 'revisou' ? [] : Object.entries(h.mudancas || {}).map(([k, v]) => `${ROTULO_HIST[k] || k}: ${valorHist(k, v.de)} → ${valorHist(k, v.para)}`);
    return `<li><b>${A.esc(A.nm(h.usuario_id))}</b> ${A.esc(H[h.acao] || h.acao)} <span class="note">· ${A.esc(A.quando(h.em))}</span>
      ${muds.length ? `<ul class="muds">${muds.map(m => `<li>${A.esc(m)}</li>`).join('')}</ul>` : ''}</li>`;
  }).join('');
  const pendRev = A.perfil.papel === 'gestor' && r.edicoes > 0 && (r.revisadoEdicoes ?? 0) < r.edicoes;
  const ch = await A.dialog(`Histórico · ${r.placa}`, `<ul class="hist" style="list-style:none;padding:0;margin:0">${li || '<li>Sem registros</li>'}</ul>`,
    pendRev ? [['Fechar', 0], ['Marcar como revisado', 1, 'pri']] : [['Fechar', 0, 'pri']]);
  if (ch === 1) aposEnvio(await Dados.revisar(id), 'Marcado como revisado');
}
function copyMsg(id) {
  const r = Dados.lista().find(x => x.id === id); if (!r) return;
  const extra = r.guinchoId ? `\nGuincho: ${nomeGuincho(r.guinchoId)}${r.motoristaId ? ' / ' + nomeMotorista(r.motoristaId) : ''}` : '';
  const t = C.whatsappMsg(r) + extra;
  const fallback = () => A.dialog('Copie a mensagem', `<pre class="msg">${A.esc(t)}</pre>`, [['Fechar', 0, 'pri']]);
  try { navigator.clipboard.writeText(t).then(() => A.toast('Mensagem copiada — cole no WhatsApp'), fallback); } catch (_) { fallback(); }
}

/* ---------- tabela ---------- */
const filtros = () => ({ q: $('#q').value, de: $('#de').value, ate: $('#ate').value, showPend, showLix });
function filtrada() {
  let l = C.filterRows(Dados.lista(), filtros());
  if (soMeus) l = l.filter(r => r.criadoPor === A.perfil.id);
  if (soEdit) l = l.filter(r => r.edicoes > 0 && (r.revisadoEdicoes ?? 0) < r.edicoes);
  const q = $('#q').value.trim().toUpperCase();
  if (q) { const extra = C.filterRows(Dados.lista().filter(r => (nomeMotorista(r.motoristaId) + ' ' + nomeGuincho(r.guinchoId)).includes(q)), { ...filtros(), q: '' }); for (const r of extra) if (!l.includes(r)) l.push(r); }
  return l;
}
function tagEditada(r) {
  if (!r.edicoes) return '';
  const rev = (r.revisadoEdicoes ?? 0) >= r.edicoes;
  return `<button type="button" class="pill ${rev ? 'ok' : 'warn'}" data-a="hist" title="Ver o que mudou">${rev ? 'Editada · revisada' : `Editada${r.edicoes > 1 ? ' ' + r.edicoes + '×' : ''}`}</button>`;
}
function render() {
  if (!el?.isConnected) return;
  const list = filtrada(), act = Dados.lista().filter(r => !r.excluido);
  const sT = list.reduce((s, r) => s + total(r), 0), sB = list.reduce((s, r) => s + (r.bruto || 0), 0), sKm = list.reduce((s, r) => s + (r.kmTotal || 0), 0);
  const fuel = list.filter(r => dist(r) != null && r.litros > 0), fd = fuel.reduce((s, r) => s + dist(r), 0), fl = fuel.reduce((s, r) => s + r.litros, 0), fc = list.reduce((s, r) => s + (custo(r) || 0), 0);
  // indicadores: sempre sobre a MESMA lista mostrada na tabela (respeita busca, período e filtros)
  const ativos = list.filter(r => !r.excluido), np = ativos.filter(pend).length;
  $('#kCount').textContent = N(list.length, 0); $('#kTotal').textContent = R(sT); $('#kBruto').textContent = R(sB);
  $('#kPend').textContent = ativos.length ? N(np, 0) : '—';
  $('#kPendSub').textContent = !ativos.length ? 'nenhum atendimento no filtro' : np ? (np === 1 ? 'atendimento com confirmação faltando' : 'atendimentos com confirmação faltando') : 'todos confirmados';
  $('#kPendBox').classList.toggle('alerta', np > 0); $('#kPendBox').classList.toggle('certo', ativos.length > 0 && np === 0);
  $('#sum').innerHTML = `<span>KM cobrados <b>${N(sKm)}</b></span><span>Rodados (odômetro) <b>${N(fd)}</b></span><span>Óleo <b>${N(fl)} L</b></span><span>Média <b>${fl ? N(fd / fl, 2) : '—'} km/l</b></span><span>Custo combustível <b>${R(fc || null)}</b></span>`;
  $('#tb').innerHTML = list.slice(0, limit).map(r => {
    const p = pend(r), pode = podeEditar(r), c = r.conf || {};
    const CURTO = { guilherme: 'Guilherme', grupo: 'Grupo', planilha: 'Planilha', sga: 'SGA' };
    const chips = CONF.map(([k, l]) => (k !== 'sga' || isCol(r))
      ? `<button type="button" class="chip ${c[k] ? 'ok' : ''}" data-k="${k}" ${pode && !r.excluido ? '' : 'disabled'} title="${l}: ${c[k] ? 'feito' : 'falta'}">${CURTO[k]}</button>` : '').join('');
    const acts = r.excluido
      ? `${pode ? '<button class="btn sm" data-a="restaurar">Restaurar</button>' : ''}<button class="btn sm" data-a="hist">Histórico</button>`
      : `${pode ? '<button class="btn sm" data-a="editar">Editar</button>' : ''}<button class="btn sm" data-a="msg">Copiar msg</button><button class="btn sm" data-a="hist">Histórico</button>${pode ? '<button class="btn sm danger" data-a="lixeira">Excluir</button>' : ''}`;
    const tags = [r._pendente === 'aguardando' ? '<span class="pill warn">Aguardando envio</span>' : '', tagEditada(r)].filter(Boolean).join('');
    const quem = `<div class="note">por ${A.esc(A.nm(r.criadoPor))}${r.criadoOfflineEm ? ' · sem internet' : ''}</div>` +
      (r.excluido ? `<div class="note">excluído por ${A.esc(A.nm(r.excluidoPor))}</div>` : '');
    return `<tr data-id="${A.esc(r.id)}" class="${r.excluido ? '' : p ? 'pend' : 'ok'}">
      <td style="white-space:nowrap">${A.esc(dBR(r.data))}${quem}</td>
      <td><span class="plate">${A.esc(r.placa)}</span>${r.tipo ? `<div class="note">${A.esc(r.tipo)}</div>` : ''}${tags ? `<div class="tags">${tags}</div>` : ''}</td>
      <td>${A.esc(r.evento)}${r.associado ? `<div class="note">${A.esc(r.associado)}</div>` : ''}</td>
      <td>${A.esc(r.origem)}${r.destino ? ' → ' + A.esc(r.destino) : ''}</td>
      <td>${A.esc(r.guinchoId ? nomeGuincho(r.guinchoId) : r.base)}${r.motoristaId ? `<div class="note">${A.esc(nomeMotorista(r.motoristaId))}</div>` : ''}${r.prestador ? `<div class="note">${A.esc(r.prestador)}</div>` : ''}</td>
      <td class="n">${A.esc(N(r.kmTotal))}</td><td class="n"><b>${A.esc(R(total(r)))}</b></td><td class="n">${A.esc(R(r.bruto))}</td>
      <td><div class="chk chk-tb">${chips}</div></td>
      <td><div class="acts">${acts}</div></td></tr>`;
  }).join('');
  $('#moreRow').classList.toggle('hidden', list.length <= limit);
  $('#moreBtn').textContent = `Mostrar mais (${N(list.length - limit, 0)} restantes)`;
  const em = $('#empty');
  em.classList.toggle('hidden', Dados.carregado && list.length > 0);
  em.textContent = !Dados.carregado ? 'Carregando atendimentos…' : showLix ? 'A lixeira está vazia.' : Dados.lista().length ? 'Nenhum atendimento com esses filtros.' : 'Nenhum atendimento ainda. Registre o primeiro acima.';
  renderQuadroFila();
}

/* ---------- exportação / importação ---------- */
function exportar(tipo) {
  const lst = filtrada(), rs = C.exportRows(lst).map((o, i) => ({ ...o, 'Guincho': nomeGuincho(lst[i].guinchoId), 'Motorista': nomeMotorista(lst[i].motoristaId), 'Registrado por': A.nm(lst[i].criadoPor) }));
  if (!rs.length) return A.toast('Nada para exportar');
  if (tipo === 'csv') A.baixar(`atendimentos-${A.hoje()}.csv`, C.toCSV(rs), 'text/csv;charset=utf-8');
  else {
    A.carregarXlsx().then(X => {
      const ws = X.utils.json_to_sheet(rs); ws['!cols'] = Object.keys(rs[0]).map(k => ({ wch: Math.max(10, k.length + 2) }));
      const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, 'Atendimentos');
      A.baixar(`atendimentos-${A.hoje()}.xlsx`, new Uint8Array(X.write(wb, { type: 'array', bookType: 'xlsx' })), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    }, () => A.toast('Não foi possível gerar o Excel. Use o CSV.'));
  }
  A.sb.rpc('registrar_evento', { acao: 'exportou', detalhe: { tipo, linhas: rs.length } }).then(() => {}, () => {});
}
async function importar(file) {
  if (!navigator.onLine) return A.toast('A importação precisa de internet');
  let t; try { t = await file.text(); } catch (_) { return A.toast('Não consegui ler o arquivo'); }
  const res = C.parseImport(t, Dados.lista());
  if (res.error === 'vazio') return A.toast('CSV vazio');
  if (res.error === 'semPlaca') return A.dialog('Não reconheci o arquivo', '<p>Não encontrei a coluna “Placa”.</p>', [['Fechar', 0, 'pri']]);
  const { novos, dup, erros, sep } = res;
  const errHtml = erros.length ? `<p class="note">${erros.length} linha(s) ignorada(s):</p><ul class="errlist">${erros.slice(0, 50).map(x => `<li>Linha ${x.linha}: ${A.esc(x.motivo)}</li>`).join('')}</ul>` : '';
  const go = await A.dialog('Importar atendimentos', `<p><b>${novos.length}</b> novos para importar.</p><p class="note">${dup} já existem (ignorados). Números lidos no padrão ${sep === ';' ? 'brasileiro (1.250,50)' : 'com ponto decimal (1250.50)'}. Eles ficam registrados como criados por você.</p>${errHtml}`,
    novos.length ? [['Cancelar', false], [`Importar ${novos.length}`, true, 'pri']] : [['Fechar', false, 'pri']]);
  if (!go) return;
  try { const n = await Dados.importar(novos); A.toast(`${n} atendimentos importados`); A.sb.rpc('registrar_evento', { acao: 'importou', detalhe: { linhas: n } }).then(() => {}, () => {}); }
  catch (_) { A.toast('A importação falhou no meio. Confira a lista e importe de novo (os já enviados serão ignorados).'); }
}

/* ---------- montagem ---------- */
function montar(container, app) {
  A = app; el = container; $ = s => el.querySelector(s);
  const gestor = A.perfil.papel === 'gestor';
  el.innerHTML = `
<section class="band" id="formBand"><div class="wrap">
  <div id="quadroFila" class="card fila-card"></div>
  <div class="grid">
  <form id="frm" class="card" novalidate autocomplete="off">
    <fieldset><legend id="frmTitle">Novo atendimento</legend>
      <div class="f">
        <label><span>Data <span class="req">*</span></span><input type="date" id="data" required><span class="hint" data-for="data"></span></label>
        <label>Plantonista<input id="plantonista"></label>
        <label><span>Placa <span class="req">*</span></span><input id="placa" required maxlength="20"><span class="hint" data-for="placa"></span></label>
        <label>Evento<input id="evento" placeholder="PANE, COLISÃO…"></label>
        <label>Associado<input id="associado"></label>
        <label>Carro/Moto<select id="tipo"><option value="">—</option><option>CARRO</option><option>MOTO</option><option>UTILITÁRIO</option></select></label>
        <label>Origem<input id="origem"></label>
        <label>Destino<input id="destino"></label>
        <label>Prestador<input id="prestador"></label>
        <label>Base guincho<select id="guincho"></select></label>
        <label>Motorista<select id="motorista" disabled></select><span class="hint" id="fFilaHint"></span></label>
      </div>
      <div id="trocaBox" class="hidden" style="margin-top:12px"><label>Motivo de não ser o motorista da vez <span class="req">*</span><input id="motivoTroca" maxlength="200" placeholder="Folga, já em serviço, mais perto…"></label></div>
    </fieldset>
    <fieldset><legend>Valores</legend>
      <div class="f">
        <label>KM total (cobrança)<input id="kmTotal" inputmode="decimal"><span class="hint" data-for="kmTotal"></span></label>
        <label>R$ por KM<input id="valorKm" inputmode="decimal"><span class="hint" data-for="valorKm"></span></label>
        <label>R$ saída<input id="saida" inputmode="decimal"><span class="hint" data-for="saida"></span></label>
        <label>R$ bruto (informado)<input id="bruto" inputmode="decimal"><span class="hint" data-for="bruto"></span></label>
      </div>
      <p class="note">Use vírgula para centavos (ex.: 1.250,50). Valores que não dá para entender bloqueiam o salvamento.</p>
    </fieldset>
    <fieldset><legend>Combustível (opcional)</legend>
      <div class="f">
        <label>KM inicial (odômetro)<input id="kmIni" inputmode="decimal"><span class="hint" data-for="kmIni"></span></label>
        <label>KM final (odômetro)<input id="kmFim" inputmode="decimal"><span class="hint" data-for="kmFim"></span></label>
        <label>Óleo consumido (L)<input id="litros" inputmode="decimal"><span class="hint" data-for="litros"></span></label>
        <label>Preço do litro (R$)<input id="precoLitro" inputmode="decimal"><span class="hint" data-for="precoLitro"></span></label>
      </div>
    </fieldset>
    <fieldset><legend>Confirmações</legend><div class="chk" id="fConf"></div>
      <p class="note">Marcação manual: os botões só registram que você fez. Nada é enviado automaticamente.</p></fieldset>
    <div class="row">
      <button class="btn pri" id="saveBtn" type="submit">Adicionar atendimento</button>
      <button class="btn hidden" id="cancelBtn" type="button">Cancelar edição</button>
      <button class="btn" id="clearBtn" type="button">Limpar</button>
      <span class="note">Ctrl+Enter salva</span>
    </div>
  </form>
  <aside class="ticket">
    <div class="card">
      <div class="note">Total calculado</div><div class="big" id="tTotal">R$ 0,00</div><div class="formula" id="tFormula"></div>
      <div class="mini" style="margin-top:14px">
        <div><b id="tDist">—</b><span>KM rodados (odômetro)</span></div><div><b id="tMedia">—</b><span>km/l</span></div>
        <div><b id="tL100">—</b><span>L/100 km</span></div><div><b id="tCusto">—</b><span>Custo combustível</span></div><div><b id="tBruto">—</b><span>Bruto</span></div>
      </div>
    </div>
    <div class="alerts" id="tAlerts"></div>
  </aside>
  </div>
</div></section>
<section class="band" style="padding-top:0"><div class="wrap">
  <h2 style="font-size:34px;margin-bottom:14px">Atendimentos</h2>
  <div class="tools">
    <label>Buscar<input id="q" type="search" placeholder="Placa, origem, motorista…"></label>
    <label>De<input id="de" type="date"></label><label>Até<input id="ate" type="date"></label>
  </div>
  <div class="toggles">
    <button class="tg" id="tgMeus" aria-pressed="false" type="button">Só os meus</button>
    <button class="tg" id="tgPend" aria-pressed="false" type="button">Só sem confirmação</button>
    ${gestor ? '<button class="tg" id="tgEdit" aria-pressed="false" type="button">Editadas sem revisão</button>' : ''}
    <button class="tg" id="tgLix" aria-pressed="false" type="button">Lixeira</button>
    <span style="flex:1"></span>
    <button class="btn sm" id="expXlsx" type="button">Baixar Excel (.xlsx)</button>
    <button class="btn sm" id="expCsv" type="button">Baixar CSV</button>
    ${gestor ? '<button class="btn sm" id="impBtn" type="button">Importar CSV antigo</button><input type="file" id="impFile" accept=".csv,text/csv" class="hidden">' : ''}
  </div>
  <div class="kgrid kgrid-4" aria-live="polite">
    <div class="kcard"><span>Atendimentos no filtro</span><b id="kCount">—</b></div>
    <div class="kcard"><span>Total calculado</span><b id="kTotal">—</b></div>
    <div class="kcard"><span>Bruto informado</span><b id="kBruto">—</b></div>
    <button type="button" class="kcard link" id="kPendBox" title="Mostrar só os que têm confirmação faltando"><span>Sem confirmação</span><b id="kPend">—</b><span class="var" id="kPendSub"></span></button>
  </div>
  <div class="sum" id="sum"></div>
  <div class="card tbl" style="padding:6px 10px"><div class="scroll"><table class="stack">
    <thead><tr><th>Data</th><th>Placa</th><th>Evento</th><th>Percurso</th><th>Base / motorista</th><th class="n">KM</th><th class="n">Total</th><th class="n">Bruto</th><th>Confirmações</th><th>Ações</th></tr></thead>
    <tbody id="tb"></tbody></table></div>
    <div class="empty" id="empty">Carregando atendimentos…</div>
    <div class="row hidden" id="moreRow" style="justify-content:center;padding:10px"><button class="btn sm" id="moreBtn" type="button">Mostrar mais</button></div>
  </div>
</div></section>`;
  for (const k of TXT_FORM) sugestoes($('#' + k), k);
  $('#guincho').innerHTML = opcoesGuincho(null);
  $('#guincho').addEventListener('change', () => { atualizarMotorista(true); updateTicket(); });
  $('#motorista').addEventListener('change', () => { atualizarTroca(); updateTicket(); });
  $('#fConf').addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (!b) return; formConf[b.dataset.k] = !formConf[b.dataset.k]; dirty = true; updateTicket(); });
  const frm = $('#frm');
  frm.addEventListener('input', e => {
    if (TXT_FORM.includes(e.target.id)) { const p = e.target.selectionStart; e.target.value = e.target.value.toUpperCase(); try { e.target.setSelectionRange(p, p); } catch (_) {} }
    dirty = true; updateTicket();
  });
  frm.addEventListener('change', updateTicket);
  frm.addEventListener('submit', salvar);
  frm.addEventListener('keydown', e => { if (e.key === 'Enter' && e.ctrlKey) frm.requestSubmit(); });
  $('#cancelBtn').onclick = () => resetForm();
  $('#clearBtn').onclick = () => resetForm(!editId);
  $('#tb').addEventListener('click', async e => {
    const b = e.target.closest('button'); if (!b) return; const id = b.closest('tr').dataset.id;
    const r = Dados.lista().find(x => x.id === id); if (!r) return;
    if (b.dataset.k) { if (podeEditar(r)) aposEnvio(await Dados.conf(id, b.dataset.k, !r.conf[b.dataset.k]), 'Confirmação atualizada'); return; }
    switch (b.dataset.a) {
      case 'hist': return showHist(id);
      case 'msg': return copyMsg(id);
      case 'editar':
        if (dirty && !await A.dialog('Descartar o que está no formulário?', '<p>Há alterações no formulário que ainda não foram salvas.</p>', [['Continuar editando', false], ['Descartar', true, 'pri']])) return;
        return startEdit(id);
      case 'lixeira':
        if (!await A.dialog('Mover para a lixeira?', `<p>Atendimento <b>${A.esc(r.placa)}</b> de ${A.esc(dBR(r.data))} (${A.esc(R(total(r)))}). Ele pode ser restaurado depois pela Lixeira. Nada é apagado.</p>`, [['Cancelar', false], ['Mover para a lixeira', true, 'pri']])) return;
        if (await aposEnvio(await Dados.lixeira(id), 'Movido para a lixeira') && editId === id) resetForm();
        return;
      case 'restaurar': return aposEnvio(await Dados.restaurar(id), 'Restaurado');
    }
  });
  for (const id of ['q', 'de', 'ate']) $('#' + id).addEventListener('input', () => { limit = PAGE; render(); });
  const tg = (id, set) => $('#' + id).onclick = e => { const v = set(); e.currentTarget.setAttribute('aria-pressed', v); limit = PAGE; render(); };
  tg('tgMeus', () => soMeus = !soMeus); tg('tgPend', () => showPend = !showPend); tg('tgLix', () => showLix = !showLix);
  if (gestor) tg('tgEdit', () => soEdit = !soEdit);
  showPend = soEdit = soMeus = showLix = false;
  const vindo = sessionStorage.getItem('guinchos-filtro'); sessionStorage.removeItem('guinchos-filtro');
  if (vindo === 'pend') { showPend = true; $('#tgPend').setAttribute('aria-pressed', 'true'); }
  if (vindo === 'edit' && gestor) { soEdit = true; $('#tgEdit').setAttribute('aria-pressed', 'true'); }
  if (vindo) setTimeout(() => $('#tb').closest('section').scrollIntoView(), 50);
  $('#moreBtn').onclick = () => { limit += PAGE; render(); };
  $('#kPendBox').onclick = () => { showPend = !showPend; $('#tgPend').setAttribute('aria-pressed', showPend); limit = PAGE; render(); };
  $('#expCsv').onclick = () => exportar('csv'); $('#expXlsx').onclick = () => exportar('xlsx');
  if (gestor) { $('#impBtn').onclick = () => $('#impFile').click(); $('#impFile').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) importar(f); }; }
  resetForm(); render();
}
window.TelaAtendimentos = {
  montar,
  atualizar() { if (el?.isConnected) { render(); updateTicket(); } },
  cadastrosMudaram() {
    if (!el?.isConnected) return;
    const g = $('#guincho').value, m = $('#motorista').value;
    $('#guincho').innerHTML = opcoesGuincho(g); $('#guincho').value = g;
    if (!editId) { const sugAntes = $('#motorista').dataset.sugerido; atualizarMotorista(m === sugAntes || !m); } else { $('#motorista').innerHTML = opcoesMotorista(g, m); }
    render();
  },
  temAlteracao: () => dirty
};
})();
