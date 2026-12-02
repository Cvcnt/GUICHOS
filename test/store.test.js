import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'fs'; import os from 'os'; import path from 'path';
import S from '../src/store-file.js';
const { FileStore } = S;

let dir;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'guinchos-')); });

describe('FileStore', () => {
  it('primeiro usuário é admin, os seguintes colaboradores', () => {
    const s = new FileStore(dir);
    expect(s.ensureMember('a', 'ANA')).toBe('admin');
    expect(s.ensureMember('b', 'BIA')).toBe('colaborador');
    expect(s.ensureMember('a', 'X')).toBe('admin');
  });
  it('cria, edita com controle de concorrência e grava no disco', () => {
    const s = new FileStore(dir); s.ensureMember('a', 'ANA');
    const id = s.create('a', { placa: 'X', atualizadoEm: 't1' });
    expect(s.set('a', id, { placa: 'Y', atualizadoEm: 't2' }, 'velho').conflict.placa).toBe('X');
    expect(s.set('a', id, { placa: 'Y', atualizadoEm: 't2' }, 't1')).toEqual({ ok: true });
    const s2 = new FileStore(dir);
    expect(s2.get(id).placa).toBe('Y');
  });
  it('dois "computadores" na mesma pasta não perdem gravações', () => {
    const a = new FileStore(dir), b = new FileStore(dir);
    a.ensureMember('a', 'ANA'); b.ensureMember('b', 'BIA');
    a.create('a', { placa: '1' }); b.create('b', { placa: '2' }); a.create('a', { placa: '3' });
    expect(new FileStore(dir).snapshot().rows.map(r => r.placa).sort()).toEqual(['1', '2', '3']);
  });
  it('poll detecta mudança feita por outro processo', () => {
    let got = null;
    const a = new FileStore(dir, { onChange: s => { got = s; } }); a.ensureMember('a', 'A'); got = null;
    const b = new FileStore(dir); b.ensureMember('b', 'B');
    const t = Date.now() / 1000 + 5; fs.utimesSync(path.join(dir, 'atendimentos.json'), t, t);
    expect(a.poll()).toBe(true); expect(Object.keys(got.membros).sort()).toEqual(['a', 'b']);
  });
  it('update mescla conf campo a campo', () => {
    const s = new FileStore(dir); s.ensureMember('a', 'A');
    const id = s.create('a', { placa: 'X', conf: { grupo: true } });
    s.update('a', id, { conf: { sga: true } });
    expect(s.get(id).conf).toEqual({ grupo: true, sga: true });
  });
  it('papéis: leitor não grava, colaborador não apaga', () => {
    const s = new FileStore(dir); s.ensureMember('a', 'A'); s.ensureMember('b', 'B'); s.ensureMember('c', 'C');
    s.setMember('a', 'c', { papel: 'leitor' });
    expect(() => s.create('c', { placa: 'X' })).toThrow(/permissão/);
    const id = s.create('b', { placa: 'X' });
    expect(() => s.remove('b', id)).toThrow(/permissão/);
    s.remove('a', id); expect(s.get(id)).toBeNull();
    expect(() => s.setMember('b', 'c', { papel: 'admin' })).toThrow(/permissão/);
    expect(() => s.setMember('a', 'a', { papel: 'leitor' })).toThrow(/administrador/);
    s.setMember('b', 'b', { nome: 'BEATRIZ' }); expect(s.snapshot().membros.b.nome).toBe('BEATRIZ');
  });
  it('faz backup diário antes de alterar', () => {
    const s = new FileStore(dir); s.ensureMember('a', 'A'); s.create('a', { placa: 'X' });
    const b = fs.readdirSync(path.join(dir, 'backups'));
    expect(b.length).toBe(1); expect(b[0]).toMatch(/^atendimentos-\d{4}-\d{2}-\d{2}\.json$/);
  });
  it('arquivo corrompido não é sobrescrito', () => {
    fs.writeFileSync(path.join(dir, 'atendimentos.json'), '{quebrado');
    expect(() => new FileStore(dir)).toThrow(/danificado/);
    expect(fs.readFileSync(path.join(dir, 'atendimentos.json'), 'utf8')).toBe('{quebrado');
  });
});
