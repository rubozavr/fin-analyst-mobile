// Фінансовий аналітик для iPhone. Дані лише на цьому телефоні (IndexedDB); у мережу йдуть тільки запити
// курсів і переліку ОВДП до НБУ та справедливої вартості ОВДП (публічний файл НБУ, викладений поруч із програмою).
// Резервна копія — той самий формат, що й у програми на комп'ютері, тож портфель можна переносити туди й назад.

const VERSION = "1.1.1";
const KINDS = ["bond", "deposit", "cash", "metal", "stock"];
const KIND_LABELS = { bond: "Облігації", stock: "Цінні папери", metal: "Метали", deposit: "Депозити", cash: "Валюта" };
const KIND_ONE = { bond: "ОВДП", stock: "Акція", metal: "Метал", deposit: "Депозит", cash: "Валюта" };
const CURRENCIES = ["UAH", "USD", "EUR", "GBP", "CHF", "PLN", "CAD", "CZK", "JPY", "CNY"];
const CASH_CURRENCIES = CURRENCIES.slice(1);
const BASES = ["UAH", "USD", "EUR"];
const SYMBOLS = { UAH: "₴", USD: "$", EUR: "€", GBP: "£", CHF: "CHF", PLN: "zł", CAD: "C$", CZK: "Kč", JPY: "¥", CNY: "¥" };
const METALS = { XAU: "Золото", XAG: "Срібло", XPT: "Платина", XPD: "Паладій" };
const DEPOSIT_TYPES = ["Виплата відсотків щомісяця", "Відсотки в кінці строку", "Капіталізація щомісяця"];
const STOCK_TYPES = ["Акція", "ETF", "Токен (Telegram Wallet)", "Дивіденд токенами", "Фонд", "Інше"];
const REINVESTED = ["Дивіденд токенами", "Дивіденд акціями"];
const PAYMENT_LABELS = { coupon: "Купон", redemption: "Погашення", interest: "Відсотки", dividend: "Дивіденд" };
const TROY_OUNCE_G = 31.1034768;
const NBU_RATES = "https://bank.gov.ua/NBUStatService/v1/statdirectory/exchange?json";
const NBU_BONDS = "https://bank.gov.ua/depo_securities?json";
const HOURS = 3600 * 1000;
const LIMITS = { holdings: 1000, sales: 500, file: 2 * 1024 * 1024 };

// ---------------------------------------------------------------------------------------------------- utils

const $ = (sel, root = document) => root.querySelector(sel);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const pad = (n) => String(n).padStart(2, "0");
const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => isoDate(new Date());
const parseISO = (s) => { const [y, m, d] = s.split("-").map(Number); return new Date(y, m - 1, d); };
const validISO = (s) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && isoDate(parseISO(s)) === s;
const days = (a, b) => Math.round((parseISO(b) - parseISO(a)) / 86400000);
// The computer's limits (models.holding_from_dict): dates are compared as text, which only holds for 4-digit years,
// and a «31.12.9999» deposit would otherwise be computed month by month for thousands of years.
const EARLIEST = "1900-01-01", LATEST_MATURITY = "2200-01-01";
const tomorrow = () => { const d = new Date(); d.setDate(d.getDate() + 1); return isoDate(d); };
const inRange = (s, latest) => validISO(s) && s >= EARLIEST && s <= latest;
function addMonths(iso, months) {
  const [y, m, d] = iso.split("-").map(Number);
  const total = y * 12 + (m - 1) + months, ny = Math.floor(total / 12), nm = total - ny * 12;
  const last = new Date(ny, nm + 1, 0).getDate();
  return `${ny}-${pad(nm + 1)}-${pad(Math.min(d, last))}`;
}
const nfCache = {};
const nf = (digits) => (nfCache[digits] ??= new Intl.NumberFormat("uk-UA", { minimumFractionDigits: digits, maximumFractionDigits: digits }));
const num = (v, digits = 2) => (v == null || !isFinite(v) ? "—" : nf(digits).format(v));
const money = (v, ccy, digits = 2) => (v == null || !isFinite(v) ? "—" : `${nf(digits).format(v)} ${SYMBOLS[ccy] || ccy}`);
const signed = (v, ccy, digits = 2) => (v == null || !isFinite(v) ? "—" : (v > 0.004 ? "+" : "") + money(v, ccy, digits));
const pct = (v, sign = true, digits = 1) => (v == null || !isFinite(v) ? "—" : (sign && v > 0.0005 ? "+" : "") + nf(digits).format(v * 100) + " %");
const fmtDate = (iso) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : "—");
const MONTHS = ["січ", "лют", "бер", "кві", "тра", "чер", "лип", "сер", "вер", "жов", "лис", "гру"];
const monthLabel = (iso) => `${MONTHS[Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const cls = (v) => (v > 0.004 ? "up" : v < -0.004 ? "down" : "");
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));
function fmtQty(h, q = h.quantity) {
  if (h.kind === "deposit") return money(q * h.purchase_price, h.currency);
  if (h.kind === "cash") return money(q, h.symbol);
  if (h.kind === "metal") return `${num(q, h.unit === "g" ? 2 : 3)} ${h.unit === "g" ? "г" : "тр. унц."}`;
  return `${Number.isInteger(q) ? num(q, 0) : num(q, 6).replace(/0+$/, "").replace(/,$/, "")} шт`;
}
function toast(text) {
  const el = $("#toast");
  el.textContent = text;
  el.classList.remove("hidden");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.add("hidden"), 3200);
}

// ---------------------------------------------------------------------------------------------------- storage

const store = {
  db: null,
  async open() {
    if (!("indexedDB" in window)) return;
    this.db = await new Promise((resolve) => {
      const req = indexedDB.open("fin-analyst", 1);
      req.onupgradeneeded = () => req.result.createObjectStore("kv");
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
  },
  async get(key, fallback) {
    if (!this.db) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } }
    return new Promise((resolve) => {
      const req = this.db.transaction("kv").objectStore("kv").get(key);
      req.onsuccess = () => resolve(req.result ?? fallback);
      req.onerror = () => resolve(fallback);
    });
  },
  async set(key, value) {
    if (!this.db) { localStorage.setItem(key, JSON.stringify(value)); return; }
    return new Promise((resolve, reject) => {
      const tx = this.db.transaction("kv", "readwrite");
      tx.objectStore("kv").put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  },
};

const state = { holdings: [], settings: { base: "UAH" }, market: { rates: {}, bonds: {}, fair: {} }, statuses: [] };
const save = () => store.set("holdings", state.holdings);

// ---------------------------------------------------------------------------------------------------- market data

async function getJSON(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const resp = await fetch(url, { signal: ctrl.signal, cache: "no-store", referrerPolicy: "no-referrer", credentials: "omit" });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    return await resp.json();
  } finally { clearTimeout(timer); }
}

function parseRates(data) {
  const rates = {};
  let date = null;
  for (const item of Array.isArray(data) ? data : []) {
    const code = String(item?.cc || "").toUpperCase(), rate = Number(item?.rate);
    if (/^[A-Z]{3}$/.test(code) && isFinite(rate) && rate > 0) { rates[code] = rate; date ??= item.exchangedate; }
  }
  if (!Object.keys(rates).length) throw new Error("НБУ не повернув курсів");
  return { rates, date: date ? `${date.slice(6, 10)}-${date.slice(3, 5)}-${date.slice(0, 2)}` : null };
}

function parseBonds(data) {
  const bonds = {};
  for (const item of Array.isArray(data) ? data : []) {
    const isin = String(item?.cpcode || "").trim().toUpperCase();
    if (!/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin)) continue;
    const payments = [];
    for (const p of item.payments || []) {
      const kind = { 1: "coupon", 2: "redemption" }[String(p?.pay_type)], date = String(p?.pay_date || "").slice(0, 10);
      if (kind && validISO(date) && isFinite(Number(p.pay_val))) payments.push([date, kind, Number(p.pay_val)]);
    }
    payments.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] === "coupon" ? -1 : 1));
    const maturity = String(item.pgs_date || "").slice(0, 10);
    if (!validISO(maturity) || !(Number(item.nominal) > 0)) continue;
    bonds[isin] = {
      nominal: Number(item.nominal), rate: item.auk_proc == null ? null : Number(item.auk_proc), maturity,
      currency: String(item.val_code || "UAH").toUpperCase(), period: Number(item.pay_period) || null, payments,
    };
  }
  if (!Object.keys(bonds).length) throw new Error("Не вдалося розібрати перелік ОВДП");
  return bonds;
}

function fairUrls() {
  const owner = location.hostname.match(/^([a-z0-9-]+)\.github\.io$/i)?.[1], repo = location.pathname.split("/")[1];
  const urls = [];
  if (owner && repo) urls.push(`https://raw.githubusercontent.com/${owner}/${repo}/main/data/fair-values.json`);
  urls.push("data/fair-values.json");
  return urls;
}

async function refreshMarket(force = false) {
  const m = state.market, now = Date.now(), statuses = [];
  const jobs = [
    ["rates", 6 * HOURS, "НБУ: курси й метали", async () => { const r = parseRates(await getJSON(NBU_RATES)); m.rates = r.rates; m.ratesDate = r.date; }],
    ["bonds", 24 * HOURS, "НБУ: перелік ОВДП", async () => { m.bonds = parseBonds(await getJSON(NBU_BONDS)); }],
    ["fair", 6 * HOURS, "НБУ: справедлива вартість ОВДП", async () => {
      let lastError;
      for (const url of fairUrls()) {
        try {
          const data = await getJSON(url);
          if (data && typeof data.values === "object") { m.fair = data.values; m.fairDate = data.date; return; }
        } catch (err) { lastError = err; }
      }
      throw lastError || new Error("файл недоступний");
    }],
  ];
  for (const [key, ttl, label, job] of jobs) {
    if (!force && m[`${key}At`] && now - m[`${key}At`] < ttl) continue;
    try { await job(); m[`${key}At`] = now; statuses.push({ label, ok: true }); }
    catch (err) { statuses.push({ label, ok: false, message: String(err.message || err) }); }
  }
  state.statuses = statuses;
  await store.set("market", m);
}

const rateUAH = (ccy) => (ccy === "UAH" ? 1 : state.market.rates?.[ccy] ?? null);
function convert(amount, from, to) {
  if (amount == null) return null;
  const a = rateUAH(from), b = rateUAH(to);
  return a && b ? (amount * a) / b : null;
}

// ---------------------------------------------------------------------------------------------------- holdings

class Invalid extends Error {}
const isNum = (v) => typeof v === "number" && isFinite(v);
function text(v, max, name, required = false) {
  if (v == null || v === "") { if (required) throw new Invalid(`${name}: обов'язкове поле`); return ""; }
  if (typeof v !== "string" || v.length > max) throw new Invalid(`${name}: текст до ${max} символів`);
  return v.trim();
}
function number(v, name, { min = 0, max = 1e12, allowNull = false, positive = false } = {}) {
  if (v == null || v === "") { if (allowNull) return null; throw new Invalid(`${name}: потрібне число`); }
  if (!isNum(v) || v < min || v > max || (positive && v <= 0)) throw new Invalid(`${name}: недопустиме значення`);
  return v;
}

// The same rules as the program on the computer (models.holding_from_dict), for forms and imported files.
function normalize(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Invalid("позиція має бути об'єктом");
  const kind = raw.kind;
  if (!KINDS.includes(kind)) throw new Invalid("невідомий тип активу");
  const h = {
    id: typeof raw.id === "string" ? raw.id : uid(), kind,
    name: text(raw.name, 200, "Назва", true), symbol: text(raw.symbol, 40, "Код").toUpperCase(),
    quantity: number(raw.quantity, "Кількість", { positive: true }), purchase_price: number(raw.purchase_price, "Ціна"),
    currency: raw.currency, purchase_date: raw.purchase_date, unit: raw.unit || "pcs",
    fees: number(raw.fees ?? 0, "Комісія"), manual_price: number(raw.manual_price, "Поточна ціна", { allowNull: true, positive: true }),
    subtype: text(raw.subtype, 60, "Вид"), notes: text(raw.notes, 500, "Нотатки"),
    nominal: number(raw.nominal, "Номінал", { allowNull: true, positive: true }),
    coupon_rate: number(raw.coupon_rate, "Ставка", { allowNull: true, max: 100 }),
    coupon_freq: raw.coupon_freq == null ? null : raw.coupon_freq, maturity_date: raw.maturity_date ?? null,
    manual_dividend: number(raw.manual_dividend, "Дивіденд", { allowNull: true }),
    dividend_freq: raw.dividend_freq == null ? null : raw.dividend_freq,
    fineness: number(raw.fineness, "Проба", { allowNull: true, positive: true, max: 1000 }),
    sales: [],
  };
  if (!CURRENCIES.includes(h.currency)) throw new Invalid("Валюта: невідома");
  if (!inRange(h.purchase_date, tomorrow())) throw new Invalid("Дата покупки: від 1900 року до завтра");
  if (!["pcs", "g", "oz"].includes(h.unit)) throw new Invalid("Одиниця: невідома");
  if (h.maturity_date != null && !inRange(h.maturity_date, LATEST_MATURITY)) throw new Invalid("Дата погашення: від 1900 до 2200 року");
  if (h.coupon_freq != null && ![0, 1, 2, 4, 12].includes(h.coupon_freq)) throw new Invalid("Купонів на рік: 0, 1, 2, 4 або 12");
  if (h.dividend_freq != null && ![1, 2, 4, 12].includes(h.dividend_freq)) throw new Invalid("Виплат на рік: 1, 2, 4 або 12");
  if (kind === "cash" && !CASH_CURRENCIES.includes(h.symbol)) throw new Invalid("Валюта: оберіть зі списку");
  if (kind === "metal" && !METALS[h.symbol]) throw new Invalid("Метал: оберіть зі списку");
  if (kind === "deposit" && (!h.maturity_date || h.maturity_date <= h.purchase_date)) throw new Invalid("Депозит: дата завершення має бути пізніше відкриття");
  if (kind === "deposit" && !DEPOSIT_TYPES.includes(h.subtype)) throw new Invalid("Депозит: оберіть спосіб виплати відсотків");
  const sales = raw.sales ?? [];
  if (!Array.isArray(sales) || sales.length > LIMITS.sales) throw new Invalid("продажі: забагато записів");
  for (const s of sales) {
    if (!s || typeof s !== "object" || !inRange(s.date, tomorrow())) throw new Invalid("продаж: дата від 1900 року до завтра");
    h.sales.push({ date: s.date, quantity: number(s.quantity, "Продаж", { positive: true }), price: number(s.price, "Ціна продажу"),
      fees: number(s.fees ?? 0, "Комісія продажу"), notes: text(s.notes, 500, "Нотатки") });
  }
  if (h.sales.reduce((sum, s) => sum + s.quantity, 0) > h.quantity + 1e-9) throw new Invalid("продано більше, ніж куплено");
  return h;
}
const forExport = ({ id, sales, ...rest }) => (sales?.length ? { ...rest, sales } : rest);

// ---------------------------------------------------------------------------------------------------- sync
// The computer puts an AES-256-GCM encrypted copy of the portfolio in the owner's GitHub repository; the key and
// the file name come from the 24-character code shown on the computer (fin_analyst/sync.py does the same).

const SYNC_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const SYNC_SALT = new TextEncoder().encode("fin-analyst-sync-v1");
const synced = () => Boolean(state.settings.sync?.code);
function normalizeCode(code) {
  const t = String(code || "").replace(/[^0-9A-Za-z]/g, "").toUpperCase().replace(/O/g, "0").replace(/[IL]/g, "1");
  if (t.length !== 24 || [...t].some((c) => !SYNC_ALPHABET.includes(c))) throw new Invalid("Код має складатися з 24 символів");
  return t;
}
async function hkdf(code, info, bytes) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(normalizeCode(code)), "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: SYNC_SALT, info: new TextEncoder().encode(info) }, base, bytes * 8));
}
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
const fromB64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function pullSync({ repo, code }) {
  if (!/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(repo || "")) throw new Invalid("Репозиторій: власник/назва");
  const id = hex(await hkdf(code, "id", 16));
  const resp = await fetch(`https://api.github.com/repos/${repo}/contents/sync/${id}.json`, {
    headers: { Accept: "application/vnd.github.raw+json" }, cache: "no-store", credentials: "omit", referrerPolicy: "no-referrer" });
  if (resp.status === 404) throw new Invalid("Копії ще немає: перевірте репозиторій і код, увімкніть синхронізацію на комп'ютері");
  if (!resp.ok) throw new Error(`GitHub відповів ${resp.status}`);
  const box = await resp.json();
  const key = await crypto.subtle.importKey("raw", await hkdf(code, "key", 32), "AES-GCM", false, ["decrypt"]);
  let plain;
  try {
    plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(box.nonce), additionalData: new TextEncoder().encode(`fin-analyst-sync-v1|${id}`) },
      key, fromB64(box.data));
  } catch { throw new Invalid("Не вдалося розшифрувати копію: перевірте код"); }
  const data = JSON.parse(new TextDecoder().decode(plain));
  if (data.format !== "fin-analyst-sync" || !Array.isArray(data.backup?.holdings)) throw new Invalid("Невідомий формат копії");
  if (data.backup.holdings.length > LIMITS.holdings) throw new Invalid("Забагато позицій у копії");
  const holdings = data.backup.holdings.map((item, i) => {
    try { return normalize({ ...item, id: undefined }); } catch (err) { throw new Invalid(`Позиція №${i + 1}: ${err.message}`); }
  });
  return { holdings, profile: String(data.profile || "").slice(0, 60), exportedAt: String(data.exported_at || "").slice(0, 25) };
}

async function syncFromComputer(announce = false) {
  const s = state.settings.sync;
  if (!s?.code) return;
  try {
    const got = await pullSync(s);
    state.holdings = got.holdings;
    await save();
    Object.assign(s, { profile: got.profile, exportedAt: got.exportedAt, checkedAt: Date.now(), error: "" });
  } catch (err) { s.error = err instanceof Invalid ? err.message : `немає зв'язку (${err.message})`; }
  await store.set("settings", state.settings);
  render();
  if (announce) toast(s.error ? `Не вдалося оновити: ${s.error}` : "Портфель оновлено з комп'ютера");
}

// ---------------------------------------------------------------------------------------------------- calculations

const soldBy = (h, date) => (h.sales || []).filter((s) => s.date <= date).reduce((sum, s) => sum + s.quantity, 0);
const openQty = (h) => Math.max(0, h.quantity - soldBy(h, "9999-12-31"));
const qtyOn = (h, date) => Math.max(0, h.quantity - (h.sales || []).filter((s) => s.date < date).reduce((sum, s) => sum + s.quantity, 0));

function periods(start, end) {
  const out = [];
  for (let k = 1, prev = start; prev < end && k <= 12 * 400; k++) {  // a guard: dates are limited to 1900–2200
    const next = addMonths(start, k) < end ? addMonths(start, k) : end;
    out.push([prev, next]);
    prev = next;
  }
  return out;
}
const interest = (amount, rate, a, b) => (amount * rate * days(a, b)) / 365;

function depositFlows(h) {
  const start = h.purchase_date, end = h.maturity_date, amount = h.quantity * h.purchase_price, rate = (h.coupon_rate || 0) / 100;
  if (!end || end <= start) return [];
  const flows = [];
  if (h.subtype === DEPOSIT_TYPES[0]) for (const [a, b] of periods(start, end)) flows.push([b, "interest", interest(amount, rate, a, b)]);
  else if (h.subtype === DEPOSIT_TYPES[2]) {
    let grown = amount;
    for (const [a, b] of periods(start, end)) grown += interest(grown, rate, a, b);
    flows.push([end, "interest", grown - amount]);
  } else flows.push([end, "interest", interest(amount, rate, start, end)]);
  flows.push([end, "redemption", amount]);
  return flows;
}

function depositAccrued(h, day) {
  const start = h.purchase_date, end = h.maturity_date, amount = h.quantity * h.purchase_price, rate = (h.coupon_rate || 0) / 100;
  if (!end || !(start < day && day < end)) return 0;
  if (h.subtype === DEPOSIT_TYPES[0]) return interest(amount, rate, periods(start, end).find(([, b]) => b > day)[0], day);
  if (h.subtype === DEPOSIT_TYPES[2]) {
    let grown = amount;
    for (const [a, b] of periods(start, end)) {
      if (b > day) return grown - amount + interest(grown, rate, a, day);
      grown += interest(grown, rate, a, b);
    }
  }
  return interest(amount, rate, start, day);
}

function bondSchedule(h) {
  const b = state.market.bonds?.[h.symbol];
  if (b?.payments?.length) return b.payments;
  if (!h.maturity_date || !h.nominal) return [];
  const out = [], freq = h.coupon_freq ?? 2;
  if (freq > 0 && h.coupon_rate) {
    for (let i = 0, d = h.maturity_date; d > h.purchase_date && i < 600; i++, d = addMonths(h.maturity_date, (-12 / freq) * i)) {
      out.push([d, "coupon", (h.nominal * h.coupon_rate) / 100 / freq]);
    }
  }
  out.push([h.maturity_date, "redemption", h.nominal]);
  return out.sort((a, b) => (a[0] < b[0] ? -1 : 1));
}

// Every payment of a purchase in its currency: coupons and redemption of bonds, deposit interest and return.
function payments(h) {
  if (h.kind === "bond") {
    return bondSchedule(h).filter(([d]) => d > h.purchase_date)
      .map(([date, kind, perUnit]) => ({ h, date, kind, amount: perUnit * qtyOn(h, date), currency: h.currency }))
      .filter((p) => p.amount > 0);
  }
  if (h.kind === "deposit") return depositFlows(h).map(([date, kind, amount]) => ({ h, date, kind, amount, currency: h.currency }));
  return [];
}

function value(h, day = today()) {
  const qty = openQty(h);
  let price = h.purchase_price, source = "ціна покупки", amount;
  if (h.kind === "bond") {
    const fair = state.market.fair?.[h.symbol];
    if (fair && fair.currency === h.currency && fair.fair_value > 0) { price = fair.fair_value; source = "НБУ"; }
    else if (h.manual_price) { price = h.manual_price; source = "ручна"; }
    amount = h.maturity_date && h.maturity_date <= day ? 0 : price * qty;
  } else if (h.kind === "deposit") {
    const principal = h.quantity * h.purchase_price;
    amount = h.maturity_date && h.maturity_date <= day ? 0 : principal + depositAccrued(h, day);
    price = null; source = "договір";
  } else if (h.kind === "cash") {
    const r = convert(1, h.symbol, h.currency);
    if (r) { price = r; source = "НБУ"; }
    amount = price * qty;
  } else if (h.kind === "metal") {
    const perOz = convert(rateUAH(h.symbol), "UAH", h.currency);
    if (perOz) { price = (perOz * (h.fineness ? h.fineness / 1000 : 1)) / (h.unit === "g" ? TROY_OUNCE_G : 1); source = "НБУ"; }
    amount = price * qty;
  } else {
    if (h.manual_price) { price = h.manual_price; source = "ручна"; }
    amount = price * qty;
  }
  const share = h.quantity ? qty / h.quantity : 0;
  const cost = h.kind === "deposit" ? (amount ? h.quantity * h.purchase_price : 0) : qty * h.purchase_price + (h.fees || 0) * share;
  return { qty, price, source, value: amount, cost, pnl: amount - cost };
}

function portfolio() {
  const base = state.settings.base, day = today(), horizon = addMonths(day, 12);
  const rows = state.holdings.map((h) => ({ h, ...value(h, day) }));
  const allPayments = state.holdings.flatMap(payments).sort((a, b) => (a.date < b.date ? -1 : 1));
  const income = (p) => p.kind !== "redemption";
  const toBase = (amount, ccy) => convert(amount, ccy, base) ?? 0;
  let received = allPayments.filter((p) => p.date <= day && income(p)).reduce((s, p) => s + toBase(p.amount, p.currency), 0);
  for (const h of state.holdings) if (REINVESTED.includes(h.subtype)) received += toBase(h.quantity * h.purchase_price, h.currency);
  const byKind = {};
  for (const r of rows) byKind[r.h.kind] = (byKind[r.h.kind] || 0) + toBase(r.value, r.h.currency);
  return {
    base, day, rows, payments: allPayments, received,
    total: rows.reduce((s, r) => s + toBase(r.value, r.h.currency), 0),
    cost: rows.reduce((s, r) => s + toBase(r.cost, r.h.currency), 0),
    next12: allPayments.filter((p) => p.date > day && p.date <= horizon && income(p)).reduce((s, p) => s + toBase(p.amount, p.currency), 0),
    upcoming: allPayments.filter((p) => p.date > day),
    byKind, toBase,
  };
}

function groups(pf) {
  const map = new Map();
  for (const r of pf.rows) {
    const h = r.h;
    const key = h.kind === "deposit" ? h.id : [h.kind, h.symbol || h.name, h.currency, h.unit].join("|");
    const g = map.get(key) || { key, h, rows: [], qty: 0, value: 0, cost: 0 };
    g.rows.push(r);
    g.qty += r.qty; g.value += r.value; g.cost += r.cost;
    map.set(key, g);
  }
  return [...map.values()].map((g) => ({ ...g, pnl: g.value - g.cost, base: pf.toBase(g.value, g.h.currency) }))
    .sort((a, b) => b.base - a.base);
}

// ---------------------------------------------------------------------------------------------------- views

function ticker() {
  const m = state.market, items = [];
  if (m.ratesDate) items.push(`НБУ ${fmtDate(m.ratesDate)}`);
  for (const c of ["USD", "EUR"]) if (m.rates?.[c]) items.push(`${c} <b>${num(m.rates[c], 4)}</b>`);
  if (m.rates?.XAU) items.push(`XAU <b>${num(m.rates.XAU, 0)}</b> ₴`);
  if (m.fairDate) items.push(`ОВДП: ${fmtDate(m.fairDate)}`);
  const failed = state.statuses.filter((s) => !s.ok);
  if (failed.length) items.push(`<span class="down">немає зв'язку: ${failed.length}</span>`);
  $("#ticker").innerHTML = items.map((item) => `<span>${item}</span>`).join("");
}

function emptyState() {
  return `<div class="empty"><p>Портфель поки порожній.</p><p class="small">Натисніть «+», щоб додати ОВДП, депозит, валюту,
    метал чи акцію, або перенесіть портфель з комп'ютера: «Налаштування» → «Відновити з резервної копії».</p></div>`;
}

function paymentItem(p, base, toBase) {
  return `<li><div class="grow"><div class="title">${esc(p.h.name)}</div><div class="sub"><span class="pay-${p.kind}">${PAYMENT_LABELS[p.kind]}</span>
    · ${fmtDate(p.date)}</div></div><div class="right num">${money(p.amount, p.currency)}${p.currency !== base
      ? `<div class="sub">${money(toBase(p.amount, p.currency), base, 0)}</div>` : ""}</div></li>`;
}

function viewOverview() {
  if (!state.holdings.length) return emptyState();
  const pf = portfolio(), base = pf.base, pnl = pf.total - pf.cost;
  const kinds = KINDS.filter((k) => pf.byKind[k] > 0);
  return `
    <section class="panel hero"><div class="label">Вартість портфеля</div>
      <div class="value">${money(pf.total, base, 0)}</div>
      <div class="num ${cls(pnl)}">${signed(pnl, base, 0)} · ${pct(pf.cost ? pnl / pf.cost : null)}</div></section>
    <div class="grid2">
      <div class="panel kpi"><div class="label">Отримано виплат</div><div class="value">${money(pf.received, base, 0)}</div></div>
      <div class="panel kpi"><div class="label">Дохід за 12 міс.</div><div class="value">${money(pf.next12, base, 0)}</div></div>
    </div>
    <h2>Розподіл</h2>
    <section class="panel"><div class="bars">${kinds.map((k) => `<span class="kind-${k}" data-w="${(pf.byKind[k] / pf.total) * 100}"></span>`).join("")}</div>
      <ul class="legend">${kinds.map((k) => `<li><i class="kind-${k}"></i>${KIND_LABELS[k]}<span class="num">${money(pf.byKind[k], base, 0)}
        · ${pct(pf.byKind[k] / pf.total, false, 0)}</span></li>`).join("")}</ul></section>
    <h2>Найближчі виплати</h2>
    <section class="panel">${pf.upcoming.length ? `<ul class="list">${pf.upcoming.slice(0, 5).map((p) => paymentItem(p, base, pf.toBase)).join("")}</ul>`
      : `<p class="muted small">Майбутніх виплат немає.</p>`}</section>
    <p class="muted small">Суми до сплати податків. Зміна вартості — за поточними курсами НБУ.</p>`;
}

function viewAssets() {
  if (!state.holdings.length) return emptyState();
  const pf = portfolio();
  const items = groups(pf).map((g) => `
    <li class="tap" data-group="${esc(g.key)}"><i class="dot kind-${g.h.kind}"></i>
      <div class="grow"><div class="title">${esc(g.h.name)}</div>
        <div class="sub">${KIND_ONE[g.h.kind]} · ${fmtQty(g.h, g.qty)}${g.rows.length > 1 ? ` · покупок: ${g.rows.length}` : ""}</div></div>
      <div class="right"><div class="num">${money(g.value, g.h.currency, 0)}</div>
        <div class="sub num ${cls(g.pnl)}">${pct(g.cost ? g.pnl / g.cost : null)}</div></div></li>`).join("");
  return `<h1>Мої активи</h1><section class="panel"><ul class="list">${items}</ul></section>
    <p class="muted small">Покупки одного активу зведено в один рядок. Торкніться, щоб побачити покупки, змінити чи видалити.</p>`;
}

function viewCalendar() {
  const pf = portfolio(), base = pf.base, byMonth = new Map();
  for (const p of pf.upcoming.filter((p) => p.date <= addMonths(pf.day, 12))) {
    const key = p.date.slice(0, 7);
    byMonth.set(key, [...(byMonth.get(key) || []), p]);
  }
  if (!byMonth.size) return `<h1>Виплати</h1><div class="empty">Найближчі 12 місяців виплат не очікується.</div>`;
  return `<h1>Виплати за 12 місяців</h1>${[...byMonth].map(([month, list]) => `
    <h2>${monthLabel(month + "-01")} · ${money(list.reduce((s, p) => s + pf.toBase(p.amount, p.currency), 0), base, 0)}</h2>
    <section class="panel"><ul class="list">${list.map((p) => paymentItem(p, base, pf.toBase)).join("")}</ul></section>`).join("")}
    <p class="muted small">Купони й погашення ОВДП — за графіком НБУ, відсотки депозитів — за договором, до податків.</p>`;
}

function viewSettings() {
  const m = state.market;
  const status = state.statuses.length ? state.statuses.map((s) => `<li><div class="grow">${esc(s.label)}</div>
    <div class="right ${s.ok ? "up" : "down"}">${s.ok ? "оновлено" : esc(s.message || "помилка")}</div></li>`).join("")
    : `<li><div class="grow muted">Дані з кешу</div></li>`;
  return `<h1>Налаштування</h1>
    <h2>Валюта підсумків</h2>
    <div class="seg" id="base">${BASES.map((b) => `<button data-base="${b}" class="${b === state.settings.base ? "on" : ""}">${b}</button>`).join("")}</div>
    <h2>Ринкові дані</h2>
    <section class="panel"><ul class="list">${status}</ul>
      <p class="muted small">Курси на ${fmtDate(m.ratesDate)}, справедлива вартість ОВДП на ${fmtDate(m.fairDate)}.
      Ціни акцій і токенів — ручні: вкажіть поточну ціну в картці активу.</p>
      <button class="btn block" id="refresh-now">Оновити зараз</button></section>
    <h2>Синхронізація з комп'ютером</h2>
    <section class="panel">${synced() ? `
      <p class="small">Портфель «${esc(state.settings.sync.profile || "з комп'ютера")}» станом на
        ${esc(state.settings.sync.exportedAt ? new Date(state.settings.sync.exportedAt).toLocaleString("uk-UA") : "—")}.
        Змінюйте його на комп'ютері: тут він оновлюється сам, щойно ви відкриваєте програму.</p>
      ${state.settings.sync.error ? `<p class="error">${esc(state.settings.sync.error)}</p>` : ""}
      <div class="row"><button class="btn" id="sync-now">Оновити</button><button class="btn danger" id="unpair">Від'єднати</button></div>` : `
      <p class="small">Щоб портфель з комп'ютера з'являвся тут сам: на комп'ютері «Налаштування» → «Синхронізація з телефоном» →
        увімкніть і відкрийте «Код для телефона».</p>
      <label class="field"><span>Репозиторій копії</span><input id="sync-repo" value="${esc(defaultSyncRepo())}" autocomplete="off" autocapitalize="off"></label>
      <label class="field"><span>Код з комп'ютера</span><input id="sync-code" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"></label>
      <div class="error" id="sync-error"></div>
      <button class="btn primary block" id="pair">Під'єднати</button>`}</section>
    <h2>Резервна копія</h2>
    <section class="panel"><p class="small">Той самий формат, що й у програми на комп'ютері: так портфель переноситься
      між телефоном і комп'ютером. Зберігайте копію в «Файлах» чи iCloud.</p>
      <div class="row"><button class="btn" id="export">Зберегти копію</button><button class="btn" id="import">Відновити</button></div>
      <input type="file" id="import-file" accept="application/json,.json" class="hidden"></section>
    <h2>Приватність</h2>
    <section class="panel small">Портфель зберігається лише в цій програмі на телефоні. У мережу йдуть тільки запити курсів,
      переліку й справедливої вартості ОВДП — без ваших сум. Якщо видалити програму з екрана телефона, видаляться й
      дані: робіть резервну копію.
      <p><button class="btn danger block" id="wipe">Видалити всі дані</button></p></section>
    <p class="muted small">Фінансовий аналітик для iPhone, версія ${VERSION}</p>`;
}

// ---------------------------------------------------------------------------------------------------- sheets

const sheet = () => $("#sheet");
function openSheet(title, body, onReady) {
  const el = sheet();
  el.innerHTML = `<div class="sheet-head"><button data-close>Закрити</button><h1>${esc(title)}</h1></div><div class="sheet-body">${body}</div>`;
  el.querySelector("[data-close]").addEventListener("click", () => el.close());
  if (!el.open) el.showModal();
  onReady?.(el);
}

function showGroup(key) {
  const pf = portfolio(), g = groups(pf).find((x) => x.key === key);
  if (!g) return;
  const h = g.h, rows = [...g.rows].sort((a, b) => (a.h.purchase_date < b.h.purchase_date ? -1 : 1));
  const pays = pf.payments.filter((p) => g.rows.some((r) => r.h === p.h) && p.date > pf.day).slice(0, 6);
  openSheet(h.name, `
    <section class="panel hero"><div class="label">${KIND_ONE[h.kind]}${h.symbol ? ` · ${esc(h.symbol)}` : ""}</div>
      <div class="value">${money(g.value, h.currency)}</div>
      <div class="num ${cls(g.pnl)}">${signed(g.pnl, h.currency)} · ${pct(g.cost ? g.pnl / g.cost : null)}</div>
      <div class="sub muted small">${fmtQty(h, g.qty)}${rows[0].price != null ? ` · ціна ${money(rows[0].price, h.currency, h.kind === "cash" ? 4 : 2)} (${rows[0].source})` : ""}</div></section>
    <h2>Покупки</h2>
    <section class="panel"><ul class="list">${rows.map((r) => `<li class="tap" data-edit="${esc(r.h.id)}">
      <div class="grow"><div class="title">${fmtDate(r.h.purchase_date)}${REINVESTED.includes(r.h.subtype) ? " · дивіденд" : ""}</div>
      <div class="sub">${fmtQty(r.h)} · ${money(r.h.purchase_price, r.h.currency, r.h.purchase_price < 10 ? 4 : 2)}</div></div>
      <div class="right muted">›</div></li>`).join("")}</ul></section>
    ${pays.length ? `<h2>Найближчі виплати</h2><section class="panel"><ul class="list">${pays.map((p) => paymentItem(p, pf.base, pf.toBase)).join("")}</ul></section>` : ""}
    ${synced() ? `<p class="muted small">Портфель синхронізується з комп'ютера: змінюйте його там.</p>`
      : h.kind === "deposit" ? "" : `<button class="btn primary block" id="buy-more">Докупити</button>`}`, (el) => {
    if (synced()) return;
    el.querySelectorAll("[data-edit]").forEach((li) => li.addEventListener("click", () => openForm(state.holdings.find((x) => x.id === li.dataset.edit))));
    el.querySelector("#buy-more")?.addEventListener("click", () => openForm(null, h));
  });
}

function bondLabel(isin, b) {
  return `${isin} · ${num(b.rate ?? 0, 2)}% · ${b.currency} · до ${fmtDate(b.maturity)}`;
}

function formFields(kind, h) {
  const v = (name, fallback = "") => esc(h?.[name] ?? fallback);
  const date = (name, label, value) => `<label class="field"><span>${label}</span><input type="date" name="${name}" value="${esc(value)}" required></label>`;
  const decimal = (name, label, value, extra = "") => `<label class="field"><span>${label}</span><input name="${name}" inputmode="decimal" value="${esc(value)}" ${extra}></label>`;
  const select = (name, label, options, value, labels = {}) => `<label class="field"><span>${label}</span><select name="${name}">${options.map((o) =>
    `<option value="${esc(o)}" ${o === value ? "selected" : ""}>${esc(labels[o] || o)}</option>`).join("")}</select></label>`;
  const common = `${date("purchase_date", kind === "deposit" ? "Дата відкриття" : "Дата покупки", h?.purchase_date || today())}
    <label class="field"><span>Нотатки</span><input name="notes" value="${v("notes")}" maxlength="500"></label>`;
  if (kind === "bond") return `
    <label class="field"><span>ОВДП з переліку НБУ</span><input id="bond-search" placeholder="ISIN, ставка або дата погашення" autocomplete="off"></label>
    <div class="picker" id="bond-list"></div>
    <input type="hidden" name="symbol" value="${v("symbol")}">
    <label class="field"><span>Назва</span><input name="name" value="${v("name")}" required maxlength="200"></label>
    <div class="row">${decimal("quantity", "Кількість, шт", h?.quantity ?? "")}${decimal("purchase_price", "Ціна за 1 шт", h?.purchase_price ?? "")}</div>
    <div class="row">${select("currency", "Валюта", ["UAH", "USD", "EUR"], h?.currency || "UAH")}${decimal("fees", "Комісія", h?.fees ?? 0)}</div>
    <div class="row">${decimal("nominal", "Номінал", h?.nominal ?? 1000)}${decimal("coupon_rate", "Купон, % річних", h?.coupon_rate ?? "")}</div>
    <div class="row">${select("coupon_freq", "Купонів на рік", ["2", "1", "4", "12", "0"], String(h?.coupon_freq ?? 2))}
      ${date("maturity_date", "Дата погашення", h?.maturity_date || "")}</div>
    <p class="hint">Ціна — повна, яку ви заплатили за 1 облігацію (з накопиченим купоном). Купони й погашення — за графіком НБУ.</p>${common}`;
  if (kind === "deposit") return `
    <label class="field"><span>Банк і назва</span><input name="name" value="${v("name")}" required maxlength="200" placeholder="напр. ПриватБанк, депозит 12 міс."></label>
    <div class="row">${decimal("quantity", "Сума вкладу", h?.quantity ?? "")}${select("currency", "Валюта", ["UAH", "USD", "EUR"], h?.currency || "UAH")}</div>
    ${decimal("coupon_rate", "Ставка, % річних", h?.coupon_rate ?? "")}
    ${select("subtype", "Відсотки", DEPOSIT_TYPES, h?.subtype || DEPOSIT_TYPES[0])}
    ${date("maturity_date", "Дата завершення", h?.maturity_date || addMonths(today(), 12))}${common}`;
  if (kind === "cash") return `
    <div class="row">${select("symbol", "Валюта", CASH_CURRENCIES, h?.symbol || "USD")}${select("subtype", "Де", ["Готівка", "Валютний рахунок", "Інше"], h?.subtype || "Готівка")}</div>
    <div class="row">${decimal("quantity", "Скільки валюти", h?.quantity ?? "")}${decimal("purchase_price", "Курс купівлі, ₴", h?.purchase_price ?? "")}</div>${common}`;
  if (kind === "metal") return `
    <div class="row">${select("symbol", "Метал", Object.keys(METALS), h?.symbol || "XAU", METALS)}${select("subtype", "Форма", ["Злиток", "Монета", "Металевий рахунок", "Інше"], h?.subtype || "Злиток")}</div>
    <label class="field"><span>Назва</span><input name="name" value="${v("name")}" maxlength="200" placeholder="напр. Злиток 10 г"></label>
    <div class="row">${decimal("quantity", "Вага", h?.quantity ?? "")}${select("unit", "Одиниця", ["g", "oz"], h?.unit || "g", { g: "грами", oz: "тройські унції" })}</div>
    <div class="row">${decimal("fineness", "Проба", h?.fineness ?? 999.9)}${decimal("purchase_price", "Ціна за 1 г / унцію, ₴", h?.purchase_price ?? "")}</div>
    <p class="hint">Проба 999,9 — злитки, 925 — більшість срібних монет.</p>${common}`;
  return `
    <label class="field"><span>Назва</span><input name="name" value="${v("name")}" required maxlength="200" placeholder="напр. NVIDIA · токен NVDAx"></label>
    <div class="row"><label class="field"><span>Тикер</span><input name="symbol" value="${v("symbol")}" maxlength="40" autocapitalize="characters" placeholder="NVDA"></label>
      ${select("subtype", "Вид", STOCK_TYPES, h?.subtype || "Акція")}</div>
    <div class="row">${decimal("quantity", "Кількість", h?.quantity ?? "")}${decimal("purchase_price", "Ціна покупки", h?.purchase_price ?? "")}</div>
    <div class="row">${select("currency", "Валюта", CURRENCIES, h?.currency || "USD")}${decimal("manual_price", "Поточна ціна", h?.manual_price ?? "")}</div>
    <p class="hint">Поточну ціну телефон сам не отримує: вкажіть її з Telegram Wallet чи брокера. Дивіденд токенами — вид «Дивіденд токенами»,
      кількість — скільки прийшло, ціна — ціна токена того дня.</p>${decimal("fees", "Комісія", h?.fees ?? 0)}${common}`;
}

function openForm(h = null, prefill = null) {
  const editing = Boolean(h), source = h || prefill;
  let kind = source?.kind || "bond";
  const draw = () => {
    openSheet(editing ? "Змінити покупку" : prefill ? "Докупити" : "Новий актив", `
      ${editing || prefill ? "" : `<div class="seg" id="kinds">${KINDS.map((k) => `<button type="button" data-kind="${k}" class="${k === kind ? "on" : ""}">${KIND_ONE[k]}</button>`).join("")}</div><br>`}
      <form id="holding-form" novalidate>${formFields(kind, prefill && !editing ? { ...prefill, quantity: "", purchase_price: "", purchase_date: today(), fees: 0, notes: "", sales: [] } : h)}
        <div class="error" id="form-error"></div>
        <button class="btn primary block" type="submit">${editing ? "Зберегти" : "Додати"}</button>
        ${editing ? `<p><button class="btn danger block" type="button" id="delete">Видалити покупку</button></p>` : ""}</form>`, (el) => {
      el.querySelectorAll("[data-kind]").forEach((b) => b.addEventListener("click", () => { kind = b.dataset.kind; draw(); }));
      if (kind === "bond") wireBondPicker(el);
      el.querySelector("#holding-form").addEventListener("submit", (e) => { e.preventDefault(); submitForm(el, kind, h); });
      el.querySelector("#delete")?.addEventListener("click", async () => {
        if (!confirm("Видалити цю покупку?")) return;
        state.holdings = state.holdings.filter((x) => x.id !== h.id);
        await save();
        el.close();
        render();
        toast("Покупку видалено");
      });
    });
  };
  draw();
}

function wireBondPicker(el) {
  const list = el.querySelector("#bond-list"), search = el.querySelector("#bond-search"), form = el.querySelector("#holding-form");
  const day = today(), bonds = Object.entries(state.market.bonds || {}).filter(([, b]) => b.maturity >= day)
    .sort((a, b) => (a[1].currency !== b[1].currency ? (a[1].currency === "UAH" ? -1 : 1) : a[1].maturity < b[1].maturity ? -1 : 1));
  const draw = () => {
    const q = search.value.trim().toLowerCase().replace(",", ".");
    const found = bonds.filter(([isin, b]) => !q || `${isin} ${b.rate} ${b.currency} ${fmtDate(b.maturity)}`.toLowerCase().includes(q)).slice(0, 40);
    list.innerHTML = found.length ? found.map(([isin, b]) => `<button type="button" data-isin="${esc(isin)}" class="${form.symbol.value === isin ? "on" : ""}">${esc(bondLabel(isin, b))}</button>`).join("")
      : `<p class="muted small">${bonds.length ? "Нічого не знайдено" : "Перелік НБУ ще не завантажено: заповніть параметри вручну"}</p>`;
  };
  list.addEventListener("click", (e) => {
    const isin = e.target.closest("[data-isin]")?.dataset.isin, b = state.market.bonds[isin];
    if (!b) return;
    form.symbol.value = isin;
    form.name.value = `ОВДП ${num(b.rate ?? 0, 2)}% ${b.currency} до ${fmtDate(b.maturity)}`;
    form.currency.value = b.currency; form.nominal.value = String(b.nominal).replace(".", ",");
    form.coupon_rate.value = String(b.rate ?? 0).replace(".", ","); form.maturity_date.value = b.maturity;
    form.coupon_freq.value = String(b.period ? Math.max(1, Math.round(365 / b.period)) : 2);
    draw();
  });
  search.addEventListener("input", draw);
  draw();
}

const parseDecimal = (s) => {
  const t = String(s ?? "").trim().replace(/\s| /g, "").replace(",", ".");
  return t === "" ? null : Number(t);
};

async function submitForm(el, kind, existing) {
  const f = el.querySelector("#holding-form"), get = (n) => f.elements[n]?.value;
  const raw = {
    ...(existing || {}), kind, name: get("name"), symbol: get("symbol") || "", quantity: parseDecimal(get("quantity")),
    purchase_price: kind === "deposit" ? 1 : parseDecimal(get("purchase_price")), currency: get("currency") || "UAH",
    purchase_date: get("purchase_date"), fees: parseDecimal(get("fees")) ?? 0, notes: get("notes") || "",
    subtype: get("subtype") || (kind === "bond" ? "ОВДП" : ""), unit: kind === "metal" ? get("unit") : "pcs",
  };
  if (kind === "bond") Object.assign(raw, { nominal: parseDecimal(get("nominal")), coupon_rate: parseDecimal(get("coupon_rate")),
    coupon_freq: Number(get("coupon_freq")), maturity_date: get("maturity_date") || null });
  if (kind === "deposit") Object.assign(raw, { coupon_rate: parseDecimal(get("coupon_rate")), maturity_date: get("maturity_date"), symbol: "" });
  if (kind === "cash") Object.assign(raw, { name: `${{ USD: "Долар США", EUR: "Євро" }[raw.symbol] || raw.symbol}: ${raw.subtype.toLowerCase()}` });
  if (kind === "metal") Object.assign(raw, { fineness: parseDecimal(get("fineness")), currency: "UAH",
    name: get("name") || `${METALS[raw.symbol]}: ${raw.subtype.toLowerCase()}` });
  if (kind === "stock") Object.assign(raw, { manual_price: parseDecimal(get("manual_price")) });
  try {
    const h = normalize(raw);
    if (existing) state.holdings = state.holdings.map((x) => (x.id === existing.id ? h : x));
    else {
      if (state.holdings.length >= LIMITS.holdings) throw new Invalid(`Не більше ${LIMITS.holdings} позицій`);
      state.holdings.push(h);
    }
    await save();
    el.close();
    render();
    toast(existing ? "Збережено" : "Додано");
  } catch (err) {
    el.querySelector("#form-error").textContent = err instanceof Invalid ? err.message : `Помилка: ${err.message}`;
  }
}

// ---------------------------------------------------------------------------------------------------- backup

async function exportBackup() {
  const json = JSON.stringify({ format: "fin-analyst-backup", version: 2, exported_at: new Date().toISOString().slice(0, 19) + "+00:00",
    holdings: state.holdings.map(forExport) }, null, 2);
  const name = `fin-analyst-backup-${today()}.json`, file = new File([json], name, { type: "application/json" });
  if (navigator.canShare?.({ files: [file] })) {
    try { await navigator.share({ files: [file], title: name }); return; } catch (err) { if (err.name === "AbortError") return; }
  }
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(file), download: name });
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

async function importBackup(file) {
  if (file.size > LIMITS.file) throw new Invalid("Файл завеликий для резервної копії");
  let data;
  try { data = JSON.parse(await file.text()); } catch { throw new Invalid("Це не файл резервної копії (JSON пошкоджений)"); }
  const items = Array.isArray(data) ? data : data?.holdings;
  if (!Array.isArray(items) || (data.format && data.format !== "fin-analyst-backup")) throw new Invalid("Це не резервна копія «Фінансового аналітика»");
  if (items.length > LIMITS.holdings) throw new Invalid(`У файлі понад ${LIMITS.holdings} позицій`);
  const holdings = items.map((item, i) => {
    try { return normalize({ ...item, id: undefined }); } catch (err) { throw new Invalid(`Позиція №${i + 1}: ${err.message}`); }
  });
  const replace = state.holdings.length && confirm(`У файлі ${holdings.length} позицій. «OK» — замінити наявні (${state.holdings.length}), «Скасувати» — додати до них.`);
  state.holdings = replace ? holdings : [...state.holdings, ...holdings].slice(0, LIMITS.holdings);
  await save();
  render();
  toast(`Відновлено позицій: ${holdings.length}`);
}

// ---------------------------------------------------------------------------------------------------- app

const VIEWS = { overview: viewOverview, assets: viewAssets, calendar: viewCalendar, settings: viewSettings };

function render() {
  const tab = VIEWS[location.hash.slice(1)] ? location.hash.slice(1) : "overview";
  ticker();
  $("#view").innerHTML = VIEWS[tab]();
  document.querySelectorAll("nav.tabs a").forEach((a) => a.classList.toggle("on", a.dataset.tab === tab));
  $("#add").classList.toggle("hidden", tab === "settings" || synced());  // synced: the portfolio is changed on the computer
  document.querySelectorAll("[data-w]").forEach((el) => { el.style.width = `${Math.max(0, Number(el.dataset.w))}%`; });
  document.querySelectorAll("[data-group]").forEach((li) => li.addEventListener("click", () => showGroup(li.dataset.group)));
  if (tab === "settings") wireSettings();
}

function defaultSyncRepo() {
  const owner = location.hostname.match(/^([a-z0-9-]+)\.github\.io$/i)?.[1];
  return owner ? `${owner}/fin-analyst-sync` : "";
}

function wireSettings() {
  $("#sync-now")?.addEventListener("click", () => syncFromComputer(true));
  $("#unpair")?.addEventListener("click", async () => {
    if (!confirm("Від'єднати від комп'ютера? Портфель лишиться на телефоні, але більше не оновлюватиметься сам.")) return;
    delete state.settings.sync;
    await store.set("settings", state.settings);
    render();
  });
  $("#pair")?.addEventListener("click", async () => {
    const repo = $("#sync-repo").value.trim(), code = $("#sync-code").value;
    try {
      normalizeCode(code);
      if (state.holdings.length && !confirm("Портфель на цьому телефоні буде замінено портфелем з комп'ютера. Продовжити?")) return;
      const got = await pullSync({ repo, code });
      state.holdings = got.holdings;
      await save();
      state.settings.sync = { repo, code: normalizeCode(code), profile: got.profile, exportedAt: got.exportedAt, checkedAt: Date.now(), error: "" };
      await store.set("settings", state.settings);
      render();
      toast(`Під'єднано: позицій ${got.holdings.length}`);
    } catch (err) {
      $("#sync-error").textContent = err instanceof Invalid ? err.message : `Немає зв'язку: ${err.message}`;
    }
  });
  document.querySelectorAll("[data-base]").forEach((b) => b.addEventListener("click", async () => {
    state.settings.base = b.dataset.base;
    await store.set("settings", state.settings);
    render();
  }));
  $("#refresh-now").addEventListener("click", () => refresh(true));
  $("#export").addEventListener("click", exportBackup);
  $("#import").addEventListener("click", () => $("#import-file").click());
  $("#import-file").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try { await importBackup(file); } catch (err) { alert(err instanceof Invalid ? err.message : `Помилка: ${err.message}`); }
  });
  $("#wipe").addEventListener("click", async () => {
    if (!confirm("Видалити всі позиції з цього телефона? Відновити можна лише з резервної копії.")) return;
    state.holdings = [];
    await save();
    render();
  });
}

async function refresh(force = false) {
  const button = $("#refresh");
  button.disabled = true;
  await refreshMarket(force);
  button.disabled = false;
  render();
  if (force) toast(state.statuses.every((s) => s.ok) ? "Курси оновлено" : "Частину даних не оновлено: немає зв'язку?");
}

async function start() {
  await store.open();
  state.holdings = (await store.get("holdings", [])).filter((h) => { try { normalize(h); return true; } catch { return false; } });
  state.settings = { base: "UAH", ...(await store.get("settings", {})) };
  state.market = { rates: {}, bonds: {}, fair: {}, ...(await store.get("market", {})) };
  window.addEventListener("hashchange", render);
  $("#add").addEventListener("click", () => openForm());
  $("#refresh").addEventListener("click", () => refresh(true));
  render();
  navigator.storage?.persist?.();
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
    navigator.serviceWorker.register("sw.js").catch(() => {});  // works offline once opened
  }
  refresh(false);
  syncFromComputer(false);
}

window.FA = { normalize, payments, value, portfolio, depositFlows, addMonths, state, normalizeCode }; // for tests
start();
