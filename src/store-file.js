/*
 * Armazenamento em arquivo JSON, seguro para uso por vários computadores numa pasta compartilhada.
 * - Gravação atômica (arquivo temporário + rename) e trava (.lock) entre processos.
 * - Sempre relê o arquivo antes de alterar: nunca sobrescreve o que outro computador gravou.
 * - Backup diário automático (mantém os últimos 30 dias).
 * - Papéis por usuário (leitor / colaborador / admin) conferidos aqui, não só na tela.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FILE = 'atendimentos.json';
const LOCK = 'atendimentos.lock';
const PAPEIS = ['leitor', 'colaborador', 'admin'];
const sleep = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

class StoreError extends Error {
  constructor(code, msg) { super(msg); this.code = code; }
}

class FileStore {
  constructor(dir, { onChange, pollMs = 1500, keepBackups = 30 } = {}) {
    this.dir = dir;
    this.onChange = onChange || (() => {});
    this.pollMs = pollMs;
    this.keepBackups = keepBackups;
    this.data = null;
    this.lastMtime = 0;
    fs.mkdirSync(dir, { recursive: true });
    this._load();
  }

  get file() { return path.join(this.dir, FILE); }
  get lockFile() { return path.join(this.dir, LOCK); }
  get backupDir() { return path.join(this.dir, 'backups'); }

  static empty() { return { formato: 1, atendimentos: {}, membros: {} }; }

  _load() {
    let txt;
    try { txt = fs.readFileSync(this.file, 'utf8'); }
    catch (e) {
      if (e.code === 'ENOENT') { this.data = FileStore.empty(); this.lastMtime = 0; return this.data; }
      throw e;
    }
    let j;
    try { j = JSON.parse(txt); }
    catch (_) {
      throw new StoreError('corrompido', `O arquivo de dados está danificado (${this.file}). Restaure um arquivo da pasta "backups".`);
    }
    this.data = { ...FileStore.empty(), ...j };
    try { this.lastMtime = fs.statSync(this.file).mtimeMs; } catch (_) {}
    return this.data;
  }

  _lock() {
    for (let i = 0; i < 100; i++) {
      try { fs.writeFileSync(this.lockFile, String(process.pid), { flag: 'wx' }); return; }
      catch (e) {
        if (e.code !== 'EEXIST') throw e;
        try { if (Date.now() - fs.statSync(this.lockFile).mtimeMs > 15000) fs.unlinkSync(this.lockFile); } catch (_) {}
        sleep(50);
      }
    }
    throw new StoreError('ocupado', 'Os dados estão ocupados por outro computador. Tente de novo em alguns segundos.');
  }
  _unlock() { try { fs.unlinkSync(this.lockFile); } catch (_) {} }

  _backup() {
    if (!fs.existsSync(this.file)) return;
    const day = new Date().toISOString().slice(0, 10);
    const dest = path.join(this.backupDir, `atendimentos-${day}.json`);
    if (fs.existsSync(dest)) return;
    fs.mkdirSync(this.backupDir, { recursive: true });
    fs.copyFileSync(this.file, dest);
    const old = fs.readdirSync(this.backupDir).filter(f => /^atendimentos-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort().reverse();
    for (const f of old.slice(this.keepBackups)) { try { fs.unlinkSync(path.join(this.backupDir, f)); } catch (_) {} }
  }

  backupNow() {
    if (!fs.existsSync(this.file)) return null;
    fs.mkdirSync(this.backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const dest = path.join(this.backupDir, `manual-${stamp}.json`);
    fs.copyFileSync(this.file, dest);
    return dest;
  }

  _write(data) {
    const tmp = this.file + '.' + process.pid + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(data));
    for (let i = 0; ; i++) {
      try { fs.renameSync(tmp, this.file); break; }
      catch (e) { if (i >= 10) { try { fs.unlinkSync(tmp); } catch (_) {} throw e; } sleep(60); }
    }
    this.lastMtime = fs.statSync(this.file).mtimeMs;
  }

  /* Executa uma alteração com trava, sobre a versão mais recente do disco. */
  _mutate(fn) {
    this._lock();
    let result;
    try {
      const data = this._load();
      result = fn(data);
      this._backup();
      this._write(data);
    } finally { this._unlock(); }
    this.onChange(this.snapshot());
    return result;
  }

  _role(data, uid) { return data.membros[uid]?.papel || null; }
  _need(data, uid, papel) {
    const r = this._role(data, uid);
    if (!r || PAPEIS.indexOf(r) < PAPEIS.indexOf(papel)) throw new StoreError('sem_permissao', 'Sem permissão para essa ação.');
  }

  snapshot() {
    const d = this.data;
    return {
      rows: Object.entries(d.atendimentos).map(([id, r]) => ({ ...r, id })),
      membros: d.membros
    };
  }

  /* Verifica se outro computador mudou o arquivo; se sim, recarrega e avisa. */
  poll() {
    let m = 0;
    try { m = fs.statSync(this.file).mtimeMs; } catch (_) { return false; }
    if (m === this.lastMtime) return false;
    try { this._load(); } catch (_) { return false; } // gravação em andamento; tenta no próximo ciclo
    this.onChange(this.snapshot());
    return true;
  }
  watch() {
    this.unwatch();
    this._timer = setInterval(() => this.poll(), this.pollMs);
  }
  unwatch() { if (this._timer) clearInterval(this._timer); this._timer = null; }

  /* ---------- membros ---------- */
  ensureMember(uid, nome) {
    const m = this.data.membros[uid];
    if (m) return m.papel;
    return this._mutate(d => {
      if (d.membros[uid]) return d.membros[uid].papel;
      const primeiro = !Object.values(d.membros).some(x => x.papel === 'admin');
      d.membros[uid] = { nome: String(nome || '').slice(0, 60), papel: primeiro ? 'admin' : 'colaborador', desde: new Date().toISOString() };
      return d.membros[uid].papel;
    });
  }
  setMember(uid, alvo, { nome, papel } = {}) {
    return this._mutate(d => {
      if (!d.membros[alvo]) throw new StoreError('nao_encontrado', 'Usuário não encontrado.');
      if (nome != null) {
        if (uid !== alvo) this._need(d, uid, 'admin');
        const n = String(nome).trim().slice(0, 60);
        if (!n) throw new StoreError('invalido', 'Informe um nome.');
        d.membros[alvo].nome = n;
      }
      if (papel != null) {
        this._need(d, uid, 'admin');
        if (!PAPEIS.includes(papel)) throw new StoreError('invalido', 'Papel inválido.');
        const admins = Object.entries(d.membros).filter(([, m]) => m.papel === 'admin');
        if (papel !== 'admin' && admins.length === 1 && admins[0][0] === alvo)
          throw new StoreError('ultimo_admin', 'É preciso ter pelo menos um administrador.');
        d.membros[alvo].papel = papel;
      }
    });
  }

  /* ---------- atendimentos ---------- */
  get(id) {
    this.poll();
    const r = this.data.atendimentos[id];
    return r ? { ...r, id } : null;
  }
  create(uid, doc) {
    return this._mutate(d => {
      this._need(d, uid, 'colaborador');
      const id = crypto.randomUUID();
      d.atendimentos[id] = clean(doc);
      return id;
    });
  }
  createMany(uid, docs) {
    return this._mutate(d => {
      this._need(d, uid, 'colaborador');
      for (const doc of docs) d.atendimentos[crypto.randomUUID()] = clean(doc);
      return docs.length;
    });
  }
  /*
   * Substitui o atendimento. Se `expectStamp` for informado e a versão no disco tiver outro
   * `atualizadoEm`, não grava e devolve { conflict: versão atual }.
   */
  set(uid, id, doc, expectStamp) {
    return this._mutate(d => {
      this._need(d, uid, 'colaborador');
      const cur = d.atendimentos[id];
      if (!cur) throw new StoreError('nao_encontrado', 'Esse atendimento não existe mais.');
      const stamp = cur.atualizadoEm || cur.criadoEm || null;
      if (expectStamp !== undefined && stamp !== expectStamp) return { conflict: { ...cur, id } };
      d.atendimentos[id] = clean(doc);
      return { ok: true };
    });
  }
  /* Mescla campos de primeiro nível; `conf` é mesclado campo a campo. `build(cur)` recebe a versão atual. */
  update(uid, id, build) {
    return this._mutate(d => {
      this._need(d, uid, 'colaborador');
      const cur = d.atendimentos[id];
      if (!cur) throw new StoreError('nao_encontrado', 'Esse atendimento não existe mais.');
      const patch = typeof build === 'function' ? build({ ...cur, id }) : build;
      const next = { ...cur, ...patch };
      if (patch.conf) next.conf = { ...(cur.conf || {}), ...patch.conf };
      d.atendimentos[id] = clean(next);
      return { ok: true };
    });
  }
  remove(uid, id) {
    return this._mutate(d => {
      this._need(d, uid, 'admin');
      if (!d.atendimentos[id]) throw new StoreError('nao_encontrado', 'Esse atendimento não existe mais.');
      delete d.atendimentos[id];
      return { ok: true };
    });
  }
}

function clean(doc) {
  const o = { ...doc };
  delete o.id;
  return o;
}

module.exports = { FileStore, StoreError, PAPEIS, FILE };
