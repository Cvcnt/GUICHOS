/* Regras de negócio puras (sem DOM, sem banco). Usado pela interface e pelos testes. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Core = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const TXT = ['plantonista', 'placa', 'evento', 'associado', 'origem', 'destino', 'prestador', 'base'];
  const NUM = ['kmTotal', 'valorKm', 'saida', 'bruto', 'kmIni', 'kmFim', 'litros', 'precoLitro'];
  const TIPOS = ['CARRO', 'MOTO', 'UTILITÁRIO'];
  const LBL = {
    data: 'Data', plantonista: 'Plantonista', placa: 'Placa', evento: 'Evento', associado: 'Associado',
    origem: 'Origem', destino: 'Destino', prestador: 'Prestador', base: 'Base', tipo: 'Tipo',
    kmTotal: 'KM total', valorKm: 'R$/KM', saida: 'Saída', bruto: 'Bruto', kmIni: 'KM inicial',
    kmFim: 'KM final', litros: 'Litros', precoLitro: 'Preço/L'
  };
  const MONEY = new Set(['valorKm', 'saida', 'bruto', 'precoLitro']);
  const CONF = [['guilherme', 'Enviado p/ Guilherme'], ['grupo', 'Enviado p/ grupo'], ['planilha', 'Na planilha'], ['sga', 'Registrado no SGA']];

  /* ---------- formatação ---------- */
  const R = v => v == null || !isFinite(v) ? '—' : v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const N = (v, d = 1) => v == null || !isFinite(v) ? '—' : v.toLocaleString('pt-BR', { maximumFractionDigits: d });
  const dBR = iso => iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '';
  const stripAccents = s => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '');

  /* ---------- números no padrão brasileiro, sem adivinhação silenciosa ---------- */
  function parseBR(raw) {
    const s = String(raw ?? '').trim().replace(/^R\$\s*/i, '').replace(/\s/g, '');
    if (!s) return { ok: true, v: null };
    if (s.startsWith('-')) return { ok: false, msg: 'Não pode ser negativo' };
    if (s.includes(',')) {
      if (/^\d{1,3}(\.\d{3})+,\d+$/.test(s) || /^\d+,\d+$/.test(s)) return { ok: true, v: +s.replace(/\./g, '').replace(',', '.') };
      return { ok: false, msg: 'Formato inválido' };
    }
    if (/^\d+$/.test(s)) return { ok: true, v: +s };
    if (/^\d{1,3}(\.\d{3})+$/.test(s)) return { ok: true, v: +s.replace(/\./g, ''), amb: true };
    if (/^\d+\.\d{1,2}$/.test(s)) return { ok: true, v: +s, amb: true };
    return { ok: false, msg: 'Formato inválido' };
  }
  /* Número com ponto decimal (CSV separado por vírgula, padrão de exportação em inglês). */
  function parseDot(raw) {
    const s = String(raw ?? '').trim().replace(/^R\$\s*/i, '').replace(/\s/g, '');
    if (!s) return { ok: true, v: null };
    if (s.startsWith('-')) return { ok: false, msg: 'Não pode ser negativo' };
    if (/^\d+(\.\d+)?$/.test(s)) return { ok: true, v: +s };
    return { ok: false, msg: 'Formato inválido' };
  }
  /* Valor numérico vindo do banco/arquivo -> texto para o campo do formulário. */
  const numToInput = v => v == null ? '' : String(v).replace('.', ',');

  /* ---------- cálculos derivados (nunca armazenados) ---------- */
  const total = r => (r.kmTotal || 0) * (r.valorKm || 0) + (r.saida || 0);
  const dist = r => r.kmIni != null && r.kmFim != null && r.kmFim >= r.kmIni ? r.kmFim - r.kmIni : null;
  const media = r => { const d = dist(r); return d != null && r.litros > 0 ? d / r.litros : null; };
  const l100 = r => { const d = dist(r); return d > 0 && r.litros > 0 ? r.litros / d * 100 : null; };
  const custo = r => r.litros > 0 && r.precoLitro > 0 ? r.litros * r.precoLitro : null;
  const isCol = r => /COLIS/.test(stripAccents(r.evento).toUpperCase());
  const confs = r => CONF.filter(([k]) => k !== 'sga' || isCol(r));
  const pend = r => confs(r).some(([k]) => !(r.conf || {})[k]);
  function median(a) {
    if (!a.length) return null;
    a = [...a].sort((x, y) => x - y);
    const m = a.length >> 1;
    return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
  }

  /* ---------- validação do formulário ---------- */
  function validate(r, numErrs = {}) {
    const errs = { ...numErrs };
    if (!r.data) errs.data = 'Informe a data';
    else if (!/^\d{4}-\d{2}-\d{2}$/.test(r.data)) errs.data = 'Data inválida';
    if (!r.placa) errs.placa = 'Informe a placa';
    if (r.kmIni != null && r.kmFim != null && r.kmFim < r.kmIni) errs.kmFim = 'KM final menor que o inicial';
    if (r.litros != null && !(r.litros > 0)) errs.litros = 'Litros deve ser maior que zero';
    return errs;
  }

  /* Alertas que não bloqueiam. `others` = atendimentos já gravados (para a mediana). */
  function alerts(r, others, editId) {
    const al = [];
    const recent = others.filter(x => !x.excluido && x.id !== editId && x.valorKm > 0)
      .sort((a, b) => (b.criadoEm || '').localeCompare(a.criadoEm || '')).slice(0, 20).map(x => x.valorKm);
    const med = median(recent);
    if (med && r.valorKm > 0 && (r.valorKm > med * 2 || r.valorKm < med / 2))
      al.push(`R$/KM de ${R(r.valorKm)} está bem diferente do habitual (${R(med)}). Confira antes de salvar.`);
    const d = dist(r);
    if (d != null && r.kmTotal > 0 && Math.abs(r.kmTotal - d) > 10 && Math.abs(r.kmTotal - d) / Math.max(r.kmTotal, d) > .3)
      al.push(`KM cobrado (${N(r.kmTotal)}) e odômetro (${N(d)}) diferem bastante.`);
    if (r.bruto > 0 && total(r) > 0 && r.bruto < total(r) * .5)
      al.push(`Bruto (${R(r.bruto)}) menor que metade do total calculado.`);
    return al;
  }

  /* ---------- histórico ---------- */
  function diff(a, b) {
    const out = [];
    for (const k of ['data', 'tipo', ...TXT, ...NUM]) {
      const x = a[k] ?? null, y = b[k] ?? null;
      if (x === y || (x === '' && y == null) || (x == null && y === '')) continue;
      const f = v => v == null || v === '' ? 'vazio' : (NUM.includes(k) ? (MONEY.has(k) ? R(v) : N(v, 3)) : k === 'data' ? dBR(v) : v);
      out.push(`${LBL[k]}: ${f(x)} → ${f(y)}`);
    }
    for (const [k, l] of CONF) {
      if (!!(a.conf || {})[k] !== !!(b.conf || {})[k]) out.push(`${l}: ${(b.conf || {})[k] ? 'marcado' : 'desmarcado'}`);
    }
    return out.join('; ');
  }
  const histPush = (r, a, u, d, now = new Date().toISOString()) => [...(r?.hist || []), { a, u, t: now, d: d || '' }].slice(-40);

  /* ---------- filtros ---------- */
  function filterRows(rows, { q = '', de = '', ate = '', showPend = false, showLix = false } = {}) {
    q = q.trim().toUpperCase();
    return rows.filter(r => !!r.excluido === showLix)
      .filter(r => !showPend || pend(r))
      .filter(r => (!de || r.data >= de) && (!ate || r.data <= ate))
      .filter(r => !q || [...TXT, 'tipo'].some(k => String(r[k] || '').includes(q)) || dBR(r.data).includes(q))
      .sort((a, b) => (b.data || '').localeCompare(a.data || '') || (b.criadoEm || '').localeCompare(a.criadoEm || ''));
  }

  function groupReport(list, g) {
    const m = {};
    for (const r of list) {
      const k = g === 'mes' ? (r.data || '').slice(0, 7) : (r[g] || '(sem)');
      (m[k] ??= { n: 0, t: 0, km: 0 });
      m[k].n++; m[k].t += total(r); m[k].km += r.kmTotal || 0;
    }
    const e = Object.entries(m);
    e.sort(g === 'mes' ? (a, b) => b[0].localeCompare(a[0]) : (a, b) => b[1].t - a[1].t);
    return e;
  }

  /* ---------- exportação ---------- */
  const yn = v => v ? 'SIM' : 'NAO';
  function exportRows(list) {
    return list.map(r => {
      const c = r.conf || {}, m = media(r);
      return {
        'Data': dBR(r.data), 'Plantonista': r.plantonista, 'Placa': r.placa, 'Evento': r.evento, 'Associado': r.associado,
        'Origem': r.origem, 'Destino': r.destino, 'Prest./Guincho': r.prestador, 'Base guincho': r.base, 'Carro/Moto': r.tipo,
        'KM total': r.kmTotal, 'R$ por KM': r.valorKm, 'R$ saída': r.saida, 'Total calculado': total(r), 'R$ bruto': r.bruto,
        'KM inicial': r.kmIni, 'KM final': r.kmFim, 'KM percorridos': dist(r), 'Óleo (L)': r.litros,
        'Média km/l': m == null ? null : +m.toFixed(2), 'Preço/L': r.precoLitro, 'Custo combustível': custo(r),
        'Enviado Guilherme': yn(c.guilherme), 'Enviado grupo': yn(c.grupo), 'Planilha': yn(c.planilha),
        'SGA': isCol(r) ? yn(c.sga) : 'N/A'
      };
    });
  }
  function toCSV(rs) {
    if (!rs.length) return '﻿';
    const h = Object.keys(rs[0]);
    const cell = v => {
      if (v == null) return '';
      if (typeof v === 'number') v = String(+v.toFixed(4)).replace('.', ',');
      v = String(v);
      return /[;"\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
    };
    return '﻿' + [h.join(';'), ...rs.map(r => h.map(k => cell(r[k])).join(';'))].join('\r\n');
  }

  /* ---------- importação de CSV ---------- */
  function detectSep(t) {
    const first = t.split('\n')[0];
    return (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : ',';
  }
  function parseCSV(t, sep) {
    t = String(t).replace(/^﻿/, '');
    sep = sep || detectSep(t);
    const out = []; let row = [], cur = '', q = false;
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (q) { if (c === '"') { if (t[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true;
      else if (c === sep) { row.push(cur); cur = ''; }
      else if (c === '\n') { row.push(cur.replace(/\r$/, '')); out.push(row); row = []; cur = ''; }
      else cur += c;
    }
    if (cur || row.length) { row.push(cur.replace(/\r$/, '')); out.push(row); }
    return out.filter(r => r.some(c => c.trim()));
  }
  const norm = s => stripAccents(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  /* Ordem importa: o primeiro padrão que casar define a coluna. */
  const MAP = [
    ['data', /^data/], ['plantonista', /planton/], ['placa', /placa/], ['evento', /evento/], ['associado', /associad/],
    ['origem', /origem/], ['destino', /destino/], ['base', /^base/], ['prestador', /prest|guincho/], ['tipo', /carromoto|^tipo|^veiculo$/],
    ['kmIni', /kminic/], ['kmFim', /kmfin/], ['kmTotal', /^kmtotal$|^km$|^kmcobr/], ['valorKm', /porkm|valorkm/], ['saida', /saida/],
    ['bruto', /bruto/], ['precoLitro', /preco.*l|valorlitro/], ['litros', /oleo|litro/],
    ['c.guilherme', /guilherme/], ['c.grupo', /grupo/], ['c.planilha', /planilha/], ['c.sga', /sga/]
  ];
  function mapHeaders(header) {
    const used = new Set();
    return header.map(h => {
      const k = (MAP.find(([, re]) => re.test(norm(h))) || [null])[0];
      if (!k || used.has(k)) return null; // coluna repetida: vale a primeira
      used.add(k); return k;
    });
  }
  function parseDate(v) {
    v = String(v || '').trim();
    let m = v.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
    m = v.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    return '';
  }
  function normTipo(v) {
    const u = stripAccents(v).toUpperCase().trim();
    if (!u) return '';
    if (u.startsWith('CARR')) return 'CARRO';
    if (u.startsWith('MOT')) return 'MOTO';
    if (u.startsWith('UTIL')) return 'UTILITÁRIO';
    return '';
  }
  const dupKey = r => [r.data, r.placa, r.kmTotal ?? '', r.origem || ''].join('|');
  /*
   * Converte o texto de um CSV em atendimentos prontos para gravar.
   * Separador ';' => números no padrão brasileiro (1.250,50). Separador ',' => ponto decimal (1250.50).
   */
  function parseImport(text, existing = []) {
    const sep = detectSep(String(text).replace(/^﻿/, ''));
    const g = parseCSV(text, sep);
    if (g.length < 2) return { error: 'vazio' };
    const cols = mapHeaders(g[0]);
    if (!cols.includes('placa')) return { error: 'semPlaca' };
    const pnum = sep === ',' ? parseDot : parseBR;
    const seen = new Set(existing.map(dupKey)); // inclui a lixeira: não recria o que foi excluído
    const novos = [], erros = []; let dup = 0;
    g.slice(1).forEach((line, i) => {
      const r = { data: '', tipo: '', conf: {} };
      for (const k of TXT) r[k] = '';
      for (const k of NUM) r[k] = null;
      const probs = [];
      cols.forEach((k, j) => {
        if (!k) return;
        const v = (line[j] ?? '').trim();
        if (k.startsWith('c.')) r.conf[k.slice(2)] = /^s/i.test(v);
        else if (k === 'data') r.data = parseDate(v);
        else if (k === 'tipo') r.tipo = normTipo(v);
        else if (NUM.includes(k)) { const p = pnum(v); if (!p.ok) probs.push(`${LBL[k]} “${v}”`); r[k] = p.ok ? p.v : null; }
        else r[k] = v.toUpperCase();
      });
      if (!r.data) probs.unshift('sem data');
      if (!r.placa) probs.unshift('sem placa');
      if (probs.length) { erros.push({ linha: i + 2, motivo: probs.join(', ') }); return; }
      const key = dupKey(r);
      if (seen.has(key)) { dup++; return; }
      seen.add(key); novos.push(r);
    });
    return { novos, dup, erros, sep };
  }

  function whatsappMsg(r) {
    return [
      `ATENDIMENTO ${dBR(r.data)}`,
      `Placa: ${r.placa}${r.tipo ? ' (' + r.tipo + ')' : ''}`,
      r.evento && `Evento: ${r.evento}`,
      r.associado && `Associado: ${r.associado}`,
      (r.origem || r.destino) && `Percurso: ${r.origem || '?'} → ${r.destino || '?'}`,
      r.prestador && `Prestador: ${r.prestador}${r.base ? ' / ' + r.base : ''}`,
      `KM: ${N(r.kmTotal, 3)} | Total: ${R(total(r))}`,
      r.plantonista && `Plantonista: ${r.plantonista}`
    ].filter(Boolean).join('\n');
  }

  return {
    TXT, NUM, TIPOS, LBL, MONEY, CONF, R, N, dBR, parseBR, parseDot, numToInput,
    total, dist, media, l100, custo, isCol, confs, pend, median, validate, alerts,
    diff, histPush, filterRows, groupReport, exportRows, toCSV,
    detectSep, parseCSV, norm, MAP, mapHeaders, parseDate, normTipo, dupKey, parseImport, whatsappMsg
  };
});
