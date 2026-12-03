/* Área do gestor: painel, dias trabalhados, auditoria e cadastros (guinchos, motoristas, valores padrão). */
(() => {
'use strict';
const C = window.Core;
const { R, N, dBR, total, dist, custo, pend, isCol, CONF } = C;
let A;
const esc = s => A.esc(s);
const iso = d => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 10); };
const addDias = (s, n) => { const d = new Date(s + 'T12:00'); d.setDate(d.getDate() + n); return iso(d); };
const diasEntre = (a, b) => Math.round((new Date(b + 'T12:00') - new Date(a + 'T12:00')) / 864e5) + 1;
const pct = (a, b) => b ? (a - b) / Math.abs(b) * 100 : null;

/* ================= PAINEL ================= */
function periodo(tipo, de, ate) {
  const h = A.hoje(), d = new Date(h + 'T12:00');
  if (tipo === 'hoje') return [h, h];
  if (tipo === '7d') return [addDias(h, -6), h];
  if (tipo === '30d') return [addDias(h, -29), h];
  if (tipo === 'mes') return [h.slice(0, 8) + '01', h];
  if (tipo === 'mesant') { const p = new Date(d.getFullYear(), d.getMonth() - 1, 1), u = new Date(d.getFullYear(), d.getMonth(), 0); return [iso(p), iso(u)]; }
  return [de || h, ate || h];
}
function resumo(lista) {
  const n = lista.length, t = lista.reduce((s, r) => s + total(r), 0), b = lista.reduce((s, r) => s + (r.bruto || 0), 0);
  const comBruto = lista.filter(r => r.bruto != null);
  const fuel = lista.filter(r => dist(r) != null && r.litros > 0), fd = fuel.reduce((s, r) => s + dist(r), 0), fl = fuel.reduce((s, r) => s + r.litros, 0);
  return {
    n, t, b, dif: comBruto.reduce((s, r) => s + (r.bruto - total(r)), 0), ticket: n ? t / n : null,
    km: lista.reduce((s, r) => s + (r.kmTotal || 0), 0), custo: lista.reduce((s, r) => s + (custo(r) || 0), 0),
    kml: fl ? fd / fl : null, pend: lista.filter(pend).length,
    edit: lista.filter(r => r.edicoes > 0 && (r.revisadoEdicoes ?? 0) < r.edicoes).length
  };
}
function variacao(a, b, inverso) {
  const p = pct(a, b); if (p == null || !isFinite(p)) return '<span class="var">sem comparação</span>';
  const bom = inverso ? p < 0 : p > 0, cls = Math.abs(p) < 0.5 ? '' : bom ? 'up' : 'down';
  return `<span class="var ${cls}">${p > 0 ? '▲' : p < 0 ? '▼' : '='} ${N(Math.abs(p), 0)}% vs período anterior</span>`;
}
function barras(titulo, linhas, fmt) {
  const mx = Math.max(1, ...linhas.map(l => l[1]));
  return `<div class="card"><h3 class="h3">${esc(titulo)}</h3>${linhas.length ? `<div class="bars">${linhas.map(([k, v, extra]) =>
    `<div class="b"><span class="k" title="${esc(k)}">${esc(k)}</span><div class="track"><div class="fill" style="width:${(v / mx * 100).toFixed(1)}%"></div></div><span class="v">${esc(fmt(v))}${extra ? ' · ' + esc(extra) : ''}</span></div>`).join('')}</div>` : '<p class="note">Sem dados no período.</p>'}</div>`;
}
function agrupar(lista, chave) {
  const m = new Map();
  for (const r of lista) { const k = chave(r) || '(sem)'; const o = m.get(k) || { n: 0, t: 0 }; o.n++; o.t += total(r); m.set(k, o); }
  return [...m.entries()].sort((a, b) => b[1].t - a[1].t).slice(0, 10).map(([k, o]) => [k, o.t, o.n + ' at.']);
}
function alertasDe(r, todos) {
  const out = C.alerts(r, todos, r.id);
  return out.length ? out : null;
}
function painel(el) {
  el.innerHTML = `<section class="band"><div class="wrap">
    <div class="row" style="justify-content:space-between;margin-bottom:14px;align-items:end">
      <h2 style="font-size:34px">Painel</h2>
      <div class="row">
        <div class="seg" id="pPer">${[['hoje', 'Hoje'], ['7d', '7 dias'], ['mes', 'Este mês'], ['mesant', 'Mês anterior'], ['30d', '30 dias'], ['custom', 'Escolher']].map(([v, l]) => `<button type="button" data-p="${v}" aria-pressed="${v === 'mes'}">${l}</button>`).join('')}</div>
        <span id="pCustom" class="row hidden"><input type="date" id="pDe" style="width:auto"><input type="date" id="pAte" style="width:auto"></span>
      </div>
    </div>
    <p class="note" id="pDesc" style="margin-top:0"></p>
    <div id="pKpis" class="kgrid"></div>
    <div class="g2" id="pGraf"></div>
    <div class="card" style="margin-top:18px"><h3 class="h3">Precisa de atenção</h3><div id="pAten"></div></div>
  </div></section>`;
  let tipo = 'mes';
  const desenhar = () => {
    if (!el.isConnected) return;
    const [de, ate] = periodo(tipo, el.querySelector('#pDe').value, el.querySelector('#pAte').value);
    const dias = diasEntre(de, ate), ade = addDias(de, -dias), aate = addDias(de, -1);
    const todos = Dados.lista().filter(r => !r.excluido);
    const no = (a, b) => todos.filter(r => r.data >= a && r.data <= b);
    const L = no(de, ate), P = no(ade, aate), s = resumo(L), p = resumo(P);
    el.querySelector('#pDesc').textContent = `${dBR(de)} a ${dBR(ate)} (${dias} dia${dias > 1 ? 's' : ''}) · comparação com ${dBR(ade)} a ${dBR(aate)}`;
    const k = (rot, val, v, link, alerta) => `<div class="kcard${link ? ' link' : ''}${alerta ? ' alerta' : ''}" ${link ? `data-ir="${link}"` : ''}><span>${rot}</span><b>${val}</b>${v || ''}</div>`;
    el.querySelector('#pKpis').innerHTML = [
      k('Atendimentos', N(s.n, 0), variacao(s.n, p.n)), k('Total calculado', R(s.t), variacao(s.t, p.t)),
      k('Bruto informado', R(s.b), variacao(s.b, p.b)), k('Bruto − calculado', R(s.dif), '<span class="var">só onde há bruto</span>'),
      k('Valor médio', R(s.ticket), variacao(s.ticket, p.ticket)), k('KM cobrados', N(s.km, 0), variacao(s.km, p.km)),
      k('Custo combustível', R(s.custo || null), variacao(s.custo, p.custo, true)), k('Média km/l', N(s.kml, 2), ''),
      k('Sem confirmação', s.n ? N(s.pend, 0) : '—', s.n ? `<span class="var">${s.pend ? 'ver na lista →' : 'todos confirmados'}</span>` : '<span class="var">nenhum atendimento</span>', s.pend ? 'pend' : '', s.pend > 0),
      k('Editadas sem revisão', N(s.edit, 0), `<span class="var">${s.edit ? 'ver na lista →' : 'nada a revisar'}</span>`, s.edit ? 'edit' : '', s.edit > 0)
    ].join('');
    // evolução: por dia (até 62 dias) ou por mês
    const porDia = dias <= 62, ev = new Map();
    if (porDia) for (let i = 0; i < dias; i++) ev.set(addDias(de, i), 0);
    for (const r of L) { const kk = porDia ? r.data : r.data.slice(0, 7); ev.set(kk, (ev.get(kk) || 0) + total(r)); }
    const evol = [...ev.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    const mx = Math.max(1, ...evol.map(e => e[1]));
    const colunas = `<div class="card"><h3 class="h3">Total por ${porDia ? 'dia' : 'mês'}</h3><div class="cols" style="--n:${evol.length}">${evol.map(([kk, v]) =>
      `<div class="col" title="${esc((porDia ? dBR(kk) : kk) + ': ' + R(v))}"><div class="cbar" style="height:${(v / mx * 100).toFixed(1)}%"></div></div>`).join('')}</div>
      <div class="cols-leg"><span>${esc(porDia ? dBR(evol[0]?.[0]) : evol[0]?.[0] || '')}</span><span>${esc(porDia ? dBR(evol.at(-1)?.[0]) : evol.at(-1)?.[0] || '')}</span></div></div>`;
    const conf = CONF.map(([kk, l]) => { const ap = L.filter(r => kk !== 'sga' || isCol(r)); return [l, ap.filter(r => !(r.conf || {})[kk]).length, ap.length + ' aplicáveis']; });
    el.querySelector('#pGraf').innerHTML = colunas +
      barras('Por base de guincho', agrupar(L, r => r.guinchoId ? A.nomeGuincho(r.guinchoId) : r.base), R) +
      barras('Por atendente', agrupar(L, r => A.nm(r.criadoPor)), R) +
      barras('Por motorista', agrupar(L.filter(r => r.motoristaId), r => A.nomeMotorista(r.motoristaId)), R) +
      barras('Por evento', agrupar(L, r => r.evento), R) +
      barras('Confirmações que faltam', conf, v => N(v, 0) + ' faltando');
    const at = [];
    for (const r of L) {
      const motivos = [];
      if (r.edicoes > 0 && (r.revisadoEdicoes ?? 0) < r.edicoes) motivos.push('editada sem revisão');
      const al = alertasDe(r, todos); if (al) motivos.push(...al);
      if (r.motivoTroca) motivos.push('fora da fila: ' + r.motivoTroca);
      if (motivos.length) at.push([r, motivos]);
    }
    el.querySelector('#pAten').innerHTML = at.length ? `<ul class="aten">${at.slice(0, 50).map(([r, m]) =>
      `<li><span class="plate">${esc(r.placa)}</span> <span class="note">${esc(dBR(r.data))} · ${esc(A.nm(r.criadoPor))}</span><div>${m.map(x => `<div class="al" style="margin-top:4px">${esc(x)}</div>`).join('')}</div></li>`).join('')}</ul>` : '<p class="note">Nada fora do normal no período.</p>';
  };
  el.querySelector('#pPer').addEventListener('click', e => {
    const b = e.target.closest('[data-p]'); if (!b) return; tipo = b.dataset.p;
    el.querySelectorAll('#pPer button').forEach(x => x.setAttribute('aria-pressed', x === b));
    el.querySelector('#pCustom').classList.toggle('hidden', tipo !== 'custom');
    if (tipo === 'custom' && !el.querySelector('#pDe').value) { el.querySelector('#pDe').value = A.hoje().slice(0, 8) + '01'; el.querySelector('#pAte').value = A.hoje(); }
    desenhar();
  });
  el.querySelector('#pDe').oninput = desenhar; el.querySelector('#pAte').oninput = desenhar;
  el.querySelector('#pKpis').addEventListener('click', e => { const c = e.target.closest('[data-ir]'); if (c) { sessionStorage.setItem('guinchos-filtro', c.dataset.ir); location.hash = '#atendimentos'; } });
  desenhar();
  return { atualizar: desenhar };
}

/* ================= DIAS TRABALHADOS ================= */
function diasTrab(el) {
  const mesAtual = A.hoje().slice(0, 7);
  el.innerHTML = `<section class="band"><div class="wrap">
    <div class="row" style="justify-content:space-between;margin-bottom:14px;align-items:end">
      <h2 style="font-size:34px">Dias trabalhados</h2>
      <label style="flex-direction:row;align-items:center;gap:8px">Mês<input type="month" id="dMes" value="${mesAtual}" style="width:auto"></label>
    </div>
    <p class="note" style="margin-top:0">Cada quadrado é um dia. Preenchido = a pessoa entrou no sistema; o número é quantos atendimentos registrou. Passe o mouse para ver os horários.</p>
    <div class="card" id="dBox"><p class="note">Carregando…</p></div>
  </div></section>`;
  const carregar = async () => {
    const mes = el.querySelector('#dMes').value || mesAtual;
    const [y, m] = mes.split('-').map(Number), ndias = new Date(y, m, 0).getDate();
    const de = `${mes}-01`, ate = `${mes}-${String(ndias).padStart(2, '0')}`;
    const box = el.querySelector('#dBox');
    if (!navigator.onLine) { box.innerHTML = '<p class="note">Esta tela precisa de internet.</p>'; return; }
    const { data, error } = await A.sb.from('dias_trabalhados').select('*').gte('dia', de).lte('dia', ate);
    if (error) { box.innerHTML = '<p class="note">Não foi possível carregar.</p>'; return; }
    const pessoas = A.cad.perfis.filter(p => p.ativo || data.some(d => d.usuario_id === p.id)).sort((a, b) => a.nome.localeCompare(b.nome));
    const hora = t => t ? new Date(t).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '';
    const hoje = A.hoje();
    const cab = Array.from({ length: ndias }, (_, i) => { const d = new Date(y, m - 1, i + 1); return `<span class="dh ${d.getDay() === 0 ? 'dom' : ''}">${i + 1}</span>`; }).join('');
    box.innerHTML = `<div class="scroll"><div class="cal" style="--n:${ndias}">
      <div class="cal-row cal-head"><span class="cal-nome"></span><span class="cal-dias">${cab}</span><span class="cal-tot">Dias</span><span class="cal-tot">Atend.</span><span class="cal-ult">Último acesso</span></div>
      ${pessoas.map(p => {
        const meus = new Map(data.filter(d => d.usuario_id === p.id).map(d => [d.dia, d]));
        const cel = Array.from({ length: ndias }, (_, i) => {
          const dia = `${mes}-${String(i + 1).padStart(2, '0')}`, d = meus.get(dia);
          if (!d) return `<span class="dc ${dia > hoje ? 'fut' : ''}"></span>`;
          return `<span class="dc on" title="${esc(dBR(dia))}: ${esc(hora(d.primeiro_em))} às ${esc(hora(d.ultimo_em))} · ${d.atendimentos} atendimento(s)">${d.atendimentos || ''}</span>`;
        }).join('');
        const tot = [...meus.values()].reduce((s, d) => s + Number(d.atendimentos || 0), 0);
        return `<div class="cal-row"><span class="cal-nome"><b>${esc(p.nome)}</b><span class="note">${p.papel === 'gestor' ? 'gestor' : 'atendente'}</span></span><span class="cal-dias">${cel}</span>
          <span class="cal-tot"><b>${meus.size}</b></span><span class="cal-tot"><b>${tot}</b></span><span class="cal-ult note">${esc(A.quando(p.ultimo_acesso))}</span></div>`;
      }).join('')}
    </div></div>`;
  };
  el.querySelector('#dMes').onchange = carregar;
  carregar();
  return { atualizar: () => {} };
}

/* ================= AUDITORIA ================= */
const ACOES = {
  entrou: 'entrou', saiu: 'saiu', sessao_expirada: 'sessão expirou (3h sem uso)', primeiro_acesso_do_dia: 'primeiro acesso do dia',
  exportou: 'exportou planilha', importou: 'importou CSV', backup_baixado: 'baixou backup', senha_errada: 'errou a senha',
  login_bloqueado: 'login bloqueado', usuario_criado: 'criou usuário', senha_redefinida: 'criou senha provisória',
  usuario_bloqueado: 'bloqueou usuário', usuario_desbloqueado: 'desbloqueou usuário', usuario_alterado: 'alterou usuário',
  primeiro_gestor_criado: 'instalação: gestor criado', codigo_instalacao_incorreto: 'código de instalação incorreto'
};
function auditoria(el) {
  el.innerHTML = `<section class="band"><div class="wrap">
    <h2 style="font-size:34px;margin-bottom:14px">Auditoria</h2>
    <div class="tools" style="grid-template-columns:repeat(auto-fill,minmax(180px,1fr))">
      <label>Pessoa<select id="aUser"><option value="">Todas</option>${A.cad.perfis.map(p => `<option value="${esc(p.id)}">${esc(p.nome)}</option>`).join('')}</select></label>
      <label>Ação<select id="aAcao"><option value="">Todas</option>${Object.entries(ACOES).map(([k, v]) => `<option value="${k}">${esc(v)}</option>`).join('')}</select></label>
      <label>De<input type="date" id="aDe"></label><label>Até<input type="date" id="aAte"></label>
    </div>
    <p class="note">Registro permanente: ninguém consegue alterar nem apagar. Alterações em atendimentos ficam no histórico de cada atendimento.</p>
    <div class="card tbl" style="padding:6px 10px"><div class="scroll"><table class="stack"><thead><tr><th>Quando</th><th>Quem</th><th>O quê</th><th>Detalhe</th></tr></thead><tbody id="aTb"></tbody></table></div>
    <div class="row" style="justify-content:center;padding:10px"><button class="btn sm" id="aMais">Carregar mais</button></div></div>
  </div></section>`;
  let pagina = 0; const P = 100;
  const carregar = async (mais) => {
    if (!navigator.onLine) { el.querySelector('#aTb').innerHTML = '<tr><td colspan="4" class="empty">Esta tela precisa de internet.</td></tr>'; return; }
    pagina = mais ? pagina + 1 : 0;
    let q = A.sb.from('auditoria').select('*').order('em', { ascending: false }).range(pagina * P, pagina * P + P - 1);
    const u = el.querySelector('#aUser').value, ac = el.querySelector('#aAcao').value, de = el.querySelector('#aDe').value, ate = el.querySelector('#aAte').value;
    if (u) q = q.eq('usuario_id', u); if (ac) q = q.eq('acao', ac);
    if (de) q = q.gte('em', de + 'T00:00:00-03:00'); if (ate) q = q.lte('em', ate + 'T23:59:59-03:00');
    const { data, error } = await q;
    if (error) { A.toast('Não foi possível carregar a auditoria'); return; }
    const det = r => {
      const d = r.detalhe || {}, partes = [];
      if (r.alvo_id && r.acao.startsWith('usuario') || r.acao === 'senha_redefinida') partes.push('usuário: ' + (d.usuario || A.nm(r.alvo_id)));
      if (d.papel) partes.push('papel: ' + d.papel); if (d.nome) partes.push('nome: ' + d.nome);
      if (d.tipo) partes.push(d.tipo.toUpperCase()); if (d.linhas != null) partes.push(d.linhas + ' linhas');
      return partes.join(' · ');
    };
    const html = data.map(r => `<tr><td style="white-space:nowrap">${esc(A.quando(r.em))}</td><td>${esc(r.usuario_id ? A.nm(r.usuario_id) : '—')}</td>
      <td>${esc(ACOES[r.acao] || r.acao)}</td><td class="note">${esc(det(r))}</td></tr>`).join('');
    const tb = el.querySelector('#aTb');
    tb.innerHTML = (mais ? tb.innerHTML : '') + (html || (mais ? '' : '<tr><td colspan="4" class="empty">Nenhum registro.</td></tr>'));
    el.querySelector('#aMais').classList.toggle('hidden', data.length < P);
  };
  for (const id of ['aUser', 'aAcao', 'aDe', 'aAte']) el.querySelector('#' + id).onchange = () => carregar(false);
  el.querySelector('#aMais').onclick = () => carregar(true);
  carregar(false);
  return { atualizar: () => {} };
}

/* ================= CADASTROS ================= */
function cadastros(el) {
  el.innerHTML = `<section class="band"><div class="wrap">
    <h2 style="font-size:34px;margin-bottom:14px">Cadastros</h2>
    <div class="g2">
      <div class="card">
        <h3 class="h3">Bases de guincho e ordem dos motoristas</h3>
        <p class="note" style="margin-top:0">A fila segue a ordem abaixo: depois de quem fez o último serviço vem o próximo da lista; depois do último, volta ao primeiro. Motorista desativado sai da fila, mas o histórico dele continua.</p>
        <form id="gNovo" class="row" novalidate><input id="gNome" placeholder="Nome da base (ex.: ALAGOINHAS)" maxlength="60" style="flex:1"><button class="btn pri" type="submit">Adicionar base</button></form>
        <div id="gLista" style="margin-top:14px"></div>
      </div>
      <div class="card">
        <h3 class="h3">Valores padrão</h3>
        <p class="note" style="margin-top:0">Usados para preencher um atendimento novo. O atendente pode mudar no formulário.</p>
        <form id="cfgForm" class="f" novalidate>
          <label>R$ por KM<input id="cKm" inputmode="decimal"><span class="hint" id="cKmH"></span></label>
          <label>R$ saída<input id="cSaida" inputmode="decimal"><span class="hint" id="cSaidaH"></span></label>
          <label>Sessão (horas sem uso)<input id="cHoras" inputmode="numeric"><span class="hint">depois disso pede a senha</span></label>
        </form>
        <div class="row" style="margin-top:12px"><button class="btn pri" id="cfgSalvar" type="button">Salvar valores</button></div>
      </div>
    </div>
  </div></section>`;
  const $ = s => el.querySelector(s);
  const desenhar = () => {
    if (!el.isConnected) return;
    const gs = [...A.cad.guinchos].sort((a, b) => (b.ativo - a.ativo) || a.nome.localeCompare(b.nome));
    $('#gLista').innerHTML = gs.length ? gs.map(g => {
      const ms = A.cad.motoristas.filter(m => m.guincho_id === g.id).sort((a, b) => (b.ativo - a.ativo) || a.ordem - b.ordem || a.nome.localeCompare(b.nome));
      const prox = A.cad.fila.find(f => f.guincho_id === g.id)?.proximo_motorista_id;
      return `<div class="gbox ${g.ativo ? '' : 'off'}" data-g="${esc(g.id)}">
        <div class="row" style="justify-content:space-between"><b class="gnome">${esc(g.nome)}</b>
          <div class="acts"><button class="btn sm" data-a="renG">Renomear</button><button class="btn sm ${g.ativo ? 'danger' : ''}" data-a="togG">${g.ativo ? 'Desativar' : 'Reativar'}</button></div></div>
        <ol class="mlist">${ms.map((m, i) => `<li data-m="${esc(m.id)}" class="${m.ativo ? '' : 'off'}"><span>${m.ativo ? `<b>${i + 1}.</b>` : '–'} ${esc(m.nome)} ${m.id === prox ? '<span class="pill g">próximo</span>' : ''}${m.ativo ? '' : ' <span class="note">(desativado)</span>'}</span>
          <span class="acts">${m.ativo ? `<button class="btn sm" data-a="sobe" ${i === 0 ? 'disabled' : ''} aria-label="Subir">↑</button><button class="btn sm" data-a="desce" ${i === ms.filter(x => x.ativo).length - 1 ? 'disabled' : ''} aria-label="Descer">↓</button>` : ''}
          <button class="btn sm" data-a="renM">Renomear</button><button class="btn sm ${m.ativo ? 'danger' : ''}" data-a="togM">${m.ativo ? 'Desativar' : 'Reativar'}</button></span></li>`).join('') || '<li class="note">Nenhum motorista.</li>'}</ol>
        ${g.ativo ? `<form class="row mNovo" novalidate><input placeholder="Nome do motorista" maxlength="60" style="flex:1"><button class="btn sm" type="submit">Adicionar motorista</button></form>` : ''}
      </div>`;
    }).join('') : '<p class="note">Nenhuma base cadastrada.</p>';
  };
  const ok = (res, msg) => { if (res.error) { A.toast(res.error.code === '23505' ? 'Esse nome já existe.' : 'Não foi possível salvar.'); return false; } if (msg) A.toast(msg); A.recarregarCadastros(); return true; };
  $('#gNovo').onsubmit = async e => {
    e.preventDefault(); const nome = $('#gNome').value.trim(); if (nome.length < 2) return A.toast('Informe o nome da base');
    if (ok(await A.sb.from('guinchos').insert({ nome }), 'Base adicionada')) $('#gNome').value = '';
  };
  $('#gLista').addEventListener('submit', async e => {
    e.preventDefault(); const f = e.target.closest('.mNovo'); if (!f) return;
    const gid = f.closest('[data-g]').dataset.g, nome = f.querySelector('input').value.trim();
    if (nome.length < 2) return A.toast('Informe o nome do motorista');
    const ordem = Math.max(0, ...A.cad.motoristas.filter(m => m.guincho_id === gid).map(m => m.ordem)) + 1;
    ok(await A.sb.from('motoristas').insert({ guincho_id: gid, nome, ordem }), 'Motorista adicionado');
  });
  $('#gLista').addEventListener('click', async e => {
    const b = e.target.closest('button[data-a]'); if (!b) return;
    const gid = b.closest('[data-g]').dataset.g, mid = b.closest('[data-m]')?.dataset.m;
    const g = A.cad.guinchos.find(x => x.id === gid), m = A.cad.motoristas.find(x => x.id === mid);
    const renomear = async (atual, tabela, id) => {
      const okd = await A.dialog('Renomear', `<label>Novo nome<input id="rnNome" value="${esc(atual)}" maxlength="60"></label>`, [['Cancelar', false], ['Salvar', true, 'pri']]);
      const nome = document.querySelector('#rnNome')?.value.trim();
      if (okd && nome && nome.length >= 2) ok(await A.sb.from(tabela).update({ nome }).eq('id', id), 'Nome atualizado');
    };
    switch (b.dataset.a) {
      case 'renG': return renomear(g.nome, 'guinchos', gid);
      case 'renM': return renomear(m.nome, 'motoristas', mid);
      case 'togG': return ok(await A.sb.from('guinchos').update({ ativo: !g.ativo }).eq('id', gid), g.ativo ? 'Base desativada' : 'Base reativada');
      case 'togM': {
        const ordem = m.ativo ? m.ordem : Math.max(0, ...A.cad.motoristas.filter(x => x.guincho_id === gid).map(x => x.ordem)) + 1;
        return ok(await A.sb.from('motoristas').update({ ativo: !m.ativo, ordem }).eq('id', mid), m.ativo ? 'Motorista desativado' : 'Motorista reativado (no fim da fila)');
      }
      case 'sobe': case 'desce': {
        const ativos = A.cad.motoristas.filter(x => x.guincho_id === gid && x.ativo).sort((a, b) => a.ordem - b.ordem || a.nome.localeCompare(b.nome));
        const i = ativos.findIndex(x => x.id === mid), j = b.dataset.a === 'sobe' ? i - 1 : i + 1; if (j < 0 || j >= ativos.length) return;
        [ativos[i], ativos[j]] = [ativos[j], ativos[i]];
        const res = await Promise.all(ativos.map((x, k) => x.ordem === k + 1 ? { error: null } : A.sb.from('motoristas').update({ ordem: k + 1 }).eq('id', x.id)));
        return ok(res.find(r => r.error) || { error: null });
      }
    }
  });
  const cfg = A.cad.config;
  $('#cKm').value = C.numToInput(+cfg.valor_km_padrao || 4); $('#cSaida').value = C.numToInput(+cfg.saida_padrao || 250); $('#cHoras').value = cfg.sessao_inatividade_horas || 3;
  const hint = (i, h) => { const p = C.parseBR($(i).value); $(h).textContent = p.ok ? (p.v == null ? '' : '= ' + R(p.v)) : p.msg; $(h).className = 'hint' + (p.ok ? '' : ' bad'); };
  $('#cKm').oninput = () => hint('#cKm', '#cKmH'); $('#cSaida').oninput = () => hint('#cSaida', '#cSaidaH'); hint('#cKm', '#cKmH'); hint('#cSaida', '#cSaidaH');
  $('#cfgSalvar').onclick = async () => {
    const km = C.parseBR($('#cKm').value), sa = C.parseBR($('#cSaida').value), h = +$('#cHoras').value;
    if (!km.ok || km.v == null || !sa.ok || sa.v == null) return A.toast('Confira os valores');
    if (!(h >= 1 && h <= 24)) return A.toast('A sessão deve expirar entre 1 e 24 horas');
    const agora = new Date().toISOString();
    const res = await Promise.all([['valor_km_padrao', km.v], ['saida_padrao', sa.v], ['sessao_inatividade_horas', h]]
      .map(([chave, valor]) => A.sb.from('config').update({ valor, atualizado_em: agora, atualizado_por: A.perfil.id }).eq('chave', chave)));
    ok(res.find(r => r.error) || { error: null }, 'Valores salvos');
  };
  desenhar();
  return { atualizar: desenhar };
}

window.TelasGestor = {
  painel: (el, app) => { A = app; return painel(el); },
  dias: (el, app) => { A = app; return diasTrab(el); },
  auditoria: (el, app) => { A = app; return auditoria(el); },
  cadastros: (el, app) => { A = app; return cadastros(el); }
};
})();
