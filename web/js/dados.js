/* Camada de dados: Supabase + cópia no aparelho (IndexedDB) + fila de envio para quando faltar internet.
   Tudo que o usuário grava entra primeiro na fila do aparelho e é enviado assim que houver conexão. */
(() => {
'use strict';

/* ---------- IndexedDB mínimo (chave → valor) ---------- */
let dbp = null;
function idb() {
  return dbp ??= new Promise((ok, no) => {
    const r = indexedDB.open('guinchos', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
  });
}
async function kvGet(k) { try { const d = await idb(); return await new Promise((ok, no) => { const q = d.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); }); } catch (_) { return undefined; } }
async function kvSet(k, v) { try { const d = await idb(); await new Promise((ok, no) => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = ok; t.onerror = () => no(t.error); }); } catch (_) {} }
async function kvDel(k) { try { const d = await idb(); await new Promise(ok => { const t = d.transaction('kv', 'readwrite'); t.objectStore('kv').delete(k); t.oncomplete = ok; t.onerror = ok; }); } catch (_) {} }

/* ---------- conversão banco ⇄ app ---------- */
const NUMS = { kmTotal: 'km_total', valorKm: 'valor_km', saida: 'saida', bruto: 'bruto', kmIni: 'km_ini', kmFim: 'km_fim', litros: 'litros', precoLitro: 'preco_litro' };
const TXTS = ['plantonista', 'placa', 'evento', 'associado', 'origem', 'destino', 'prestador', 'base'];
const CONFS = ['guilherme', 'grupo', 'planilha', 'sga'];
const num = v => v == null || v === '' ? null : Number(v);
function deBanco(a) {
  const r = { id: a.id, data: a.data, tipo: a.tipo || '' };
  for (const k of TXTS) r[k] = a[k] || '';
  for (const [c, s] of Object.entries(NUMS)) r[c] = num(a[s]);
  r.conf = {}; for (const k of CONFS) r.conf[k] = !!a['conf_' + k];
  Object.assign(r, {
    guinchoId: a.guincho_id || null, motoristaId: a.motorista_id || null, motoristaSugeridoId: a.motorista_sugerido_id || null,
    motivoTroca: a.motivo_troca || '', criadoPor: a.criado_por, criadoEm: a.criado_em, criadoOfflineEm: a.criado_offline_em,
    atualizadoPor: a.atualizado_por, atualizadoEm: a.atualizado_em, versao: a.versao, edicoes: a.edicoes || 0,
    revisadoEdicoes: a.revisado_edicoes, revisadoPor: a.revisado_por, revisadoEm: a.revisado_em,
    excluido: !!a.excluido, excluidoPor: a.excluido_por, excluidoEm: a.excluido_em
  });
  return r;
}
function paraBanco(r) {   // só os campos que o app pode mandar
  const o = { data: r.data, tipo: r.tipo || '' };
  for (const k of TXTS) o[k] = r[k] || '';
  for (const [c, s] of Object.entries(NUMS)) o[s] = r[c] ?? null;
  for (const k of CONFS) o['conf_' + k] = !!(r.conf || {})[k];
  o.guincho_id = r.guinchoId || null; o.motorista_id = r.guinchoId ? (r.motoristaId || null) : null;
  o.motorista_sugerido_id = r.guinchoId ? (r.motoristaSugeridoId || null) : null;
  o.motivo_troca = r.motivoTroca || '';
  return o;
}

/* ---------- estado ---------- */
let sb = null, uid = null, aoMudar = () => {}, canal = null;
let rows = new Map();          // versão do servidor
let fila = [];                 // operações aguardando envio: {op, id, dados, versao, estado, erro, criadoEm}
let carregado = false, conectado = false, enviando = null;
const K = () => ({ cache: 'cache:' + uid, fila: 'fila:' + uid });

const salvarCache = (() => { let t; return () => { clearTimeout(t); t = setTimeout(() => kvSet(K().cache, { rows: [...rows.values()], em: Date.now() }), 400); }; })();
const salvarFila = () => kvSet(K().fila, fila);
const avisar = () => aoMudar();

/* lista para a tela: servidor + alterações ainda não enviadas */
function lista() {
  const m = new Map(rows);
  for (const f of fila) {
    if (f.estado === 'descartado') continue;
    const base = m.get(f.id);
    if (f.op === 'criar') m.set(f.id, { ...f.dados, id: f.id, criadoPor: uid, criadoEm: f.criadoEm, versao: 0, edicoes: 0, excluido: false, _pendente: f.estado });
    else if (base) {
      const x = { ...base, _pendente: f.estado };
      if (f.op === 'salvar') Object.assign(x, f.dados);
      else if (f.op === 'conf') x.conf = { ...x.conf, [f.dados.k]: f.dados.v };
      else if (f.op === 'lixeira') x.excluido = true;
      else if (f.op === 'restaurar') x.excluido = false;
      m.set(f.id, x);
    }
  }
  return [...m.values()];
}

/* ---------- envio ---------- */
const transitorio = e => !navigator.onLine || /fetch|network|timeout|Load failed/i.test(String(e?.message || '')) || e?.status >= 500 || e?.code === 'PGRST000';
async function buscar(id) {
  const { data, error } = await sb.from('atendimentos').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data ? deBanco(data) : null;
}
async function enviarUm(f) {
  const tbl = sb.from('atendimentos');
  let res;
  if (f.op === 'criar') {
    res = await tbl.insert({ id: f.id, ...paraBanco(f.dados), criado_offline_em: f.offline ? f.criadoEm : null }).select().single();
    if (res.error?.code === '23505') { const atual = await buscar(f.id); if (atual) { rows.set(f.id, atual); return 'ok'; } }
  } else if (f.op === 'salvar') {
    let q = tbl.update(paraBanco(f.dados)).eq('id', f.id);
    if (!f.forcar) q = q.eq('versao', f.versao);
    res = await q.select();
    if (!res.error && !res.data.length) {
      const atual = await buscar(f.id);
      if (atual && atual.versao !== f.versao) { f.atual = atual; rows.set(f.id, atual); return 'conflito'; }
      f.erro = 'Sem permissão para editar este atendimento.'; return 'erro';
    }
    if (!res.error) res = { data: res.data[0] };
  } else {
    const patch = f.op === 'conf' ? { ['conf_' + f.dados.k]: f.dados.v } : f.op === 'lixeira' ? { excluido: true }
      : f.op === 'restaurar' ? { excluido: false } : { revisado_em: new Date().toISOString() };
    res = await tbl.update(patch).eq('id', f.id).select();
    if (!res.error && !res.data.length) { f.erro = 'Sem permissão para essa ação.'; return 'erro'; }
    if (!res.error) res = { data: res.data[0] };
  }
  if (res.error) {
    if (transitorio(res.error)) return 'esperar';
    f.erro = res.error.code === '23514' ? (res.error.message || 'Dados inválidos.') : res.error.code === '42501' ? 'Sem permissão.' : 'O servidor recusou: ' + (res.error.message || 'erro');
    return 'erro';
  }
  rows.set(f.id, deBanco(res.data));
  return 'ok';
}
function processar() {
  if (enviando) return enviando;
  enviando = (async () => {
    let enviouAlgo = false;
    try {
      for (const f of fila) {
        if (f.estado !== 'aguardando') continue;
        if (!navigator.onLine) break;
        let r;
        try { r = await enviarUm(f); } catch (e) { r = transitorio(e) ? 'esperar' : 'erro'; if (r === 'erro') f.erro = 'Falha inesperada.'; }
        if (r === 'esperar') break;
        f.estado = r === 'ok' ? 'feito' : r;
        if (r === 'ok') enviouAlgo = true;
      }
      fila = fila.filter(f => f.estado !== 'feito' && f.estado !== 'descartado');
      await salvarFila(); salvarCache(); avisar();
      if (enviouAlgo) window.dispatchEvent(new Event('guinchos:fila'));   // a fila de motoristas pode ter andado
    } finally { enviando = null; }
  })();
  return enviando;
}
async function enfileirar(f) {
  f.estado = 'aguardando'; f.criadoEm ??= new Date().toISOString(); f.offline = !navigator.onLine;
  fila.push(f); await salvarFila(); avisar();
  if (enviando) await enviando;   // uma rodada já em andamento pode ter começado antes deste item
  await processar();
  return f;   // f.estado: 'aguardando' (sem internet) | 'feito' | 'conflito' | 'erro'
}

/* ---------- carga e tempo real ---------- */
async function carregarTudo() {
  const todos = []; const P = 1000;
  for (let de = 0; ; de += P) {
    const { data, error } = await sb.from('atendimentos').select('*').order('criado_em').range(de, de + P - 1);
    if (error) throw error;
    todos.push(...data); if (data.length < P) break;
  }
  rows = new Map(todos.map(a => [a.id, deBanco(a)]));
  carregado = true; salvarCache(); avisar();
}
function assinar() {
  canal?.unsubscribe();
  canal = sb.channel('atendimentos-' + uid)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'atendimentos' }, p => {
      if (p.new?.id) { rows.set(p.new.id, deBanco(p.new)); salvarCache(); avisar(); window.dispatchEvent(new Event('guinchos:fila')); }
    })
    .on('postgres_changes', { event: '*', schema: 'public', table: 'motoristas' }, () => window.dispatchEvent(new Event('guinchos:cadastros')))
    .on('postgres_changes', { event: '*', schema: 'public', table: 'guinchos' }, () => window.dispatchEvent(new Event('guinchos:cadastros')))
    .subscribe(st => { conectado = st === 'SUBSCRIBED'; avisar(); });
}

window.Dados = {
  deBanco, paraBanco,
  async iniciar(cliente, usuario, cb) {
    sb = cliente; uid = usuario; aoMudar = cb || (() => {});
    const c = await kvGet(K().cache); if (c?.rows) { rows = new Map(c.rows.map(r => [r.id, r])); carregado = true; }
    fila = (await kvGet(K().fila)) || [];
    avisar();
    addEventListener('online', () => { processar(); this.recarregar(); });
    if (navigator.onLine) { try { await carregarTudo(); } catch (_) {} assinar(); processar(); }
  },
  async recarregar() { if (navigator.onLine && sb) { try { await carregarTudo(); } catch (_) {} } },
  async encerrar(apagar) {
    canal?.unsubscribe(); canal = null;
    if (apagar && uid) { await kvDel(K().cache); if (!fila.length) await kvDel(K().fila); }
    rows = new Map(); fila = []; carregado = false; uid = null;
  },
  lista, get carregado() { return carregado; }, get aoVivo() { return conectado && navigator.onLine; },
  get pendentes() { return fila.filter(f => f.estado === 'aguardando').length; },
  get problemas() { return fila.filter(f => f.estado === 'conflito' || f.estado === 'erro'); },
  servidor: id => rows.get(id) || null,
  buscar,
  criar: dados => enfileirar({ op: 'criar', id: crypto.randomUUID(), dados }),
  salvar: (id, dados, versao, forcar = false) => enfileirar({ op: 'salvar', id, dados, versao, forcar }),
  conf: (id, k, v) => enfileirar({ op: 'conf', id, dados: { k, v } }),
  lixeira: id => enfileirar({ op: 'lixeira', id }),
  restaurar: id => enfileirar({ op: 'restaurar', id }),
  revisar: id => enfileirar({ op: 'revisar', id }),
  async descartar(f) { f.estado = 'descartado'; fila = fila.filter(x => x !== f); await salvarFila(); avisar(); },
  async refazer(f, forcar) { f.estado = 'aguardando'; f.erro = null; if (forcar) { f.forcar = true; } await salvarFila(); await processar(); return f; },
  async importar(lista) {    // importação: envia direto em lotes (precisa de internet)
    let n = 0;
    for (let i = 0; i < lista.length; i += 200) {
      const lote = lista.slice(i, i + 200).map(d => ({ id: crypto.randomUUID(), ...paraBanco(d) }));
      const { data, error } = await sb.from('atendimentos').insert(lote).select();
      if (error) throw error;
      for (const a of data) rows.set(a.id, deBanco(a));
      n += data.length;
    }
    salvarCache(); avisar(); return n;
  }
};
})();
