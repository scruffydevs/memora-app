import React, { useEffect, useState } from 'react';
import { snapshotUrl } from '../api.js';

// The held snapshot of a face the camera saw that matched no one. Shown only to the team and caregivers; for anyone else it shows nothing.
export default function Snapshot({ pid, id, size = 96 }) {
  const [src, setSrc] = useState(null);
  useEffect(() => { let live = true; snapshotUrl(pid, id).then((u) => live && setSrc(u)).catch(() => {}); return () => { live = false; }; }, [pid, id]);
  if (!src) return null;
  return <img src={src} alt="A face the camera saw, held for review" width={size} height={size} className="rounded-xl object-cover border border-line" style={{ width: size, height: size }} />;
}
