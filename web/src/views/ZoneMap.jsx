import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { Card } from '../ui.jsx';

// A Google Map for setting a safe zone by eye: search for a place, drop a pin, drag the circle's handles to set how far counts as "there".
// The map is only the setup screen. The location engine on the server is unchanged: a zone is still a named place with a centre and a radius.
let cfg; let loading;
const config = () => (cfg ||= api.get('/api/config/maps').catch(() => ({ key: null })));
function loadMaps(key) {
  if (window.google?.maps) return Promise.resolve();
  loading ||= new Promise((ok, no) => {
    window.__memoraMapsReady = () => ok();
    const s = document.createElement('script');
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&libraries=places&callback=__memoraMapsReady&loading=async&v=weekly`;
    s.async = true; s.onerror = () => no(new Error('maps_failed')); document.head.appendChild(s);
  });
  return loading;
}

export default function ZoneMap({ zones = [], draft, onDraft, minRadius = 100, height = 420 }) {
  const el = useRef(null); const search = useRef(null);
  const map = useRef(null); const marker = useRef(null); const circle = useRef(null); const others = useRef([]);
  const [status, setStatus] = useState('loading'); // loading | ready | nokey | failed
  const live = useRef({ onDraft, minRadius }); live.current = { onDraft, minRadius };

  useEffect(() => {
    let off = false;
    (async () => {
      const { key } = await config();
      if (!key) return setStatus('nokey');
      try { await loadMaps(key); } catch { return setStatus('failed'); }
      if (off || !el.current) return;
      const g = window.google.maps;
      const centre = draft?.lat != null ? { lat: Number(draft.lat), lng: Number(draft.lon) } : { lat: 12.9716, lng: 77.5946 };
      map.current = new g.Map(el.current, { center: centre, zoom: draft?.lat != null ? 16 : 12, mapTypeControl: false, streetViewControl: false, fullscreenControl: false, clickableIcons: false });
      marker.current = new g.Marker({ map: map.current, position: centre, draggable: true, visible: draft?.lat != null });
      circle.current = new g.Circle({ map: map.current, center: centre, radius: Number(draft?.radius_m) || 150, editable: true, strokeColor: '#C8643B', fillColor: '#C8643B', fillOpacity: 0.18, strokeWeight: 2, visible: draft?.lat != null });
      const set = (pos, radius) => live.current.onDraft?.({ lat: Number(pos.lat().toFixed(6)), lon: Number(pos.lng().toFixed(6)), radius_m: Math.round(radius ?? circle.current.getRadius()) });
      const place = (pos) => { marker.current.setVisible(true); circle.current.setVisible(true); marker.current.setPosition(pos); circle.current.setCenter(pos); set(pos); };
      map.current.addListener('click', (e) => place(e.latLng));
      marker.current.addListener('dragend', () => { circle.current.setCenter(marker.current.getPosition()); set(marker.current.getPosition()); });
      circle.current.addListener('center_changed', () => { marker.current.setPosition(circle.current.getCenter()); set(circle.current.getCenter()); });
      circle.current.addListener('radius_changed', () => set(circle.current.getCenter(), circle.current.getRadius()));
      if (search.current) {
        const ac = new g.places.Autocomplete(search.current, { fields: ['geometry', 'name'] });
        ac.addListener('place_changed', () => { const p = ac.getPlace(); if (p?.geometry?.location) { map.current.panTo(p.geometry.location); map.current.setZoom(17); place(p.geometry.location); } });
      }
      setStatus('ready');
    })();
    return () => { off = true; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // keep the pin and circle in step with the form, and show the other zones faintly
  useEffect(() => {
    if (status !== 'ready' || !draft || draft.lat == null || draft.lat === '') return;
    const g = window.google.maps; const pos = new g.LatLng(Number(draft.lat), Number(draft.lon));
    marker.current.setVisible(true); circle.current.setVisible(true);
    if (!marker.current.getPosition()?.equals(pos)) { marker.current.setPosition(pos); circle.current.setCenter(pos); map.current.panTo(pos); }
    const r = Math.max(10, Number(draft.radius_m) || 150); if (Math.abs(circle.current.getRadius() - r) > 0.5) circle.current.setRadius(r);
  }, [status, draft?.lat, draft?.lon, draft?.radius_m]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (status !== 'ready') return;
    const g = window.google.maps;
    others.current.forEach((c) => c.setMap(null));
    others.current = zones.filter((z) => z.lat != null).map((z) => new g.Circle({ map: map.current, center: { lat: Number(z.lat), lng: Number(z.lon) }, radius: z.radius_m, strokeColor: z.safe_zone ? '#3E8E5A' : '#7A7A7A', fillColor: z.safe_zone ? '#3E8E5A' : '#7A7A7A', fillOpacity: 0.1, strokeWeight: 1, clickable: false }));
  }, [status, zones]);

  if (status === 'nokey') return <Card className="p-6 text-center text-muted"><p className="font-semibold text-ink">The map is not switched on yet</p><p className="text-sm mt-1">Add <code>GOOGLE_MAPS_API_KEY</code> on the server (a Maps JavaScript API key with the Places library). Until then, type the coordinates below or use your current location.</p></Card>;
  if (status === 'failed') return <Card className="p-6 text-center text-muted"><p className="font-semibold text-ink">The map could not load</p><p className="text-sm mt-1">Check the key, that the Maps JavaScript API and Places API are enabled, and that this website is allowed for the key.</p></Card>;
  return (
    <div className="space-y-2">
      <input ref={search} className="input" placeholder="Search for the address, the park, the clinic…" aria-label="Search for a place" />
      <div ref={el} className="w-full rounded-xl overflow-hidden bg-sand" style={{ height }} role="application" aria-label="Map for setting a safe zone" />
      <p className="text-xs text-muted">Click the map to drop the pin, drag it to move, and drag the circle's handles to set the size. A safe zone needs at least {minRadius} m.</p>
    </div>
  );
}
