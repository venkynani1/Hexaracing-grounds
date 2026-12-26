import { attachBundle } from './portable';
import { connectPglite, connectPostgres, loadLocalEnv } from '@redline/db';
import { buildServer, type BuiltServer } from './app';
import { loadConfig } from './config';

loadLocalEnv(); // dev: DATABASE_URL from .env.local (neon env pull); production uses Fly secrets
const config = loadConfig();
const db = config.databaseUrl
  ? await connectPostgres(config.databaseUrl, { migrate: true, migrationUrl: process.env.DATABASE_URL_UNPOOLED || undefined })
  : await connectPglite(config.pgliteDir, { migrate: true });
if (!config.databaseUrl) console.warn(`[server] DATABASE_URL not set — using embedded PGlite (${config.pgliteDir ?? 'in-memory'}). Dev/test deployments only — NOT for the event.`);

console.log(`[server] database: ${db.kind === 'postgres' ? 'PostgreSQL (DATABASE_URL)' : 'embedded PGlite'}`);
let server: BuiltServer;
let restarting = false;
/** Host changed the city before START: rebuild the ONE world on the stored map, same process, same port. */
async function restart() {
  if (restarting) return;
  restarting = true;
  try {
    console.log('[server] city changed by host — rebuilding the world');
    await server.close();
    await boot();
  } catch (e) {
    console.error('[server] rebuild after city change failed — exiting so the supervisor/host restarts it', e);
    process.exit(1);
  } finally {
    restarting = false;
  }
}
async function boot() {
  server = await buildServer({ config, db, restart: () => void restart() });
  if (process.env.REDLINE_WEB_ROOT) attachBundle(server.app, process.env.REDLINE_WEB_ROOT);
  const url = await server.listen();
  console.log(`[server] CODE REDLINE world ${server.room.roomId} (event ${server.eventId}) listening on ${url}`);
}
await boot();

const shutdown = async (sig: string) => {
  console.log(`[server] ${sig} — shutting down`);
  await server.close();
  await db.close();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
