// Saved data (only on this phone), defaults, and backup links.

const KEY = 'hitulon-v1';

export const BRANDS = ['האגיס', 'בייביסיטר', 'לייף', 'פמפרס', 'טיטולים', 'במבינו'];

// Which product line of a brand we mean (matched against the store's product name).
export const DEFAULT_LINES = { 'האגיס': 'אקסטרה קר', 'לייף': 'לייף בייביז חיתולים', 'פמפרס': 'פרימיום' };

export function defaults() {
  return {
    v: 1,
    setupDone: false,
    settings: {
      buyDays: 5,          // warn when home stock lasts this many days or less
      ganAheadDays: 2,     // warn when gan stock lasts this many gan days or less
      bringForGanDays: 10, // suggested amount to bring = enough for this many gan days
      ganWeekdays: [0, 1, 2, 3, 4, 5], // Sunday..Friday
      vacations: [],       // [{from:'2027-04-10', to:'2027-04-20'}]
      sizeWarnKg: 1,
      stores: {},          // store id -> false to hide it
      includeClub: true,   // count club-only deals
      lines: { ...DEFAULT_LINES },
      clothesDone: '',     // season key of the last gan-clothes swap
    },
    kids: [
      { id: 'k1', name: 'ילד/ה 1', size: '4', brands: ['האגיס', 'בייביסיטר', 'לייף'], weight: 9.5, maxKg: 14, homePerDay: 2.5, ganPerDay: 2.5 },
      { id: 'k2', name: 'ילד/ה 2', size: '4', brands: ['האגיס', 'בייביסיטר', 'לייף'], weight: 9.5, maxKg: 14, homePerDay: 2.5, ganPerDay: 2.5 },
    ],
    // Things counted in packs/tubes. Diapers are made from the kids' list.
    items: [
      { id: 'wipes', kind: 'wipes', name: 'מגבונים', emoji: '🧻', unit: 'חבילות', home: true, gan: false,
        daysPerUnit: { home: 4, gan: 10 }, products: null, manual: [] },
      { id: 'cream', kind: 'cream', name: 'משחת החתלה', emoji: '🧴', unit: 'יח׳', home: true, gan: true,
        daysPerUnit: { home: 30, gan: 40 }, products: ['7290008084956'],
        manual: [{ name: 'מוסטלה ספריי (iHerb)', url: 'https://il.iherb.com/search?kw=mustela%20diaper%20spray' }] },
    ],
    events: [],
  };
}

export function load() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    if (s && s.v === 1) {
      const d = defaults();
      s.settings = { ...d.settings, ...s.settings, lines: { ...d.settings.lines, ...(s.settings || {}).lines } };
      return s;
    }
  } catch (e) { /* fall through */ }
  return defaults();
}

export function save(state) {
  localStorage.setItem(KEY, JSON.stringify(state));
}

export const uid = () => Math.random().toString(36).slice(2, 9);

// ---- backup as a link (data after '#', never sent to a server) ----
function b64urlEncode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  bytes.forEach(b => { bin += String.fromCharCode(b); });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function b64urlDecode(s) {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
  return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0)));
}

export function backupLink(state) {
  const base = location.href.split('#')[0];
  return `${base}#backup=${b64urlEncode(JSON.stringify(state))}`;
}

export function parseBackup(text) {
  const m = String(text).match(/#backup=([A-Za-z0-9_-]+)/);
  if (!m) return null;
  try {
    const s = JSON.parse(b64urlDecode(m[1]));
    return s && s.v === 1 ? s : null;
  } catch (e) { return null; }
}
