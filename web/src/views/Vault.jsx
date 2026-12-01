import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY } from 'd3-force';
import { api } from '../api.js';
import { Btn, Card, Chip, H2, Notice, dateTime, useAsync } from '../ui.jsx';

// The patient as a vault: every record is a note, and the links between them are the graph (the way Obsidian shows a person's notes).
// Left: the explorer. Middle: the selected note with its links and the notes that link to it. Right: the graph.
const TYPES = {
  patient: { label: 'Patient', color: '#F4A261', plural: 'Patient' },
  file: { label: 'Patient file', color: '#C4B5FD', plural: 'Patient file' },
  field: { label: 'Patient file data', color: '#8FB8DE', plural: 'File data' },
  doc: { label: 'Record', color: '#A9C4B8', plural: 'Records' },
  contact: { label: 'Person', color: '#7DB7F0', plural: 'People' },
  place: { label: 'Place', color: '#86D4A0', plural: 'Places' },
  medicine: { label: 'Medicine', color: '#F5CD7A', plural: 'Medicines' },
  acquaintance: { label: 'Person met', color: '#E3C26B', plural: 'People met' },
  memory: { label: 'Learned memory', color: '#F08A6A', plural: 'Learned memories' },
  entry: { label: 'Diary entry', color: '#B9B6B0', plural: 'Diary' },
  log: { label: 'Care log', color: '#93A3B5', plural: 'Care logs' },
  observation: { label: 'Log arena note', color: '#D9A6CE', plural: 'Log arena' },
  folder: { label: 'Folder', color: '#77746E', plural: 'Folders' },
};
const REVIEW = '#3DDC84';
const ORDER = ['patient', 'file', 'field', 'contact', 'place', 'medicine', 'doc', 'folder', 'entry', 'log', 'observation', 'acquaintance', 'memory'];
// The two layers: the patient file holds the raw data; memories are only what Memora learned from it.
const LAYERS = { record: 'Patient file (raw data)', memory: 'Memories (learned)' };
const nodeColor = (n) => (n.status === 'candidate' ? REVIEW : TYPES[n.type]?.color || '#999');

// ---------- the graph ----------
function Graph({ nodes, edges, selected, onSelect, focus, height }) {
  const wrap = useRef(null); const canvas = useRef(null);
  const sim = useRef(null); const items = useRef({ nodes: [], links: [] });
  const view = useRef({ k: 1, x: 0, y: 0 });
  const pos = useRef(new Map());
  const state = useRef({ selected, focus, hover: null, size: { w: 600, h: 400 }, drag: null, fitted: false, moved: false });
  const raf = useRef(0);
  state.current.selected = selected; state.current.focus = focus;

  const draw = useCallback(() => {
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      const c = canvas.current; if (!c) return;
      const { w, h } = state.current.size; const dpr = window.devicePixelRatio || 1;
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
      const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
      const { k, x, y } = view.current; g.save(); g.translate(x, y); g.scale(k, k);
      const sel = state.current.selected; const foc = state.current.focus; const hov = state.current.hover;
      const near = new Set();
      if (sel) { near.add(sel); for (const l of items.current.links) { if (l.source.id === sel) near.add(l.target.id); if (l.target.id === sel) near.add(l.source.id); } }
      const emphasise = foc || (sel ? near : null);
      for (const l of items.current.links) {
        const hot = sel && (l.source.id === sel || l.target.id === sel);
        g.strokeStyle = hot ? 'rgba(255,255,255,0.75)' : emphasise ? 'rgba(200,200,200,0.07)' : 'rgba(200,200,200,0.2)';
        g.lineWidth = (hot ? 1.6 : 1) / k;
        if (l.type === 'conflicts') { g.setLineDash([4 / k, 3 / k]); g.strokeStyle = 'rgba(240,138,106,0.9)'; } else g.setLineDash([]);
        g.beginPath(); g.moveTo(l.source.x, l.source.y); g.lineTo(l.target.x, l.target.y); g.stroke();
      }
      g.setLineDash([]);
      for (const n of items.current.nodes) {
        const dim = emphasise && !emphasise.has(n.id);
        g.globalAlpha = dim ? 0.22 : 1;
        g.beginPath(); g.arc(n.x, n.y, n.r, 0, Math.PI * 2); g.fillStyle = nodeColor(n); g.fill();
        if (n.id === sel || n.id === hov) { g.lineWidth = 2 / k; g.strokeStyle = '#ffffff'; g.stroke(); }
        g.globalAlpha = 1;
      }
      g.font = `${12 / k}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'top';
      for (const n of items.current.nodes) {
        const show = n.id === sel || n.id === hov || near.has(n.id) || (foc && foc.has(n.id) && foc.size < 14) || n.type === 'patient' || n.type === 'folder' || (k > 1.1 && ['contact', 'place', 'medicine', 'file'].includes(n.type)) || k > 2.2;
        if (!show || (emphasise && !emphasise.has(n.id) && n.id !== hov)) continue;
        const text = n.label.length > 34 ? `${n.label.slice(0, 33)}…` : n.label;
        g.lineWidth = 3 / k; g.strokeStyle = 'rgba(24,23,21,0.9)'; g.strokeText(text, n.x, n.y + n.r + 3 / k);
        g.fillStyle = n.id === sel ? '#ffffff' : '#d8d5cf'; g.fillText(text, n.x, n.y + n.r + 3 / k);
      }
      g.restore();
    });
  }, []);

  // (re)build the simulation when the set of notes or links changes, keeping where nodes already were
  useEffect(() => {
    const deg = new Map(); for (const e of edges) { deg.set(e.source, (deg.get(e.source) || 0) + 1); deg.set(e.target, (deg.get(e.target) || 0) + 1); }
    const ns = nodes.map((n) => {
      const p = pos.current.get(n.id) || { x: (Math.random() - 0.5) * 120, y: (Math.random() - 0.5) * 120 };
      const r = n.type === 'patient' ? 14 : n.type === 'folder' ? 6 + Math.sqrt(deg.get(n.id) || 0) * 1.1 : 3.5 + Math.sqrt(deg.get(n.id) || 0) * 2.1;
      return { ...n, ...p, r };
    });
    const ls = edges.map((e) => ({ ...e }));
    items.current = { nodes: ns, links: ls };
    sim.current?.stop();
    const s = forceSimulation(ns)
      .force('link', forceLink(ls).id((d) => d.id).distance((l) => (l.type === 'has' ? 54 : l.type === 'holds' ? 60 : l.type === 'met' ? 80 : l.type === 'from' ? 46 : 72)).strength(0.5))
      .force('charge', forceManyBody().strength(-130).distanceMax(380))
      .force('x', forceX(0).strength(0.035)).force('y', forceY(0).strength(0.035)).force('center', forceCenter(0, 0))
      .force('collide', forceCollide().radius((d) => d.r + 2.5))
      .alpha(pos.current.size ? 0.35 : 1).alphaDecay(0.035)
      .on('end', () => { if (!state.current.moved) fit(); })
      .on('tick', () => {
        for (const n of items.current.nodes) pos.current.set(n.id, { x: n.x, y: n.y });
        if (!state.current.fitted && s.alpha() < 0.55) { state.current.fitted = true; fit(); }
        draw();
      });
    sim.current = s;
    return () => s.stop();
  }, [nodes, edges, draw]); // eslint-disable-line react-hooks/exhaustive-deps

  function fit() {
    const { w, h } = state.current.size; const ns = items.current.nodes; if (!ns.length) return;
    const xs = ns.map((n) => n.x); const ys = ns.map((n) => n.y);
    const minX = Math.min(...xs) - 30; const maxX = Math.max(...xs) + 30; const minY = Math.min(...ys) - 30; const maxY = Math.max(...ys) + 30;
    const k = Math.max(0.3, Math.min(2.2, Math.min(w / (maxX - minX), h / (maxY - minY))));
    view.current = { k, x: w / 2 - ((minX + maxX) / 2) * k, y: h / 2 - ((minY + maxY) / 2) * k };
    draw();
  }

  useEffect(() => {
    const el = wrap.current; if (!el) return undefined;
    const ro = new ResizeObserver(() => { const r = el.getBoundingClientRect(); state.current.size = { w: Math.max(200, r.width), h: Math.max(200, r.height) }; if (!state.current.fitted) view.current = { k: 1, x: r.width / 2, y: r.height / 2 }; draw(); });
    ro.observe(el); return () => ro.disconnect();
  }, [draw]);
  useEffect(draw, [selected, focus, draw]);

  // pointer: pick, drag a note, pan, zoom
  const toGraph = (e) => { const r = canvas.current.getBoundingClientRect(); const { k, x, y } = view.current; return { px: e.clientX - r.left, py: e.clientY - r.top, gx: (e.clientX - r.left - x) / k, gy: (e.clientY - r.top - y) / k }; };
  const pick = (gx, gy) => { let best = null; let bd = Infinity; const k = view.current.k; for (const n of items.current.nodes) { const d = Math.hypot(n.x - gx, n.y - gy); if (d < n.r + 5 / k && d < bd) { best = n; bd = d; } } return best; };
  const down = (e) => {
    const p = toGraph(e); const n = pick(p.gx, p.gy);
    canvas.current.setPointerCapture(e.pointerId);
    state.current.drag = { node: n, moved: false, sx: p.px, sy: p.py, vx: view.current.x, vy: view.current.y };
    if (n) { n.fx = n.x; n.fy = n.y; sim.current?.alphaTarget(0.25).restart(); }
  };
  const move = (e) => {
    const p = toGraph(e); const d = state.current.drag;
    if (d) {
      if (Math.hypot(p.px - d.sx, p.py - d.sy) > 3) d.moved = true;
      if (d.node) { d.node.fx = p.gx; d.node.fy = p.gy; } else if (d.moved) { view.current.x = d.vx + (p.px - d.sx); view.current.y = d.vy + (p.py - d.sy); state.current.moved = true; draw(); }
      return;
    }
    const n = pick(p.gx, p.gy); const id = n ? n.id : null;
    if (id !== state.current.hover) { state.current.hover = id; canvas.current.style.cursor = id ? 'pointer' : 'grab'; draw(); }
  };
  const up = () => {
    const d = state.current.drag; state.current.drag = null; if (!d) return;
    if (d.node) { d.node.fx = null; d.node.fy = null; sim.current?.alphaTarget(0); if (!d.moved) onSelect(d.node.id); }
  };
  const wheel = (e) => {
    e.preventDefault(); const p = toGraph(e); const v = view.current; const k = Math.max(0.25, Math.min(5, v.k * (e.deltaY < 0 ? 1.12 : 1 / 1.12)));
    view.current = { k, x: p.px - p.gx * k, y: p.py - p.gy * k }; state.current.moved = true; draw();
  };
  useEffect(() => { const c = canvas.current; c.addEventListener('wheel', wheel, { passive: false }); return () => c.removeEventListener('wheel', wheel); }); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div ref={wrap} className="relative rounded-xl overflow-hidden" style={{ height, background: '#1b1a18' }}>
      <canvas ref={canvas} className="absolute inset-0 w-full h-full touch-none" style={{ cursor: 'grab' }} role="img" aria-label="Graph of everything Memora holds about this person"
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={() => { state.current.hover = null; draw(); }} />
      <div className="absolute right-2 top-2 flex flex-col gap-1.5">
        {[['+', () => { view.current.k = Math.min(5, view.current.k * 1.25); draw(); }], ['−', () => { view.current.k = Math.max(0.25, view.current.k / 1.25); draw(); }], ['⤢', fit]].map(([l, f]) => (
          <button key={l} type="button" aria-label={l === '⤢' ? 'Fit the graph' : l === '+' ? 'Zoom in' : 'Zoom out'} onClick={f} className="h-8 w-8 rounded-md bg-white/10 text-white hover:bg-white/20">{l}</button>
        ))}
      </div>
    </div>
  );
}

// ---------- the pieces around it ----------
const snippet = (n) => (n.type === 'folder' ? n.text : n.text.length > 90 ? `${n.text.slice(0, 89)}…` : n.text);

function Explorer({ groups, selected, onSelect, query, setQuery }) {
  const [open, setOpen] = useState({ contact: true, memory: true, place: true, medicine: true });
  const [more, setMore] = useState({});
  return (
    <Card className="p-3 space-y-2 lg:max-h-[38rem] overflow-y-auto">
      <input className="input !py-2" placeholder="Search the vault" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Search the vault" />
      {groups.map(([type, list]) => {
        const shown = more[type] || query ? list : list.slice(0, 40);
        return (
          <div key={type}>
            <button type="button" className="flex w-full items-center gap-2 py-1.5 text-left font-semibold" onClick={() => setOpen((o) => ({ ...o, [type]: !o[type] }))} aria-expanded={!!(open[type] || query)}>
              <span className="text-muted w-3">{open[type] || query ? '▾' : '▸'}</span>
              <span className="h-2.5 w-2.5 rounded-full" style={{ background: TYPES[type].color }} />
              <span className="mr-auto">{TYPES[type].plural}</span><span className="text-xs text-muted tabular-nums">{list.length}</span>
            </button>
            {(open[type] || query) && (
              <ul className="ml-5 border-l border-line pl-2">
                {shown.map((n) => (
                  <li key={n.id}>
                    <button type="button" onClick={() => onSelect(n.id)} className={`flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-sm ${n.id === selected ? 'bg-tterra text-terra font-semibold' : 'hover:bg-sand'}`}>
                      {n.status === 'candidate' && <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: REVIEW }} title="Waiting for review" />}
                      <span className="truncate">{n.label}</span>
                    </button>
                  </li>
                ))}
                {!more[type] && !query && list.length > 40 && <li><button type="button" className="px-2 py-1 text-xs font-semibold text-terra" onClick={() => setMore((m) => ({ ...m, [type]: true }))}>Show all {list.length}</button></li>}
              </ul>
            )}
          </div>
        );
      })}
    </Card>
  );
}

function Note({ node, links, backlinks, onSelect, onChanged, go }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  useEffect(() => setMsg(null), [node?.id]);
  if (!node) return <Card className="p-8 text-center text-muted">Pick a note from the list or the graph.</Card>;
  const t = TYPES[node.type];
  const review = async (verb) => {
    setBusy(true); setMsg(null);
    try { await api.post(`/api/memories/${node.id.split(':')[1]}/${verb}`); onChanged(); } catch (e) { setMsg({ tone: 'terra', t: e.message }); } finally { setBusy(false); }
  };
  const Group = ({ title, rows }) => rows.length === 0 ? null : (
    <div>
      <p className="label">{title} <span className="text-muted font-normal">({rows.length})</span></p>
      <ul className="space-y-1.5">
        {rows.map(({ n, type }) => (
          <li key={`${n.id}-${type}`}>
            <button type="button" onClick={() => onSelect(n.id)} className="w-full rounded-lg border border-line bg-card px-3 py-2 text-left hover:border-terra">
              <span className="flex items-center gap-2"><span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ background: nodeColor(n) }} /><span className="font-semibold truncate">{n.label}</span><span className="ml-auto text-xs text-muted shrink-0">{type}</span></span>
              {n.type !== 'folder' && n.type !== 'patient' && <span className="mt-0.5 block text-xs text-muted">{snippet(n)}</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
  return (
    <Card className="p-5 space-y-4 lg:max-h-[38rem] overflow-y-auto">
      <div>
        <div className="flex flex-wrap items-center gap-2 mb-2">
          <Chip tone="plain"><span className="h-2 w-2 rounded-full inline-block" style={{ background: nodeColor(node) }} />{t.label}</Chip>
          {node.layer === 'record' && node.type !== 'file' && <Chip>Patient file</Chip>}
          {node.meta?.section && <Chip>{node.meta.section}</Chip>}
          {node.tier != null && <Chip tone={node.tier === 0 ? 'terra' : node.tier === 1 ? 'gold' : 'sage'}>{node.tier === 0 ? 'Tier 0: never sent to AI' : node.tier === 1 ? 'Tier 1: masked before AI' : 'Tier 2'}</Chip>}
          {node.status === 'candidate' && <Chip tone="sage">Waiting for review</Chip>}
          {node.meta?.kind && <Chip>{node.meta.kind}</Chip>}
          {node.meta?.confidence != null && <Chip>{`${Math.round(node.meta.confidence * 100)}% trusted`}</Chip>}
        </div>
        <h3 className="font-display text-2xl font-bold leading-tight">{node.type === 'memory' || node.type === 'entry' ? snippet({ ...node, text: node.text }) : node.label}</h3>
      </div>
      {node.type !== 'memory' && node.type !== 'entry' ? <p className="whitespace-pre-wrap">{node.text}</p> : node.type === 'entry' ? <p className="whitespace-pre-wrap">{node.text}</p> : null}
      <p className="text-xs text-muted">{[node.ts && dateTime(node.ts), node.meta?.speaker === 'patient' && 'said by the patient', node.meta?.by && `added by ${node.meta.by}`, node.meta?.used ? `used ${node.meta.used} time${node.meta.used === 1 ? '' : 's'}` : null, node.meta?.note].filter(Boolean).join(' · ')}</p>
      {msg && <Notice tone={msg.tone}>{msg.t}</Notice>}
      {node.status === 'candidate' && (
        <div className="flex gap-2"><Btn kind="sage" disabled={busy} onClick={() => review('confirm')}>Confirm</Btn><Btn kind="ghost" disabled={busy} onClick={() => review('reject')}>Reject</Btn></div>
      )}
      <Group title="Links" rows={links} />
      <Group title="Linked mentions" rows={backlinks} />
      {node.type === 'memory' && node.status !== 'candidate' && <button type="button" className="text-sm font-semibold text-terra hover:underline" onClick={() => go?.('memory')}>Open in the Memory tab, with its history</button>}
    </Card>
  );
}

export default function Vault({ pid, go }) {
  const { data, loading, error, reload } = useAsync(() => api.get(`/api/patients/${pid}/graph`), [pid]);
  const [selected, setSelected] = useState(null);
  const [query, setQuery] = useState('');
  const [hidden, setHidden] = useState({});
  const [local, setLocal] = useState(0); // 0 = whole vault, 1 to 3 = notes within that many links of the selected note
  const [reviewOnly, setReviewOnly] = useState(false);
  const [layerOff, setLayerOff] = useState({});

  const all = data?.nodes || []; const byId = useMemo(() => new Map(all.map((n) => [n.id, n])), [all]);
  useEffect(() => { if (data && (!selected || !byId.has(selected))) setSelected(`patient:${pid}`); }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const adj = useMemo(() => { const m = new Map(); for (const e of data?.edges || []) { (m.get(e.source) || m.set(e.source, []).get(e.source)).push(e.target); (m.get(e.target) || m.set(e.target, []).get(e.target)).push(e.source); } return m; }, [data]);
  const q = query.trim().toLowerCase();
  const matches = useMemo(() => (q ? new Set(all.filter((n) => n.label.toLowerCase().includes(q) || n.text.toLowerCase().includes(q)).map((n) => n.id)) : null), [all, q]);

  // what the graph shows: filtered by type, optionally only near the selected note
  const shown = useMemo(() => {
    let keep = new Set(all.filter((n) => !hidden[n.type] && !layerOff[n.layer] && (!reviewOnly || n.status === 'candidate')).map((n) => n.id));
    if (local && selected) {
      const reach = new Set([selected]); let edge = [selected];
      for (let i = 0; i < local; i++) { const next = []; for (const id of edge) for (const o of adj.get(id) || []) if (!reach.has(o)) { reach.add(o); next.push(o); } edge = next; }
      keep = new Set([...keep].filter((id) => reach.has(id)));
    }
    return { nodes: all.filter((n) => keep.has(n.id)), edges: (data?.edges || []).filter((e) => keep.has(e.source) && keep.has(e.target)) };
  }, [all, data, hidden, layerOff, local, selected, adj, reviewOnly]);

  const groups = useMemo(() => ORDER.map((t) => [t, all.filter((n) => n.type === t && (!q || matches.has(n.id)))]).filter(([, l]) => l.length), [all, q, matches]);
  const node = byId.get(selected);
  const links = (data?.edges || []).filter((e) => e.source === selected).map((e) => ({ n: byId.get(e.target), type: e.type })).filter((x) => x.n);
  const backlinks = (data?.edges || []).filter((e) => e.target === selected).map((e) => ({ n: byId.get(e.source), type: e.type })).filter((x) => x.n);

  if (loading && !data) return <p className="text-muted">Loading…</p>;
  if (error) return <Notice tone="terra">{error.message}</Notice>;
  const counts = data.counts;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto"><H2 hint="The patient file holds everything recorded about this person. Memories are only what Memora learned from it and from what people said. Select a note to see what it links to.">Vault</H2></div>
        {data.review > 0 && <button type="button" onClick={() => setReviewOnly(!reviewOnly)} className={`min-h-[44px] rounded-full border px-4 py-2 font-semibold ${reviewOnly ? 'bg-tsage text-sage border-sage' : 'bg-card border-line hover:bg-sand'}`}><span className="mr-2 inline-block h-2.5 w-2.5 rounded-full" style={{ background: REVIEW }} />{data.review} waiting for review</button>}
        <Btn kind="ghost" onClick={reload}>Refresh</Btn>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {Object.entries(LAYERS).map(([k, label]) => (
          <button key={k} type="button" aria-pressed={!layerOff[k]} onClick={() => setLayerOff((o) => ({ ...o, [k]: !o[k] }))}
            className={`inline-flex items-center gap-2 rounded-full border-2 px-3 py-1.5 text-sm font-bold ${layerOff[k] ? 'bg-card text-muted border-line line-through' : k === 'record' ? 'bg-card border-[#8FB8DE]' : 'bg-card border-[#F08A6A]'}`}>
            {label} <span className="text-muted tabular-nums">{data.layers?.[k] ?? 0}</span>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {ORDER.filter((t) => counts[t]).map((t) => (
          <button key={t} type="button" aria-pressed={!hidden[t]} onClick={() => setHidden((h) => ({ ...h, [t]: !h[t] }))}
            className={`inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-sm font-semibold ${hidden[t] ? 'bg-card text-muted border-line line-through' : 'bg-card border-line hover:bg-sand'}`}>
            <span className="h-2.5 w-2.5 rounded-full" style={{ background: TYPES[t].color }} />{TYPES[t].plural} <span className="text-muted tabular-nums">{counts[t]}</span>
          </button>
        ))}
        <span className="flex-1" />
        <label className="flex items-center gap-2 text-sm font-semibold">Near this note
          <select className="input !w-auto !py-1.5" value={local} onChange={(e) => setLocal(Number(e.target.value))}>
            <option value={0}>Whole vault</option><option value={1}>1 link away</option><option value={2}>2 links away</option><option value={3}>3 links away</option>
          </select>
        </label>
      </div>
      {Object.values(data.truncated || {}).some(Boolean) && <p className="text-xs text-muted">Only the newest diary entries, logs and memories are drawn, to keep the graph readable.</p>}

      <div className="grid gap-4 lg:grid-cols-[15rem_minmax(0,1fr)_minmax(0,1.2fr)]">
        <div className="order-3 lg:order-1"><Explorer groups={groups} selected={selected} onSelect={setSelected} query={query} setQuery={setQuery} /></div>
        <div className="order-2"><Note node={node} links={links} backlinks={backlinks} onSelect={setSelected} onChanged={reload} go={go} /></div>
        <div className="order-1 lg:order-3 lg:sticky lg:top-4 self-start">
          <Card className="p-2"><Graph nodes={shown.nodes} edges={shown.edges} selected={selected} onSelect={setSelected} focus={matches} height={typeof window !== 'undefined' && window.innerWidth < 640 ? 360 : 520} /></Card>
          <p className="mt-2 text-xs text-muted">Scroll to zoom, drag the background to move, drag a note to pull it. Green notes are waiting for review.</p>
        </div>
      </div>
    </div>
  );
}
