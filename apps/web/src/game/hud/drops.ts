/** Raindrops on the windscreen: one picture, drawn once, of drops in all sizes with a few that have run down the glass. */
let url = '';
export function dropsImage(): string {
  if (url) return url;
  const N = 512;
  const el = document.createElement('canvas');
  el.width = el.height = N;
  const c = el.getContext('2d');
  if (!c) return '';
  let s = 11;
  const rnd = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 0x100000000;
  /** A drop shows the scene upside down: bright below (the sky), dark above (the road), one glint. */
  const drop = (x: number, y: number, r: number) => {
    const g = c.createLinearGradient(x, y - r, x, y + r);
    g.addColorStop(0, 'rgba(14,20,28,.5)');
    g.addColorStop(0.55, 'rgba(120,140,158,.16)');
    g.addColorStop(1, 'rgba(228,240,250,.62)');
    c.fillStyle = g;
    c.beginPath();
    c.ellipse(x, y, r * (0.86 + rnd() * 0.12), r * (1 + rnd() * 0.3), (rnd() - 0.5) * 0.5, 0, Math.PI * 2);
    c.fill();
    if (r < 2.4) return;
    c.fillStyle = 'rgba(255,255,255,.75)';
    c.beginPath();
    c.arc(x - r * 0.3, y - r * 0.4, r * 0.15, 0, Math.PI * 2);
    c.fill();
  };
  for (let i = 0; i < 260; i++) drop(rnd() * N, rnd() * N, 0.7 + rnd() ** 3 * 2.2);
  for (let i = 0; i < 46; i++) drop(12 + rnd() * (N - 24), 12 + rnd() * (N - 24), 2.4 + rnd() ** 2 * 4.6);
  for (let i = 0; i < 7; i++) {
    let x = 20 + rnd() * (N - 40);
    const top = rnd() * N * 0.5;
    const len = 60 + rnd() * 130;
    for (let y = 0; y < len; y += 5 + rnd() * 9) drop((x += (rnd() - 0.5) * 2.4), top + y, 0.8 + (y / len) * 1.4);
    drop(x, top + len + 3, 4 + rnd() * 2);
  }
  return (url = `url(${el.toDataURL()})`);
}
