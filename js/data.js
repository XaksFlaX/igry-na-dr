// Чистые функции: разбор данных таблицы «Игры на ДР». Без DOM и сети — покрыты test/data.test.js.

/** Разбор CSV по RFC 4180: кавычки, удвоенные кавычки, переводы строк внутри кавычек, \r\n. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; } else { quoted = false; }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      quoted = true;
    } else if (ch === ',') {
      row.push(cell); cell = '';
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length > 0) { row.push(cell); rows.push(row); }
  return rows;
}

const norm = s => String(s ?? '').trim().replace(/\s+/g, ' ').toLowerCase();

/** Индекс строки заголовков (ячейка «Название игры») или -1. */
export function findHeaderRow(rows) {
  return rows.findIndex(r => r.some(c => norm(c) === 'название игры'));
}

// Столбец ищется по части заголовка (заголовок «Краткое описанеи игры» не начинается с «описан»).
const MAX_HEADER_LEN = 40;
const COLUMNS = [
  ['title', 'назван'],
  ['type', 'кооп'],
  ['desc', 'описан'],
  ['rating', 'рейтинг'],
  ['by', 'ник'],
];

/** Записи игр из CSV. Строки без названия пропускаются. Нет строки заголовков — ошибка. */
export function parseGames(text) {
  const rows = parseCsv(text);
  const h = findHeaderRow(rows);
  if (h < 0) throw new Error('no header row');
  const header = rows[h].map(norm);
  const idx = {};
  // Столбец 0 — номер (там же может оказаться объявление), длинные ячейки — не заголовки.
  const isHeader = (c, i) => i > 0 && c.length <= MAX_HEADER_LEN;
  for (const [key, part] of COLUMNS) idx[key] = header.findIndex((c, i) => isHeader(c, i) && c.includes(part));
  const get = (r, i) => (i >= 0 && i < r.length ? r[i].trim() : '');
  const games = [];
  for (const r of rows.slice(h + 1)) {
    const g = { num: get(r, 0) };
    for (const [key] of COLUMNS) g[key] = get(r, idx[key]);
    if (g.title !== '') games.push(g);
  }
  return games;
}

/** Цветная метка типа игры; null для пустого значения. */
export function typeTag(raw) {
  const t = String(raw ?? '').trim();
  if (t === '') return null;
  const n = t.toLowerCase();
  if (n.includes('кооп') || n.includes('coop')) return { kind: 'coop', label: 'кооп' };
  if (n.includes('сингл') || n.includes('single')) return { kind: 'single', label: 'сингл' };
  return { kind: 'other', label: t };
}

/** Следующий индекс карточки по кругу; безопасен, если список уменьшился. */
export function nextIndex(i, n) {
  if (n <= 0 || i + 1 >= n) return 0;
  return i + 1;
}

/** Число колонок сетки под количество игр. */
export function gridColumns(n) {
  if (n <= 15) return 3;
  if (n <= 32) return 4;
  return 5;
}

/** Адрес CSV. Для ID — gviz листа gid=0: одна строка заголовков (иначе gviz склеивает строку 1 с объявлением в строке 2), параметр против кэша. */
export function csvUrl(sheetId, now) {
  // Полная ссылка (опубликованный CSV зеркала) — как есть; иначе это ID таблицы, открытой по ссылке (для проверок).
  if (/^https:\/\//.test(sheetId)) return `${sheetId}${sheetId.includes('?') ? '&' : '?'}_=${now}`;
  return `https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&gid=0&headers=1&_=${now}`;
}

/** «игра» / «игры» / «игр» для числа n. */
export function pluralGames(n) {
  const d = n % 10;
  const dd = n % 100;
  if (d === 1 && dd !== 11) return 'игра';
  if (d >= 2 && d <= 4 && (dd < 12 || dd > 14)) return 'игры';
  return 'игр';
}

const cacheKey = sheetId => `igry-na-dr:${sheetId}`;

/** Последний удачный список из хранилища (localStorage) или null, если его нет или он испорчен. */
export function readCache(storage, sheetId) {
  let raw;
  try { raw = storage.getItem(cacheKey(sheetId)); } catch { return null; } // хранилище недоступно — кэша просто нет
  if (raw == null) return null;
  let data;
  try { data = JSON.parse(raw); } catch { return null; } // испорченная запись — считаем, что кэша нет
  if (!Array.isArray(data) || !data.every(g => g && typeof g.title === 'string')) return null;
  return data;
}

/** Сохраняет удачный список; false, если хранилище недоступно (экран при этом работает без кэша). */
export function writeCache(storage, sheetId, games) {
  try { storage.setItem(cacheKey(sheetId), JSON.stringify(games)); return true; } catch { return false; }
}

/** Страницы сетки: [начало, конец) по списку; до max игр — одна страница, больше — поровну, не больше max на странице. */
export function gridPages(n, max = 32) {
  const pages = Math.max(1, Math.ceil(n / max));
  const base = Math.floor(n / pages);
  const extra = n % pages;
  const out = [];
  let start = 0;
  for (let p = 0; p < pages; p++) {
    const size = base + (p < extra ? 1 : 0);
    out.push([start, start + size]);
    start += size;
  }
  return out;
}

/**
 * Сигнал таймаута для fetch. AbortSignal.timeout есть с Chromium 103 (OBS 28+); в OBS 27 (Chromium 95) его нет —
 * тогда AbortController + таймер. Нет и его — undefined: запрос без таймаута, но страница работает.
 */
export function timeoutSignal(ms, env = globalThis) {
  if (env.AbortSignal && typeof env.AbortSignal.timeout === 'function') return env.AbortSignal.timeout(ms);
  if (typeof env.AbortController === 'function' && typeof env.setTimeout === 'function') {
    const c = new env.AbortController();
    env.setTimeout(() => c.abort(), ms);
    return c.signal;
  }
  return undefined;
}
