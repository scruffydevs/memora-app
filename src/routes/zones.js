import { Router } from 'express';
import { q } from '../db.js';
import { wrap } from '../util.js';
import { audit } from '../auth.js';
import { listAlerts, MIN_ALERT_RADIUS_M } from '../zones.js';

const r = Router(); // patient scope is checked by guardPatient on /patients/:id

// The map key for the setup screen. A Google Maps browser key is meant to be public: restrict it by website in the Google console.
r.get('/config/maps', wrap(async (_req, res) => res.json({ key: process.env.GOOGLE_MAPS_API_KEY || null, min_alert_radius_m: MIN_ALERT_RADIUS_M })));

// Alerts for one patient: raised ones first (so a caregiver sees what needs them), then recent history.
r.get('/patients/:id/zone-alerts', wrap(async (req, res) => res.json(await listAlerts(Number(req.params.id)))));

// "I am on it": the caregiver has seen the alert. It stays open until the phone is back inside or the caregiver resolves it.
r.post('/patients/:id/zone-alerts/:aid/ack', wrap(async (req, res) => {
  const row = (await q("UPDATE zone_alerts SET status='acknowledged', acknowledged_by=$3, acknowledged_at=now() WHERE id=$1 AND patient_id=$2 AND status='raised' RETURNING id", [req.params.aid, req.params.id, req.user.name])).rows[0];
  if (!row) return res.status(404).json({ error: 'not_found' });
  await audit(req.user.id, 'zone_alert_acknowledged', Number(req.params.id), `#${row.id}`);
  res.json({ id: row.id, status: 'acknowledged' });
}));
r.post('/patients/:id/zone-alerts/:aid/resolve', wrap(async (req, res) => {
  const row = (await q("UPDATE zone_alerts SET status='resolved', resolved_at=now(), resolved_by=$3 WHERE id=$1 AND patient_id=$2 AND status IN ('raised','acknowledged') RETURNING id", [req.params.aid, req.params.id, req.user.name])).rows[0];
  if (!row) return res.status(404).json({ error: 'not_found' });
  await audit(req.user.id, 'zone_alert_resolved', Number(req.params.id), `#${row.id}`);
  res.json({ id: row.id, status: 'resolved' });
}));

export default r;
