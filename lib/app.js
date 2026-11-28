// Ar de Coimbra — API (partilhada pelo servidor local e pela função da Vercel)
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

// ---------- configuração ----------
loadEnv(path.join(__dirname, '..', '.env'));
const ON_VERCEL = !!process.env.VERCEL;
const C = {
  port: +(process.env.PORT || 3000),
  dataDir: process.env.DATA_DIR || path.join(__dirname, '..', 'data'),
  tursoUrl: process.env.TURSO_DATABASE_URL || '',
  tursoToken: process.env.TURSO_AUTH_TOKEN || '',
  cronSecret: process.env.CRON_SECRET || '',
  adminPassword: process.env.ADMIN_PASSWORD || '',
  secret: process.env.APP_SECRET || 'mude-isto',
  mock: process.env.MOCK_DATA === '1',
  contact: process.env.CONTACT_EMAIL || '',
  priceEur: process.env.PREMIUM_PRICE || '4',
  stripeLink: process.env.STRIPE_PAYMENT_LINK || '',
  stripeWebhookSecret: process.env.STRIPE_WEBHOOK_SECRET || '',
  donationName: process.env.DONATION_NAME || 'Associação (definir no .env)',
  donationText: process.env.DONATION_TEXT || '',
  donationUrl: process.env.DONATION_URL || '',
  donationMbway: process.env.DONATION_MBWAY || '',
  donationIban: process.env.DONATION_IBAN || '',
  waToken: process.env.WHATSAPP_TOKEN || '',
  waPhoneId: process.env.WHATSAPP_PHONE_NUMBER_ID || '',
  waTemplate: process.env.WHATSAPP_TEMPLATE || 'alerta_ar',
  waLang: process.env.WHATSAPP_TEMPLATE_LANG || 'pt_PT',
};
function loadEnv(f) {
  if (!fs.existsSync(f)) return;
  for (const line of fs.readFileSync(f, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

// ---------- zonas de Coimbra ----------
const ZONES = [
  ['baixa', 'Baixa', 40.2100, -8.4290],
  ['alta', 'Alta / Universidade', 40.2075, -8.4245],
  ['santa-clara', 'Santa Clara', 40.2005, -8.4350],
  ['celas', 'Celas', 40.2170, -8.4130],
  ['solum', 'Solum', 40.2020, -8.4110],
  ['olivais', 'Santo António dos Olivais', 40.2135, -8.3995],
  ['eiras', 'Eiras', 40.2370, -8.4180],
  ['s-martinho', 'São Martinho do Bispo', 40.2060, -8.4570],
  ['polo2', 'Pólo II', 40.1860, -8.4160],
  ['ceira', 'Ceira', 40.1790, -8.3930],
  ['taveiro', 'Taveiro', 40.1880, -8.4950],
  ['brasfemes', 'Brasfemes', 40.2650, -8.4000],
  ['souselas', 'Souselas', 40.2800, -8.4300],
].map(([id, name, lat, lng]) => ({ id, name, lat, lng }));

const POLLEN = ['grass_pollen', 'olive_pollen', 'birch_pollen', 'alder_pollen', 'mugwort_pollen', 'ragweed_pollen'];
const CURRENT = ['european_aqi', 'pm2_5', 'pm10', 'nitrogen_dioxide', 'ozone', ...POLLEN];
// limiares (grãos/m³) — escala usada pela maioria dos serviços europeus
const PLIM = { grass_pollen: [10, 50, 150], olive_pollen: [15, 90, 400], birch_pollen: [15, 90, 400], alder_pollen: [15, 90, 400], mugwort_pollen: [10, 50, 200], ragweed_pollen: [10, 50, 200] };
const PNAME = { grass_pollen: 'Gramíneas', olive_pollen: 'Oliveira', birch_pollen: 'Bétula', alder_pollen: 'Amieiro', mugwort_pollen: 'Artemísia', ragweed_pollen: 'Ambrósia' };
const pLevel = (k, v) => v == null ? 0 : v < 1 ? 0 : v < PLIM[k][0] ? 1 : v < PLIM[k][1] ? 2 : v < PLIM[k][2] ? 3 : 4;
const AQI_TXT = ['Bom', 'Razoável', 'Moderado', 'Fraco', 'Muito fraco', 'Extremamente fraco'];
const aqiIdx = (v) => v == null ? 0 : Math.min(5, Math.floor(v / 20));

// ---------- base de dados ----------
// Turso (SQLite alojado, via HTTP) quando TURSO_DATABASE_URL está definido; senão SQLite local (node:sqlite).
const SCHEMA = `
CREATE TABLE IF NOT EXISTS visits(id INTEGER PRIMARY KEY, ts INTEGER, day TEXT, visitor TEXT, mobile INTEGER, installed INTEGER, ref TEXT);
CREATE INDEX IF NOT EXISTS visits_day ON visits(day);
CREATE TABLE IF NOT EXISTS feedback(id INTEGER PRIMARY KEY, ts INTEGER, useful INTEGER, comment TEXT, zone TEXT, visitor TEXT);
CREATE TABLE IF NOT EXISTS subscribers(id INTEGER PRIMARY KEY, ts INTEGER, name TEXT, phone TEXT UNIQUE, prefs TEXT, status TEXT, ref TEXT, consent_ts INTEGER, paid_ts INTEGER, stripe_sub TEXT);
CREATE TABLE IF NOT EXISTS reports(id INTEGER PRIMARY KEY, ts INTEGER, lat REAL, lng REAL, kind TEXT, visitor TEXT);
CREATE INDEX IF NOT EXISTS reports_ts ON reports(ts);
CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, ts INTEGER, kind TEXT, visitor TEXT);
CREATE TABLE IF NOT EXISTS outbox(id INTEGER PRIMARY KEY, ts INTEGER, phone TEXT, kind TEXT, text TEXT, status TEXT, error TEXT);
CREATE TABLE IF NOT EXISTS settings(k TEXT PRIMARY KEY, v TEXT)`;

function sqliteDb(file, kind) {
  const { DatabaseSync } = require('node:sqlite');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const d = new DatabaseSync(file);
  const cache = new Map();
  const st = (sql) => { let s = cache.get(sql); if (!s) cache.set(sql, (s = d.prepare(sql))); return s; };
  return {
    kind,
    exec: async (sql) => { d.exec(sql); },
    all: async (sql, ...a) => st(sql).all(...a),
    get: async (sql, ...a) => st(sql).get(...a),
    run: async (sql, ...a) => ({ lastInsertRowid: Number(st(sql).run(...a).lastInsertRowid) }),
  };
}

function tursoDb(url, token) {
  const base = url.replace(/^libsql:\/\//, 'https://').replace(/\/+$/, '');
  const arg = (v) => {
    if (v == null || (typeof v === 'number' && !Number.isFinite(v))) return { type: 'null' };
    if (typeof v === 'number') return Number.isInteger(v) ? { type: 'integer', value: String(v) } : { type: 'float', value: v };
    if (typeof v === 'bigint') return { type: 'integer', value: String(v) };
    if (typeof v === 'boolean') return { type: 'integer', value: v ? '1' : '0' };
    return { type: 'text', value: String(v) };
  };
  const val = (c) => c.type === 'null' ? null : c.type === 'integer' || c.type === 'float' ? Number(c.value) : c.type === 'blob' ? Buffer.from(c.base64, 'base64') : c.value;
  async function pipeline(stmts) {
    const body = { requests: [...stmts.map(([sql, args]) => ({ type: 'execute', stmt: { sql, args: args.map(arg) } })), { type: 'close' }] };
    const r = await fetch(base + '/v2/pipeline', {
      method: 'POST',
      headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });
    if (!r.ok) throw new Error(`Turso ${r.status}: ${(await r.text()).slice(0, 200)}`);
    const j = await r.json();
    return stmts.map((_, i) => {
      const x = j.results?.[i];
      if (x?.type !== 'ok') throw new Error('Turso: ' + (x?.error?.message || 'resposta inválida'));
      return x.response.result;
    });
  }
  const rows = (res) => res.rows.map((row) => Object.fromEntries(res.cols.map((c, i) => [c.name, val(row[i])])));
  return {
    kind: 'turso',
    exec: async (sql) => { await pipeline(sql.split(';').map((s) => s.trim()).filter(Boolean).map((s) => [s, []])); },
    all: async (sql, ...a) => rows((await pipeline([[sql, a]]))[0]),
    get: async (sql, ...a) => rows((await pipeline([[sql, a]]))[0])[0],
    run: async (sql, ...a) => ({ lastInsertRowid: Number((await pipeline([[sql, a]]))[0].last_insert_rowid) }),
  };
}

// Na Vercel o disco só é gravável em /tmp e apaga-se: serve apenas para a app não falhar enquanto o Turso não está ligado.
const db = C.tursoUrl ? tursoDb(C.tursoUrl, C.tursoToken)
  : ON_VERCEL ? sqliteDb('/tmp/ar-de-coimbra/app.db', 'temporária')
  : sqliteDb(path.join(C.dataDir, 'app.db'), 'local');
let readyP = null;
const ready = () => (readyP ||= db.exec(SCHEMA).catch((e) => { readyP = null; throw e; }));
const getSetting = async (k) => (await db.get('SELECT v FROM settings WHERE k=?', k))?.v;
const setSetting = (k, v) => db.run('INSERT INTO settings(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, String(v));

// ---------- dados do ar (Open-Meteo / CAMS) ----------
let cache = { at: 0, data: null };
async function getAir() {
  if (cache.data && Date.now() - cache.at < 30 * 60e3) return cache.data;
  let raw;
  if (C.mock) raw = mockAir();
  else {
    const u = new URL('https://air-quality-api.open-meteo.com/v1/air-quality');
    u.searchParams.set('latitude', ZONES.map((z) => z.lat).join(','));
    u.searchParams.set('longitude', ZONES.map((z) => z.lng).join(','));
    u.searchParams.set('current', CURRENT.join(','));
    u.searchParams.set('hourly', ['european_aqi', ...POLLEN].join(','));
    u.searchParams.set('forecast_days', '4');
    u.searchParams.set('timezone', 'Europe/Lisbon');
    const r = await fetch(u, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error('Open-Meteo ' + r.status);
    raw = await r.json();
    if (!Array.isArray(raw)) raw = [raw];
  }
  const zones = ZONES.map((z, i) => {
    const d = raw[i] || {};
    const cur = d.current || {};
    const days = {};
    const h = d.hourly || {};
    (h.time || []).forEach((t, j) => {
      const day = t.slice(0, 10);
      const o = (days[day] ||= { day, aqi: 0 });
      o.aqi = Math.max(o.aqi, h.european_aqi?.[j] ?? 0);
      for (const k of POLLEN) o[k] = Math.max(o[k] ?? 0, h[k]?.[j] ?? 0);
    });
    return { ...z, current: Object.fromEntries(CURRENT.map((k) => [k, cur[k] ?? null])), time: cur.time || null, days: Object.values(days) };
  });
  const data = { updated: new Date().toISOString(), source: C.mock ? 'Dados simulados (MOCK_DATA=1)' : 'Open-Meteo · CAMS (Copernicus)', zones };
  cache = { at: Date.now(), data };
  return data;
}
function mockAir() {
  const seed = Math.floor(Date.now() / 36e5);
  const rnd = (n) => { const x = Math.sin(seed * 9301 + n * 49297) * 233280; return x - Math.floor(x); };
  return ZONES.map((z, i) => {
    const traffic = ['baixa', 'alta', 'solum', 'celas'].includes(z.id) ? 1.5 : 1;
    const cur = { time: new Date().toISOString().slice(0, 16), european_aqi: Math.round((18 + rnd(i) * 30) * traffic), pm2_5: +(5 + rnd(i + 1) * 12 * traffic).toFixed(1), pm10: +(9 + rnd(i + 2) * 20 * traffic).toFixed(1), nitrogen_dioxide: +(6 + rnd(i + 3) * 25 * traffic).toFixed(1), ozone: +(40 + rnd(i + 4) * 40).toFixed(0) };
    POLLEN.forEach((k, j) => { cur[k] = +(rnd(i * 7 + j) * (k === 'grass_pollen' ? 90 : k === 'olive_pollen' ? 120 : 20)).toFixed(1); });
    const time = [], hourly = { european_aqi: [] };
    POLLEN.forEach((k) => (hourly[k] = []));
    for (let hh = 0; hh < 96; hh++) {
      const t = new Date(Date.now() + hh * 36e5);
      time.push(t.toISOString().slice(0, 16));
      hourly.european_aqi.push(Math.round(cur.european_aqi * (0.7 + rnd(hh + i) * 0.6)));
      POLLEN.forEach((k, j) => hourly[k].push(+(cur[k] * (0.4 + rnd(hh * 3 + j + i) * 1.2)).toFixed(1)));
    }
    hourly.time = time;
    return { current: cur, hourly };
  });
}

// resumo da cidade para alertas
function citySummary(data, dayIndex = 0) {
  const pick = data.zones.map((z) => z.days[dayIndex]).filter(Boolean);
  if (!pick.length) return null;
  const aqi = Math.max(...pick.map((d) => d.aqi));
  const pol = POLLEN.map((k) => ({ k, v: Math.max(...pick.map((d) => d[k] ?? 0)) })).map((p) => ({ ...p, lvl: pLevel(p.k, p.v) }));
  return { day: pick[0].day, aqi, pol };
}
const LVL = ['nulo', 'baixo', 'moderado', 'alto', 'muito alto'];

// ---------- WhatsApp (Meta Cloud API) ----------
async function sendWhatsApp(phone, text, kind) {
  const { lastInsertRowid: id } = await db.run('INSERT INTO outbox(ts,phone,kind,text,status) VALUES(?,?,?,?,?)', Date.now(), phone, kind, text, 'pendente');
  const mark = (status, error) => db.run('UPDATE outbox SET status=?, error=? WHERE id=?', status, error, id);
  if (!C.waToken || !C.waPhoneId) return mark('não enviado', 'WhatsApp não configurado');
  try {
    const r = await fetch(`https://graph.facebook.com/v21.0/${C.waPhoneId}/messages`, {
      method: 'POST', headers: { Authorization: 'Bearer ' + C.waToken, 'Content-Type': 'application/json' },
      body: JSON.stringify({ messaging_product: 'whatsapp', to: phone.replace('+', ''), type: 'template', template: { name: C.waTemplate, language: { code: C.waLang }, components: [{ type: 'body', parameters: [{ type: 'text', text: text.slice(0, 1000) }] }] } }),
      signal: AbortSignal.timeout(15000),
    });
    const j = await r.json().catch(() => ({}));
    await mark(r.ok ? 'enviado' : 'erro', r.ok ? null : JSON.stringify(j.error || j).slice(0, 300));
  } catch (e) { await mark('erro', String(e).slice(0, 300)); }
}
const activeSubs = () => db.all("SELECT * FROM subscribers WHERE status='ativo'");
const subWants = (s, k) => { try { const p = JSON.parse(s.prefs || '[]'); return !p.length || p.includes(k) || k === 'aqi'; } catch { return true; } };

function weeklyText(data, s) {
  const parts = [];
  for (let i = 0; i < 4; i++) {
    const c = citySummary(data, i); if (!c) continue;
    const top = c.pol.filter((p) => subWants(s, p.k)).sort((a, b) => b.lvl - a.lvl)[0];
    const dia = new Date(c.day + 'T12:00').toLocaleDateString('pt-PT', { weekday: 'short', day: 'numeric' });
    parts.push(`${dia}: ar ${AQI_TXT[aqiIdx(c.aqi)].toLowerCase()}${top && top.lvl ? `, pólen ${PNAME[top.k].toLowerCase()} ${LVL[top.lvl]}` : ''}`);
  }
  return `Previsão do ar em Coimbra · ${parts.join(' · ')}`;
}
function alertText(c, s) {
  const bad = c.pol.filter((p) => p.lvl >= 3 && subWants(s, p.k)).map((p) => `${PNAME[p.k]} ${LVL[p.lvl]}`);
  const aqiBad = c.aqi >= 60;
  if (!bad.length && !aqiBad) return null;
  return `Alerta hoje em Coimbra · ${[aqiBad ? `qualidade do ar ${AQI_TXT[aqiIdx(c.aqi)].toLowerCase()}` : '', bad.length ? `pólen: ${bad.join(', ')}` : ''].filter(Boolean).join(' · ')}`;
}
function lisbonNow() {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Lisbon', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', weekday: 'short', hour12: false }).formatToParts(new Date()).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: +p.hour, weekday: p.weekday };
}
// Alerta diário (8h) e resumo semanal (segunda, 9h). Cada um é enviado no máximo uma vez por dia.
// cron=true: chamado pelo Vercel Cron uma vez por dia, por isso ignora a hora.
async function scheduler({ cron = false } = {}) {
  await ready();
  const now = lisbonNow();
  if (!cron && now.hour < 8) return { alert: 0, weekly: 0 };
  const subs = await activeSubs();
  const out = { alert: 0, weekly: 0 };
  if (!subs.length) return out;
  const data = await getAir();
  if (await getSetting('last_alert_day') !== now.day) {
    await setSetting('last_alert_day', now.day);
    const c = citySummary(data, 0);
    if (c) for (const s of subs) { const t = alertText(c, s); if (t) { await sendWhatsApp(s.phone, t, 'alerta'); out.alert++; } }
  }
  if (now.weekday === 'Mon' && (cron || now.hour >= 9) && await getSetting('last_weekly') !== now.day) {
    await setSetting('last_weekly', now.day);
    for (const s of subs) { await sendWhatsApp(s.phone, weeklyText(data, s), 'semanal'); out.weekly++; }
  }
  return out;
}

// ---------- utilidades HTTP ----------
const send = (res, code, body, type = 'application/json; charset=utf-8', extra = {}) => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra }); res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body)); };
const readBody = (req) => new Promise((ok, no) => { let b = ''; req.setEncoding('utf8'); req.on('data', (c) => { b += c; if (b.length > 1e5) { no(new Error('grande')); req.destroy(); } }); req.on('end', () => ok(b)); req.on('error', no); });
const json = (s) => { try { return JSON.parse(s || '{}'); } catch { return {}; } };
const str = (v, n) => String(v ?? '').trim().slice(0, n);
const today = () => lisbonNow().day;
const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
// limite de pedidos em memória: na Vercel é por instância, por isso trava abusos simples, não ataques distribuídos
const hits = new Map();
function limited(req, max = 20) {
  const ip = (req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '').split(',')[0].trim();
  const now = Date.now(), arr = (hits.get(ip) || []).filter((t) => now - t < 60e3);
  arr.push(now); hits.set(ip, arr);
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v[v.length - 1] > 60e3) hits.delete(k);
  return arr.length > max;
}
const adminToken = () => crypto.createHmac('sha256', C.secret).update('admin:' + C.adminPassword).digest('hex');
const isAdmin = (req) => C.adminPassword && (req.headers.cookie || '').split(';').some((c) => c.trim() === 'adm=' + adminToken());
function normPhone(p) {
  let s = String(p || '').replace(/[\s\-().]/g, '');
  if (s.startsWith('00')) s = '+' + s.slice(2);
  if (/^9\d{8}$/.test(s)) s = '+351' + s;
  return /^\+\d{8,15}$/.test(s) ? s : null;
}
const csv = (rows, cols) => '﻿' + [cols.join(';'), ...rows.map((r) => cols.map((c) => `"${String(r[c] ?? '').replace(/"/g, '""')}"`).join(';'))].join('\n');
const fmtTs = (t) => t ? new Date(t).toLocaleString('pt-PT', { timeZone: 'Europe/Lisbon' }) : '';
const daysAgo = (d) => { const t = new Date(); t.setDate(t.getDate() - d); return t.toISOString().slice(0, 10); };
const one = async (sql, ...a) => Object.values((await db.get(sql, ...a)) || {})[0] ?? 0;

// ---------- rotas ----------
// rotas que não precisam da base de dados (o mapa funciona mesmo que a BD falhe)
const AIR_CACHE = { 'Cache-Control': 'public, s-maxage=1800, stale-while-revalidate=600' };
const noDb = {
  'GET /api/config': () => ({ price: C.priceEur, payments: !!C.stripeLink, contact: C.contact, donation: { name: C.donationName, text: C.donationText, url: C.donationUrl, mbway: C.donationMbway, iban: C.donationIban }, pollenNames: PNAME, limits: PLIM }),
  'GET /api/air': async () => [200, await getAir(), AIR_CACHE],
};
const routes = {
  'GET /api/reports': async () => ({ reports: await db.all('SELECT id,ts,lat,lng,kind FROM reports WHERE ts>? ORDER BY ts DESC LIMIT 300', Date.now() - 12 * 36e5) }),
  'POST /api/visit': async (b) => {
    await db.run('INSERT INTO visits(ts,day,visitor,mobile,installed,ref) VALUES(?,?,?,?,?,?)', Date.now(), today(), str(b.visitor, 40), b.mobile ? 1 : 0, b.installed ? 1 : 0, str(b.ref, 120));
    return { ok: true };
  },
  'POST /api/feedback': async (b) => {
    if (b.useful !== true && b.useful !== false && !str(b.comment, 1)) return [400, { error: 'Feedback vazio' }];
    await db.run('INSERT INTO feedback(ts,useful,comment,zone,visitor) VALUES(?,?,?,?,?)', Date.now(), b.useful === true ? 1 : b.useful === false ? 0 : null, str(b.comment, 1000), str(b.zone, 40), str(b.visitor, 40));
    return { ok: true };
  },
  'POST /api/report': async (b) => {
    const lat = +b.lat, lng = +b.lng, kinds = ['polen', 'fumo', 'poeira', 'escapes', 'cheiro'];
    if (!kinds.includes(b.kind) || !(lat > 40.1 && lat < 40.35 && lng > -8.6 && lng < -8.3)) return [400, { error: 'Fora de Coimbra ou tipo inválido' }];
    await db.run('INSERT INTO reports(ts,lat,lng,kind,visitor) VALUES(?,?,?,?,?)', Date.now(), lat, lng, b.kind, str(b.visitor, 40));
    return { ok: true };
  },
  'POST /api/event': async (b) => { if (['doacao_clique', 'premium_aberto', 'instalar'].includes(b.kind)) await db.run('INSERT INTO events(ts,kind,visitor) VALUES(?,?,?)', Date.now(), b.kind, str(b.visitor, 40)); return { ok: true }; },
  'POST /api/premium': async (b) => {
    const phone = normPhone(b.phone), name = str(b.name, 80);
    if (!phone) return [400, { error: 'Número inválido. Use o formato 912 345 678 ou +351 912 345 678.' }];
    if (!b.consent) return [400, { error: 'É preciso aceitar receber mensagens no WhatsApp.' }];
    const prefs = JSON.stringify((Array.isArray(b.prefs) ? b.prefs : []).filter((p) => POLLEN.includes(p)));
    const ex = await db.get('SELECT * FROM subscribers WHERE phone=?', phone);
    const ref = ex?.ref || crypto.randomBytes(9).toString('base64url');
    if (ex) await db.run('UPDATE subscribers SET name=?, prefs=?, consent_ts=? WHERE id=?', name || ex.name, prefs, Date.now(), ex.id);
    else await db.run('INSERT INTO subscribers(ts,name,phone,prefs,status,ref,consent_ts) VALUES(?,?,?,?,?,?,?)', Date.now(), name, phone, prefs, 'pagamento pendente', ref, Date.now());
    if (ex?.status === 'ativo') return { ok: true, already: true };
    const pay = C.stripeLink ? `${C.stripeLink}${C.stripeLink.includes('?') ? '&' : '?'}client_reference_id=${ref}` : null;
    return { ok: true, pay };
  },
  'POST /api/admin/login': (b, req, res) => {
    if (!C.adminPassword) return [500, { error: 'Defina ADMIN_PASSWORD nas variáveis de ambiente' }];
    if (!safeEq(b.password || '', C.adminPassword)) return [401, { error: 'Palavra-passe errada' }];
    res.setHeader('Set-Cookie', `adm=${adminToken()}; HttpOnly; SameSite=Strict; Path=/; Max-Age=2592000${req.headers['x-forwarded-proto'] === 'https' ? '; Secure' : ''}`);
    return { ok: true };
  },
};
const adminRoutes = {
  'GET /api/admin/stats': async () => {
    const d = today(), since7 = daysAgo(7), since30 = daysAgo(30), h12 = Date.now() - 12 * 36e5;
    const [total, unique, todayN, uniqueToday, last7, mobilePct, installed, daily, fTotal, fYes, fNo, fRecent, sTotal, sActive, sPending, sList, events, r12, rTotal, outbox] = await Promise.all([
      one('SELECT COUNT(*) FROM visits'), one('SELECT COUNT(DISTINCT visitor) FROM visits'),
      one('SELECT COUNT(*) FROM visits WHERE day=?', d), one('SELECT COUNT(DISTINCT visitor) FROM visits WHERE day=?', d),
      one('SELECT COUNT(DISTINCT visitor) FROM visits WHERE day>=?', since7), one('SELECT ROUND(100.0*AVG(mobile)) FROM visits'),
      one('SELECT COUNT(DISTINCT visitor) FROM visits WHERE installed=1'),
      db.all('SELECT day, COUNT(*) visits, COUNT(DISTINCT visitor) uniq FROM visits WHERE day>=? GROUP BY day ORDER BY day', since30),
      one('SELECT COUNT(*) FROM feedback'), one('SELECT COUNT(*) FROM feedback WHERE useful=1'), one('SELECT COUNT(*) FROM feedback WHERE useful=0'),
      db.all('SELECT ts,useful,comment,zone FROM feedback ORDER BY ts DESC LIMIT 50'),
      one('SELECT COUNT(*) FROM subscribers'), one("SELECT COUNT(*) FROM subscribers WHERE status='ativo'"), one("SELECT COUNT(*) FROM subscribers WHERE status='pagamento pendente'"),
      db.all('SELECT id,ts,name,phone,prefs,status,paid_ts FROM subscribers ORDER BY ts DESC'),
      db.all('SELECT kind, COUNT(*) n FROM events GROUP BY kind'),
      one('SELECT COUNT(*) FROM reports WHERE ts>?', h12), one('SELECT COUNT(*) FROM reports'),
      db.all('SELECT ts,phone,kind,text,status,error FROM outbox ORDER BY ts DESC LIMIT 30'),
    ]);
    return {
      visits: { total, unique, today: todayN, uniqueToday, last7, mobilePct, installed },
      daily,
      feedback: { total: fTotal, yes: fYes, no: fNo, recent: fRecent },
      subs: { total: sTotal, active: sActive, pending: sPending, list: sList },
      events, reports: { last12h: r12, total: rTotal }, outbox,
      price: +C.priceEur || 0, storage: db.kind,
      whatsapp: !!(C.waToken && C.waPhoneId), payments: !!C.stripeLink,
      cron: !ON_VERCEL || !!C.cronSecret, lastAlert: (await getSetting('last_alert_day')) || null,
    };
  },
  'POST /api/admin/subscriber': async (b) => {
    const st = ['ativo', 'pagamento pendente', 'cancelado'];
    if (!st.includes(b.status)) return [400, { error: 'Estado inválido' }];
    if (b.delete) await db.run('DELETE FROM subscribers WHERE id=?', +b.id);
    else await db.run("UPDATE subscribers SET status=?, paid_ts=CASE WHEN ?='ativo' THEN ? ELSE paid_ts END WHERE id=?", b.status, b.status, Date.now(), +b.id);
    return { ok: true };
  },
  'POST /api/admin/test-message': async () => {
    const [data, subs] = await Promise.all([getAir(), activeSubs()]);
    if (!subs.length) return [400, { error: 'Não há subscritores ativos' }];
    for (const s of subs) await sendWhatsApp(s.phone, weeklyText(data, s), 'teste');
    return { ok: true, sent: subs.length };
  },
};
const csvRoutes = {
  '/api/admin/subscribers.csv': async () => csv((await db.all('SELECT * FROM subscribers ORDER BY ts DESC')).map((r) => ({ ...r, ts: fmtTs(r.ts), consent_ts: fmtTs(r.consent_ts), paid_ts: fmtTs(r.paid_ts) })), ['name', 'phone', 'status', 'prefs', 'ts', 'consent_ts', 'paid_ts']),
  '/api/admin/feedback.csv': async () => csv((await db.all('SELECT * FROM feedback ORDER BY ts DESC')).map((r) => ({ ...r, ts: fmtTs(r.ts), useful: r.useful === 1 ? 'sim' : r.useful === 0 ? 'não' : '' })), ['ts', 'useful', 'comment', 'zone']),
  '/api/admin/visits.csv': async () => csv(await db.all('SELECT day, COUNT(*) visitas, COUNT(DISTINCT visitor) unicos FROM visits GROUP BY day ORDER BY day'), ['day', 'visitas', 'unicos']),
};

// Stripe: marca subscritor como ativo quando o pagamento é concluído
async function stripeWebhook(raw, sig) {
  if (!C.stripeWebhookSecret) return [400, { error: 'sem segredo' }];
  const parts = Object.fromEntries(String(sig || '').split(',').map((p) => p.split('=')));
  const exp = crypto.createHmac('sha256', C.stripeWebhookSecret).update(`${parts.t}.${raw}`).digest('hex');
  if (!parts.v1 || !safeEq(parts.v1, exp) || Math.abs(Date.now() / 1000 - +parts.t) > 600) return [400, { error: 'assinatura' }];
  const ev = json(raw), o = ev.data?.object || {};
  if (ev.type === 'checkout.session.completed' && o.client_reference_id) {
    await db.run("UPDATE subscribers SET status='ativo', paid_ts=?, stripe_sub=? WHERE ref=?", Date.now(), o.subscription || null, o.client_reference_id);
    const s = await db.get('SELECT * FROM subscribers WHERE ref=?', o.client_reference_id);
    // esperar pelo envio: numa função serverless, o trabalho feito depois da resposta pode ser cortado
    if (s) await getAir().then((d) => sendWhatsApp(s.phone, 'Bem-vindo ao Ar de Coimbra Premium · ' + weeklyText(d, s), 'boas-vindas')).catch((e) => console.error('boas-vindas', e));
  }
  if (ev.type === 'customer.subscription.deleted' && o.id) await db.run("UPDATE subscribers SET status='cancelado' WHERE stripe_sub=?", o.id);
  return [200, { received: true }];
}

// Trata todos os pedidos /api/*. Usado pelo servidor local e pela função da Vercel (api/index.js).
async function handler(req, res) {
  const url = new URL(req.url, 'http://x');
  const key = `${req.method} ${url.pathname}`;
  const reply = (out) => Array.isArray(out) ? send(res, out[0], out[1], undefined, out[2]) : send(res, 200, out);
  try {
    if (noDb[key]) return reply(await noDb[key]());
    if (key === 'GET /api/cron') {
      if (!C.cronSecret) return send(res, 500, { error: 'Defina CRON_SECRET' });
      if (!safeEq(req.headers.authorization || '', 'Bearer ' + C.cronSecret)) return send(res, 401, { error: 'não autorizado' });
      return send(res, 200, { ok: true, ...(await scheduler({ cron: true })) });
    }
    if (key === 'POST /api/stripe-webhook') { await ready(); return reply(await stripeWebhook(await readBody(req), req.headers['stripe-signature'])); }
    if (req.method === 'GET' && csvRoutes[url.pathname]) {
      if (!isAdmin(req)) return send(res, 401, { error: 'login' });
      await ready();
      return send(res, 200, await csvRoutes[url.pathname](), 'text/csv; charset=utf-8', { 'Content-Disposition': `attachment; filename="${path.basename(url.pathname)}"` });
    }
    const fn = routes[key] || adminRoutes[key];
    if (!fn) return send(res, 404, { error: 'não existe' });
    if (adminRoutes[key] && !isAdmin(req)) return send(res, 401, { error: 'login' });
    if (req.method === 'POST' && !adminRoutes[key] && limited(req, key === 'POST /api/visit' ? 30 : 12)) return send(res, 429, { error: 'Demasiados pedidos, tente daqui a um minuto.' });
    const body = req.method === 'POST' ? json(await readBody(req)) : {};
    await ready();
    return reply(await fn(body, req, res));
  } catch (e) {
    console.error(e);
    send(res, 500, { error: 'Erro no servidor' + (url.pathname === '/api/air' ? ': não foi possível obter os dados do ar' : '') });
  }
}

module.exports = { handler, scheduler, C, db };
