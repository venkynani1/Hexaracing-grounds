import { randomBytes, randomInt } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
const local = process.argv.includes('--local');
const port = Number(process.env.PORT ?? 2567);
const addresses = ['127.0.0.1', 'localhost'];
let adapters = {};
if (!local)
  try {
    adapters = networkInterfaces();
  } catch {
    console.warn('Could not detect a LAN address. For local practice use node play.mjs --local.');
  }
if (!local)
  for (const entries of Object.values(adapters))
    for (const n of entries ?? [])
      if (!n.internal && n.family === 'IPv4' && /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(n.address))
        addresses.push(n.address);
const urls = addresses.map((addr) => 'http://' + addr + ':' + port);
if (!existsSync(new URL('./release/web/index.html', import.meta.url)))
  throw Error('Rebuild the portable release using npm run portable first.');
const key = randomBytes(8).toString('hex');
Object.assign(process.env, {
  PORT: String(port),
  HOST: local ? '127.0.0.1' : '0.0.0.0',
  NODE_ENV: 'production',
  DATABASE_URL: '',
  PGLITE_DIR: '',
  SESSION_SECRET: randomBytes(32).toString('hex'),
  HOST_ADMIN_KEY: key,
  EVENT_SEED: String(randomInt(100000000, 999999999)),
  MAP: 'chennai',
  ALLOW_EMBEDDED_DB: 'true',
  REDLINE_WEB_ROOT: fileURLToPath(new URL('./release/web', import.meta.url)),
  ALLOW_TIME_WARP: local ? 'true' : 'false',
  PUBLIC_WEB_ORIGIN: urls.join(','),
  JOIN_RATE_LIMIT: '600',
  COUNTDOWN_MS: local ? '1500' : '10000',
  RELEASE_AT_MS: local ? '0' : '180000',
  EVENT_NAME: local ? 'Local practice' : 'Code Redline LAN rehearsal',
});
await import('./release/server/index.mjs');
console.log('\nCODE REDLINE  /  ' + (local ? 'PRACTICE' : 'PRIVATE LAN REHEARSAL') + '\n');
console.log(
  'Host page    ' +
    urls[1] +
    '/host\nHost key     ' +
    key +
    '  (keep private)\nSolo drive   ' +
    urls[1] +
    '/test-drive\nProjector    ' +
    urls[1] +
    '/projector',
);
if (local) console.log('Practice     ' + urls[1] + '/practice  (enter host key to set up four roles)');
else
  console.log(
    'Players      ' + (urls.slice(2).join('  ') || 'No private network detected. Use localhost on this computer.'),
  );
if (!local) console.log('For scannable QR codes open the host page at the player address plus /host.');
console.log('Keep this window open. Ctrl+C ends the session and clears this temporary event.');
