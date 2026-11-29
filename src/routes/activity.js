import { Router } from 'express';
import { wrap } from '../util.js';
import { requireTeamOrPatient } from '../auth.js';
import { recent, subscribe } from '../activity.js';

const r = Router(); // patient scope is checked by guardPatient on /patients/:id

// What the backend has been doing for this patient: counts and labels only, never the content of a record.
// A patient sees only their own; the team sees the same for any patient.
r.get('/patients/:id/activity', requireTeamOrPatient, wrap(async (req, res) => res.json(recent(req.query.limit, Number(req.params.id)))));

r.get('/patients/:id/activity/stream', requireTeamOrPatient, wrap(async (req, res) => {
  res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write('retry: 3000\n\n');
  subscribe(res, Number(req.params.id));
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  res.on('close', () => clearInterval(ping));
}));

export default r;
