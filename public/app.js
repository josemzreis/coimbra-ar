{
'use strict';
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const store = { get(k) { try { return localStorage.getItem(k); } catch { return null; } }, set(k, v) { try { localStorage.setItem(k, v); } catch {} } };
let visitor = store.get('vid');
if (!visitor) { visitor = (crypto.randomUUID?.() || Math.random().toString(36).slice(2) + Date.now().toString(36)); store.set('vid', visitor); }
const api = async (url, body) => {
  const r = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...body, visitor }) } : {});
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Erro ' + r.status);
  return j;
};
const toast = (t) => { const e = $('#toast'); e.textContent = t; e.classList.add('on'); clearTimeout(toast.h); toast.h = setTimeout(() => e.classList.remove('on'), 3200); };

// ----- contagem de visitas (uma por sessão) -----
try {
  if (!sessionStorage.getItem('seen')) {
    sessionStorage.setItem('seen', '1');
    api('/api/visit', { mobile: matchMedia('(pointer:coarse)').matches, installed: matchMedia('(display-mode: standalone)').matches, ref: document.referrer ? new URL(document.referrer).hostname : '' }).catch(() => {});
  }
} catch {}

// ----- escalas -----
const AQI = [[20, '#50f0e6', 'Bom'], [40, '#50ccaa', 'Razoável'], [60, '#f0e641', 'Moderado'], [80, '#ff5050', 'Fraco'], [100, '#960032', 'Muito fraco'], [1e9, '#7d2181', 'Extremamente fraco']];
const aqiOf = (v) => AQI.find((a) => (v ?? 0) < a[0]) || AQI[0];
const PL = [['#c9d3d4', 'Nulo'], ['#6cc04a', 'Baixo'], ['#f2c230', 'Moderado'], ['#f07c22', 'Alto'], ['#d7263d', 'Muito alto']];
const darkText = (c) => ['#50f0e6', '#50ccaa', '#f0e641', '#c9d3d4', '#6cc04a', '#f2c230', '#f07c22'].includes(c);
let CFG = { pollenNames: {}, limits: {} };
const plevel = (k, v) => { const L = CFG.limits[k]; if (!L || v == null || v < 1) return 0; return v < L[0] ? 1 : v < L[1] ? 2 : v < L[2] ? 3 : 4; };
const POLLS = [['pm2_5', 'PM2,5', 25], ['pm10', 'PM10', 50], ['nitrogen_dioxide', 'NO₂', 120], ['ozone', 'Ozono', 180]];
const KIND = { polen: ['P', 'Muito pólen'], fumo: ['F', 'Fumo'], poeira: ['Po', 'Poeira'], escapes: ['E', 'Escapes / trânsito'], cheiro: ['C', 'Mau cheiro'] };

// ----- mapa -----
const map = L.map('map', { zoomControl: false, attributionControl: true }).setView(innerWidth < 700 ? [40.207, -8.425] : [40.222, -8.43], innerWidth < 700 ? 13 : 12);
const lbl = () => map.getContainer().classList.toggle('nolbl', map.getZoom() < 13);
map.on('zoomend', lbl); lbl();
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' }).addTo(map);
L.control.zoom({ position: 'topright' }).addTo(map);
const zoneLayer = L.layerGroup().addTo(map), repLayer = L.layerGroup().addTo(map);
let AIR = null, layer = 'aqi', pollenSel = 'max', selected = null;

function zoneValue(z) {
  if (layer === 'aqi') { const v = Math.round(z.current.european_aqi ?? 0); const a = aqiOf(v); return { txt: v, color: a[1], label: a[2] }; }
  const keys = pollenSel === 'max' ? Object.keys(CFG.pollenNames) : [pollenSel];
  let best = { lvl: 0, k: keys[0], v: 0 };
  for (const k of keys) { const v = z.current[k] ?? 0, lvl = plevel(k, v); if (lvl > best.lvl || (lvl === best.lvl && v > best.v)) best = { lvl, k, v }; }
  return { txt: pollenSel === 'max' ? best.lvl : Math.round(best.v), color: PL[best.lvl][0], label: PL[best.lvl][1], lvl: best.lvl, k: best.k };
}
function drawZones() {
  zoneLayer.clearLayers();
  if (!AIR) return;
  for (const z of AIR.zones) {
    const v = zoneValue(z);
    L.circle([z.lat, z.lng], { radius: 1100, stroke: false, fillColor: v.color, fillOpacity: 0.32, interactive: false }).addTo(zoneLayer);
    const icon = L.divIcon({ className: '', iconSize: [42, 42], iconAnchor: [21, 21], html: `<div class="pin${selected === z.id ? ' sel' : ''}" style="--c:${v.color};--t:${darkText(v.color) ? '#10232a' : '#fff'}">${esc(v.txt)}</div><span class="pinlbl">${esc(z.name)}</span>` });
    L.marker([z.lat, z.lng], { icon, title: z.name, keyboard: true }).on('click', () => { selected = z.id; drawZones(); showZone(z); if (innerWidth < 900) $('#zona').scrollIntoView(); }).addTo(zoneLayer);
  }
  drawLegend();
}
function drawLegend() {
  const items = layer === 'aqi' ? AQI.slice(0, 5).map((a) => [a[1], a[2]]) : PL.slice(1);
  $('#legend').innerHTML = (layer === 'aqi' ? '<b>Índice europeu</b> ' : `<b>${pollenSel === 'max' ? 'Pólen (pior tipo)' : esc(CFG.pollenNames[pollenSel]) + ' grãos/m³'}</b> `) + items.map(([c, t]) => `<span><i style="background:${c}"></i>${t}</span>`).join('');
}
function setLayer(l) {
  layer = l;
  $('#l-aqi').setAttribute('aria-selected', l === 'aqi'); $('#l-pol').setAttribute('aria-selected', l === 'pol');
  $('#polchips').hidden = l !== 'pol';
  drawZones();
}
$('#l-aqi').onclick = () => setLayer('aqi');
$('#l-pol').onclick = () => setLayer('pol');

function buildChips() {
  const list = [['max', 'Todos']].concat(Object.entries(CFG.pollenNames));
  $('#polchips').innerHTML = list.map(([k, n]) => `<button data-k="${k}" aria-pressed="${k === pollenSel}">${esc(n)}</button>`).join('');
  $('#polchips').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; pollenSel = b.dataset.k; buildChips(); drawZones(); };
  $('#pPrefs').innerHTML = Object.entries(CFG.pollenNames).map(([k, n]) => `<label><input type="checkbox" value="${k}" ${['grass_pollen', 'olive_pollen'].includes(k) ? 'checked' : ''}> ${esc(n)}</label>`).join('');
}

// ----- painel da zona -----
function showZone(z) {
  const v = zoneValue({ ...z, current: z.current }); // respeita camada
  const a = aqiOf(z.current.european_aqi);
  $('#zName').textContent = z.name;
  $('#zSub').textContent = z.time ? 'Atualizado às ' + z.time.slice(11, 16) : 'Zona';
  const big = $('#zBig');
  const useAqi = layer === 'aqi';
  big.style.setProperty('--c', useAqi ? a[1] : v.color);
  big.style.setProperty('--t', darkText(useAqi ? a[1] : v.color) ? '#10232a' : '#fff');
  $('#zVal').textContent = useAqi ? Math.round(z.current.european_aqi ?? 0) : PL[v.lvl][1];
  $('#zVal').style.fontSize = useAqi ? '' : '20px';
  $('#zLbl').textContent = useAqi ? 'Ar ' + a[2].toLowerCase() : 'Pólen';
  $('#zPoll').innerHTML = POLLS.map(([k, n, ref]) => { const val = z.current[k]; const pct = Math.min(100, ((val ?? 0) / ref) * 100); const c = pct < 50 ? '#50ccaa' : pct < 100 ? '#f0c641' : '#ff5050'; return `<div class="row"><span>${n}</span><div class="bar"><i style="width:${pct}%;--c:${c}"></i></div><b>${val == null ? '–' : esc(Math.round(val))} µg/m³</b></div>`; }).join('');
  $('#zPol').innerHTML = Object.entries(CFG.pollenNames).map(([k, n]) => { const val = z.current[k]; const lvl = plevel(k, val); return `<div class="row"><span>${esc(n)}</span><div class="bar"><i style="width:${lvl * 25}%;--c:${PL[lvl][0]}"></i></div><b>${PL[lvl][1]}</b></div>`; }).join('');
  $('#zDays').innerHTML = z.days.map((d) => {
    const dt = new Date(d.day + 'T12:00');
    const ad = aqiOf(d.aqi);
    const top = Object.keys(CFG.pollenNames).map((k) => [k, plevel(k, d[k])]).sort((x, y) => y[1] - x[1])[0] || ['', 0];
    return `<div class="day"><h3>${dt.toLocaleDateString('pt-PT', { weekday: 'long' })}</h3><p><span class="dot" style="--c:${ad[1]}"></span>Ar<b>${ad[2]}</b></p><p><span class="dot" style="--c:${PL[top[1]][0]}"></span>Pólen<b>${PL[top[1]][1]}${top[1] ? ' · ' + esc(CFG.pollenNames[top[0]]) : ''}</b></p></div>`;
  }).join('');
  $('#loading').hidden = true; $('#zoneCard').hidden = false;
}

async function loadAir() {
  try {
    AIR = await api('/api/air');
    $('#src').textContent = 'Fonte: ' + AIR.source + ' · obtido ' + new Date(AIR.updated).toLocaleTimeString('pt-PT', { hour: '2-digit', minute: '2-digit' });
    const worst = [...AIR.zones].sort((a, b) => (b.current.european_aqi ?? 0) - (a.current.european_aqi ?? 0))[0];
    selected = selected || worst.id;
    drawZones();
    showZone(AIR.zones.find((z) => z.id === selected));
  } catch (e) { $('#loading').textContent = 'Não foi possível carregar os dados do ar. ' + e.message; }
}
async function loadReports() {
  try {
    const { reports } = await api('/api/reports');
    repLayer.clearLayers();
    for (const r of reports) {
      const k = KIND[r.kind] || ['?', r.kind], h = Math.max(0, Math.round((Date.now() - r.ts) / 36e5));
      L.marker([r.lat, r.lng], { icon: L.divIcon({ className: '', iconSize: [30, 30], iconAnchor: [15, 15], html: `<div class="rep">${k[0]}</div>` }) })
        .bindPopup(`<b>${esc(k[1])}</b><br>reportado ${h ? 'há ' + h + ' h' : 'agora mesmo'}`).addTo(repLayer);
    }
  } catch {}
}

// ----- reportar (tipo Waze) -----
const reportMode = (on) => { $('#reportbar').hidden = !on; $('#cross').hidden = !on; $('#btnReport').hidden = on; };
$('#btnReport').onclick = () => {
  reportMode(true);
  navigator.geolocation?.getCurrentPosition((p) => { const ll = [p.coords.latitude, p.coords.longitude]; if (ll[0] > 40.1 && ll[0] < 40.35) map.setView(ll, 15); }, () => {}, { timeout: 6000 });
};
$('#cancelReport').onclick = () => reportMode(false);
$('#reportbar .kinds').onclick = async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  const c = map.getCenter();
  try { await api('/api/report', { kind: b.dataset.k, lat: c.lat, lng: c.lng }); toast('Obrigado! O seu reporte está no mapa.'); reportMode(false); loadReports(); }
  catch (err) { toast(err.message); }
};

// ----- feedback -----
let useful = null;
if (store.get('fbDone') === new Date().toDateString()) { $('#fbForm').hidden = true; $('#fbDone').hidden = false; }
const pickFb = (v) => { useful = v; $('#fbYes').setAttribute('aria-pressed', v); $('#fbNo').setAttribute('aria-pressed', !v); $('#fbMore').hidden = false; };
$('#fbYes').onclick = () => pickFb(true);
$('#fbNo').onclick = () => pickFb(false);
$('#fbSend').onclick = async () => {
  const b = $('#fbSend'); b.disabled = true;
  try { await api('/api/feedback', { useful, comment: $('#fbText').value, zone: selected }); store.set('fbDone', new Date().toDateString()); $('#fbForm').hidden = true; $('#fbDone').hidden = false; }
  catch (e) { toast(e.message); b.disabled = false; }
};

// ----- premium -----
let premiumSeen = false;
new IntersectionObserver((en) => { if (!premiumSeen && en[0].isIntersecting) { premiumSeen = true; api('/api/event', { kind: 'premium_aberto' }).catch(() => {}); } }).observe($('#premium'));
$('#pForm').onsubmit = async (e) => {
  e.preventDefault();
  $('#pErr').textContent = '';
  const btn = $('#pSend'); btn.disabled = true;
  try {
    const r = await api('/api/premium', { name: $('#pName').value, phone: $('#pPhone').value, consent: $('#pConsent').checked, prefs: [...document.querySelectorAll('#pPrefs input:checked')].map((i) => i.value) });
    if (r.already) { showPDone('Este número já tem o Premium ativo.'); return; }
    if (r.pay) { showPDone('A abrir o pagamento seguro…'); location.href = r.pay; return; }
    showPDone('Registado! Vamos contactá-lo por WhatsApp para concluir a subscrição.');
  } catch (err) { $('#pErr').textContent = err.message; btn.disabled = false; }
};
const showPDone = (t) => { const d = $('#pDone'); d.textContent = t; d.hidden = false; $('#pSend').hidden = true; };
if (new URLSearchParams(location.search).get('pago') === '1') { showPDone('Pagamento recebido. Vai receber uma mensagem de boas-vindas no WhatsApp.'); setTimeout(() => $('#premium').scrollIntoView(), 400); }

// ----- doação -----
const copyRow = (sel, val) => {
  if (!val) return; const row = $(sel); row.hidden = false; row.querySelector('b').textContent = val;
  row.querySelector('button').onclick = async () => { try { await navigator.clipboard.writeText(val.replace(/\s/g, '')); toast('Copiado'); } catch { toast('Copie manualmente: ' + val); } api('/api/event', { kind: 'doacao_clique' }).catch(() => {}); };
};

// ----- instalar como app -----
let deferred = null;
addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; $('#btnInstall').hidden = false; });
$('#btnInstall').onclick = async () => { if (!deferred) return; deferred.prompt(); await deferred.userChoice; deferred = null; $('#btnInstall').hidden = true; api('/api/event', { kind: 'instalar' }).catch(() => {}); };
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

// ----- arranque -----
(async () => {
  try {
    CFG = await api('/api/config');
    $('#price').textContent = CFG.price + ' €';
    $('#pSend').textContent = `Subscrever por ${CFG.price} €/mês`;
    const d = CFG.donation;
    $('#dName').textContent = d.name;
    $('#dText').textContent = d.text || 'Ajude a associação a continuar o seu trabalho. Qualquer valor conta.';
    if (d.url && /^https:\/\//.test(d.url)) { const l = $('#dLink'); l.href = d.url; l.hidden = false; l.onclick = () => api('/api/event', { kind: 'doacao_clique' }).catch(() => {}); }
    copyRow('#dMbway', d.mbway); copyRow('#dIban', d.iban);
    if (CFG.contact) { const a = $('#contact'); a.href = 'mailto:' + CFG.contact; a.textContent = CFG.contact; }
  } catch {}
  buildChips(); drawLegend();
  loadAir(); loadReports();
  setInterval(() => { loadAir(); loadReports(); }, 15 * 60e3);
})();
}
