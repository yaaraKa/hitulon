# חיתולון: design

A small phone app that keeps our toddlers' supplies stocked: **diapers, wipes and diaper cream**, at home and at the gan.
It says **when to buy** (5 days ahead), **where it's cheapest right now** for the brands we use, and **when to bring more to the gan** (2 days ahead).

- **Language:** Hebrew (right-to-left)
- **Cost:** ₪0. GitHub Pages + a free GitHub Actions job. No accounts, no servers.
- **Data:** everything we type stays **only on the phone** (each parent keeps their own). Backup/restore through a link.

---

## 1. What the app tracks

| Item | Home | Gan | Unit | How it learns |
|---|---|---|---|---|
| Diapers (per size + brands group) | ✅ | ✅ | diapers | counts, "brought to gan", "gan asked" |
| Wipes | ✅ | off by default (gan deal) – toggle in settings | packs | "opened a new pack" |
| Diaper cream (Babypaste, Mustela spray) | ✅ | ✅ | tubes/sprays | "opened a new one", "gan asked" |
| Extras (pull-ups, sunscreen, saline, fever medicine…) | ✅ | optional | any | same events + **expiry date** reminders |

**Kids:** each kid has a name, size, the brands we buy, and weight. Kids with the **same size and same brands share one stock**. Add or remove kids any time.

## 2. Logging (events, not daily counting)

Nobody counts diapers every evening, so the app works from things that happen anyway:

- 🛒 **Bought** – product, packs, store, price paid
- 🎒 **Brought to gan** – how many (moves from home to gan)
- 📣 **Gan asked / I checked the closet** – "empty" or "about X left"
- 📦 **Opened a new pack** (wipes, cream)
- 🔢 **Counted** – optional correction at home

## 3. The learning model

Each stock (item × place) keeps a last known amount ("anchor") and a usage rate:
- **Home** uses the home rate every day, **plus** the gan rate on days without gan (the kids are home all day).
- **Gan** uses the gan rate only on gan days (Sunday–Friday by default).
- Starting rates come from settings (diapers: 2.5 at home + 2.5 at gan per kid per day).
- Every time the real amount becomes known (a count, "gan asked", a check of the closet), the app compares it with what it predicted. That ratio (real ÷ predicted) is saved, and the rate is multiplied by the **median of the last 5 ratios**. One odd week doesn't throw it off.
- Wipes and cream learn from the **days between "opened a new pack"** (median of the last 5).

## 4. When to act

- **🛒 Buy:** when what's at home lasts **≤ 5 days** (setting), counting home use *and* the next gan refill. The card says the run-out date and the best current deal.
- **🎒 Bring to gan:** when the gan stock lasts **≤ 2 gan days** (setting). Suggested amount = enough for 10 gan days (setting), rounded to 5.
- **📏 Size check:** when a kid's weight is within 1 kg of the size's max (setting), the app warns before stocking up on big deals.
- **🧴 Expiry:** extras with an expiry date warn 30 days ahead.
- **👕 Gan clothes:** reminders to swap the spare clothes at the gan in early November and early April.

## 5. Prices and deals (free, from the stores themselves)

Israel's price transparency law makes chains publish their full prices and promotions every day. A **GitHub Actions job runs every morning**, downloads the files, keeps only baby products (diapers, wipes, diaper creams) and writes `data/prices.json`. The app reads it.

| Chain | Stores checked | Works? |
|---|---|---|
| Shufersal | Online, שלי גבעתיים-ויצמן | ✅ |
| BE | BE גבעתיים | ✅ (inside Shufersal's files) |
| Super-Pharm | בורוכוב גבעתיים, online store | ✅ |
| Carrefour | קניון גבעתיים, online | ✅ |
| Victory | – | ❌ its price site returned no files (Dec 2026). Quick link only. |
| iHerb (Mustela spray) | – | not covered by the law. Quick link only. |

For every product the app compares **price per diaper / per pack**, including deals like "2 for ₪90", and shows when a deal ends. Deals that need a club card are marked. Long-running register coupons (valid for years) are skipped as noise.
**Not covered:** coupon codes published on websites/apps (not in the files). Every product has quick links to search it on each store's site.

## 6. How it's built

```
 iPhone ── web app on the Home Screen (GitHub Pages)
             ├── localStorage: kids, stock, events, learning
             └── data/prices.json  ◀── GitHub Actions, daily 06:30
                                       scripts/fetch_prices.py (Python, no packages)
```

Notifications: v1 shows everything when the app is opened, plus the Home Screen **badge** with the number of things to do (where iOS supports it). Real push notifications can come later.
