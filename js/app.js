// Экран «Игры на ДР» для OBS. Параметры: ?mode=card|grid&sheet=<ID таблицы или полная ссылка на CSV> (по умолчанию — зеркало).
import { parseGames, typeTag, nextIndex, gridColumns, csvUrl, pluralGames, readCache, writeCache, gridPages, timeoutSignal } from './data.js?v=6'; // ?v= — версия против кэша браузера/OBS, менять вместе с index.html

// Опубликованный CSV закрытого зеркала (каскад): только значения, без доступа к исходной таблице.
const DEFAULT_SHEET = 'https://docs.google.com/spreadsheets/d/e/2PACX-1vQFuLjKaq0yUnmuqTtlb0lDvAkrxTdpiXCX9Cqlov_d5mbmSR46XxZmYIbwGrazIgIeVLJzCtSysMYx/pub?gid=0&single=true&output=csv';
const REFRESH_MS = 90000;
const RETRY_MS = 10000; // пока не было ни одной удачной загрузки из сети
const FETCH_TIMEOUT_MS = 20000;
const CARD_MS = 8000;
const GRID_PAGE_MS = 12000; // смена страницы сетки, если игр больше 32
const CARD_W = 800; // размер карточки = размер источника «Браузер» в OBS
const CARD_H = 370; // влезает максимум: заголовок 2 строки + метка/ник/рейтинг 1 строка + описание 3 строки (замер 283 px внутри при 290)
const FADE_MS = 400;
const GRID_TOP = 212; // отступ 48 + h1 ~80 + зазор 8 + подзаголовок ~40 + зазор 32, с запасом
const GRID_BOTTOM = 48;
const GRID_GAP = 14;

const params = new URLSearchParams(location.search);
const mode = params.get('mode') === 'grid' ? 'grid' : 'card';
const sheet = params.get('sheet') || DEFAULT_SHEET;
const $ = id => document.getElementById(id);

// localStorage может быть недоступен (getter бросает) — тогда работаем без кэша.
const storage = (() => { try { return window.localStorage; } catch { return null; } })();

let games = null; // null — нет ни кэша, ни удачной загрузки
let loadedFromNetwork = false;
let cardIdx = 0;
let gridPage = 0;

// Холст: сетка — вся сцена 1920×1080; карточка — ровно размер карточки (его же указывать в OBS).
const BASE = mode === 'grid' ? { w: 1920, h: 1080 } : { w: CARD_W, h: CARD_H };

function fit() {
  const stage = $('stage');
  stage.style.width = `${BASE.w}px`;
  stage.style.height = `${BASE.h}px`;
  const s = Math.min(window.innerWidth / BASE.w, window.innerHeight / BASE.h);
  stage.style.transform = `scale(${s})`;
}

function el(tag, text, className) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text; // тексты из таблицы — только как текст
  if (className) e.className = className;
  return e;
}

function tagEl(raw) {
  const t = typeTag(raw);
  return t ? el('span', t.label, `tag tag-${t.kind}`) : null;
}

function fillCard() {
  const g = games[cardIdx];
  $('card-count').textContent = `${cardIdx + 1} / ${games.length}`;
  $('card-title').textContent = g.title;
  const meta = $('card-meta');
  meta.replaceChildren();
  const tag = tagEl(g.type);
  if (tag) meta.append(tag);
  if (g.by) {
    const s = el('span', 'предложил ');
    s.append(el('b', g.by));
    meta.append(s);
  }
  if (g.rating) meta.append(el('span', g.rating));
  $('card-desc').textContent = g.desc ? `«${g.desc}»` : '';
}

function showCard() {
  if (!games || games.length === 0) { $('card').hidden = true; return; }
  if (cardIdx >= games.length) cardIdx = 0;
  $('card').hidden = false;
  fillCard();
}

function rotateCard() {
  if (!games || games.length === 0) { showCard(); return; }
  const body = $('card-body');
  body.classList.add('fading');
  setTimeout(() => {
    cardIdx = nextIndex(cardIdx, games.length);
    showCard();
    body.classList.remove('fading');
  }, FADE_MS);
}

function renderGrid() {
  $('grid').hidden = false;
  const n = games.length;
  const pages = gridPages(n);
  if (gridPage >= pages.length) gridPage = 0;
  const [from, to] = pages[gridPage];
  const pageGames = games.slice(from, to);
  const pageNote = pages.length > 1 ? ` · стр. ${gridPage + 1} / ${pages.length}` : '';
  $('grid-sub').textContent = `Предложили VIP-зрители · ${n} ${pluralGames(n)}${pageNote}`;
  $('grid-empty').hidden = n > 0;
  const list = $('grid-list');
  const cols = gridColumns(pageGames.length);
  const rows = Math.max(1, Math.ceil(pageGames.length / cols));
  const avail = 1080 - GRID_TOP - GRID_BOTTOM;
  const rowh = Math.min(110, Math.floor((avail - GRID_GAP * (rows - 1)) / rows));
  list.style.setProperty('--cols', cols);
  list.style.setProperty('--rowh', `${rowh}px`);
  list.replaceChildren(...pageGames.map(g => {
    const c = el('div', undefined, 'gc');
    c.append(el('b', g.title));
    const t = typeTag(g.type);
    c.append(el('span', [g.by, t && t.label].filter(Boolean).join(' · ')));
    return c;
  }));
}

function rotateGrid() {
  if (!games || gridPages(games.length).length < 2) return;
  const list = $('grid-list');
  list.classList.add('fading');
  setTimeout(() => {
    gridPage = nextIndex(gridPage, gridPages(games.length).length);
    renderGrid();
    list.classList.remove('fading');
  }, FADE_MS);
}

function show(list) {
  const first = games === null;
  games = list;
  if (mode === 'grid') renderGrid();
  else if (first || $('card').hidden) showCard();
}

async function load() {
  try {
    const r = await fetch(csvUrl(sheet, Date.now()), { cache: 'no-store', signal: timeoutSignal(FETCH_TIMEOUT_MS) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const list = parseGames(await r.text());
    loadedFromNetwork = true;
    writeCache(storage, sheet, list);
    show(list);
  } catch (e) {
    // Заданное поведение: на эфире остаётся прежний список (кэш или прошлая загрузка), до них — ничего.
    console.warn('[igry-na-dr] таблица не загрузилась, показываю прежний список:', e.message);
  }
}

// Цепочка, а не setInterval: следующий запрос — только после ответа на предыдущий.
async function tick() {
  await load();
  setTimeout(tick, loadedFromNetwork ? REFRESH_MS : RETRY_MS);
}

document.body.classList.add(`mode-${mode}`);
fit();
window.addEventListener('resize', fit);
if (mode === 'grid') $('grid').hidden = false; // заголовок сцены виден сразу, даже до данных
const cached = readCache(storage, sheet);
if (cached) show(cached);
tick();
if (mode === 'card') setInterval(rotateCard, CARD_MS);
else setInterval(rotateGrid, GRID_PAGE_MS);
