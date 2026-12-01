import React, { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { Geolocation, isNative } from '../native.js';
import { Btn, Card, Chip, Notice } from '../ui.jsx';

// A foreground, opt-in location watch. Named places are set by the team in the patient file;
// the server compares each received signal with those circles and records enter/leave transitions.
export default function Geofence({ pid }) {
  const [state, setState] = useState(null);
  const [active, setActive] = useState(false);
  const [message, setMessage] = useState(null);
  const [latest, setLatest] = useState(null);
  const watchId = useRef(null);
  const lastSent = useRef({ at: 0, lat: null, lon: null });

  const load = useCallback(async () => {
    try { setState(await api.get(`/api/patients/${pid}/live/state?minutes=1`)); }
    catch (e) { setMessage({ tone: 'terra', t: e.message }); }
  }, [pid]);
  useEffect(() => { load(); }, [load]);

  const stop = useCallback(async () => {
    if (watchId.current != null) { try { await Geolocation.clearWatch({ id: watchId.current }); } catch { /* already stopped */ } }
    watchId.current = null; setActive(false);
  }, []);
  useEffect(() => () => { void stop(); }, [stop]);

  const send = useCallback(async (position) => {
    const lat = position.coords.latitude; const lon = position.coords.longitude; const now = Date.now();
    const old = lastSent.current;
    const moved = old.lat == null || Math.abs(lat - old.lat) > 0.00008 || Math.abs(lon - old.lon) > 0.00008;
    if (!moved && now - old.at < 30000) return;
    lastSent.current = { at: now, lat, lon };
    const out = await api.post(`/api/patients/${pid}/live/samples`, {
      device: { kind: 'phone_sensors', label: 'Memora Android location' },
      samples: [{ kind: 'lat', value: lat, ts: new Date(position.timestamp).toISOString() }, { kind: 'lon', value: lon, ts: new Date(position.timestamp).toISOString() }],
    });
    const nearest = (await api.get(`/api/patients/${pid}/live/state?minutes=1`)).summary?.location?.nearest;
    setLatest({ lat, lon, accuracy: Math.round(position.coords.accuracy || 0), nearest, events: out.geofences || [] });
    if (out.geofences?.length) setMessage({ tone: 'sage', t: out.geofences.map((e) => `${e.transition === 'entered' ? 'Entered' : 'Left'} ${e.label}`).join(' · ') });
  }, [pid]);

  const start = async () => {
    setMessage(null);
    if (!isNative()) return setMessage({ tone: 'gold', t: 'Open this control inside the Memora Android app to use the phone GPS.' });
    if (!state?.consent) return setMessage({ tone: 'gold', t: 'Location sharing is switched off for this patient. Ask the Memora team to enable phone and wearable data first.' });
    try {
      const permission = await Geolocation.requestPermissions({ permissions: ['location'] });
      if (permission.location !== 'granted') return setMessage({ tone: 'terra', t: 'Precise location was not allowed.' });
      const initial = await Geolocation.getCurrentPosition({ enableHighAccuracy: true, timeout: 20000, maximumAge: 5000 });
      await send(initial);
      watchId.current = await Geolocation.watchPosition({ enableHighAccuracy: true, timeout: 20000, maximumAge: 5000, minimumUpdateInterval: 15000, interval: 15000 }, (position, error) => {
        if (error) setMessage({ tone: 'terra', t: error.message || 'Location could not be read.' });
        else if (position) void send(position).catch((e) => setMessage({ tone: 'terra', t: e.message }));
      });
      setActive(true);
    } catch (e) { setMessage({ tone: 'terra', t: e.message || 'Location could not be started.' }); }
  };

  const places = state?.places || [];
  return (
    <Card className="mt-5 p-5 space-y-3 text-left">
      <div className="flex flex-wrap items-center gap-2"><p className="font-display text-xl font-bold">Places</p><Chip tone={active ? 'sage' : 'plain'}>{active ? 'Location on' : 'Location off'}</Chip></div>
      <p className="text-sm text-muted">Memora can recognise when this phone enters or leaves a place already added to the patient file, such as Home or the pharmacy.</p>
      {!places.length ? <Notice tone="gold">No named places have coordinates yet. The Memora team can add Home and other places in the Places tab.</Notice> : <p className="text-sm text-muted">Watching: {places.map((p) => `${p.label} (${p.radius_m} m)`).join(' · ')}</p>}
      {latest && <div className="rounded-xl bg-sand px-4 py-3 text-sm"><b>{latest.nearest?.inside ? `At ${latest.nearest.label}` : latest.nearest ? `${latest.nearest.distance_m} m from ${latest.nearest.label}` : 'Location sent'}</b><span className="block text-muted mt-1">GPS accuracy about {latest.accuracy || '–'} m</span></div>}
      {message && <Notice tone={message.tone}>{message.t}</Notice>}
      {active ? <Btn kind="danger" onClick={() => void stop()}>Stop location sharing</Btn> : <Btn disabled={!places.length || !state?.consent} onClick={() => void start()}>Start place recognition</Btn>}
      <p className="text-xs text-muted">Runs only while the Memora app is open. It does not use background location.</p>
    </Card>
  );
}
