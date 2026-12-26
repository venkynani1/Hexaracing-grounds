import { readFileSync, readdirSync, statSync } from 'node:fs';
import { relative, resolve, extname, sep } from 'node:path';
import type { FastifyInstance } from 'fastify';
// Serve only files present in the built client. Never serve the repository, data directory or keys.
export function attachBundle(app: FastifyInstance, root: string) {
  const types: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.svg': 'image/svg+xml',
    '.wasm': 'application/wasm',
    '.glb': 'model/gltf-binary',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.jpg': 'image/jpeg',
    '.json': 'application/json',
    '.mp3': 'audio/mpeg',
    '.ktx2': 'image/ktx2',
    '.woff2': 'font/woff2',
  };
  const files = new Map<string, string>();
  function walk(dir: string) {
    for (const f of readdirSync(dir)) {
      const full = resolve(dir, f);
      if (statSync(full).isDirectory()) walk(full);
      else files.set('/' + relative(root, full).split(sep).join('/'), full);
    }
  }
  walk(root);
  const cache = new Map<string, Buffer>();
  app.setNotFoundHandler((req, reply) => {
    const url = req.url.split('?')[0]!;
    const page = /^\/(|host|projector|lobby|test-drive|benchmark|credits|slice|practice|join\/[a-zA-Z0-9-]+)$/.test(
      url,
    );
    const f = files.get(page ? '/index.html' : url);
    if (req.method !== 'GET' || !f) return reply.code(404).send({ error: 'Missing resource' });
    if (!cache.has(f)) cache.set(f, readFileSync(f));
    return reply
      .header('X-Content-Type-Options', 'nosniff')
      .type(types[extname(f)] ?? 'application/octet-stream')
      .send(cache.get(f)!);
  });
}
