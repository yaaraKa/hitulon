// Stock estimates, learning and "what to do" alerts.
// Everything is recomputed from the event list, so deleting an event undoes it cleanly.

const DAY = 86400000;

// ---------- dates ----------
export const startOfDay = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
export const dayKey = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

export function isGanDay(state, t) {
  const d = new Date(t);
  if (!state.settings.ganWeekdays.includes(d.getDay())) return false;
  const k = dayKey(t);
  return !state.settings.vacations.some(v => v.from && v.to && k >= v.from && k <= v.to);
}

const median = a => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

// ---------- items ----------
export function groups(state) {
  const map = new Map();
  for (const k of state.kids) {
    const brands = [...k.brands].sort();
    const key = `${k.size}|${brands.join(',')}`;
    if (!map.has(key)) map.set(key, { key, size: k.size, brands, kids: [] });
    map.get(key).kids.push(k);
  }
  return [...map.values()];
}

export function diaperItem(g) {
  return {
    id: 'd:' + g.key, kind: 'diapers', emoji: '🧷', unit: 'חיתולים', home: true, gan: true, group: g,
    name: `חיתולים מידה ${g.size}`,
    sub: `${g.kids.map(k => k.name).join(' + ')} · ${g.brands.join(' / ')}`,
  };
}

// All items to show: current diaper groups, other items, and old diaper sizes that still have stock.
export function allItems(state) {
  const gs = groups(state);
  const list = gs.map(diaperItem);
  const ids = new Set(list.map(i => i.id));
  const old = new Set(state.events.filter(e => e.item.startsWith('d:') && !ids.has(e.item)).map(e => e.item));
  for (const id of old) {
    const [size, brands] = id.slice(2).split('|');
    const g = { key: id.slice(2), size, brands: brands ? brands.split(',') : [], kids: [] };
    const it = diaperItem(g);
    it.old = true;
    it.sub = 'מלאי ממידה קודמת';
    list.push(it);
  }
  return list.concat(state.items);
}

// ---------- usage rates ----------
function baseRate(state, item, place, t, learnt) {
  const gan = isGanDay(state, t);
  if (item.kind === 'diapers') {
    let r = 0;
    for (const k of item.group.kids) {
      if (place === 'home') r += +k.homePerDay + (gan ? 0 : +k.ganPerDay);
      else if (gan) r += +k.ganPerDay;
    }
    return r;
  }
  if (place === 'gan' && (!item.gan || !gan)) return 0;
  const dpu = (learnt && learnt.dpu) || item.daysPerUnit[place] || 30;
  return 1 / dpu;
}

// usage between t0 and t1 (ms), day by day
function usage(state, item, place, t0, t1, learnt) {
  let u = 0, t = t0;
  while (t < t1) {
    const next = Math.min(startOfDay(t) + DAY, t1);
    u += baseRate(state, item, place, t, learnt) * (next - t) / DAY;
    t = next;
  }
  return u;
}

function ganDaysBetween(state, t0, t1) {
  let n = 0;
  for (let t = startOfDay(t0) + DAY; t <= startOfDay(t1); t += DAY) if (isGanDay(state, t)) n++;
  return n;
}

function learnt(state, item, place, pool) {
  let dpu = null;
  if (item.kind !== 'diapers' && pool.opens.length >= 2) {
    const o = pool.opens.slice(-6), gaps = [];
    for (let i = 1; i < o.length; i++) {
      gaps.push(place === 'gan' ? ganDaysBetween(state, o[i - 1], o[i]) : (o[i] - o[i - 1]) / DAY);
    }
    const m = median(gaps.filter(g => g > 0.3));
    if (m) dpu = Math.min(365, Math.max(0.5, m));
  }
  const factor = dpu ? 1 : (median(pool.ratios.slice(-5)) || 1);
  return { dpu, factor };
}

// ---------- replay ----------
function touches(e, place) {
  switch (e.type) {
    case 'count': case 'open': return e.place === place;
    case 'gan': return place === 'gan';
    case 'buy': return place === (e.place || 'home');
    case 'bring': return true;
    default: return false;
  }
}

export function pool(state, item, place, now = Date.now()) {
  const p = { qty: null, t: null, obs: null, added: 0, base: 0, ratios: [], opens: [], lastEvent: null };
  const advance = t => {
    if (p.qty === null || t <= p.t) return;
    const L = learnt(state, item, place, p);
    const u = usage(state, item, place, p.t, t, L);
    p.base += u;
    p.qty = Math.max(0, p.qty - u * L.factor);
    p.t = t;
  };
  const observe = (qty, t) => {
    if (p.obs && t - p.obs.t >= 3 * DAY && p.base > 0.5) {
      const used = p.obs.qty + p.added - qty;
      p.ratios.push(Math.min(3, Math.max(0.3, used / p.base)));
    }
    p.qty = qty; p.t = t; p.obs = { qty, t }; p.added = 0; p.base = 0;
  };
  const evs = state.events.filter(e => e.item === item.id && touches(e, place)).sort((a, b) => a.t - b.t);
  for (const e of evs) {
    if (e.t > now + 60000) break; // ignore future-dated events
    advance(e.t);
    p.lastEvent = e;
    const n = +e.qty || 0;
    if (e.type === 'count' || e.type === 'gan') observe(n, e.t);
    else if (e.type === 'open') {
      if (p.qty === null) { p.qty = 1; p.t = e.t; }
      p.qty = Math.max(1, Math.round(p.qty));
      p.opens.push(e.t);
    } else {
      if (p.qty === null) { p.qty = 0; p.t = e.t; }
      const delta = e.type === 'bring' ? (place === 'gan' ? n : -n) : n;
      p.qty = Math.max(0, p.qty + delta);
      p.added += delta;
    }
  }
  advance(now);
  const L = learnt(state, item, place, p);
  return { ...p, ...L, learnedFrom: item.kind === 'diapers' || !L.dpu ? p.ratios.length : p.opens.length - 1 };
}

// ---------- forecast ----------
const round5 = x => Math.max(5, Math.ceil(x / 5) * 5);

export function bringAmount(state, item, ganPool) {
  const n = state.settings.bringForGanDays;
  if (item.kind === 'diapers') {
    const perGanDay = item.group.kids.reduce((s, k) => s + +k.ganPerDay, 0) * ganPool.factor;
    return round5(perGanDay * n);
  }
  const dpu = ganPool.dpu || item.daysPerUnit.gan || 30;
  return Math.max(1, Math.round(n / dpu));
}

// Simulate the coming days: home use, gan use, and refilling the gan from home.
export function forecast(state, item, now = Date.now()) {
  const home = item.home ? pool(state, item, 'home', now) : null;
  const gan = item.gan ? pool(state, item, 'gan', now) : null;
  const res = { home, gan, homeDays: null, homeRunout: null, ganDaysLeft: null, ganRunout: null, bring: null };
  if (gan) {
    res.bring = bringAmount(state, item, gan);
    if (home && home.qty != null) res.bring = Math.max(0, Math.min(res.bring, Math.floor(home.qty)));
  }
  const ganPerDay = gan ? (item.kind === 'diapers'
    ? item.group.kids.reduce((s, k) => s + +k.ganPerDay, 0) * gan.factor
    : 1 / (gan.dpu || item.daysPerUnit.gan || 30)) : 0;
  const threshold = ganPerDay * (state.settings.ganAheadDays + 0.5);

  let h = home && home.qty !== null ? home.qty : null;
  let g = gan && gan.qty !== null ? gan.qty : null;
  let ganDays = 0, t = now;
  for (let i = 0; i < 400 && t < now + 365 * DAY; i++) {
    const next = startOfDay(t) + DAY;
    const ganDay = isGanDay(state, t);
    // morning refill of the gan from home (simulated, not on the first, partial day)
    if (i > 0 && g !== null && h !== null && ganDay && g <= threshold && res.ganRunout === null) {
      // small top-ups in the simulation, so the forecast follows total use (home + gan)
      const amt = Math.min(Math.max(ganPerDay * (state.settings.ganAheadDays + 1) - g, 0), h);
      g += amt; h -= amt;
    }
    const frac = (next - t) / DAY;
    if (g !== null && res.ganRunout === null) {
      const use = baseRate(state, item, 'gan', t, gan) * gan.factor * frac;
      if (use > 0) {
        if (g - use <= 0.001) { res.ganRunout = t; res.ganDaysLeft = ganDays + g / use * frac; }
        else if (ganDay) ganDays += frac;
        g = Math.max(0, g - use);
      }
    }
    if (h !== null && res.homeRunout === null) {
      const use = baseRate(state, item, 'home', t, home) * home.factor * frac;
      if (h - use <= 0.001 && use > 0) { res.homeRunout = t; res.homeDays = (t - now) / DAY + (use ? h / use * frac : 0); }
      h = Math.max(0, h - use);
    }
    if ((h === null || res.homeRunout !== null) && (g === null || res.ganRunout !== null)) break;
    t = next;
  }
  // Gan days left without any refill (for the "bring" alert)
  if (g !== null && gan) {
    let q = gan.qty, n = 0; t = now;
    for (let i = 0; i < 400; i++) {
      const next = startOfDay(t) + DAY, frac = (next - t) / DAY;
      const use = baseRate(state, item, 'gan', t, gan) * gan.factor * frac;
      if (use > 0) {
        if (q - use <= 0.001) { n += q / use * frac; res.ganRunoutNoRefill = t; break; }
        q -= use; n += frac;
      }
      t = next;
    }
    res.ganDaysLeft = n;
  }
  return res;
}

// ---------- alerts ----------
const SEASONS = [{ m: 10, key: 'winter', text: 'להחליף את בגדי ההחלפה בגן לבגדי חורף (ולבדוק מידות)' },
                 { m: 3, key: 'summer', text: 'להחליף את בגדי ההחלפה בגן לבגדי קיץ (ולבדוק מידות)' }];

export function alerts(state, now = Date.now()) {
  const out = [];
  const s = state.settings;
  for (const item of allItems(state)) {
    const f = forecast(state, item, now);
    if (item.home && f.home.qty === null && !item.old) out.push({ kind: 'setup', item, text: `כמה ${item.name} יש בבית? עדכנו פעם אחת כדי להתחיל` });
    if (item.old) {
      if (f.home && f.home.qty >= 1) out.push({ kind: 'info', item, text: `נשארו ~${Math.round(f.home.qty)} ${item.name} (מידה קודמת). אפשר להעביר הלאה או להחליף בחנות` });
      continue;
    }
    if (f.homeDays !== null && f.homeDays <= s.buyDays) {
      out.push({ kind: 'buy', item, f, prio: f.homeDays, text: `לקנות ${item.name}`, when: f.homeRunout });
    }
    if (item.gan && f.gan && f.gan.qty !== null && f.ganDaysLeft !== null && f.ganDaysLeft <= s.ganAheadDays) {
      out.push({ kind: 'bring', item, f, prio: f.ganDaysLeft - 1, text: f.bring === 0 ? `להביא ${item.name} לגן (אין בבית – לקנות!)` : `להביא לגן ${f.bring} ${item.unit === 'חיתולים' ? 'חיתולים' : item.unit === 'יח׳' ? 'יח׳ ' + item.name : item.unit + ' ' + item.name}`, when: f.ganRunoutNoRefill });
    }
    if (item.gan && f.gan && f.gan.qty === null) out.push({ kind: 'setup', item, text: `כמה ${item.name} יש בגן? עדכנו כדי לקבל תזכורות` });
    if (item.expiry) {
      const d = (new Date(item.expiry).getTime() - now) / DAY;
      if (d <= 30) out.push({ kind: 'expiry', item, prio: d, text: d < 0 ? `${item.name}: פג תוקף!` : `${item.name}: פג תוקף בעוד ${Math.ceil(d)} ימים` });
    }
  }
  for (const k of state.kids) {
    if (k.weight && k.maxKg && k.weight >= k.maxKg - s.sizeWarnKg) {
      out.push({ kind: 'size', text: `${k.name} (${k.weight} ק״ג) קרוב/ה לסוף מידה ${k.size} (עד ${k.maxKg} ק״ג). לא להצטייד יותר מדי`, kid: k });
    }
  }
  const d = new Date(now), season = SEASONS.find(x => x.m === d.getMonth() && d.getDate() <= 20);
  if (season && s.clothesDone !== `${d.getFullYear()}-${season.key}`) out.push({ kind: 'clothes', season: `${d.getFullYear()}-${season.key}`, text: season.text });
  const order = { bring: 0, buy: 1, expiry: 2, setup: 3, size: 4, clothes: 5, info: 6 };
  return out.sort((a, b) => order[a.kind] - order[b.kind] || (a.prio || 0) - (b.prio || 0));
}
