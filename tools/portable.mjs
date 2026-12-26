// Run from repo root after npm ci and a VITE_LOCAL_PLAY=1 web build.
import { build } from 'esbuild';
import { cpSync, rmSync, mkdirSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
mkdirSync('release/server', { recursive: true });
await build({
  entryPoints: ['apps/server/src/index.ts'],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  external: ['@electric-sql/pglite', 'pg-native', 'bufferutil', 'utf-8-validate'],
  outfile: 'release/server/index.mjs',
  banner: {
    js: "import { createRequire as __make } from 'node:module';import {fileURLToPath as __file} from 'node:url';import {dirname as __dir} from 'node:path';const require=__make(import.meta.url), __filename=__file(import.meta.url), __dirname=__dir(__filename);",
  },
});
cpSync('packages/db/migrations', 'release/migrations', { recursive: true });
cpSync('node_modules/@electric-sql/pglite', 'release/node_modules/@electric-sql/pglite', { recursive: true });
rmSync('release/web', { recursive: true, force: true });
cpSync('apps/web/dist', 'release/web', { recursive: true });
const notices = [];
for (const [k, p] of Object.entries(JSON.parse(readFileSync('package-lock.json')).packages)) {
  if (!k.startsWith('node_modules/') || p.link) continue;
  const l = [
    'LICENSE',
    'LICENSE.md',
    'License',
    'LICENSE.txt',
    'license',
    'LICENSE-MIT',
    'license.md',
    'LICENSE-MIT.txt',
    'License.md',
  ].find((x) => existsSync(k + '/' + x));
  if (l) notices.push(k + ' @ ' + p.version + '\n' + readFileSync(k + '/' + l, 'utf8'));
}
writeFileSync('release/NOTICE.txt', notices.join('\n\n'));
