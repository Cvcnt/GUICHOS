import { describe, it, expect } from 'vitest';
import C from '../src/renderer/core.js';

const sp = s => s.replace(/ /g, ' ');

describe('parseBR', () => {
  const cases = [
    ['12,5', 12.5, false], ['1.250,50', 1250.5, false], ['1250', 1250, false], ['1.250', 1250, true],
    ['12.5', 12.5, true], ['R$ 1.250,50', 1250.5, false], [' 0,75 ', 0.75, false], ['1.234.567,8', 1234567.8, false], ['', null, false]
  ];
  for (const [inp, v, amb] of cases) it(`"${inp}" → ${v}`, () => {
    const p = C.parseBR(inp);
    expect(p.ok).toBe(true); expect(p.v).toBe(v); expect(!!p.amb).toBe(amb);
  });
  for (const bad of ['abc', '1,2,3', '-3', '1.2345', '12,', ',5', '1.25.0']) it(`"${bad}" é erro`, () => expect(C.parseBR(bad).ok).toBe(false));
  it('negativo tem mensagem própria', () => expect(C.parseBR('-3').msg).toMatch(/negativo/));
});

describe('cálculos', () => {
  const r = { kmTotal: 100, valorKm: 4, saida: 250, kmIni: 1000, kmFim: 1120, litros: 12, precoLitro: 6 };
  it('total', () => expect(C.total(r)).toBe(650));
  it('total com campos vazios', () => expect(C.total({ kmTotal: null, valorKm: 4, saida: null })).toBe(0));
  it('dist', () => { expect(C.dist(r)).toBe(120); expect(C.dist({ kmIni: 10, kmFim: 5 })).toBeNull(); expect(C.dist({ kmIni: 10 })).toBeNull(); });
  it('media / l100 / custo', () => { expect(C.media(r)).toBe(10); expect(C.l100(r)).toBe(10); expect(C.custo(r)).toBe(72); });
  it('sem litros não calcula média', () => expect(C.media({ kmIni: 1, kmFim: 2 })).toBeNull());
  it('colisão sem acento e com acento', () => { expect(C.isCol({ evento: 'COLISÃO' })).toBe(true); expect(C.isCol({ evento: 'colisao traseira' })).toBe(true); expect(C.isCol({ evento: 'PANE' })).toBe(false); });
});

describe('pend', () => {
  const all = { guilherme: true, grupo: true, planilha: true };
  it('pane com 3 confirmações não está pendente', () => expect(C.pend({ evento: 'PANE', conf: all })).toBe(false));
  it('colisão exige SGA', () => { expect(C.pend({ evento: 'COLISÃO', conf: all })).toBe(true); expect(C.pend({ evento: 'COLISÃO', conf: { ...all, sga: true } })).toBe(false); });
  it('sem conf está pendente', () => expect(C.pend({})).toBe(true));
});

describe('validate', () => {
  it('exige data e placa', () => { const e = C.validate({}); expect(e.data).toBeTruthy(); expect(e.placa).toBeTruthy(); });
  it('KM final menor', () => expect(C.validate({ data: '2024-01-01', placa: 'X', kmIni: 10, kmFim: 5 }).kmFim).toBeTruthy());
  it('litros zero', () => expect(C.validate({ data: '2024-01-01', placa: 'X', litros: 0 }).litros).toBeTruthy());
  it('ok', () => expect(C.validate({ data: '2024-01-01', placa: 'X' })).toEqual({}));
});

describe('alerts', () => {
  const others = Array.from({ length: 5 }, (_, i) => ({ id: 'a' + i, valorKm: 4, criadoEm: '2024-01-0' + (i + 1) }));
  it('R$/KM 10× acima da mediana', () => expect(C.alerts({ valorKm: 40 }, others).join()).toMatch(/habitual/));
  it('R$/KM normal sem alerta', () => expect(C.alerts({ valorKm: 4.5 }, others)).toEqual([]));
  it('odômetro x KM cobrado', () => expect(C.alerts({ kmTotal: 100, kmIni: 0, kmFim: 30 }, []).join()).toMatch(/diferem/));
  it('bruto baixo', () => expect(C.alerts({ kmTotal: 100, valorKm: 4, saida: 0, bruto: 100 }, []).join()).toMatch(/Bruto/));
});

describe('diff', () => {
  it('descreve mudanças de valor e confirmação', () => {
    const d = sp(C.diff({ valorKm: 4, placa: 'ABC', conf: {} }, { valorKm: 40, placa: 'ABC', conf: { grupo: true } }));
    expect(d).toBe('R$/KM: R$ 4,00 → R$ 40,00; Enviado p/ grupo: marcado');
  });
  it('vazio e null são iguais', () => expect(C.diff({ evento: '' }, { evento: null })).toBe(''));
  it('data em DD/MM/AAAA', () => expect(C.diff({ data: '2024-01-02' }, { data: '2024-01-03' })).toBe('Data: 02/01/2024 → 03/01/2024'));
});

describe('histPush', () => {
  it('limita a 40', () => {
    let r = { hist: [] };
    for (let i = 0; i < 50; i++) r = { hist: C.histPush(r, 'editou', 'u', String(i)) };
    expect(r.hist.length).toBe(40); expect(r.hist[39].d).toBe('49');
  });
});

describe('CSV', () => {
  it('parseCSV com aspas, ; e quebra de linha', () => {
    expect(C.parseCSV('a;b\r\n"x;y";"di ""z"""\r\n')).toEqual([['a', 'b'], ['x;y', 'di "z"']]);
  });
  it('mapHeaders do export do próprio app', () => {
    const h = Object.keys(C.exportRows([{ data: '2024-01-01', placa: 'X' }])[0]);
    const m = C.mapHeaders(h);
    const got = Object.fromEntries(h.map((x, i) => [x, m[i]]));
    expect(got).toMatchObject({ 'Data': 'data', 'Placa': 'placa', 'Prest./Guincho': 'prestador', 'Base guincho': 'base', 'Carro/Moto': 'tipo', 'KM total': 'kmTotal',
      'R$ por KM': 'valorKm', 'R$ saída': 'saida', 'R$ bruto': 'bruto', 'KM inicial': 'kmIni', 'KM final': 'kmFim', 'Óleo (L)': 'litros', 'Preço/L': 'precoLitro',
      'Total calculado': null, 'KM percorridos': null, 'Média km/l': null, 'Enviado Guilherme': 'c.guilherme', 'SGA': 'c.sga' });
  });
  it('ida e volta: exportar e importar o mesmo CSV', () => {
    const src = [{ data: '2024-03-05', placa: 'ABC1D23', evento: 'COLISÃO', origem: 'SÃO PAULO', destino: 'SANTOS; BASE', tipo: 'UTILITÁRIO', kmTotal: 1250.5, valorKm: 4, saida: 250, bruto: 5000, kmIni: 100, kmFim: 200, litros: 10, precoLitro: 5.89, conf: { guilherme: true, sga: true } }];
    const csv = C.toCSV(C.exportRows(src));
    const res = C.parseImport(csv, []);
    expect(res.erros).toEqual([]); expect(res.novos.length).toBe(1);
    const r = res.novos[0];
    expect(r).toMatchObject({ data: '2024-03-05', placa: 'ABC1D23', destino: 'SANTOS; BASE', tipo: 'UTILITÁRIO', kmTotal: 1250.5, valorKm: 4, precoLitro: 5.89 });
    expect(r.conf).toEqual({ guilherme: true, grupo: false, planilha: false, sga: true });
    expect(C.parseImport(csv, [r]).dup).toBe(1);
  });
  it('CSV com vírgula usa ponto decimal (não vira milhar)', () => {
    const res = C.parseImport('Data,Placa,KM total,R$ por KM\n2024-01-02,abc,250.000,4.5\n', []);
    expect(res.novos[0].kmTotal).toBe(250); expect(res.novos[0].valorKm).toBe(4.5); expect(res.novos[0].placa).toBe('ABC');
  });
  it('linhas ruins são listadas com motivo', () => {
    const res = C.parseImport('Data;Placa;KM total\n01/02/2024;;10\n01/02/2024;X;abc\n1/2/2024;Y;1.250,5\n', []);
    expect(res.erros.map(e => e.linha)).toEqual([2, 3]);
    expect(res.novos[0]).toMatchObject({ data: '2024-02-01', kmTotal: 1250.5 });
  });
  it('sem coluna placa', () => expect(C.parseImport('a;b\n1;2', []).error).toBe('semPlaca'));
  it('toCSV: BOM, vírgula decimal, ;', () => {
    const t = C.toCSV([{ a: 1.5, b: 'x;y', c: null }]);
    expect(t).toBe('﻿a;b;c\r\n1,5;"x;y";');
  });
});

describe('filterRows', () => {
  const rows = [
    { id: 1, data: '2024-01-01', placa: 'AAA', conf: {} },
    { id: 2, data: '2024-02-01', placa: 'BBB', evento: 'PANE', conf: { guilherme: true, grupo: true, planilha: true } },
    { id: 3, data: '2024-03-01', placa: 'CCC', excluido: true }
  ];
  it('ordena por data desc e esconde lixeira', () => expect(C.filterRows(rows).map(r => r.id)).toEqual([2, 1]));
  it('lixeira', () => expect(C.filterRows(rows, { showLix: true }).map(r => r.id)).toEqual([3]));
  it('pendentes', () => expect(C.filterRows(rows, { showPend: true }).map(r => r.id)).toEqual([1]));
  it('busca e período', () => { expect(C.filterRows(rows, { q: 'bb' }).map(r => r.id)).toEqual([2]); expect(C.filterRows(rows, { de: '2024-01-15' }).map(r => r.id)).toEqual([2]); });
});
