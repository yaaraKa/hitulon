#!/usr/bin/env python3
"""Daily price + promotion fetcher for חיתולון.

Downloads the public price-transparency files (חוק שקיפות מחירים) of a few
stores near Givatayim, keeps only baby products (diapers, wipes, diaper
creams) and writes data/prices.json for the web app.

Standard library only, so it runs on GitHub Actions without installing anything.
Each store is fetched on its own: one store failing doesn't stop the others.
"""
import datetime as dt
import gzip
import html
import json
import os
import re
import sys
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

UA = {'User-Agent': 'Mozilla/5.0 (compatible; hitulon-prices/1.0)'}
OUT = os.path.join(os.path.dirname(__file__), '..', 'data', 'prices.json')
NOW = dt.datetime.utcnow() + dt.timedelta(hours=2)  # Israel time, close enough

# id, chain, display name, online?, how to fetch
STORES = [
    dict(id='shufersal-online', chain='שופרסל', name='שופרסל אונליין', online=True, src='shufersal', store=413),
    dict(id='shufersal-weizmann', chain='שופרסל', name='שופרסל שלי ויצמן גבעתיים', online=False, src='shufersal', store=272),
    dict(id='be-givatayim', chain='BE', name='BE גבעתיים', online=False, src='shufersal', store=641),
    dict(id='superpharm-online', chain='סופר-פארם', name='סופר-פארם אונליין', online=True, src='superpharm', branch='סופר-פארם אתר סחר'),
    dict(id='superpharm-borochov', chain='סופר-פארם', name='סופר-פארם בורוכוב גבעתיים', online=False, src='superpharm', branch='סופר-פארם בורוכוב גבעתיים'),
    dict(id='carrefour-online', chain='קרפור', name='קרפור אונליין', online=True, src='carrefour', store='471'),
    dict(id='carrefour-givatayim', chain='קרפור', name='קרפור סיטי קניון גבעתיים', online=False, src='carrefour', store='426'),
]


def get(url, data=None, timeout=90):
    req = urllib.request.Request(url, data=data, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def unzip(b):
    return gzip.decompress(b) if b[:2] == b'\x1f\x8b' else b


# ---------- file locators: return (price_xml_bytes, promo_xml_bytes) ----------

def shufersal(st):
    out = []
    for cat in (2, 4):  # 2 = PriceFull, 4 = PromoFull
        page = get(f'https://prices.shufersal.co.il/FileObject/UpdateCategory?catID={cat}&storeId={st["store"]}').decode('utf-8', 'replace')
        m = re.search(r'https://pricesprodpublic[^"]+', page)
        if not m:
            raise RuntimeError(f'no file link (cat {cat})')
        out.append(unzip(get(html.unescape(m.group(0)))))
    return out


def superpharm(st):
    out = []
    for cat in ('PriceFull', 'PromoFull'):
        q = urllib.parse.urlencode({'category-equals': cat, 'branchname-equals': st['branch']})
        page = get('https://prices.super-pharm.co.il/?' + q).decode('utf-8', 'replace')
        m = re.search(r'href="(/Download/' + cat + r'[^"]+)"', page)
        if not m:
            raise RuntimeError(f'no {cat} link')
        out.append(unzip(get('https://prices.super-pharm.co.il' + html.unescape(m.group(1)))))
    return out


def carrefour(st):
    page = get('https://prices.carrefour.co.il/').decode('utf-8', 'replace')
    path = re.search(r"const path = '(\d+)'", page).group(1)
    names = re.findall(r'"name":"([^"]+)"', page)
    out = []
    for kind in ('PriceFull', 'PromoFull'):
        mine = sorted(n for n in names if n.startswith(kind) and f'-{int(st["store"]):03d}-' in n)
        if not mine:
            raise RuntimeError(f'no {kind} file')
        out.append(unzip(get(f'https://prices.carrefour.co.il/{path}/{mine[-1]}')))
    return out


SOURCES = dict(shufersal=shufersal, superpharm=superpharm, carrefour=carrefour)

# ---------- parsing ----------

def lower_tags(root):
    for el in root.iter():
        if isinstance(el.tag, str):
            el.tag = el.tag.split('}')[-1].lower()
    return root


def parse_xml(b):
    s = b.decode('utf-8-sig', 'replace').lstrip('﻿')
    return lower_tags(ET.fromstring(s))


def txt(el, tag):
    x = el.find(tag)
    return (x.text or '').strip() if x is not None and x.text else ''


def num(s):
    try:
        return float(s)
    except (TypeError, ValueError):
        return None


EXCLUDE = re.compile(r'שחי|מבוגר|בד|פלנל|טטרה|במבוק|TMH|TAKE ME|משטח|שקיות|מחית|אף|פנים|איפור|רצפה|ניקוי|חיטוי|טואלט|רענון|כתמים|סטיק|שמפו|רחצה|שמן|לחות|SPF|הגנה|גוף|מתיחה|קרקפת|ערכת', re.I)


def classify(name):
    n = name
    if EXCLUDE.search(n):
        return None
    if re.search(r'פנטס|PANTS|תחתוני|גמילה|פול אפס|דריי נייט', n, re.I):
        return 'pants'
    if 'חיתול' in n and 'מגבונ' not in n and 'משחה' not in n:
        return 'diapers'
    if re.search(r'האגיס|פמפרס|בייביסיטר|טיטולים|במבינו', n) and re.search(r'מידה|שלב', n) and 'מגב' not in n:
        return 'diapers'
    if re.search(r'מגבונ|מגב\.', n) and re.search(r'תינוק|האגיס|בייבי|ביביסיטר|בייביסיטר|קמיל|ללא ביש|מים|PURE|לילי|SOFT|לחים|נטורל|אלוורה|תחליב|סנסטיב|ניובורן|רך נולד', n, re.I):
        return 'wipes'
    if re.search(r'משחת החתלה|משחה לתינוק|בייבי ?פסטה|תפרחת חיתולים|אזור החיתול|לתפרחת', n):
        return 'cream'
    return None


BRANDS = [('האגיס', 'האגיס'), ('פמפרס', 'פמפרס'), ('בייביסיטר', 'בייביסיטר'), ('ביביסיטר', 'בייביסיטר'),
          ('לייף', 'לייף'), ('בייביז דריי', 'לייף'), ('טיטולים', 'טיטולים'), ('במבינו', 'במבינו'),
          ('מוסטלה', 'מוסטלה'), ('בייבי פסטה', 'בייבי פסטה'), ('בייביפסטה', 'בייבי פסטה'),
          ('קמיל', 'קמיל בלו'), ('ניוואה', 'ניוואה'), ('וולדה', 'וולדה'), ('לילי', 'לילי')]


def brand_of(name, manufacturer):
    for k, v in BRANDS:
        if k in name:
            return v
    return manufacturer or ''


def size_of(name):
    m = re.search(r'(?:מידה|שלב)\s*(NB|\d\+?|\+\d)', name) or re.search(r'(\d\+?)\s*(?:מידה|שלב)', name)
    if not m:
        m = re.search(r'(NB)', name)
    if not m:
        return None
    s = m.group(1)
    return s[1:] + '+' if s.startswith('+') else s


def count_of(name, cat):
    if cat == 'wipes':  # number of single packs in the bundle ("4*56" = 4 packs of 56)
        m = re.search(r'(\d+)\s*\*\s*(\d+)', name)
        if m:
            return min(int(m.group(1)), int(m.group(2)))
        for word, n in (('שלישי', 3), ('רביעי', 4), ('חמישי', 5), ('שישי', 6), ('שמיני', 8), ('זוג', 2)):
            if word in name:
                return n
        return 1
    if cat in ('diapers', 'pants'):
        m = re.search(r'(\d{2})\s*(?:יח|יחידות|י\b)', name) or re.match(r'\s*(\d{2})\s*\D', name) or re.search(r'\D(\d{2})\s*(?:האגיס|חיתול|טיטולים)', name)
        if m:
            return int(m.group(1))
    return None


def wipes_per_pack(name):
    m = re.search(r'(\d+)\s*\*\s*(\d+)', name)
    if m:
        return max(int(m.group(1)), int(m.group(2)))
    m = re.search(r'\*\s*(\d{2,3})|(\d{2,3})\s*(?:יח|י\b|מגבונים)', name)
    if m:
        return int(m.group(1) or m.group(2))
    return None


def is_unscented(name):
    if re.search(r'אלוורה|לבנדר|בישום עדין|מבושם|תחליב|שיאה|שיבולת|קמומיל|ניחוח', name):
        return False
    return bool(re.search(r'ללא ביש|בסיס מים|מים טהורים|99%|98%|PURE|סנסטיב|SENSITIVE|ניובורן|רך נולד', name, re.I))


def parse_prices(b):
    root = parse_xml(b)
    items = {}
    for it in root.iter('item'):
        name = txt(it, 'itemname')
        cat = classify(name)
        if not cat:
            continue
        code = txt(it, 'itemcode')
        price = num(txt(it, 'itemprice'))
        if not code or not price:
            continue
        items[code] = dict(name=re.sub(r'\s+', ' ', name), cat=cat, price=price,
                           manufacturer=txt(it, 'manufacturername'))
    return items


def parse_promos(b, codes):
    root = parse_xml(b)
    out = {}
    for pr in root.iter('promotion'):
        end = txt(pr, 'promotionenddatetime') or txt(pr, 'promotionenddate')
        start = txt(pr, 'promotionstartdatetime') or txt(pr, 'promotionstartdate')
        try:
            end_d = dt.datetime.fromisoformat(end[:19]) if end else None
            start_d = dt.datetime.fromisoformat(start[:19]) if start else None
        except ValueError:
            end_d = start_d = None
        if end_d and end_d < NOW:
            continue
        if end_d and end_d > NOW + dt.timedelta(days=365):
            continue  # "forever" register coupons: noise
        desc = txt(pr, 'promotiondescription')
        club = txt(pr, 'clubid')
        coupon = txt(pr, 'additioniscoupon') == '1' or txt(pr, 'additionaliscoupon') == '1'
        min_amount = num(txt(pr, 'minpurchaseamount'))
        for pi in pr.iter('promotionitem'):
            code = txt(pi, 'itemcode')
            if code not in codes:
                continue
            min_qty = num(txt(pi, 'minqty')) or num(txt(pr, 'minqty')) or 1
            disc_price = num(txt(pi, 'discountedprice')) or num(txt(pr, 'discountedprice'))
            rate = num(txt(pi, 'discountrate')) or num(txt(pr, 'discountrate'))
            reward = txt(pi, 'rewardtype') or txt(pr, 'rewardtype')
            out.setdefault(code, []).append(dict(
                desc=desc, minQty=min_qty, total=disc_price, rate=rate, reward=reward,
                start=start[:10] if start else None, end=end[:10] if end else None,
                club=bool(club) and not club.startswith('0'), clubName=club if club and not club.startswith('0') else '',
                coupon=coupon, minAmount=min_amount))
    return out


def unit_promo_price(p, base):
    """Price of ONE pack under the promotion, or None if it can't be worked out."""
    q = max(p['minQty'] or 1, 1)
    if p['total'] and p['reward'] in ('', '10', '1', None):
        per = p['total'] / q
        if p['total'] < base * q:  # "2 for 90"
            return round(per, 2)
        if p['total'] < base:  # the field is sometimes the unit price
            return round(p['total'], 2)
    if p['rate']:
        r = p['rate'] / 100 if p['rate'] > 100 else p['rate']
        if 0 < r < 90:
            return round(base * (1 - r / 100), 2)
    return None


def main():
    products, offers, status = {}, {}, []
    for st in STORES:
        try:
            price_b, promo_b = SOURCES[st['src']](st)
            items = parse_prices(price_b)
            promos = parse_promos(promo_b, set(items))
            for code, it in items.items():
                p = products.setdefault(code, dict(code=code, name=it['name'], cat=it['cat']))
                if len(it['name']) > len(p['name']) and count_of(it['name'], it['cat']):
                    p['name'] = it['name']  # longer names usually carry the pack size
                p.setdefault('names', set()).add(it['name'])
                p['brand'] = p.get('brand') or brand_of(it['name'], it['manufacturer'])
                deals = []
                for pr in promos.get(code, []):
                    u = unit_promo_price(pr, it['price'])
                    if u is None and not pr['desc']:
                        continue
                    deals.append(dict(desc=pr['desc'], unit=u, minQty=pr['minQty'], end=pr['end'], start=pr['start'],
                                      club=pr['club'], coupon=pr['coupon']))
                offers.setdefault(code, []).append(dict(store=st['id'], price=it['price'], deals=deals))
            status.append(dict(store=st['id'], ok=True, items=len(items)))
            print(f'{st["id"]}: {len(items)} baby items, {sum(len(v) for v in promos.values())} promos', file=sys.stderr)
        except Exception as e:  # keep going with the other stores
            status.append(dict(store=st['id'], ok=False, error=str(e)[:200]))
            print(f'{st["id"]}: FAILED {e}', file=sys.stderr)

    # pack size, size, unscented: from whichever store's name has them
    for p in products.values():
        names = p.pop('names')
        p['count'] = next((c for c in (count_of(n, p['cat']) for n in names) if c), None)
        if p['cat'] == 'wipes':
            p['count'] = max(count_of(n, 'wipes') for n in names)
            p['perPack'] = next((w for w in (wipes_per_pack(n) for n in names) if w), None)
        p['size'] = next((s for s in (size_of(n) for n in names) if s), None) if p['cat'] in ('diapers', 'pants') else None
        if p['cat'] == 'wipes':
            p['unscented'] = any(is_unscented(n) for n in names) and not any(
                re.search(r'אלוורה|לבנדר|בישום עדין|מבושם|תחליב|שיאה|שיבולת|קמומיל|ניחוח', n) for n in names)

    if not any(s['ok'] for s in status):
        sys.exit('all stores failed, keeping the old prices.json')

    # A store that didn't answer today (e.g. it blocks servers outside Israel):
    # keep its last good prices from the previous file, marked with their date.
    today = NOW.strftime('%Y-%m-%dT%H:%M')
    try:
        with open(OUT, encoding='utf-8') as f:
            old = json.load(f)
    except (OSError, ValueError):
        old = None
    for s in status:
        if s['ok']:
            s['asOf'] = today
    if old:
        old_products = {p['code']: p for p in old.get('products', [])}
        old_status = {s['store']: s for s in old.get('status', [])}
        for s in status:
            if s['ok']:
                continue
            prev = old_status.get(s['store'], {})
            s['asOf'] = prev.get('asOf') or (old.get('updated') if prev.get('ok') else None)
            for code, offs in old.get('offers', {}).items():
                for o in offs:
                    if o['store'] != s['store']:
                        continue
                    offers.setdefault(code, []).append(o)
                    if code not in products and code in old_products:
                        products[code] = old_products[code]

    data = dict(
        updated=NOW.strftime('%Y-%m-%dT%H:%M'),
        stores=[{k: st[k] for k in ('id', 'chain', 'name', 'online')} for st in STORES],
        status=status,
        products=sorted(products.values(), key=lambda p: (p['cat'], p.get('brand') or '', p['name'])),
        offers=offers,
    )
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, 'w', encoding='utf-8') as f:
        json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
    print(f'wrote {len(products)} products', file=sys.stderr)


if __name__ == '__main__':
    main()
