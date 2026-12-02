// A minimal live monitor. Every figure comes from real requests this server handled: nothing is typed in or simulated.
// Counts, timings and status codes only; no request bodies, no names, no query strings. Kept in memory, so it resets when the server restarts.
import crypto from 'node:crypto';

const KEEP = 20000; // the most recent requests held
const log = []; // { t, ms, status, method, route, who }
const started = Date.now();

const labelOf = (req) => {
  const matched = req.route ? `${req.baseUrl || ''}${typeof req.route.path === 'string' ? req.route.path : ''}` : '';
  const raw = matched || (req.baseUrl || '') + (req.path || '');
  return raw.split('?')[0].replace(/\/\d+(?=\/|$)/g, '/:id').slice(0, 70) || '/';
};
const actorOf = (req) => (req.user?.id ? `u${req.user.id}` : `d${crypto.createHash('sha1').update(`${req.ip}|${req.get('user-agent') || ''}`).digest('hex').slice(0, 10)}`);

// Express middleware: times each request and records it when the response is done.
export const monitor = () => (req, res, next) => {
  if (/^\/monitor(\/|$)/.test(req.path)) return next(); // the dashboard watching itself would only add noise
  const t0 = process.hrtime.bigint();
  res.on('finish', () => {
    log.push({ t: Date.now(), ms: Number(process.hrtime.bigint() - t0) / 1e6, status: res.statusCode, method: req.method, route: labelOf(req), who: actorOf(req) });
    if (log.length > KEEP) log.splice(0, log.length - KEEP);
  });
  next();
};

const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] : 0);
const round = (n) => Math.round(n * 10) / 10;

export function snapshot(now = Date.now()) {
  const minute = 60000;
  const since = (ms) => log.filter((r) => r.t >= now - ms);
  const last5 = since(5 * minute); const lastMin = since(minute);
  const lat = last5.map((r) => r.ms).sort((a, b) => a - b);
  const failed = last5.filter((r) => r.status >= 500).length; // a failed request is a server error; 4xx (wrong code, no access) are the app saying no
  // requests per minute for the last 15 minutes, oldest first
  const series = Array.from({ length: 15 }, (_, i) => {
    const from = now - (15 - i) * minute; const rows = log.filter((r) => r.t >= from && r.t < from + minute);
    return { at: from, requests: rows.length, errors: rows.filter((r) => r.status >= 500).length };
  });
  return {
    now, uptime_s: Math.round((now - started) / 1000),
    requests_per_minute: lastMin.length,
    requests_5m: last5.length,
    failed_5m: failed, client_errors_5m: last5.filter((r) => r.status >= 400 && r.status < 500).length,
    error_rate_5m: last5.length ? round((failed / last5.length) * 100) : 0,
    avg_ms_5m: lat.length ? round(lat.reduce((a, b) => a + b, 0) / lat.length) : 0,
    p95_ms_5m: round(pct(lat, 95)),
    active_5m: new Set(last5.map((r) => r.who)).size,
    total_since_start: log.length,
    series,
    recent: log.slice(-25).reverse().map((r) => ({ t: r.t, method: r.method, route: r.route, status: r.status, ms: round(r.ms) })),
  };
}

export const _reset = () => { log.length = 0; };

export const PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Memora monitor</title>
<style>
:root{--bg:#faf3e6;--card:#fffdf8;--ink:#3b2a1d;--mut:#7a6552;--line:#e6d9c0;--ok:#4f7a52;--bad:#b4472b;--acc:#c4623b}
@media (prefers-color-scheme:dark){:root{--bg:#1f1812;--card:#2a2118;--ink:#f3e8d6;--mut:#b9a68f;--line:#43362a;--ok:#86c58a;--bad:#ef8a6d;--acc:#e08a63}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.4 system-ui,sans-serif;padding:16px;max-width:1000px;margin-inline:auto}
h1{font-size:22px;margin:0 0 2px}p.s{color:var(--mut);margin:0 0 14px}
.g{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px}
.c{background:var(--card);border:1px solid var(--line);border-radius:12px;padding:12px}
.c b{display:block;font-size:26px;font-variant-numeric:tabular-nums}.c span{color:var(--mut);font-size:12px}
.bad{color:var(--bad)}.ok{color:var(--ok)}
svg{width:100%;height:110px;background:var(--card);border:1px solid var(--line);border-radius:12px;margin:12px 0}
table{width:100%;border-collapse:collapse;background:var(--card);border:1px solid var(--line);border-radius:12px;overflow:hidden;font-size:13px}
td,th{padding:6px 10px;text-align:left;border-bottom:1px solid var(--line);font-variant-numeric:tabular-nums}th{color:var(--mut);font-weight:600}
.dot{display:inline-block;width:8px;height:8px;border-radius:50%;background:var(--ok);margin-right:6px}
</style></head><body>
<h1>Memora monitor</h1><p class="s"><span class="dot" id="dot"></span><span id="st">connecting</span> · live from real requests this server handled · updates every 2 s</p>
<div class="g" id="g"></div>
<svg id="ch" viewBox="0 0 600 110" preserveAspectRatio="none" aria-label="Requests per minute, last 15 minutes"></svg>
<table><thead><tr><th>Time</th><th>Request</th><th>Status</th><th>ms</th></tr></thead><tbody id="rows"></tbody></table>
<script src="/monitor/page.js"></script></body></html>`;

export const SCRIPT = `
const $=(i)=>document.getElementById(i);
const card=(v,l,cls)=>'<div class="c"><b class="'+(cls||'')+'">'+v+'</b><span>'+l+'</span></div>';
async function tick(){
  try{
    const d=await (await fetch('/monitor/data',{cache:'no-store'})).json();
    $('dot').style.background='var(--ok)';$('st').textContent='live · up '+Math.floor(d.uptime_s/60)+' min';
    $('g').innerHTML=card(d.requests_per_minute,'requests in the last minute')+card(d.requests_5m,'requests in 5 min')
      +card(d.failed_5m,'failed (5xx) in 5 min',d.failed_5m?'bad':'ok')+card(d.error_rate_5m+'%','error rate, 5 min',d.error_rate_5m?'bad':'ok')
      +card(d.avg_ms_5m+' ms','average latency')+card(d.p95_ms_5m+' ms','P95 latency')+card(d.active_5m,'active users/devices, 5 min')+card(d.client_errors_5m,'refused (4xx) in 5 min');
    const max=Math.max(1,...d.series.map(s=>s.requests));const w=600/d.series.length;
    $('ch').innerHTML=d.series.map((s,i)=>{const h=Math.round(90*s.requests/max);const e=Math.round(90*s.errors/max);
      return '<rect x="'+(i*w+3)+'" y="'+(100-h)+'" width="'+(w-6)+'" height="'+h+'" fill="var(--acc)" opacity=".85"/>'+(e?'<rect x="'+(i*w+3)+'" y="'+(100-e)+'" width="'+(w-6)+'" height="'+e+'" fill="var(--bad)"/>':'');}).join('')
      +'<text x="6" y="12" font-size="10" fill="var(--mut)">requests per minute, last 15 min (red = failed)</text>';
    $('rows').innerHTML=d.recent.map(r=>'<tr><td>'+new Date(r.t).toLocaleTimeString()+'</td><td>'+r.method+' '+r.route.replace(/</g,'&lt;')+'</td><td class="'+(r.status>=500?'bad':'')+'">'+r.status+'</td><td>'+r.ms+'</td></tr>').join('');
  }catch(e){$('dot').style.background='var(--bad)';$('st').textContent='cannot reach the server';}
}
tick();setInterval(tick,2000);`;
