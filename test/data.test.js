import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCsv, findHeaderRow, parseGames, typeTag, nextIndex, gridColumns, csvUrl, pluralGames, readCache, writeCache, gridPages, timeoutSignal } from '../js/data.js';

const fx = readFileSync(new URL('./fixtures/original-2026-12-01.csv', import.meta.url), 'utf8');

test('parseCsv: перенос строки и кавычки внутри ячейки', () => {
  assert.deepEqual(parseCsv('"a\nb","c""d"\r\n"e",""'), [['a\nb', 'c"d'], ['e', '']]);
});

test('findHeaderRow находит заголовок с хвостовыми пробелами', () => {
  assert.equal(findHeaderRow(parseCsv(fx)), 0);
});

test('parseGames: оригинал — без пустых строк, пробелы по краям обрезаны', () => {
  const g = parseGames(fx);
  assert.ok(g.length >= 15);
  assert.ok(g.every(x => x.title !== ''));
  const p2 = g.find(x => x.title === 'portal 2');
  assert.deepEqual(p2, { num: '4', title: 'portal 2', type: 'coop', desc: 'в карты с мастерской или компанию', rating: '98%', by: 'ник3' });
  assert.ok(g.some(x => x.title === 'Mount Your Friends'));
});

test('parseGames: перенос строки внутри названия не рвёт запись', () => {
  const csv = '"#","Название игры ","Кооп/Сингл "\n"5","Mount Your Friends\n","кооп"\n"6","Игра Б","сингл"';
  assert.deepEqual(parseGames(csv).map(x => [x.num, x.title, x.type]), [['5', 'Mount Your Friends', 'кооп'], ['6', 'Игра Б', 'сингл']]);
});

test('parseGames: строки над таблицей и лишний столбец «Статус»', () => {
  const csv = '"Объявление","",""\n"","",""\n"#","Статус","Название игры ","Ник предложившего "\n"1","играем","Игра А","ник1"\n"2","","",""';
  assert.deepEqual(parseGames(csv), [{ num: '1', title: 'Игра А', type: '', desc: '', rating: '', by: 'ник1' }]);
});

test('parseGames: HTML вместо CSV — ошибка', () => {
  assert.throws(() => parseGames('<!DOCTYPE html><html>Sign in</html>'), /no header row/);
});

test('typeTag', () => {
  assert.deepEqual(typeTag('кооп'), { kind: 'coop', label: 'кооп' });
  assert.deepEqual(typeTag('coop'), { kind: 'coop', label: 'кооп' });
  assert.deepEqual(typeTag('Сингл '), { kind: 'single', label: 'сингл' });
  assert.deepEqual(typeTag('Стрим Стрима:3'), { kind: 'other', label: 'Стрим Стрима:3' });
  assert.equal(typeTag('  '), null);
});

test('nextIndex по кругу и при уменьшении списка', () => {
  assert.equal(nextIndex(0, 3), 1);
  assert.equal(nextIndex(2, 3), 0);
  assert.equal(nextIndex(10, 4), 0);
  assert.equal(nextIndex(0, 0), 0);
});

test('gridColumns', () => {
  assert.equal(gridColumns(15), 3);
  assert.equal(gridColumns(16), 4);
  assert.equal(gridColumns(32), 4);
  assert.equal(gridColumns(33), 5);
});

test('csvUrl', () => {
  assert.equal(csvUrl('ID', 5), 'https://docs.google.com/spreadsheets/d/ID/gviz/tq?tqx=out:csv&gid=0&headers=1&_=5');
});

test('pluralGames: склонение', () => {
  assert.deepEqual([0, 1, 2, 4, 5, 11, 12, 14, 17, 21, 22, 25, 101, 111].map(pluralGames),
    ['игр', 'игра', 'игры', 'игры', 'игр', 'игр', 'игр', 'игр', 'игр', 'игра', 'игры', 'игр', 'игра', 'игр']);
});

test('parseGames: слова из объявления в столбце A не перехватывают столбцы', () => {
  const csv = '"# Впишите название игры, кооп или сингл, описание, рейтинг и свой ник!","Название игры ","Кооп/Сингл ","Краткое описанеи игры ","Рейтинг в стиме ","Ник предложившего "\n"1","Игра А","кооп","описание А","10","ник1"';
  assert.deepEqual(parseGames(csv), [{ num: '1', title: 'Игра А', type: 'кооп', desc: 'описание А', rating: '10', by: 'ник1' }]);
});

function fakeStorage() {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), m };
}

test('readCache/writeCache: сохранённый список читается обратно, по таблице отдельно', () => {
  const st = fakeStorage();
  const games = [{ num: '1', title: 'Игра А', type: '', desc: '', rating: '', by: '' }];
  writeCache(st, 'S1', games);
  assert.deepEqual(readCache(st, 'S1'), games);
  assert.equal(readCache(st, 'S2'), null);
});

test('readCache: мусор в хранилище и недоступное хранилище — null без исключения', () => {
  const st = fakeStorage();
  st.setItem('igry-na-dr:S1', '{битый json');
  assert.equal(readCache(st, 'S1'), null);
  st.setItem('igry-na-dr:S1', '{"a":1}');
  assert.equal(readCache(st, 'S1'), null);
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('denied'); } };
  assert.equal(readCache(broken, 'S1'), null);
  assert.doesNotThrow(() => writeCache(broken, 'S1', []));
});

function csv100({ gaps = [], numbered = 30 } = {}) {
  // Как в таблице после headers=1: строка заголовков, дальше 100 строк; номера в A предзаполнены только до `numbered`.
  const lines = ['"#","Название игры","Кооп/Сингл","Краткое описанеи игры","Рейтинг в стиме","Ник предложившего"'];
  for (let i = 1; i <= 100; i++) {
    const num = i <= numbered ? String(i) : '';
    lines.push(gaps.includes(i) ? `"${num}","","","","",""` : `"${num}","Игра ${i}","сингл","описание ${i}","","ник${i}"`);
  }
  return lines.join('\n');
}

test('parseGames: 100 строк, пропуски 21 и 28, номера только до 30 — 98 игр по порядку', () => {
  const g = parseGames(csv100({ gaps: [21, 28] }));
  assert.equal(g.length, 98);
  assert.equal(g[19].title, 'Игра 20');
  assert.equal(g[20].title, 'Игра 22');
  assert.equal(g[26].title, 'Игра 29');
  assert.deepEqual([g[97].num, g[97].title], ['', 'Игра 100']);
});

test('gridPages: до 32 игр — одна страница, больше — поровну, не больше 32 на странице', () => {
  const sizes = n => gridPages(n).map(([a, b]) => b - a);
  assert.deepEqual(gridPages(0), [[0, 0]]);
  assert.deepEqual(gridPages(17), [[0, 17]]);
  assert.deepEqual(gridPages(32), [[0, 32]]);
  assert.deepEqual(sizes(33), [17, 16]);
  assert.deepEqual(sizes(98), [25, 25, 24, 24]);
  assert.deepEqual(gridPages(98).at(-1), [74, 98]);
  assert.ok(sizes(100).every(s => s <= 32));
});

test('csvUrl: опубликованная ссылка (CSV) — как есть, плюс параметр против кэша', () => {
  const pub = 'https://docs.google.com/spreadsheets/d/e/2PACX-abc/pub?gid=0&single=true&output=csv';
  assert.equal(csvUrl(pub, 5), pub + '&_=5');
  assert.equal(csvUrl('https://example.org/data.csv', 7), 'https://example.org/data.csv?_=7');
});

test('parseGames: формат зеркала — заголовки в 1-й строке, объявление во 2-й, 10 столбцов, хвост пустых строк', () => {
  const pad = cells => cells.concat(Array(10 - cells.length).fill('')).map(c => `"${c}"`).join(',');
  const lines = [
    pad(['#', 'Название игры', 'Кооп/Сингл', 'Краткое описанеи игры', 'Рейтинг в стиме', 'Ник предложившего']),
    pad(['27 декабря у меня ДР! И я в подарок Випам хочу дать возможность увидеть свою игру']),
    pad(['1', 'GFL2 Exilium', 'Стрим Стрима:3', 'описание', '10 из 10', 'ник1']),
    pad(['2', '', '', '', '', '']),
    pad(['3', 'portal 2', 'coop', '', '98%', 'ник2']),
  ];
  for (let i = 0; i < 295; i++) lines.push(pad([]));
  const g = parseGames(lines.join('\r\n'));
  assert.deepEqual(g.map(x => [x.num, x.title, x.rating, x.by]), [['1', 'GFL2 Exilium', '10 из 10', 'ник1'], ['3', 'portal 2', '98%', 'ник2']]);
});

test('timeoutSignal: есть AbortSignal.timeout — используется он', () => {
  const sig = { tag: 'native' };
  const env = { AbortSignal: { timeout: ms => (ms === 500 ? sig : null) } };
  assert.equal(timeoutSignal(500, env), sig);
});

test('timeoutSignal: старый браузер (Chromium < 103, OBS 27) — AbortController + таймер, сигнал срабатывает', async () => {
  const env = { AbortController, setTimeout };
  const sig = timeoutSignal(10, env);
  assert.equal(sig.aborted, false);
  await new Promise(r => setTimeout(r, 40));
  assert.equal(sig.aborted, true);
});

test('timeoutSignal: нет ни того, ни другого — undefined (fetch без таймаута, но работает)', () => {
  assert.equal(timeoutSignal(10, {}), undefined);
});
