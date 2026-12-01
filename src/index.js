import 'dotenv/config';
import { pool } from './db.js';
import { runMigrations } from './migrate.js';
import { bootstrapAdmin } from './bootstrap.js';
import { createApp } from './app.js';
import { sweepKnowledge } from './knowledge.js';

const port = Number(process.env.PORT) || 3000;
runMigrations()
  .then(bootstrapAdmin)
  .then(() => createApp().listen(port, () => { console.log(`memora listening on ${port}`); setInterval(() => sweepKnowledge().catch(() => {}), 120000).unref(); void sweepKnowledge().catch(() => {}); }))
  .catch((e) => { console.error('startup failed', e); pool.end().finally(() => process.exit(1)); });
