import { load, save, uid, backupLink, parseBackup, BRANDS, defaults } from './state.js';
import { allItems, forecast, alerts, startOfDay, dayKey } from './model.js';
import { loadPrices, prices, offersFor, productsFor, storeName, SEARCH, isHot } from './prices.js';

let state = load();
let tab = 'home';
const $ = s => document.querySelector(s);
const view = $('#view');
const DAY = 86400000;
const DAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת'];

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nis = x => x == null ? '' : `₪${(+x).toFixed(x < 10 ? 2 : 1).replace(/\.0$/, '')}`;
const fmtDate = t => { const d = new Date(t); return `${d.getDate()}/${d.getMonth() + 1}`; };
const fmtIsoDate = s => s ? `${+s.slice(8, 10)}/${+s.slice(5, 7)}` : '';
function whenText(t) {
  if (t == null) return '';
  const days = Math.round((startOfDay(t) - startOfDay(Date.now())) / DAY);
  if (days <= 0) return 'היום';
  if (days === 1) return 'מחר';
  if (days < 7) return `ביום ${DAYS[new Date(t).getDay()]}`;
  return `ב-${fmtDate(t)}`;
}
const daysText = d => d == null ? '' : d < 1 ? 'פחות מיום' : `~${Math.floor(d)} ימים`;

function persist() { save(state); render(); }

// ---------- events ----------
let lastAdded = null;
function addEvent(e, msg) {
  const ev = { id: uid(), t: Date.now(), ...e };
  state.events.push(ev);
  lastAdded = ev.id;
  persist();
  toast(msg || 'נשמר', () => {
    state.events = state.events.filter(x => x.id !== ev.id);
    persist();
  });
}

let toastTimer;
function toast(text, undo) {
  $('#toast-text').textContent = text;
  $('#toast').hidden = false;
  $('#toast-undo').hidden = !undo;
  $('#toast-undo').onclick = () => { $('#toast').hidden = true; undo && undo(); };
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { $('#toast').hidden = true; }, 6000);
}

// ---------- form sheet ----------
function field(f) {
  const v = f.value ?? '';
  if (f.type === 'select') {
    return `<label class="field"><span>${f.label}</span><select name="${f.name}">${f.options.map(o =>
      `<option value="${esc(o.value)}" ${String(o.value) === String(v) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select></label>`;
  }
  if (f.type === 'html') return f.html;
  if (f.type === 'note') return `<p class="tiny">${f.text}</p>`;
  return `<label class="field"><span>${f.label}</span><input name="${f.name}" type="${f.type || 'text'}" value="${esc(v)}"
    ${f.step ? `step="${f.step}"` : ''} ${f.min != null ? `min="${f.min}"` : ''} ${f.type === 'number' ? 'inputmode="decimal"' : ''}></label>`;
}

function openForm({ title, fields, submit = 'שמירה', onSubmit, onInput }) {
  const dlg = $('#sheet');
  $('#sheet-title').textContent = title;
  $('#sheet-body').innerHTML = fields.map(field).join('');
  $('#sheet-submit').textContent = submit;
  const form = $('#sheet-form');
  form.onsubmit = ev => {
    ev.preventDefault();
    const fd = new FormData(form), vals = {};
    for (const [k, v] of fd.entries()) {
      if (k in vals) vals[k] = [].concat(vals[k], v); else vals[k] = v;
    }
    if (onSubmit(vals, form) !== false) dlg.close();
  };
  form.oninput = onInput ? ev => onInput(ev, form) : null;
  $('#sheet-close').onclick = () => dlg.close();
  dlg.showModal();
  const first = form.querySelector('input:not([type=checkbox]),select');
  if (first && first.type !== 'date') first.blur();
}

const dateField = { name: 'date', label: 'מתי', type: 'date', value: dayKey(Date.now()) };
function timeOf(dateStr) {
  if (!dateStr || dateStr === dayKey(Date.now())) return Date.now();
  return new Date(dateStr + 'T12:00').getTime();
}

const unitWord = item => item.kind === 'diapers' ? 'חיתולים' : item.unit;

function buyForm(item, pre = {}) {
  const prods = productsFor(state, item);
  const stores = prices() ? prices().stores : [];
  const isPacks = item.kind !== 'diapers';
  const prodOpts = prods.map(p => ({ value: p.code, label: `${p.name}${p.count ? ` (${p.count}${isPacks ? ' חב׳' : ''})` : ''}` }))
    .concat((item.manual || []).map(m => ({ value: 'm:' + m.name, label: m.name })), [{ value: '', label: 'אחר' }]);
  const firstCount = c => { const p = prods.find(x => x.code === c); return p && p.count ? p.count : (isPacks ? 1 : 36); };
  const code = pre.product ?? (prodOpts[0] && prodOpts[0].value) ?? '';
  openForm({
    title: `🛒 קניתי ${item.name}`,
    fields: [
      { name: 'product', label: 'מה', type: 'select', options: prodOpts, value: code },
      { type: 'html', html: '<div class="row">' + field({ name: 'packs', label: isPacks ? 'כמה מארזים' : 'כמה חבילות', type: 'number', value: pre.packs || 2, min: 1 })
        + field({ name: 'per', label: isPacks ? (item.kind === 'wipes' ? 'חבילות במארז' : 'יחידות במארז') : 'חיתולים בחבילה', type: 'number', value: firstCount(code), min: 1 }) + '</div>' },
      { name: 'store', label: 'איפה', type: 'select', value: pre.store || '', options: stores.map(s => ({ value: s.id, label: s.name })).concat([{ value: 'iherb', label: 'iHerb' }, { value: '', label: 'אחר' }]) },
      { name: 'paid', label: 'כמה שילמתי בסך הכל (לא חובה)', type: 'number', step: '0.01', value: pre.paid || '' },
      dateField,
    ],
    onInput: (ev, form) => { if (ev.target.name === 'product') form.per.value = firstCount(ev.target.value); },
    onSubmit: v => {
      const qty = (+v.packs || 0) * (+v.per || 0);
      if (!qty) return false;
      addEvent({ type: 'buy', item: item.id, place: 'home', qty, packs: +v.packs, product: v.product, store: v.store, paid: v.paid ? +v.paid : null, t: timeOf(v.date) },
        `נוספו ${qty} ${unitWord(item)} לבית`);
    },
  });
}

function bringForm(item) {
  const f = forecast(state, item);
  openForm({
    title: `🎒 הבאתי ${item.name} לגן`,
    fields: [
      { name: 'qty', label: `כמה ${unitWord(item)}`, type: 'number', value: f.bring || 1, min: 1 },
      { type: 'note', text: f.home && f.home.qty != null ? `בבית יש כרגע ~${Math.round(f.home.qty)}` : '' },
      dateField,
    ],
    onSubmit: v => {
      if (!(+v.qty > 0)) return false;
      addEvent({ type: 'bring', item: item.id, qty: +v.qty, t: timeOf(v.date) }, `הועברו ${v.qty} ${unitWord(item)} לגן`);
    },
  });
}

function ganForm(item) {
  openForm({
    title: `📣 ${item.name} בגן`,
    fields: [
      { type: 'note', text: 'הגן ביקש עוד, או שהצצתם בארון? כמה נשאר שם בערך? (אם ביקשו – כנראה 0)' },
      { name: 'qty', label: `כמה ${unitWord(item)} נשארו בגן`, type: 'number', value: 0, min: 0 },
      dateField,
    ],
    submit: 'שמירה (וגם לומדים מזה)',
    onSubmit: v => addEvent({ type: 'gan', item: item.id, place: 'gan', qty: +v.qty || 0, t: timeOf(v.date) }, 'נשמר. האפליקציה לומדת מזה את קצב השימוש בגן'),
  });
}

function countForm(item, place = 'home') {
  const f = forecast(state, item);
  const cur = f[place] && f[place].qty != null ? Math.round(f[place].qty) : '';
  openForm({
    title: `🔢 ספרתי ${item.name} ${place === 'home' ? 'בבית' : 'בגן'}`,
    fields: [
      { name: 'qty', label: `כמה ${unitWord(item)} יש ${place === 'home' ? 'בבית' : 'בגן'}${item.kind === 'diapers' ? '' : ' (כולל הפתוחה)'}`, type: 'number', value: cur, min: 0 },
      cur !== '' ? { type: 'note', text: `האפליקציה מעריכה ~${cur}` } : { type: 'note', text: '' },
      dateField,
    ],
    onSubmit: v => {
      if (v.qty === '') return false;
      addEvent({ type: 'count', item: item.id, place, qty: +v.qty, t: timeOf(v.date) }, 'נשמר');
    },
  });
}

function openPack(item, place = 'home') {
  addEvent({ type: 'open', item: item.id, place }, `📦 נפתחה ${item.kind === 'wipes' ? 'חבילת מגבונים' : item.name} חדשה ${place === 'gan' ? 'בגן' : ''}`);
}

// Count everything at once (first time, or once in a while)
function quickCountForm() {
  const items = allItems(state).filter(i => !i.old);
  const fs = [{ type: 'note', text: 'כמה יש עכשיו? אפשר להשאיר ריק מה שלא יודעים.' }];
  for (const it of items) {
    const f = forecast(state, it);
    const v = p => f[p] && f[p].qty != null ? Math.round(f[p].qty) : '';
    fs.push({ type: 'html', html: `<h3>${it.emoji} ${esc(it.name)} <span class="tiny">(${unitWord(it)})</span></h3><div class="row">`
      + (it.home ? field({ name: `h:${it.id}`, label: '🏠 בבית', type: 'number', value: v('home'), min: 0 }) : '')
      + (it.gan ? field({ name: `g:${it.id}`, label: '🏫 בגן', type: 'number', value: v('gan'), min: 0 }) : '') + '</div>' });
  }
  openForm({
    title: '🔢 ספירה מהירה', fields: fs, submit: 'שמירה',
    onSubmit: v => {
      const t = Date.now();
      let n = 0; // tiny offsets keep the order, all slightly in the past
      for (const [k, val] of Object.entries(v)) {
        if (val === '') continue;
        const [p, ...id] = k.split(':');
        const item = id.join(':'), place = p === 'h' ? 'home' : 'gan';
        const f = forecast(state, allItems(state).find(i => i.id === item));
        if (f[place] && f[place].qty != null && Math.round(f[place].qty) === +val) continue; // unchanged
        state.events.push({ id: uid(), t: t - 50 + n++, type: 'count', item, place, qty: +val });
      }
      state.setupDone = true;
      persist();
      toast('נשמר');
    },
  });
}

// ---------- views ----------
function meter(item, f, place) {
  const p = f[place];
  if (!item[place]) return `<div class="meter off"><div class="where">${place === 'home' ? '🏠 בבית' : '🏫 בגן'}</div><div class="days">לא בשימוש</div></div>`;
  if (!p || p.qty == null) return `<div class="meter"><div class="where">${place === 'home' ? '🏠 בבית' : '🏫 בגן'}</div><div class="qty">?</div><div class="days">עדיין לא עודכן</div></div>`;
  const days = place === 'home' ? f.homeDays : f.ganDaysLeft;
  const low = place === 'home' ? days != null && days <= state.settings.buyDays : days != null && days <= state.settings.ganAheadDays;
  const full = place === 'home' ? 21 : state.settings.bringForGanDays;
  const pct = days == null ? 100 : Math.max(3, Math.min(100, days / full * 100));
  const daysLbl = place === 'home'
    ? (days == null ? 'מספיק ליותר משנה' : `מספיק ל${daysText(days)}`)
    : (days == null ? '' : `ל${days < 1 ? 'פחות מיום גן' : `~${Math.floor(days)} ימי גן`}`);
  const q = item.kind === 'diapers' ? Math.round(p.qty) : (Math.round(p.qty * 2) / 2);
  return `<div class="meter ${low ? 'low' : ''}"><div class="where">${place === 'home' ? '🏠 בבית' : '🏫 בגן'}</div>
    <div class="qty">~${q} <span class="tiny">${unitWord(item)}</span></div><div class="days">${daysLbl}</div><div class="bar"><i style="width:${pct}%"></i></div></div>`;
}

function bestDealLine(item) {
  const rows = offersFor(state, item);
  if (!rows.length) return '';
  const r = rows[0];
  const per = r.perUnit != null ? `${nis(r.perUnit)} ${item.kind === 'diapers' ? 'לחיתול' : item.kind === 'wipes' ? 'ל-100 מגבונים' : 'ליח׳'}` : nis(r.pack);
  return `<div class="deal-line">🏷️ הכי משתלם עכשיו: <b>${esc(shortName(r.product.name))}</b> ב${esc(storeName(r.store))} – <b>${per}</b>
    ${r.deal ? `<span class="tag ${isHot(r, rows) ? 'hot' : ''}">${isHot(r, rows) ? '🔥 ' : ''}${esc(dealShort(r.deal))}</span>` : ''}
    ${r.deal && r.deal.club ? '<span class="tag club">מועדון</span>' : ''}
    ${r.deal && r.deal.end ? `<span class="tag end">עד ${fmtIsoDate(r.deal.end)}</span>` : ''}
    <a href="#" data-go="deals" class="tiny">כל המחירים ←</a></div>`;
}

const shortName = n => n.replace(/\s+\d+\s*(יח(ידות)?|י)\b.*$/, '').trim();
const dealShort = d => d.minQty > 1 && d.unit ? `${d.minQty} ב-${Math.round(d.unit * d.minQty)}₪` : (d.desc || '').slice(0, 40);

function learnText(item, f) {
  const parts = [];
  for (const place of ['home', 'gan']) {
    const p = f[place];
    if (!p || !item[place]) continue;
    if (item.kind === 'diapers') {
      const base = item.group.kids.reduce((s, k) => s + +(place === 'home' ? k.homePerDay : k.ganPerDay), 0);
      if (p.learnedFrom) parts.push(`${place === 'home' ? 'בית' : 'גן'}: ~${(base * p.factor).toFixed(1)} ליום (נלמד מ-${p.learnedFrom} בדיקות)`);
    } else if (p.dpu) parts.push(`${place === 'home' ? 'בית' : 'גן'}: אחת לכל ~${p.dpu.toFixed(1)} ימים (נלמד)`);
  }
  return parts.length ? `<div class="tiny">🧠 ${parts.join(' · ')}</div>` : '';
}

function itemCard(item) {
  const f = forecast(state, item);
  if (item.old && !(f.home && f.home.qty >= 1)) return '';
  const id = esc(item.id);
  const btn = (act, label, place = '') => `<button class="btn small" data-act="${act}" data-item="${id}" data-place="${place}">${label}</button>`;
  let btns = '';
  if (item.kind === 'diapers') {
    btns = btn('buy', '🛒 קניתי') + btn('bring', '🎒 הבאתי לגן') + btn('gan', '📣 הגן ביקש / בדקתי') + btn('count', '🔢 ספרתי בבית', 'home');
  } else {
    btns = btn('open', '📦 פתחתי חדשה', 'home') + btn('buy', '🛒 קניתי') + (item.gan ? btn('bring', '🎒 הבאתי לגן') + btn('gan', '📣 הגן ביקש / בדקתי') : '') + btn('count', '🔢 ספרתי', 'home');
  }
  return `<section class="card">
    <div class="item-head"><span class="emoji">${item.emoji || '📦'}</span><div><div class="name">${esc(item.name)}</div><div class="tiny">${esc(item.sub || (item.kind === 'wipes' ? 'ללא בישום' : ''))}</div></div></div>
    <div class="meters">${meter(item, f, 'home')}${meter(item, f, 'gan')}</div>
    <div class="btns">${btns}</div>
    ${learnText(item, f)}
    ${bestDealLine(item)}
  </section>`;
}

function todoCard(a) {
  const icons = { buy: '🛒', bring: '🎒', expiry: '⏰', setup: '✏️', size: '📏', clothes: '👕', info: 'ℹ️' };
  let sub = '', btns = '';
  const id = a.item ? esc(a.item.id) : '';
  if (a.kind === 'buy') {
    sub = a.when ? `בבית ייגמר ${whenText(a.when)} (${daysText(a.f.homeDays)})` : '';
    const rows = offersFor(state, a.item);
    if (rows[0]) sub += `<br>הכי משתלם: ${esc(shortName(rows[0].product.name))} ב${esc(storeName(rows[0].store))}${rows[0].perUnit != null ? ` – ${nis(rows[0].perUnit)} ${a.item.kind === 'diapers' ? 'לחיתול' : a.item.kind === 'wipes' ? 'ל-100 מגבונים' : 'ליח׳'}` : ''}${rows[0].deal ? ` (${esc(dealShort(rows[0].deal))})` : ''}`;
    btns = `<button class="btn small primary" data-act="buy" data-item="${id}">קניתי</button> <button class="btn small" data-go="deals">מבצעים</button>`;
  } else if (a.kind === 'bring') {
    sub = a.when ? `בגן ייגמר ${whenText(a.when)}` : 'בגן כמעט נגמר';
    btns = `<button class="btn small primary" data-act="bring" data-item="${id}">הבאתי</button>`;
  } else if (a.kind === 'setup') {
    btns = `<button class="btn small primary" data-act="quick">ספירה מהירה</button>`;
  } else if (a.kind === 'clothes') {
    btns = `<button class="btn small primary" data-act="clothes" data-season="${a.season}">בוצע</button>`;
  } else if (a.kind === 'size') {
    btns = `<button class="btn small" data-go="settings">עדכון מידה/משקל</button>`;
  }
  return `<div class="todo ${a.kind}"><div class="ico">${icons[a.kind]}</div><div class="txt"><div class="title">${esc(a.text)}</div>
    ${sub ? `<div class="tiny">${sub}</div>` : ''}${btns ? `<div class="btns">${btns}</div>` : ''}</div></div>`;
}

function homeView() {
  const list = alerts(state);
  const setupItems = list.filter(a => a.kind === 'setup');
  const todos = list.filter(a => a.kind !== 'setup');
  if (setupItems.length) todos.push({ kind: 'setup', text: 'עדכנו כמה יש בבית ובגן (פעם אחת), ומשם האפליקציה מעריכה לבד' });
  let h = '';
  if (!state.setupDone && !state.events.length) {
    h += `<section class="card"><h2>ברוכים הבאים 👋</h2>
      <p>שני צעדים קצרים:</p>
      <ol><li>ב<a href="#" data-go="settings">הגדרות</a>: שמות הילדים, מידה, מותגים ומשקל.</li>
      <li>ספירה מהירה: כמה חיתולים, מגבונים ומשחה יש בבית ובגן.</li></ol>
      <button class="btn primary" data-act="quick">🔢 לספירה מהירה</button></section>`;
  }
  h += `<div class="section-title">מה לעשות</div>`;
  h += todos.length ? todos.map(todoCard).join('') : `<div class="alldone">✅ הכל מסודר. אין מה לקנות או להביא כרגע</div>`;
  h += `<div class="section-title">מלאי</div>`;
  h += allItems(state).map(itemCard).join('');
  h += `<div class="btns" style="justify-content:center;margin-top:12px"><button class="btn" data-act="quick">🔢 ספירה מהירה של הכל</button></div>`;
  return h;
}

function dealsView() {
  const d = prices();
  if (!d) return `<section class="card">אין עדיין מחירים (צריך חיבור לאינטרנט, והקובץ מתעדכן כל בוקר).</section>`;
  const fail = d.status.filter(s => !s.ok);
  let h = `<div class="tiny" style="margin:6px 4px">עודכן ${esc(d.updated.replace('T', ' '))} · מחירים ומבצעים מקבצי שקיפות המחירים של הרשתות.
    ${fail.length ? `<br>⚠️ לא התעדכן הבוקר: ${fail.map(s => esc(storeName(s.store)) + (s.asOf ? ` (מחירים מ-${fmtIsoDate(s.asOf)})` : '')).join(', ')}` : ''}</div>`;
  for (const item of allItems(state).filter(i => !i.old)) {
    const rows = offersFor(state, item);
    const unit = item.kind === 'diapers' ? 'לחיתול' : item.kind === 'wipes' ? 'ל-100 מגבונים' : 'ליח׳';
    h += `<section class="card"><h2>${item.emoji} ${esc(item.name)}</h2>`;
    if (!rows.length) h += `<div class="tiny">לא נמצאו מוצרים. אפשר לבחור מוצרים בהגדרות.</div>`;
    if (item.kind === 'diapers' && item.group.brands.length > 1) {
      const byBrand = item.group.brands.map(b => rows.find(r => r.product.brand === b)).filter(Boolean);
      h += `<div class="tiny" style="margin-bottom:6px">הכי זול לכל מותג: ${byBrand.map(r => `<b>${esc(r.product.brand)}</b> ${nis(r.perUnit)} (${esc(storeName(r.store))})`).join(' · ')}</div>`;
    }
    const f = forecast(state, item);
    rows.slice(0, 10).forEach((r, i) => {
      const hot = isHot(r, rows);
      const perDay = item.kind === 'diapers' ? item.group.kids.reduce((s, k) => s + +k.homePerDay + +k.ganPerDay, 0) : null;
      const stock = hot && r.units && perDay && r.deal ? `<br>💡 ${r.deal.minQty} חבילות = ~${Math.round(r.deal.minQty * r.units / perDay)} ימים${state.kids.some(k => k.weight >= k.maxKg - state.settings.sizeWarnKg) ? ' (שימו לב: קרוב למידה הבאה)' : ''}` : '';
      h += `<div class="offer ${i === 0 ? 'best' : ''}">
        <div><div class="pname">${esc(r.product.name)}</div><div class="store">${esc(storeName(r.store))}</div></div>
        <div><div class="per">${r.perUnit != null ? nis(r.perUnit) : nis(r.pack)}</div><div class="pack">${r.perUnit != null ? unit + ' · ' : ''}${r.deal ? `<s>${nis(r.regular)}</s> ` : ''}${nis(r.pack)} לאריזה</div></div>
        ${r.deal || r.notes.length ? `<div class="deal">${r.deal ? `${hot ? '<span class="hot">🔥 מבצע חזק</span> ' : '🏷️ '}${esc(r.deal.desc)}${r.deal.end ? ` <span class="tag end">עד ${fmtIsoDate(r.deal.end)}</span>` : ''}${r.deal.club ? ' <span class="tag club">מועדון</span>' : ''}${r.deal.coupon ? ' <span class="tag">בקופון</span>' : ''}` : ''}
          ${r.notes.slice(0, 2).map(n => `<div class="tiny">${n.upcoming ? `🔜 מ-${fmtIsoDate(n.start)}: ` : '🎁 '}${esc(n.desc.length > 70 ? n.desc.slice(0, 70) + '…' : n.desc)}${n.end ? ` (עד ${fmtIsoDate(n.end)})` : ''}${n.club ? ' · מועדון' : ''}</div>`).join('')}${stock}</div>` : ''}
      </div>`;
    });
    const q = item.kind === 'diapers' ? item.group.brands.map(b => `${b} ${state.settings.lines[b] || ''} ${item.group.size}`.replace(/\s+/g, ' ')) : [item.name];
    h += `<div class="tiny" style="margin-top:8px">חיפוש באתרים (לקופונים ומבצעי אונליין):</div><div class="links">`;
    for (const s of SEARCH) h += `<a class="btn small" target="_blank" rel="noopener" href="${esc(s.url(q[0]))}">${esc(s.chain)}</a>`;
    for (const m of item.manual || []) h += `<a class="btn small" target="_blank" rel="noopener" href="${esc(m.url)}">${esc(m.name)}</a>`;
    h += `</div></section>`;
  }
  return h;
}

function logView() {
  const items = Object.fromEntries(allItems(state).map(i => [i.id, i]));
  const name = id => items[id] ? items[id].name : id.startsWith('d:') ? `חיתולים מידה ${id.slice(2).split('|')[0]}` : id;
  const evs = [...state.events].sort((a, b) => b.t - a.t);
  const what = e => {
    const n = name(e.item);
    switch (e.type) {
      case 'buy': return `🛒 קניתי ${e.qty} ${n}${e.store ? ` ב${storeName(e.store)}` : ''}${e.paid ? ` (${nis(e.paid)})` : ''}`;
      case 'bring': return `🎒 הבאתי ${e.qty} ${n} לגן`;
      case 'gan': return `📣 ${n} בגן: נשארו ${e.qty}`;
      case 'count': return `🔢 ${n} ${e.place === 'gan' ? 'בגן' : 'בבית'}: ${e.qty}`;
      case 'open': return `📦 נפתחה ${n} חדשה${e.place === 'gan' ? ' בגן' : ''}`;
      default: return e.type;
    }
  };
  if (!evs.length) return `<section class="card">עוד אין רישומים. כל קנייה, הבאה לגן או "הגן ביקש" נרשמת כאן, ומכאן האפליקציה לומדת.</section>`;
  return `<section class="card"><h2>📒 יומן</h2><div class="tiny">מחיקה של שורה מבטלת אותה (וגם את מה שנלמד ממנה).</div>
    ${evs.slice(0, 200).map(e => `<div class="ev"><span class="when">${DAYS[new Date(e.t).getDay()].slice(0, 3)} ${fmtDate(e.t)}</span><span class="what">${esc(what(e))}</span>
    <button class="icon-btn" data-del="${e.id}" aria-label="מחיקה">✕</button></div>`).join('')}</section>`;
}

// ---------- settings ----------
function kidBlock(k) {
  return `<div class="kid" data-kid="${k.id}">
    <div class="kid-head"><b>${esc(k.name)}</b><button type="button" class="btn small danger" data-delkid="${k.id}">הסרה</button></div>
    <div class="row">${field({ name: 'name', label: 'שם', value: k.name })}${field({ name: 'size', label: 'מידה', type: 'select', value: k.size,
      options: ['1', '2', '3', '4', '4+', '5', '5+', '6', '7'].map(x => ({ value: x, label: x })) })}</div>
    <div class="field"><span class="tiny">מותגים</span><div class="checks">${BRANDS.map(b => `<label><input type="checkbox" name="brand" value="${b}" ${k.brands.includes(b) ? 'checked' : ''}>${b}</label>`).join('')}</div></div>
    <div class="row">${field({ name: 'weight', label: 'משקל (ק״ג)', type: 'number', step: '0.1', value: k.weight })}${field({ name: 'maxKg', label: 'מקס׳ למידה (ק״ג)', type: 'number', step: '0.5', value: k.maxKg })}</div>
    <div class="row">${field({ name: 'homePerDay', label: 'חיתולים ביום בבית', type: 'number', step: '0.5', value: k.homePerDay })}${field({ name: 'ganPerDay', label: 'חיתולים ביום בגן', type: 'number', step: '0.5', value: k.ganPerDay })}</div>
  </div>`;
}

function settingsView() {
  const s = state.settings;
  const d = prices();
  const itemBlock = it => {
    const all = d ? d.products.filter(p => p.cat === (it.kind === 'cream' ? 'cream' : it.kind === 'wipes' ? 'wipes' : '')) : [];
    const chosen = new Set(productsFor(state, it).map(p => p.code));
    return `<div class="kid" data-itemcfg="${esc(it.id)}">
      <div class="kid-head"><b>${it.emoji} ${esc(it.name)}</b>${it.kind === 'custom' ? `<button type="button" class="btn small danger" data-delitem="${esc(it.id)}">הסרה</button>` : ''}</div>
      <div class="checks"><label><input type="checkbox" name="home" ${it.home ? 'checked' : ''}>בבית</label><label><input type="checkbox" name="gan" ${it.gan ? 'checked' : ''}>בגן</label></div>
      <div class="row">${field({ name: 'dpuHome', label: 'בבית: יחידה אחת לכל … ימים', type: 'number', step: '0.5', value: it.daysPerUnit.home })}${field({ name: 'dpuGan', label: 'בגן: לכל … ימי גן', type: 'number', step: '0.5', value: it.daysPerUnit.gan })}</div>
      ${it.kind === 'custom' ? field({ name: 'expiry', label: 'תוקף (לא חובה)', type: 'date', value: it.expiry || '' }) : ''}
      ${all.length ? `<details><summary class="tiny">מוצרים להשוואת מחירים (${chosen.size} נבחרו)</summary><div class="pick">${all.map(p =>
        `<label><input type="checkbox" name="prod" value="${p.code}" ${chosen.has(p.code) ? 'checked' : ''}>${esc(p.name)}${it.kind === 'wipes' && p.unscented ? ' · ללא בישום' : ''}</label>`).join('')}</div></details>` : ''}
    </div>`;
  };
  return `<form id="settings-form">
  <section class="card"><h2>👧👦 ילדים</h2>
    <div class="tiny">ילדים באותה מידה ועם אותם מותגים חולקים מלאי אחד.</div>
    ${state.kids.map(kidBlock).join('')}
    <button type="button" class="btn small" data-act="addkid">+ הוספת ילד/ה</button>
  </section>
  <section class="card"><h2>🧷 קו המוצר לכל מותג</h2>
    <div class="tiny">מילה שמופיעה בשם המוצר בחנות (למשל "אקסטרה קר"). ריק = כל החיתולים של המותג.</div>
    ${BRANDS.map(b => field({ name: `line:${b}`, label: b, value: s.lines[b] || '' })).join('')}
  </section>
  <section class="card"><h2>🧻 מגבונים, משחה ועוד</h2>
    ${state.items.map(itemBlock).join('')}
    <button type="button" class="btn small" data-act="additem">+ פריט נוסף (קרם הגנה, מי מלח, תרופות…)</button>
  </section>
  <section class="card"><h2>⏰ תזכורות</h2>
    <div class="row">${field({ name: 'buyDays', label: 'להזכיר לקנות כשנשארו (ימים)', type: 'number', value: s.buyDays })}${field({ name: 'ganAheadDays', label: 'להזכיר להביא לגן כשנשארו (ימי גן)', type: 'number', value: s.ganAheadDays })}</div>
    ${field({ name: 'bringForGanDays', label: 'כמה להביא לגן: מספיק ל… ימי גן', type: 'number', value: s.bringForGanDays })}
    <div class="field"><span class="tiny">ימי גן</span><div class="checks">${DAYS.map((n, i) => `<label><input type="checkbox" name="ganday" value="${i}" ${s.ganWeekdays.includes(i) ? 'checked' : ''}>${n}</label>`).join('')}</div></div>
    <div class="field"><span class="tiny">חופשות מהגן (באותם ימים כולם בבית)</span>
      ${s.vacations.map((v, i) => `<div class="row" data-vac="${i}">${field({ name: 'vfrom', label: 'מ', type: 'date', value: v.from })}${field({ name: 'vto', label: 'עד', type: 'date', value: v.to })}</div>`).join('')}
      <button type="button" class="btn small" data-act="addvac">+ חופשה</button></div>
  </section>
  <section class="card"><h2>🏪 חנויות</h2>
    <div class="checks">${(d ? d.stores : []).map(st => `<label><input type="checkbox" name="store" value="${st.id}" ${s.stores[st.id] !== false ? 'checked' : ''}>${esc(st.name)}</label>`).join('')}</div>
    <div class="checks" style="margin-top:8px"><label><input type="checkbox" name="includeClub" ${s.includeClub ? 'checked' : ''}>לכלול מבצעי מועדון</label></div>
    <div class="tiny" style="margin-top:6px">ויקטורי: אתר המחירים שלה לא מחזיר קבצים כרגע, יש רק קישור. iHerb לא בחוק השקיפות.</div>
  </section>
  <div class="btns" style="justify-content:center"><button type="submit" class="btn primary">💾 שמירת הגדרות</button></div>
  <section class="card"><h2>💾 גיבוי</h2>
    <div class="tiny">הנתונים שמורים רק בטלפון הזה. גיבוי = קישור ששומרים (למשל בהודעה לעצמך ב-WhatsApp). כדי לשחזר: מדביקים אותו כאן.</div>
    <div class="btns" style="margin-top:8px"><button type="button" class="btn small" data-act="backup">📤 יצירת קישור גיבוי</button></div>
    ${field({ name: 'restore', label: 'שחזור מקישור', value: '' })}
    <div class="btns"><button type="button" class="btn small" data-act="restore">📥 שחזור</button>
    <button type="button" class="btn small danger" data-act="reset">איפוס הכל</button></div>
  </section>
  </form>`;
}

function readSettings(form) {
  const s = state.settings;
  state.kids = [...form.querySelectorAll('[data-kid]')].map(el => {
    const g = n => el.querySelector(`[name="${n}"]`).value;
    return { id: el.dataset.kid, name: g('name').trim() || 'ילד/ה', size: g('size'),
      brands: [...el.querySelectorAll('[name=brand]:checked')].map(x => x.value),
      weight: +g('weight') || null, maxKg: +g('maxKg') || null, homePerDay: +g('homePerDay') || 0, ganPerDay: +g('ganPerDay') || 0 };
  });
  for (const k of state.kids) if (!k.brands.length) k.brands = ['האגיס'];
  for (const b of BRANDS) s.lines[b] = form.querySelector(`[name="line:${b}"]`).value.trim();
  for (const el of form.querySelectorAll('[data-itemcfg]')) {
    const it = state.items.find(i => i.id === el.dataset.itemcfg);
    if (!it) continue;
    it.home = el.querySelector('[name=home]').checked;
    it.gan = el.querySelector('[name=gan]').checked;
    it.daysPerUnit = { home: +el.querySelector('[name=dpuHome]').value || 30, gan: +el.querySelector('[name=dpuGan]').value || 30 };
    const ex = el.querySelector('[name=expiry]');
    if (ex) it.expiry = ex.value || null;
    const boxes = el.querySelectorAll('[name=prod]');
    if (boxes.length) it.products = [...boxes].filter(b => b.checked).map(b => b.value);
  }
  s.buyDays = +form.buyDays.value || 5;
  s.ganAheadDays = +form.ganAheadDays.value || 2;
  s.bringForGanDays = +form.bringForGanDays.value || 10;
  s.ganWeekdays = [...form.querySelectorAll('[name=ganday]:checked')].map(x => +x.value);
  s.vacations = [...form.querySelectorAll('[data-vac]')].map(el => ({ from: el.querySelector('[name=vfrom]').value, to: el.querySelector('[name=vto]').value })).filter(v => v.from || v.to);
  if (prices()) for (const st of prices().stores) s.stores[st.id] = !!form.querySelector(`[name=store][value="${st.id}"]`).checked;
  s.includeClub = form.includeClub.checked;
}

// ---------- render & wiring ----------
function render() {
  const d = new Date();
  $('#today').textContent = `יום ${DAYS[d.getDay()]} ${fmtDate(d)}`;
  document.querySelectorAll('.tabs button').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
  view.innerHTML = tab === 'home' ? homeView() : tab === 'deals' ? dealsView() : tab === 'log' ? logView() : settingsView();
  const n = alerts(state).filter(a => a.kind === 'buy' || a.kind === 'bring').length;
  if ('setAppBadge' in navigator) (n ? navigator.setAppBadge(n) : navigator.clearAppBadge()).catch(() => {});
}

function go(t) { tab = t; render(); window.scrollTo(0, 0); }

document.querySelector('.tabs').addEventListener('click', e => {
  const b = e.target.closest('button[data-tab]');
  if (b) go(b.dataset.tab);
});

view.addEventListener('submit', e => {
  if (e.target.id !== 'settings-form') return;
  e.preventDefault();
  readSettings(e.target);
  persist();
  toast('ההגדרות נשמרו');
});

view.addEventListener('click', e => {
  const goEl = e.target.closest('[data-go]');
  if (goEl) { e.preventDefault(); go(goEl.dataset.go); return; }
  const del = e.target.closest('[data-del]');
  if (del) {
    const ev = state.events.find(x => x.id === del.dataset.del);
    state.events = state.events.filter(x => x.id !== del.dataset.del);
    persist();
    toast('נמחק', () => { state.events.push(ev); persist(); });
    return;
  }
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const item = b.dataset.item && allItems(state).find(i => i.id === b.dataset.item);
  const form = $('#settings-form');
  switch (b.dataset.act) {
    case 'buy': {
      const best = offersFor(state, item)[0];
      return buyForm(item, best ? { product: best.product.code, store: best.store, packs: best.deal ? best.deal.minQty : 2 } : {});
    }
    case 'bring': return bringForm(item);
    case 'gan': return ganForm(item);
    case 'count': return countForm(item, b.dataset.place || 'home');
    case 'open': return openPack(item, b.dataset.place || 'home');
    case 'quick': return quickCountForm();
    case 'clothes': state.settings.clothesDone = b.dataset.season; persist(); return toast('👕 מעולה');
    case 'addkid':
      readSettings(form);
      state.kids.push({ id: uid(), name: `ילד/ה ${state.kids.length + 1}`, size: '4', brands: ['האגיס'], weight: null, maxKg: 14, homePerDay: 2.5, ganPerDay: 2.5 });
      return persist();
    case 'addvac':
      readSettings(form);
      state.settings.vacations.push({ from: dayKey(Date.now()), to: dayKey(Date.now() + 7 * DAY) });
      return persist();
    case 'additem':
      return openForm({
        title: '+ פריט נוסף',
        fields: [
          { name: 'name', label: 'שם', value: '' },
          { name: 'emoji', label: 'אימוג׳י', value: '📦' },
          { name: 'unit', label: 'יחידה', value: 'יח׳' },
          { type: 'note', text: 'רעיונות: קרם הגנה ☀️, מי מלח לאף 💧, אקמול/נורופן לילדים 💊 (עם תוקף), תחתוני חיתול, חיתולי לילה.' },
        ],
        onSubmit: v => {
          if (!v.name.trim()) return false;
          readSettings($('#settings-form'));
          state.items.push({ id: uid(), kind: 'custom', name: v.name.trim(), emoji: v.emoji || '📦', unit: v.unit || 'יח׳', home: true, gan: false, daysPerUnit: { home: 30, gan: 30 }, products: [], manual: [] });
          persist();
        },
      });
    case 'backup': {
      const link = backupLink(state);
      if (navigator.share) navigator.share({ title: 'גיבוי חיתולון', url: link }).catch(() => {});
      else navigator.clipboard.writeText(link).then(() => toast('הקישור הועתק'));
      return;
    }
    case 'restore': {
      const s = parseBackup(form.restore.value);
      if (!s) return toast('הקישור לא תקין');
      if (!confirm('להחליף את כל הנתונים בטלפון בגיבוי?')) return;
      state = s; persist(); return toast('שוחזר');
    }
    case 'reset':
      if (!confirm('למחוק את כל הנתונים בטלפון הזה?')) return;
      state = defaults(); persist(); return;
  }
});

view.addEventListener('click', e => {
  const k = e.target.closest('[data-delkid]');
  if (k) {
    if (state.kids.length <= 1) return toast('צריך לפחות ילד/ה אחד/ת');
    readSettings($('#settings-form'));
    state.kids = state.kids.filter(x => x.id !== k.dataset.delkid);
    persist();
  }
  const it = e.target.closest('[data-delitem]');
  if (it && confirm('להסיר את הפריט?')) {
    readSettings($('#settings-form'));
    state.items = state.items.filter(x => x.id !== it.dataset.delitem);
    persist();
  }
});

// Backup link opened directly (Android / Safari): offer to restore
if (location.hash.startsWith('#backup=')) {
  const s = parseBackup(location.hash);
  history.replaceState(null, '', location.pathname);
  if (s && confirm('לשחזר את הגיבוי לטלפון הזה?')) { state = s; save(state); }
}

render();
loadPrices().then(render);
document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
