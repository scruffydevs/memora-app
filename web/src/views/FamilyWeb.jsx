import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY } from 'd3-force';
import { api, photoUrl } from '../api.js';
import { Avatar, Btn, Card, Chip, H2, Notice } from '../ui.jsx';
import { SAMPLE, RELATIONS, addPerson, contextPool, matchSeeds, spread } from '../familyWeb.js';

// A playground: the people in a patient's life as a family tree, with the things that connect them (a garden, a song, a Sunday).
// Ask it a question and a glow spreads from what the question touches along the links, fading as it goes. What lights up is the
// pool of context an AI model would be given. Sample data for now; later the people come from the patient's own records.
const GEN_LABEL = { '-1': 'Parents', 0: 'Her own generation', 1: 'Children', 2: 'Grandchildren' };
const COLOR = { family: '#7DB7F0', care: '#6FD0C0', patient: '#F4A261', theme: '#C4B5FD' };
const GAP = 150;
const radius = (n) => (n.relation === 'Patient' ? 22 : n.circle === 'close' ? 18 : n.relation ? 15 : 7);
const colorOf = (n) => (n.relation === 'Patient' ? COLOR.patient : n.relation ? COLOR[n.group] || COLOR.family : COLOR.theme);
const LINK = { family: [120, 0.3], spouse: [58, 0.9], parent: [105, 0.55], sibling: [90, 0.35], friend: [150, 0.12], care: [150, 0.12], about: [82, 0.15] };

function Canvas({ nodes, edges, selected, onSelect, act, reveal, born, height }) {
  const wrap = useRef(null); const canvas = useRef(null); const sim = useRef(null);
  const items = useRef({ nodes: [], links: [] }); const pos = useRef(new Map());
  const view = useRef({ k: 1, x: 0, y: 0 });
  const st = useRef({ selected, act, reveal, born, hover: null, size: { w: 600, h: 400 }, drag: null, moved: false, fitted: false });
  st.current.selected = selected; st.current.act = act; st.current.reveal = reveal; st.current.born = born;
  // photos are fetched once each and drawn inside the person's circle
  const imgs = useRef(new Map());
  useEffect(() => {
    for (const n of nodes) {
      if (!n.photoId || imgs.current.has(n.photoId)) continue;
      imgs.current.set(n.photoId, null);
      photoUrl(n.photoId).then((u) => { const im = new Image(); im.onload = () => imgs.current.set(n.photoId, im); im.src = u; }).catch(() => {});
    }
  }, [nodes]);

  useEffect(() => {
    const ns = nodes.map((n) => {
      let p = pos.current.get(n.id);
      if (!p) {
        const partner = (n.added || pos.current.size > 0) ? edges.map((e) => (e.source === n.id ? e.target : e.target === n.id ? e.source : null)).filter(Boolean).map((o) => pos.current.get(o)).find(Boolean) : null;
        p = partner ? { x: partner.x + (Math.random() - 0.5) * 50, y: partner.y + (Math.random() - 0.5) * 50 } : { x: (Math.random() - 0.5) * 500, y: (n.gen ?? 0) * GAP + (Math.random() - 0.5) * 40 };
      }
      return { ...n, ...p, r: radius(n) };
    });
    const ls = edges.map((e) => ({ ...e }));
    items.current = { nodes: ns, links: ls };
    sim.current?.stop();
    const s = forceSimulation(ns)
      .force('link', forceLink(ls).id((d) => d.id).distance((l) => (LINK[l.type] || [100])[0]).strength((l) => (LINK[l.type] || [0, 0.2])[1]))
      .force('charge', forceManyBody().strength((d) => (d.relation ? -560 : -90)).distanceMax(520))
      .force('gen', forceY((d) => (d.relation ? d.gen * GAP : 0)).strength((d) => (d.relation ? 0.95 : 0.02)))
      .force('side', forceX((d) => (d.group === 'care' ? 430 : 0)).strength((d) => (d.relation ? (d.group === 'care' ? 0.09 : 0.03) : 0.02)))
      .force('collide', forceCollide().radius((d) => d.r + (d.relation ? 36 : 8)))
      .alpha(pos.current.size ? 0.7 : 1).alphaDecay(0.03)
      .on('end', () => { if (!st.current.moved) fit(); })
      .on('tick', () => { for (const n of items.current.nodes) pos.current.set(n.id, { x: n.x, y: n.y }); if (!st.current.fitted && s.alpha() < 0.5) { st.current.fitted = true; fit(); } });
    sim.current = s;
    return () => s.stop();
  }, [nodes, edges]); // eslint-disable-line react-hooks/exhaustive-deps

  function fit() {
    const { w, h } = st.current.size; const ns = items.current.nodes; if (!ns.length) return;
    const xs = ns.map((n) => n.x); const ys = ns.map((n) => n.y);
    const x0 = Math.min(...xs) - 60; const x1 = Math.max(...xs) + 60; const y0 = Math.min(...ys) - 60; const y1 = Math.max(...ys) + 60;
    const k = Math.max(0.35, Math.min(1.6, Math.min(w / (x1 - x0), h / (y1 - y0))));
    view.current = { k, x: w / 2 - ((x0 + x1) / 2) * k, y: h / 2 - ((y0 + y1) / 2) * k };
  }

  useEffect(() => {
    const el = wrap.current; if (!el) return undefined;
    const ro = new ResizeObserver(() => { const r = el.getBoundingClientRect(); st.current.size = { w: Math.max(200, r.width), h: Math.max(240, r.height) }; if (!st.current.fitted) view.current = { k: 0.8, x: r.width / 2, y: r.height / 2 }; });
    ro.observe(el); return () => ro.disconnect();
  }, []);

  // draw every frame: the glow and the newly added person animate
  useEffect(() => {
    let raf = 0;
    const frame = (t) => {
      raf = requestAnimationFrame(frame);
      const c = canvas.current; if (!c) return;
      const { w, h } = st.current.size; const dpr = window.devicePixelRatio || 1;
      if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
      const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
      const { k, x, y } = view.current; const { selected: sel, act: A, reveal: R, hover, born: B } = st.current;
      const lit = (id) => (A && A.has(id) && A.get(id).hop <= R ? A.get(id) : null);

      // generation guides, in screen space so the words stay readable
      g.font = '12px system-ui, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'middle';
      for (const gen of [...new Set(items.current.nodes.filter((n) => n.relation).map((n) => n.gen))]) {
        const ys = gen * GAP * k + y; g.strokeStyle = 'rgba(255,255,255,0.06)'; g.setLineDash([3, 6]); g.beginPath(); g.moveTo(0, ys); g.lineTo(w, ys); g.stroke(); g.setLineDash([]);
        g.fillStyle = 'rgba(255,255,255,0.38)'; g.fillText(GEN_LABEL[gen] ?? `Generation ${gen}`, 10, ys - 10);
      }
      g.save(); g.translate(x, y); g.scale(k, k);
      for (const l of items.current.links) {
        const a = lit(l.source.id); const b = lit(l.target.id);
        const flow = a && b && (b.via === l.source.id || a.via === l.target.id);
        const dim = A && !flow;
        g.lineCap = 'round';
        if (flow) { const v = Math.max(a.a, b.a); g.strokeStyle = `rgba(255,205,110,${0.35 + v * 0.65})`; g.lineWidth = (2 + v * 3) / k; g.setLineDash([]); }
        else if (l.type === 'spouse') { g.strokeStyle = dim ? 'rgba(232,160,191,0.18)' : '#E8A0BF'; g.lineWidth = 3 / k; g.setLineDash([]); }
        else if (l.type === 'parent') { g.strokeStyle = dim ? 'rgba(160,172,186,0.15)' : 'rgba(160,172,186,0.7)'; g.lineWidth = 1.5 / k; g.setLineDash([]); }
        else if (l.type === 'sibling' || l.type === 'family') { g.strokeStyle = dim ? 'rgba(160,172,186,0.15)' : 'rgba(160,172,186,0.7)'; g.lineWidth = 1.5 / k; g.setLineDash([6 / k, 4 / k]); }
        else if (l.type === 'about') { g.strokeStyle = dim ? 'rgba(196,181,253,0.06)' : 'rgba(196,181,253,0.28)'; g.lineWidth = 1 / k; g.setLineDash([]); }
        else { g.strokeStyle = dim ? 'rgba(111,208,192,0.15)' : 'rgba(111,208,192,0.7)'; g.lineWidth = 1.6 / k; g.setLineDash([2 / k, 5 / k]); }
        g.beginPath(); g.moveTo(l.source.x, l.source.y); g.lineTo(l.target.x, l.target.y); g.stroke();
      }
      g.setLineDash([]);
      for (const n of items.current.nodes) {
        const s = lit(n.id); const dim = A && !s;
        if (s) { const gl = n.r + 10 + s.a * 22; const grad = g.createRadialGradient(n.x, n.y, n.r, n.x, n.y, gl); grad.addColorStop(0, `rgba(255,205,110,${0.15 + s.a * 0.55})`); grad.addColorStop(1, 'rgba(255,205,110,0)'); g.fillStyle = grad; g.beginPath(); g.arc(n.x, n.y, gl, 0, Math.PI * 2); g.fill(); }
        g.globalAlpha = dim ? 0.28 : 1;
        g.beginPath(); g.arc(n.x, n.y, n.r, 0, Math.PI * 2);
        if (n.passed) { g.fillStyle = '#1b1a18'; g.fill(); g.strokeStyle = colorOf(n); g.lineWidth = 2 / k; g.setLineDash([4 / k, 3 / k]); g.stroke(); g.setLineDash([]); }
        else { g.fillStyle = colorOf(n); g.fill(); }
        const im = n.photoId ? imgs.current.get(n.photoId) : null;
        if (im) { g.save(); g.beginPath(); g.arc(n.x, n.y, n.r - 1.5, 0, Math.PI * 2); g.clip(); const sz = Math.min(im.width, im.height); g.drawImage(im, (im.width - sz) / 2, (im.height - sz) / 2, sz, sz, n.x - n.r, n.y - n.r, n.r * 2, n.r * 2); g.restore(); }
        if (n.circle) { g.strokeStyle = n.circle === 'close' ? '#E7C27A' : '#6FD0C0'; g.lineWidth = 2.5 / k; g.setLineDash(n.circle === 'carer' ? [3 / k, 3 / k] : []); g.beginPath(); g.arc(n.x, n.y, n.r + 1.5 / k, 0, Math.PI * 2); g.stroke(); g.setLineDash([]); }
        if (n.id === sel || n.id === hover) { g.strokeStyle = '#fff'; g.lineWidth = 2.5 / k; g.beginPath(); g.arc(n.x, n.y, n.r + 3 / k, 0, Math.PI * 2); g.stroke(); }
        if (s) { g.strokeStyle = '#FFD27A'; g.lineWidth = 2 / k; g.beginPath(); g.arc(n.x, n.y, n.r + 2 / k, 0, Math.PI * 2); g.stroke(); }
        if (B && B.id === n.id) { const age = (t - B.at) / 1400; if (age < 1) { g.strokeStyle = `rgba(134,212,160,${1 - age})`; g.lineWidth = 3 / k; g.beginPath(); g.arc(n.x, n.y, n.r + age * 46, 0, Math.PI * 2); g.stroke(); } }
        g.globalAlpha = 1;
      }
      g.font = `${12 / k}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'top';
      for (const n of items.current.nodes) {
        const s = lit(n.id); const show = n.relation || n.id === sel || n.id === hover || s || k > 1.2;
        if (!show) continue;
        const text = n.passed ? `${n.label} †` : n.label; const dim = A && !s && n.id !== sel;
        g.lineWidth = 3 / k; g.strokeStyle = 'rgba(24,23,21,0.9)'; g.strokeText(text, n.x, n.y + n.r + 4 / k);
        g.fillStyle = dim ? 'rgba(216,213,207,0.4)' : n.id === sel || s ? '#ffffff' : '#d8d5cf'; g.fillText(text, n.x, n.y + n.r + 4 / k);
        if (n.relation && (k > 0.7) && !dim) { g.font = `${10.5 / k}px system-ui, sans-serif`; g.fillStyle = 'rgba(216,213,207,0.55)'; g.fillText(n.designation || n.relation, n.x, n.y + n.r + 18 / k); g.font = `${12 / k}px system-ui, sans-serif`; }
      }
      g.restore();
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, []);

  const toGraph = (e) => { const r = canvas.current.getBoundingClientRect(); const { k, x, y } = view.current; return { px: e.clientX - r.left, py: e.clientY - r.top, gx: (e.clientX - r.left - x) / k, gy: (e.clientY - r.top - y) / k }; };
  const pick = (gx, gy) => { let best = null; let bd = Infinity; const k = view.current.k; for (const n of items.current.nodes) { const d = Math.hypot(n.x - gx, n.y - gy); if (d < n.r + 6 / k && d < bd) { best = n; bd = d; } } return best; };
  const down = (e) => { const p = toGraph(e); const n = pick(p.gx, p.gy); canvas.current.setPointerCapture(e.pointerId); st.current.drag = { node: n, moved: false, sx: p.px, sy: p.py, vx: view.current.x, vy: view.current.y }; if (n) { n.fx = n.x; n.fy = n.y; sim.current?.alphaTarget(0.25).restart(); } };
  const move = (e) => {
    const p = toGraph(e); const d = st.current.drag;
    if (d) { if (Math.hypot(p.px - d.sx, p.py - d.sy) > 3) d.moved = true; if (d.node) { d.node.fx = p.gx; d.node.fy = p.gy; } else if (d.moved) { view.current.x = d.vx + (p.px - d.sx); view.current.y = d.vy + (p.py - d.sy); st.current.moved = true; } return; }
    const n = pick(p.gx, p.gy); st.current.hover = n ? n.id : null; canvas.current.style.cursor = n ? 'pointer' : 'grab';
  };
  const up = () => { const d = st.current.drag; st.current.drag = null; if (!d) return; if (d.node) { d.node.fx = null; d.node.fy = null; sim.current?.alphaTarget(0); if (!d.moved) onSelect(d.node.id); } };
  useEffect(() => {
    const c = canvas.current;
    const wheel = (e) => { e.preventDefault(); const p = toGraph(e); const k = Math.max(0.25, Math.min(4, view.current.k * (e.deltaY < 0 ? 1.12 : 1 / 1.12))); view.current = { k, x: p.px - p.gx * k, y: p.py - p.gy * k }; st.current.moved = true; };
    c.addEventListener('wheel', wheel, { passive: false }); return () => c.removeEventListener('wheel', wheel);
  }, []);

  return (
    <div ref={wrap} className="relative rounded-xl overflow-hidden" style={{ height, background: '#1b1a18' }}>
      <canvas ref={canvas} className="absolute inset-0 w-full h-full touch-none" style={{ cursor: 'grab' }} role="img" aria-label="Family web of the people in the patient's life"
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={() => { st.current.hover = null; }} />
      <div className="absolute right-2 top-2 flex flex-col gap-1.5">
        {[['+', () => { view.current.k = Math.min(4, view.current.k * 1.25); st.current.moved = true; }, 'Zoom in'], ['−', () => { view.current.k = Math.max(0.25, view.current.k / 1.25); st.current.moved = true; }, 'Zoom out'], ['⤢', () => { st.current.moved = false; fit(); }, 'Fit the web']].map(([l, f, a]) => (
          <button key={l} type="button" aria-label={a} onClick={f} className="h-8 w-8 rounded-md bg-white/10 text-white hover:bg-white/20">{l}</button>
        ))}
      </div>
      <div className="absolute left-3 bottom-3 flex flex-wrap gap-x-4 gap-y-1 text-[0.7rem] text-white/60">
        <span><i className="inline-block h-0.5 w-5 align-middle" style={{ background: '#E8A0BF' }} /> married</span>
        <span><i className="inline-block h-0.5 w-5 align-middle bg-white/50" /> parent and child</span>
        <span><i className="inline-block h-0.5 w-5 align-middle border-t border-dashed border-white/50" /> brother or sister</span>
        <span><i className="inline-block h-0.5 w-5 align-middle border-t border-dotted" style={{ borderColor: '#6FD0C0' }} /> friends and care</span>
        <span><i className="inline-block h-2.5 w-2.5 rounded-full align-middle border-2" style={{ borderColor: '#E7C27A' }} /> close family</span>
        <span><i className="inline-block h-2.5 w-2.5 rounded-full align-middle border-2 border-dashed" style={{ borderColor: '#6FD0C0' }} /> assigned carer</span>
        <span>† passed away</span>
      </div>
    </div>
  );
}

const sampleFam = () => ({ people: SAMPLE.people.map((p) => ({ ...p })), themes: SAMPLE.themes.map((t) => ({ ...t })), edges: SAMPLE.edges.map((e) => ({ ...e })) });
const SAY = { spouse: 'Spouse', child: 'Child', parent: 'Parent', sibling: 'Sibling', friend: 'Friend', carer: 'Carer', doctor: 'Doctor' };

export default function FamilyWeb({ pid, canAdd = false }) {
  const [fam, setFam] = useState({ people: [], themes: [], edges: [] });
  const [loaded, setLoaded] = useState(false);
  const [sample, setSample] = useState(false); // the example family, for when nobody has been added yet
  const [selected, setSelected] = useState('patient');
  const [themes, setThemes] = useState(true);
  const [query, setQuery] = useState('');
  const [act, setAct] = useState(null);
  const [reveal, setReveal] = useState(0);
  const [born, setBorn] = useState(null);
  const [toast, setToast] = useState(null);
  const [form, setForm] = useState({ name: '', relation: 'child', passed: false });

  // The web is worked out from the patient's records. Look again now and then, so new people, places and diary lines appear by themselves.
  const known = useRef(null);
  const load = useCallback(async () => {
    try {
      const d = await api.get(`/api/patients/${pid}/family-web`);
      const ids = new Set(d.people.map((p) => p.id));
      if (known.current) { const fresh = d.people.filter((p) => !known.current.has(p.id)); if (fresh.length) { setBorn({ id: fresh[fresh.length - 1].id, at: performance.now() }); setToast({ tone: 'sage', t: `${fresh.map((p) => p.label).join(', ')} joined the web.` }); } }
      known.current = ids; setFam((cur) => (JSON.stringify(cur) === JSON.stringify(d) ? cur : { people: d.people, themes: d.themes, edges: d.edges })); setLoaded(true);
    } catch { setLoaded(true); }
  }, [pid]);
  useEffect(() => {
    if (sample) return undefined;
    load(); const t = setInterval(load, 12000); const vis = () => { if (document.visibilityState === 'visible') load(); };
    document.addEventListener('visibilitychange', vis); return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); };
  }, [load, sample]);
  const empty = loaded && !sample && fam.people.length <= 1;
  const showSample = () => { setSample(true); setFam(sampleFam()); setSelected('lakshmi'); setAct(null); setToast(null); };
  const showReal = () => { setSample(false); known.current = null; setFam({ people: [], themes: [], edges: [] }); setSelected('patient'); setAct(null); setToast(null); };

  const all = useMemo(() => [...fam.people, ...fam.themes], [fam]);
  const byId = useMemo(() => new Map(all.map((n) => [n.id, n])), [all]);
  const nodes = useMemo(() => (themes ? all : fam.people), [all, fam, themes]);
  const edges = useMemo(() => { const ids = new Set(nodes.map((n) => n.id)); return fam.edges.filter((e) => ids.has(e.source) && ids.has(e.target)); }, [fam, nodes]);
  const pool = useMemo(() => (act ? contextPool(all, fam.edges, act, { limit: 10 }) : []), [act, all, fam]);
  const sel = byId.get(selected);
  const members = useMemo(() => fam.people.filter((p) => p.relation && p.relation !== 'Patient'), [fam]);

  // the glow spreads one step at a time
  useEffect(() => {
    if (!act) return undefined;
    const top = Math.max(...[...act.values()].map((s) => s.hop));
    setReveal(0);
    let h = 0; const t = setInterval(() => { h += 1; setReveal(h); if (h >= top) clearInterval(t); }, 520);
    return () => clearInterval(t);
  }, [act]);

  const ask = useCallback((text) => {
    const q = (text ?? query).trim(); if (!q) return;
    setQuery(q);
    const seeds = matchSeeds(q, all);
    if (!seeds.length) { setAct(null); setToast({ tone: 'gold', t: 'Nothing in the web matches that. Try a name, a relation, or something like the garden or tea.' }); return; }
    setToast(null); setAct(spread(fam.edges, seeds));
    setSelected(seeds.sort((a, b) => b.score - a.score)[0].id);
  }, [query, all, fam]);

  const add = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) return setToast({ tone: 'terra', t: 'Enter a name.' });
    if (!sample) { // a real person: saved as a contact, and the web places them from the words of the relationship
      const patientNode = fam.people.find((p) => p.relation === 'Patient');
      const rel = `${SAY[form.relation]}${sel && sel.id !== patientNode?.id && sel.contactId ? ` of ${sel.label}` : ''}${form.passed ? ', late' : ''}`;
      try {
        await api.post(`/api/patients/${pid}/contacts`, { name: form.name.trim(), relationship: rel.slice(0, 60), circle: form.relation === 'carer' || form.relation === 'doctor' ? 'carer' : ['friend'].includes(form.relation) ? 'other' : 'close' });
        setForm({ ...form, name: '', passed: false }); await load();
      } catch (er) { setToast({ tone: 'terra', t: er.message }); }
      return undefined;
    }
    try {
      const out = addPerson(fam, { name: form.name, relation: form.relation, toId: selected, passed: form.passed });
      setFam(out.state); setSelected(out.id); setBorn({ id: out.id, at: performance.now() }); setAct(null);
      setToast({ tone: 'sage', t: `Added ${form.name.trim()}. Connected to ${out.linked.join(', ')}.` }); setForm({ ...form, name: '', passed: false });
    } catch { setToast({ tone: 'terra', t: 'Pick a person in the web first.' }); }
  };
  const reset = () => { setFam(sampleFam()); setAct(null); setSelected('lakshmi'); setToast(null); };
  const links = fam.edges.filter((e) => e.source === selected || e.target === selected).map((e) => ({ n: byId.get(e.source === selected ? e.target : e.source), type: e.type })).filter((x) => x.n);
  const contextText = pool.map((r) => `[${r.a.toFixed(2)}] ${r.line}`).join('\n');

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="mr-auto"><H2 hint="The people in a life, and what connects them. Ask a question and watch the glow spread: what lights up is the pool of context an AI model would be given.">Family web</H2></div>
        <label className="flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="h-5 w-5 accent-[var(--c-terra)]" checked={themes} onChange={(e) => setThemes(e.target.checked)} />Show memories and themes</label>
        {sample ? <><Btn kind="ghost" onClick={reset}>Reset the example</Btn><Btn kind="ghost" onClick={showReal}>Back to their family</Btn></> : <Btn kind="ghost" onClick={load}>Refresh</Btn>}
      </div>
      {sample
        ? <Notice tone="gold">An example family, to try things out. Nothing you add here is saved.</Notice>
        : <p className="text-sm text-muted">Built from the patient file: the people, places and likes, with what the memories and diary say about each person. It grows by itself as records are added.</p>}
      {empty && (
        <Card className="p-6 text-center space-y-3">
          <p className="font-display text-xl font-bold">No family in the web yet</p>
          <p className="text-muted">{canAdd ? 'Add people from the form on the right, or in the People tab. Say how they are related (a daughter, a neighbour, "Meera’s son") and they are placed and connected for you.' : 'People appear here once the Memora team adds them to the patient file.'}</p>
          <Btn kind="ghost" onClick={showSample}>See an example family</Btn>
        </Card>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="space-y-3">
          <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); ask(); }}>
            <input className="input" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Ask the web, for example: who brings the flowers?" aria-label="Ask the family web" />
            <Btn type="submit">Ask</Btn>
            {act && <Btn kind="ghost" type="button" onClick={() => { setAct(null); setQuery(''); }}>Clear</Btn>}
          </form>
          <Card className="p-2"><Canvas nodes={nodes} edges={edges} selected={selected} onSelect={setSelected} act={act} reveal={reveal} born={born} height={560} /></Card>
          <p className="text-xs text-muted">Scroll to zoom, drag the background to move, drag a person to pull them. Click a person to select them; the new person you add is connected to the selected one.</p>
        </div>

        <div className="space-y-4">
          {members.length > 0 && (
            <Card className="p-5 space-y-4">
              <p className="font-display text-xl font-bold">Family and carers <span className="text-muted font-normal text-base">({members.length})</span></p>
              {[['Close family', members.filter((p) => p.circle === 'close' || (!p.circle && p.group === 'family'))], ['Carers', members.filter((p) => p.circle === 'carer' || (!p.circle && p.group === 'care' && p.circle !== 'close'))], ['Others', members.filter((p) => p.circle === 'other')]].filter(([, l]) => l.length).map(([title, l]) => (
                <div key={title}>
                  <p className="label">{title}</p>
                  <ul className="space-y-1.5">
                    {l.map((p) => (
                      <li key={p.id}>
                        <button type="button" onClick={() => setSelected(p.id)} className={`flex w-full items-center gap-3 rounded-lg border px-3 py-2 text-left hover:border-terra ${p.id === selected ? 'border-terra bg-tterra' : 'border-line bg-card'}`}>
                          <Avatar photoId={p.photoId} name={p.label} size={40} />
                          <span className="min-w-0"><span className="block font-semibold truncate">{p.label}{p.passed ? ' †' : ''}</span><span className="block text-sm text-muted truncate">{[...new Set([p.relation, p.designation].filter(Boolean))].join(' · ')}</span></span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </Card>
          )}
          {act && (
            <Card className="p-5 space-y-3">
              <div><p className="font-display text-xl font-bold">The context pool</p><p className="text-sm text-muted">{pool.length} lit, strongest first. The glow starts where the question points and weakens with every link it crosses.</p></div>
              <ul className="space-y-2">
                {pool.map((r) => (
                  <li key={r.id}>
                    <button type="button" onClick={() => setSelected(r.id)} className="w-full rounded-lg border border-line bg-card px-3 py-2 text-left hover:border-terra">
                      <span className="flex items-center gap-2"><Chip tone={r.kind === 'person' ? 'sage' : 'plain'}>{r.kind === 'person' ? 'Person' : 'Theme'}</Chip><span className="font-semibold">{r.label}</span><span className="ml-auto text-xs tabular-nums text-muted">{r.a.toFixed(2)}</span></span>
                      <span className="mt-1.5 block h-1.5 rounded-full bg-line overflow-hidden"><span className="block h-full" style={{ width: `${r.a * 100}%`, background: '#E7A93B' }} /></span>
                      <span className="mt-1 block text-xs text-muted">{r.hop === 0 ? `Asked about directly: ${r.why}` : `via ${r.path.join(' → ')}`}</span>
                    </button>
                  </li>
                ))}
              </ul>
              <div>
                <p className="label">What the AI would be given</p>
                <pre className="whitespace-pre-wrap rounded-lg bg-sand p-3 text-xs leading-relaxed max-h-56 overflow-y-auto">{contextText}</pre>
                <button type="button" className="mt-1 text-sm font-semibold text-terra hover:underline" onClick={() => navigator.clipboard?.writeText(contextText)}>Copy</button>
              </div>
            </Card>
          )}

          {sel && (
            <Card className="p-5 space-y-3">
              <div className="flex flex-wrap items-center gap-2"><Chip tone={sel.relation ? 'sage' : 'plain'}>{sel.relation || 'Theme'}</Chip>{sel.passed && <Chip tone="terra">Passed away{typeof sel.passed === 'number' ? ` ${sel.passed}` : ''}</Chip>}{sel.added && <Chip tone="gold">Added just now</Chip>}</div>
              <div className="flex items-center gap-3">
                {sel.relation && <Avatar photoId={sel.photoId} name={sel.label} size={64} />}
                <div><h3 className="font-display text-2xl font-bold leading-tight">{sel.label}</h3>
                  {sel.designation && <p className="text-muted font-semibold">{sel.designation}</p>}</div>
              </div>
              {sel.circle && <Chip tone={sel.circle === 'close' ? 'gold' : 'sage'}>{sel.circle === 'close' ? 'Close family' : 'Assigned carer'}</Chip>}
              {sel.facts?.length ? <ul className="list-disc pl-5 space-y-1">{sel.facts.map((f) => <li key={f}>{f}</li>)}</ul> : sel.relation ? <p className="text-sm text-muted">Nothing recorded about them yet.</p> : null}
              <div><p className="label">Connected to ({links.length})</p>
                <div className="flex flex-wrap gap-2">{links.map(({ n, type }) => <button key={`${n.id}-${type}`} type="button" onClick={() => setSelected(n.id)} className="rounded-full border border-line bg-card px-3 py-1 text-sm font-semibold hover:border-terra">{n.label}<span className="ml-1.5 text-xs text-muted">{type === 'parent' ? 'family' : type}</span></button>)}</div>
              </div>
            </Card>
          )}

          {(sample || canAdd) && <Card className="p-5 space-y-3">
            <div><p className="font-display text-xl font-bold">Add a person</p><p className="text-sm text-muted">To {sel ? <b>{sel.label}</b> : 'the selected person'}. They are placed in the right generation and joined to the people they would be connected to.</p></div>
            <form className="space-y-3" onSubmit={add}>
              <input className="input" placeholder="Name" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} aria-label="Name of the new person" />
              <select className="input" value={form.relation} onChange={(e) => setForm({ ...form, relation: e.target.value })} aria-label="Relationship">
                {Object.entries(RELATIONS).map(([k, r]) => <option key={k} value={k}>{r.label}</option>)}
              </select>
              <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5 accent-[var(--c-terra)]" checked={form.passed} onChange={(e) => setForm({ ...form, passed: e.target.checked })} />Has passed away</label>
              <Btn type="submit">Add to the web</Btn>
            </form>
          </Card>}
          {toast && <Notice tone={toast.tone}>{toast.t}</Notice>}
        </div>
      </div>
    </div>
  );
}
