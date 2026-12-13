// Store prices and deals (data/prices.json, refreshed every morning by GitHub Actions).
import { dayKey } from './model.js';

let data = null;

export async function loadPrices() {
  try {
    const r = await fetch('data/prices.json', { cache: 'no-cache' });
    if (r.ok) data = await r.json();
  } catch (e) { /* offline: keep whatever we have */ }
  return data;
}
export const prices = () => data;

const enc = encodeURIComponent;
// Where to search a product by hand (also for coupons on the site).
export const SEARCH = [
  { chain: 'שופרסל / BE', url: q => `https://www.shufersal.co.il/online/he/search?text=${enc(q)}` },
  { chain: 'סופר-פארם', url: q => `https://shop.super-pharm.co.il/search?text=${enc(q)}` },
  { chain: 'קרפור', url: () => 'https://www.carrefour.co.il/' },
  { chain: 'ויקטורי', url: () => 'https://www.victoryonline.co.il/' },
];

export function storeName(id) {
  const s = data && data.stores.find(x => x.id === id);
  return s ? s.name : id;
}

// Products of the price list that belong to an item
export function productsFor(state, item) {
  if (!data) return [];
  const P = data.products;
  if (item.kind === 'diapers') {
    const { size, brands } = item.group;
    return P.filter(p => p.cat === 'diapers' && p.size === size && brands.includes(p.brand) && (() => {
      const line = state.settings.lines[p.brand];
      if (line && !p.name.includes(line)) return false;
      return !/לילה/.test(p.name) || (line && /לילה/.test(line));
    })());
  }
  if (item.products) return item.products.map(c => P.find(p => p.code === c)).filter(Boolean);
  if (item.kind === 'wipes') return P.filter(p => p.cat === 'wipes' && p.unscented && p.brand !== 'בייביסיטר' && !/שופרסל|TO GO/.test(p.name));
  return [];
}

// Every (product, store) with its best price now, cheapest per unit first.
export function offersFor(state, item) {
  if (!data) return [];
  const today = dayKey(Date.now());
  const rows = [];
  for (const p of productsFor(state, item)) {
    // diapers: price per diaper; wipes: per 100 wipes when we know the pack size; else per unit
    const units = item.kind === 'diapers' ? p.count
      : item.kind === 'wipes' ? (p.perPack ? (p.count || 1) * p.perPack / 100 : null) : (p.count || 1);
    for (const o of data.offers[p.code] || []) {
      if (state.settings.stores[o.store] === false) continue;
      let best = { pack: o.price, deal: null };
      const notes = [];
      for (const d of o.deals) {
        if (d.club && !state.settings.includeClub) continue;
        if (d.start && d.start > today) { notes.push({ ...d, upcoming: true }); continue; }
        if (d.unit && d.unit < best.pack) best = { pack: d.unit, deal: d };
        else if (!d.unit) notes.push(d);
      }
      rows.push({
        product: p, store: o.store, regular: o.price, pack: best.pack, deal: best.deal, notes,
        perUnit: units ? best.pack / units : null, regularPerUnit: units ? o.price / units : null, units,
      });
    }
  }
  return rows.sort((a, b) => (a.perUnit ?? 1e9) - (b.perUnit ?? 1e9) || a.pack - b.pack);
}

// A deal is "hot" when it's well under the usual price of what we buy.
export function isHot(row, rows) {
  if (!row.deal || row.perUnit == null) return false;
  const regs = rows.map(r => r.regularPerUnit).filter(x => x != null).sort((a, b) => a - b);
  const med = regs[regs.length >> 1];
  return med && row.perUnit <= med * 0.85;
}
