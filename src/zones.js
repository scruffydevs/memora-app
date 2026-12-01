// Safe-zone alerts. The location engine (src/routes/live.js) records enter and leave transitions. This turns "left a safe zone" into a
// caregiver alert, but only after a grace period, so GPS drift and a quick walk to the gate do not raise one.
//   left a safe zone          -> a pending alert starts its grace period
//   back inside before it ends -> the alert resolves by itself, nothing is raised
//   grace period over, still out -> the alert is raised: the caregiver sees it in the app
// Push notifications and an emergency-contact escalation are the next steps; notifyCaregivers is where they plug in.
import { q } from './db.js';
import { record } from './activity.js';

export const MIN_ALERT_RADIUS_M = 100; // smaller circles raise false alerts from ordinary GPS drift

// Called for every transition the location engine records.
export async function onTransition(patientId, place, transition, ts) {
  if (transition === 'left' && place.safe_zone) {
    const open = (await q("SELECT 1 FROM zone_alerts WHERE patient_id=$1 AND place_id=$2 AND status IN ('pending','raised','acknowledged')", [patientId, place.id])).rows[0];
    if (!open) await q('INSERT INTO zone_alerts (patient_id, place_id, left_at) VALUES ($1,$2,$3)', [patientId, place.id, ts]);
  } else if (transition === 'entered') {
    const done = await q("UPDATE zone_alerts SET status='resolved', resolved_at=now(), resolved_by='returned' WHERE patient_id=$1 AND place_id=$2 AND status IN ('pending','raised','acknowledged') RETURNING id", [patientId, place.id]);
    if (done.rows.length) record('zone', patientId, `Back inside ${place.label}`);
  }
}

// Where a push notification (Firebase Cloud Messaging) will go. Today the alert shows in the caregiver's app.
export async function notifyCaregivers(alert) { record('zone', alert.patient_id, `ALERT: left ${alert.label} and not back after ${alert.grace_minutes} minutes`); }

// Raise every alert whose grace period has passed. Safe to run any time and as often as wanted.
export async function raiseDueAlerts() {
  const due = (await q(`UPDATE zone_alerts a SET status='raised', raised_at=now() FROM places p
                         WHERE a.place_id=p.id AND a.status='pending' AND now() >= a.left_at + (p.grace_minutes * interval '1 minute')
                         RETURNING a.id, a.patient_id, a.left_at, p.label, p.grace_minutes`)).rows;
  for (const a of due) {
    await q("INSERT INTO care_logs (patient_id, ts, kind, text, logged_by) VALUES ($1, now(), 'incident', $2, 'Safe zone')",
      [a.patient_id, `Left ${a.label} at ${new Date(a.left_at).toISOString().slice(11, 16)} UTC and had not returned after ${a.grace_minutes} minutes. Worth a call or a check.`]);
    await notifyCaregivers(a);
  }
  return due.length;
}

export async function listAlerts(patientId, limit = 20) {
  await raiseDueAlerts();
  return (await q(`SELECT a.id, p.label, a.status, a.left_at, a.raised_at, a.acknowledged_by, a.acknowledged_at, a.resolved_at, a.resolved_by, p.grace_minutes
                     FROM zone_alerts a JOIN places p ON p.id=a.place_id
                    WHERE a.patient_id=$1 AND a.status <> 'pending' ORDER BY (a.status IN ('raised','acknowledged')) DESC, a.left_at DESC LIMIT $2`, [patientId, limit])).rows;
}
