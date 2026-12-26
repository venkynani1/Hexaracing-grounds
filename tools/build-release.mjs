import { execFileSync } from 'node:child_process';
process.env.VITE_LOCAL_PLAY = '1';
process.env.VITE_SERVER_URL = '';
process.env.VITE_WS_URL = '';
execFileSync(process.execPath, [process.env.npm_execpath, 'run', 'build'], { stdio: 'inherit' });
await import('./portable.mjs');
