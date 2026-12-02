import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Snapshot from './Snapshot.jsx';
import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation } from 'd3-force';
import { api } from '../api.js';
import { Btn, Card, Chip, H2, Notice, dateTime } from '../ui.jsx';

// The people web: everyone the patient meets or talks about day to day, apart from the family web. A name noticed in the diary, a spoken
// note or a memory becomes one individual here; everything said or captured about them later is gathered under them. A person checks
// each one: keep them, or say they are not a person at all. The team can add someone to People so they join the family web too.
const COLORS = { noticed: '#3DDC84', confirmed: '#7DB7F0', family: '#C4B5FD', patient: '#F4A261' };
const radius = (p) => (p.id === 'patient' ? 22 : 9 + Math.min(p.mentions || 1, 8) * 1.6);
const colorOf = (p) => (p.id === 'patient' ? COLORS.patient : p.contact_id ? COLORS.family : COLORS[p.status] || COLORS.confirmed);

function Canvas({ people, links, selected, onSelect, patientName, height }) {
  const wrap = useRef(null); const canvas = useRef(null); const sim = useRef(null);
  const items = useRef({ nodes: [], links: [] }); const pos = useRef(new Map()); const view = useRef({ k: 1, x: 0, y: 0 });
  const st = useRef({ selected, size: { w: 600, h: 400 }, drag: null, hover: null });
  st.current.selected = selected;

  useEffect(() => {
    const ns = [{ id: 'patient', name: patientName, mentions: 6, fx: 0, fy: 0, x: 0, y: 0 }, ...people.map((p) => ({ ...p, id: String(p.id), ...(pos.current.get(String(p.id)) || { x: (Math.random() - 0.5) * 300, y: (Math.random() - 0.5) * 300 }) }))];
    const ids = new Set(ns.map((n) => n.id));
    const ls = [...people.map((p) => ({ source: 'patient', target: String(p.id), type: 'met' })), ...links.filter((l) => ids.has(String(l.a_id)) && ids.has(String(l.b_id))).map((l) => ({ source: String(l.a_id), target: String(l.b_id), type: l.type }))];
    items.current = { nodes: ns, links: ls };
    sim.current?.stop();
    sim.current = forceSimulation(ns).force('link', forceLink(ls).id((d) => d.id).distance((l) => (l.type === 'met' ? 130 : 70)).strength((l) => (l.type === 'met' ? 0.25 : 0.6)))
      .force('charge', forceManyBody().strength(-260)).force('collide', forceCollide().radius((d) => radius(d) + 22)).force('center', forceCenter(0, 0).strength(0.02))
      .alpha(0.9).alphaDecay(0.04).on('tick', () => { for (const n of items.current.nodes) pos.current.set(n.id, { x: n.x, y: n.y }); });
    return () => sim.current?.stop();
  }, [people, links, patientName]);

  useEffect(() => {
    const el = wrap.current; if (!el) return undefined;
    const ro = new ResizeObserver(() => { const r = el.getBoundingClientRect(); st.current.size = { w: Math.max(200, r.width), h: Math.max(240, r.height) }; view.current = { k: 1, x: r.width / 2, y: r.height / 2 }; });
    ro.observe(el); return () => ro.disconnect();
  }, []);

  const draw = useCallback(() => {
    const c = canvas.current; if (!c) return;
    const { w, h } = st.current.size; const dpr = window.devicePixelRatio || 1;
    if (c.width !== Math.round(w * dpr) || c.height !== Math.round(h * dpr)) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); }
    const g = c.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, w, h);
    const { k, x, y } = view.current; g.save(); g.translate(x, y); g.scale(k, k);
    const sel = st.current.selected;
    for (const l of items.current.links) {
      const hot = sel && (l.source.id === sel || l.target.id === sel);
      g.strokeStyle = l.type === 'met' ? (hot ? 'rgba(255,255,255,0.7)' : 'rgba(200,200,200,0.16)') : hot ? '#FFD27A' : 'rgba(255,210,122,0.45)';
      g.lineWidth = (l.type === 'met' ? 1 : 2) / k; g.setLineDash(l.type === 'mentioned together' ? [4 / k, 4 / k] : []);
      g.beginPath(); g.moveTo(l.source.x, l.source.y); g.lineTo(l.target.x, l.target.y); g.stroke();
      if (l.type !== 'met' && l.type !== 'mentioned together') { g.setLineDash([]); g.font = `${11 / k}px system-ui, sans-serif`; g.fillStyle = 'rgba(255,210,122,0.9)'; g.textAlign = 'center'; g.fillText(l.type, (l.source.x + l.target.x) / 2, (l.source.y + l.target.y) / 2 - 4 / k); }
    }
    g.setLineDash([]);
    for (const n of items.current.nodes) {
      const r = radius(n);
      g.beginPath(); g.arc(n.x, n.y, r, 0, Math.PI * 2); g.fillStyle = colorOf(n); g.fill();
      if (n.id === sel || n.id === st.current.hover) { g.strokeStyle = '#fff'; g.lineWidth = 2.5 / k; g.beginPath(); g.arc(n.x, n.y, r + 3 / k, 0, Math.PI * 2); g.stroke(); }
      g.font = `${12 / k}px system-ui, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'top'; g.lineWidth = 3 / k; g.strokeStyle = 'rgba(24,23,21,0.9)';
      g.strokeText(n.name, n.x, n.y + r + 4 / k); g.fillStyle = '#e8e5df'; g.fillText(n.name, n.x, n.y + r + 4 / k);
    }
    g.restore();
  }, []);
  useEffect(() => { let raf = 0; const loop = () => { raf = requestAnimationFrame(loop); draw(); }; loop(); return () => cancelAnimationFrame(raf); }, [draw]);

  const to = (e) => { const r = canvas.current.getBoundingClientRect(); const { k, x, y } = view.current; return { px: e.clientX - r.left, py: e.clientY - r.top, gx: (e.clientX - r.left - x) / k, gy: (e.clientY - r.top - y) / k }; };
  const pick = (gx, gy) => items.current.nodes.find((n) => Math.hypot(n.x - gx, n.y - gy) < radius(n) + 6) || null;
  const down = (e) => { const p = to(e); const n = pick(p.gx, p.gy); canvas.current.setPointerCapture(e.pointerId); st.current.drag = { node: n, moved: false, sx: p.px, sy: p.py, vx: view.current.x, vy: view.current.y }; if (n && n.id !== 'patient') { n.fx = n.x; n.fy = n.y; sim.current?.alphaTarget(0.25).restart(); } };
  const move = (e) => {
    const p = to(e); const d = st.current.drag;
    if (d) { if (Math.hypot(p.px - d.sx, p.py - d.sy) > 3) d.moved = true; if (d.node && d.node.id !== 'patient') { d.node.fx = p.gx; d.node.fy = p.gy; } else if (!d.node && d.moved) { view.current.x = d.vx + (p.px - d.sx); view.current.y = d.vy + (p.py - d.sy); } return; }
    const n = pick(p.gx, p.gy); st.current.hover = n ? n.id : null; canvas.current.style.cursor = n ? 'pointer' : 'grab';
  };
  const up = () => { const d = st.current.drag; st.current.drag = null; if (!d) return; if (d.node) { if (d.node.id !== 'patient') { d.node.fx = null; d.node.fy = null; } sim.current?.alphaTarget(0); if (!d.moved && d.node.id !== 'patient') onSelect(d.node.id); } };
  useEffect(() => {
    const c = canvas.current;
    const wheel = (e) => { e.preventDefault(); const p = to(e); const k = Math.max(0.3, Math.min(3, view.current.k * (e.deltaY < 0 ? 1.12 : 1 / 1.12))); view.current = { k, x: p.px - p.gx * k, y: p.py - p.gy * k }; };
    c.addEventListener('wheel', wheel, { passive: false }); return () => c.removeEventListener('wheel', wheel);
  }, []);

  return (
    <div ref={wrap} className="relative rounded-xl overflow-hidden" style={{ height, background: '#1b1a18' }}>
      <canvas ref={canvas} className="absolute inset-0 w-full h-full touch-none" role="img" aria-label="Web of the people the patient meets day to day" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={() => { st.current.hover = null; }} />
      <div className="absolute left-3 bottom-3 flex flex-wrap gap-x-4 gap-y-1 text-[0.7rem] text-white/60">
        <span><i className="inline-block h-2.5 w-2.5 rounded-full align-middle" style={{ background: COLORS.noticed }} /> waiting for a person to check</span>
        <span><i className="inline-block h-2.5 w-2.5 rounded-full align-middle" style={{ background: COLORS.confirmed }} /> confirmed</span>
        <span><i className="inline-block h-2.5 w-2.5 rounded-full align-middle" style={{ background: COLORS.family }} /> also in the family web</span>
      </div>
    </div>
  );
}

export default function PeopleWeb({ pid, patientName = 'The patient', canAddPeople = false }) {
  const [data, setData] = useState({ people: [], links: [] });
  const [loaded, setLoaded] = useState(false);
  const [selected, setSelected] = useState(null);
  const [msg, setMsg] = useState(null);
  const load = useCallback(async () => { try { const d = await api.get(`/api/patients/${pid}/acquaintances`); setData((cur) => (JSON.stringify(cur) === JSON.stringify(d) ? cur : d)); } catch { /* keep what is shown */ } setLoaded(true); }, [pid]);
  useEffect(() => { load(); const t = setInterval(load, 12000); const vis = () => { if (document.visibilityState === 'visible') load(); }; document.addEventListener('visibilitychange', vis); return () => { clearInterval(t); document.removeEventListener('visibilitychange', vis); }; }, [load]);
  const people = data.people; const sel = people.find((p) => String(p.id) === String(selected)) || null;
  const today = useMemo(() => people.filter((p) => p.last_seen && new Date(p.last_seen).toDateString() === new Date().toDateString()), [people]);
  const act = async (p, verb) => {
    setMsg(null);
    try { await api.post(`/api/acquaintances/${p.id}/${verb}`); if (verb === 'dismiss') setSelected(null); if (verb === 'promote') setMsg({ tone: 'sage', t: `${p.name} was added to People. They now appear in the family web too.` }); await load(); }
    catch (e) { setMsg({ tone: 'terra', t: e.message }); }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-3"><div className="mr-auto"><H2 hint="Everyone the patient meets or talks about day to day, apart from the family. A name noticed once becomes one person here, and everything said about them later is gathered under them.">People web</H2></div><Btn kind="ghost" onClick={load}>Refresh</Btn></div>
      {msg && <Notice tone={msg.tone}>{msg.t}</Notice>}
      {loaded && !people.length ? (
        <Card className="p-8 text-center text-muted">No one yet. When the patient mentions someone new, in the diary or by voice (for example “I met a new person named Rohan”), they appear here.</Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <div className="space-y-3">
            <Card className="p-2"><Canvas people={people} links={data.links} selected={selected ? String(selected) : null} onSelect={setSelected} patientName={patientName} height={520} /></Card>
            <p className="text-xs text-muted">Bigger circles are people named more often. Yellow lines say how two people are related, as written. Click a person to see everything about them.</p>
          </div>
          <div className="space-y-4">
            {today.length > 0 && <Card className="p-4"><p className="label">Met or mentioned today</p><div className="flex flex-wrap gap-2">{today.map((p) => <button key={p.id} type="button" onClick={() => setSelected(p.id)} className="rounded-full border border-line bg-card px-3 py-1 text-sm font-semibold hover:border-terra">{p.name}</button>)}</div></Card>}
            {sel ? (
              <Card className="p-5 space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  {sel.contact_id ? <Chip tone="gold">In the family web</Chip> : sel.status === 'noticed' ? <Chip tone="sage">Waiting for a person to check</Chip> : <Chip tone="sage">Confirmed</Chip>}
                  {sel.relation_hint && <Chip>{sel.relation_hint}</Chip>}
                </div>
                {sel.snapshot_id && <div className="flex items-center gap-3"><Snapshot pid={pid} id={sel.snapshot_id} size={160} /><p className="text-sm text-muted">Seen by the camera, matching no one. Left blank for a caregiver: name them in Review and note their agreement.</p></div>}
                {sel.linked?.length > 0 && sel.snapshot_id && <div className="flex items-center gap-3"><Snapshot pid={pid} id={sel.snapshot_id} size={120} /><p className="text-sm text-muted">Photo taken by the camera.</p></div>}
                {sel.linked?.map((l) => (
                  <div key={l.id} className="rounded-xl bg-sand px-3 py-2 text-sm">
                    <p><span className="font-semibold">Linked by Memora.</span> A new face, {l.from_name}, was greeted “{l.evidence}”, so it is {sel.name}. What was said with them is now under {sel.name}.</p>
                    <button type="button" className="mt-1 font-semibold text-terra hover:underline" onClick={async () => { try { await api.post(`/api/patients/${pid}/vision/merge/${l.id}/undo`); await load(); } catch { /* shown again on refresh */ } }}>Undo this link</button>
                  </div>
                ))}
                <h3 className="font-display text-2xl font-bold leading-tight">{sel.name}</h3>
                <p className="text-sm text-muted">Named in {sel.mentions} place{sel.mentions === 1 ? '' : 's'} on {sel.days} day{sel.days === 1 ? '' : 's'}. First {dateTime(sel.first_seen)}, last {dateTime(sel.last_seen)}.</p>
                {sel.memories.length > 0 && <div><p className="label">What Memora learned</p><ul className="list-disc pl-5 space-y-1">{sel.memories.map((m) => <li key={m.id}>{m.text}{m.status === 'candidate' && <span className="ml-2 text-xs text-muted">(waiting for review)</span>}</li>)}</ul></div>}
                {sel.lines.length > 0 && <div><p className="label">In the diary</p><ul className="space-y-1.5">{sel.lines.map((l) => <li key={l.id} className="rounded-lg bg-sand px-3 py-2 text-sm"><span className="text-xs text-muted">{dateTime(l.ts)}</span><br />“{l.text}”</li>)}</ul></div>}
                {sel.connected.length > 0 && <div><p className="label">Connected to</p><div className="flex flex-wrap gap-2">{sel.connected.map((c) => <button key={`${c.id}-${c.type}`} type="button" onClick={() => setSelected(c.id)} className="rounded-full border border-line bg-card px-3 py-1 text-sm font-semibold hover:border-terra">{c.name}<span className="ml-1.5 text-xs text-muted">{c.type}</span></button>)}</div></div>}
                <div className="flex flex-wrap gap-2 pt-1">
                  {sel.status === 'noticed' && <Btn kind="sage" onClick={() => act(sel, 'confirm')}>Keep this person</Btn>}
                  {!sel.contact_id && canAddPeople && <Btn kind="ghost" onClick={() => act(sel, 'promote')}>Add to People (family web)</Btn>}
                  {!sel.contact_id && <Btn kind="ghost" onClick={() => act(sel, 'dismiss')}>Not a person</Btn>}
                </div>
              </Card>
            ) : <Card className="p-6 text-center text-muted">Pick a person from the web.</Card>}
          </div>
        </div>
      )}
    </div>
  );
}
