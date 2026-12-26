/**
 * One hand-drawn picture sheet for everything on the street (boards, shutters, shop interiors, balconies, hoardings,
 * manholes…), so a whole cell of street life is a single draw call. All artwork and every shop name is original:
 * generic trades, no real business. Tamil first and larger, English below, as Tamil Nadu requires of shop boards.
 * Tamil lettering: Noto Sans Tamil (SIL OFL 1.1), served with the game.
 */
import { DynamicTexture, Texture, type Scene } from '@babylonjs/core';
import '@fontsource/noto-sans-tamil/tamil-700.css';
import { createRng } from '@redline/shared';

/** u0, v0, u1, v1 */
export type Rect = [number, number, number, number];
type Px = [number, number, number, number];
const S = 2048;
const FONT = '"Noto Sans Tamil", Arial, sans-serif';
const INSET = 2.5;
const uv = ([x, y, w, h]: Px): Rect => [(x + INSET) / S, 1 - (y + h - INSET) / S, (x + w - INSET) / S, 1 - (y + INSET) / S];

/** [Tamil, English, board colour, lettering colour, kind] */
export type ShopKind = 'food' | 'general' | 'cloth' | 'phone' | 'medical' | 'work' | 'coast' | 'office';
export const SHOPS: [string, string, string, string, ShopKind][] = [
  ['தென்றல் டீ ஸ்டால்', 'THENDRAL TEA STALL', '#b3261e', '#fff3c4', 'food'],
  ['அன்னை மளிகை', 'ANNAI PROVISION STORE', '#14532d', '#fff8dc', 'general'],
  ['தறி ஜவுளி', 'THARI TEXTILES', '#7a1650', '#ffe08a', 'cloth'],
  ['நிலா மொபைல்ஸ்', 'NILA MOBILES & RECHARGE', '#12408f', '#ffffff', 'phone'],
  ['கடல் மீன் கடை', 'KADAL FRESH FISH', '#0b6e83', '#ffffff', 'coast'],
  ['வெற்றி மருந்தகம்', 'VETRI MEDICALS', '#f4f6f4', '#0b7a3b', 'medical'],
  ['அமுதம் உணவகம்', 'AMUDHAM VEG RESTAURANT', '#e8a20c', '#6b1408', 'food'],
  ['கண்ணன் ஹார்டுவேர்ஸ்', 'KANNAN HARDWARES & PAINTS', '#f0ede2', '#b3201a', 'work'],
  ['ஏடு புத்தக நிலையம்', 'YEDU BOOKS & STATIONERY', '#1d2f6f', '#ffd84d', 'general'],
  ['ராஜா சலூன்', 'RAJA SALOON', '#23272e', '#ffffff', 'work'],
  ['மலர் பூக்கடை', 'MALAR FLOWER SHOP', '#c2316d', '#ffffff', 'general'],
  ['அச்சு அச்சகம்', 'XEROX · PRINT · LAMINATION', '#ffd21f', '#1a1a1a', 'office'],
  ['எழில் பேக்கரி', 'EZHIL BAKERY & SWEETS', '#8a2b0e', '#ffe9b8', 'food'],
  ['ஒளி எலக்ட்ரிக்கல்ஸ்', 'OLI ELECTRICALS', '#0f5fa8', '#ffe45c', 'work'],
  ['இளநீர் ஜூஸ்', 'TENDER COCONUT & JUICE', '#2f8f2f', '#ffffff', 'coast'],
  ['ஊசி டெய்லர்ஸ்', 'OOSI TAILORS', '#efe3c8', '#5a2a82', 'cloth'],
  ['வேலன் டூ வீலர்', 'VELAN TWO WHEELER WORKS', '#c4161c', '#ffffff', 'work'],
  ['அலை ஐஸ்கிரீம்', 'ALAI ICE CREAM', '#f7d6e6', '#b0125b', 'coast'],
  ['கணினி சேவை மையம்', 'COMPUTER SERVICE CENTRE', '#1f2937', '#7fd4ff', 'office'],
  ['தேன் காபி', 'THEN FILTER COFFEE', '#4a2511', '#ffd9a0', 'food'],
  ['நெல் அரிசி மண்டி', 'NEL RICE MANDI', '#eef0e4', '#1c6b2b', 'general'],
  ['கூடு மகளிர் விடுதி', 'KOODU WOMENS HOSTEL', '#5b2d8e', '#ffffff', 'office'],
  ['வாடகைக்கு', 'TO LET', '#ffffff', '#c4161c', 'office'],
  ['கோலம் டிபன்', 'KOLAM TIFFIN CENTRE', '#0d5c4a', '#ffe27a', 'food'],
];
const boardPx = (i: number): Px => [(i % 4) * 512, Math.floor(i / 4) * 128, 512, 128];
const grid = (y: number, i: number, s = 256): Px => [i * s, y, s, s];

const PX = {
  shutterGrey: grid(768, 0),
  shutterBlue: grid(768, 1),
  shutterRust: grid(768, 2),
  grocery: grid(768, 3),
  cloth: grid(768, 4),
  counter: grid(768, 5),
  tiffin: grid(768, 6),
  glassShop: grid(768, 7),
  balconyDoor: grid(1024, 0),
  oldWindow: grid(1024, 1),
  frontDoor: grid(1024, 2),
  lobby: grid(1024, 3),
  grille: grid(1024, 4),
  railing: grid(1024, 5),
  gate: grid(1024, 6),
  posters: grid(1024, 7),
  ad0: [0, 1280, 512, 256] as Px,
  ad1: [512, 1280, 512, 256] as Px,
  ad2: [1024, 1280, 512, 256] as Px,
  ad3: [1536, 1280, 512, 256] as Px,
  awningRed: grid(1536, 0),
  awningBlue: grid(1536, 1),
  tarp: grid(1536, 2),
  sheet: grid(1536, 3),
  wall: grid(1536, 4),
  stop: [1280, 1536, 512, 128] as Px,
  campus: [1280, 1664, 512, 128] as Px,
  stopAd: grid(1536, 7),
  plain: [8, 1800, 112, 112] as Px,
  fan: grid(1792, 1, 128),
  manhole: grid(1792, 2, 128),
  grate: grid(1792, 3, 128),
  fruit: grid(1792, 4, 128),
  menu: grid(1792, 5, 128),
  patch: grid(1792, 3),
  pothole: grid(1792, 4),
  crack: grid(1792, 5),
  breaker: grid(1792, 6),
  stain: grid(1792, 7),
};
export const TILE = Object.fromEntries(Object.entries(PX).map(([k, v]) => [k, uv(v)])) as Record<keyof typeof PX, Rect>;
export const BOARD: Rect[] = SHOPS.map((_, i) => uv(boardPx(i)));
export const ADS: Rect[] = [TILE.ad0, TILE.ad1, TILE.ad2, TILE.ad3];

/** Parts that glow after dark, and how strongly. */
const LIT: [Px, number][] = [
  ...SHOPS.map((_, i): [Px, number] => [boardPx(i), 0.8]),
  ...(['grocery', 'cloth', 'counter', 'tiffin', 'glassShop', 'lobby'] as const).map((k): [Px, number] => [PX[k], 1]),
  ...(['ad0', 'ad1', 'ad2', 'ad3', 'stop', 'stopAd', 'campus'] as const).map((k): [Px, number] => [PX[k], 0.8]),
  [PX.balconyDoor, 0.35],
];

type Ctx = CanvasRenderingContext2D;

function fitText(c: Ctx, text: string, x: number, y: number, max: number, size: number, weight = 700) {
  c.font = `${weight} ${size}px ${FONT}`;
  const w = c.measureText(text).width;
  if (w > max) c.font = `${weight} ${Math.floor((size * max) / w)}px ${FONT}`;
  c.fillText(text, x, y);
}

function paint(c: Ctx, size: number) {
  const rng = createRng('street', 'atlas');
  const r = () => rng.next();
  c.setTransform(size / S, 0, 0, size / S, 0, 0);
  c.clearRect(0, 0, S, S);
  c.fillStyle = '#fff';
  c.fillRect(0, 0, S, 1792);
  const inside = (p: Px, draw: (w: number, h: number) => void) => {
    c.save();
    c.translate(p[0], p[1]);
    c.beginPath();
    c.rect(0, 0, p[2], p[3]);
    c.clip();
    draw(p[2], p[3]);
    c.restore();
  };
  const rect = (col: string, x: number, y: number, w: number, h: number) => ((c.fillStyle = col), c.fillRect(x, y, w, h));
  const grime = (w: number, h: number, n: number, a = 0.16) => {
    for (let i = 0; i < n; i++) {
      const x = r() * w;
      rect(`rgba(${50 + r() * 40},${40 + r() * 30},${26 + r() * 20},${a * r()})`, x, r() * h * 0.6, 1 + r() * 5, h * (0.2 + r() * 0.8));
    }
  };

  SHOPS.forEach(([ta, en, bg, fg], i) =>
    inside(boardPx(i), (w, h) => {
      rect(bg, 0, 0, w, h);
      c.strokeStyle = fg;
      c.globalAlpha = 0.55;
      c.lineWidth = 4;
      c.strokeRect(7, 7, w - 14, h - 14);
      c.globalAlpha = 1;
      c.fillStyle = fg;
      c.textAlign = 'center';
      c.textBaseline = 'middle';
      fitText(c, ta, w / 2, 50, w - 46, 56);
      fitText(c, en, w / 2, 101, w - 60, 29);
      grime(w, h, 26, 0.12);
    }),
  );

  for (const [p, a, b] of [
    [PX.shutterGrey, '#8f9496', '#6c7173'],
    [PX.shutterBlue, '#3f6f96', '#2d5373'],
    [PX.shutterRust, '#8b7a63', '#66543f'],
  ] as [Px, string, string][])
    inside(p, (w, h) => {
      for (let y = 0; y < h; y += 11) rect(a, 0, y, w, 7), rect(b, 0, y + 7, w, 4);
      rect('#45484a', 0, h - 16, w, 10);
      rect('#2a2b2c', w / 2 - 20, h - 24, 40, 8);
      if (p !== PX.shutterRust) {
        c.globalAlpha = 0.5;
        c.fillStyle = '#f4f0e4';
        c.textAlign = 'center';
        fitText(c, p === PX.shutterGrey ? 'நிறுத்தாதீர்' : 'கடை விடுமுறை', w / 2, 120, 200, 34);
        fitText(c, p === PX.shutterGrey ? 'NO PARKING' : 'SHOP CLOSED', w / 2, 158, 180, 24);
        c.globalAlpha = 1;
      }
      grime(w, h, 60, 0.3);
    });

  /** Lit room seen through an open shop front: ceiling, tube light, back wall, side walls. */
  const room = (w: number, h: number, wall: string) => {
    rect('#5b4a36', 0, 0, w, h);
    rect(wall, 26, 34, w - 52, h - 74);
    rect('#a59472', 0, h - 42, w, 42);
    rect('#fdfcf0', 62, 24, w - 124, 6);
    const g = c.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(255,240,205,0.22)');
    g.addColorStop(1, 'rgba(10,8,5,0.5)');
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
  };
  const stock = ['#c62f2b', '#e0b02a', '#2d7f45', '#2b5fa6', '#e8e3d2', '#7c3a86', '#d9702a', '#3a9aa6'];
  const shelves = (w: number, from: number, to: number, step: number) => {
    for (let y = from; y < to; y += step) {
      for (let x = 32; x < w - 36; ) {
        const bw = 6 + r() * 11;
        const bh = step * (0.45 + r() * 0.35);
        rect(stock[Math.floor(r() * stock.length)]!, x, y + step - bh - 4, bw, bh);
        x += bw + 1 + r() * 3;
      }
      rect('#4b3a28', 28, y + step - 4, w - 56, 4);
    }
  };
  const table = (w: number, h: number, col: string) => (rect(col, 14, h - 88, w - 28, 88), rect('rgba(255,255,255,0.28)', 14, h - 88, w - 28, 7));
  inside(PX.grocery, (w, h) => {
    room(w, h, '#c9b98f');
    shelves(w, 38, 160, 30);
    table(w, h, '#7a5b39');
    for (let i = 0; i < 7; i++) (c.fillStyle = stock[i]!), c.beginPath(), c.ellipse(34 + i * 31, h - 90, 15, 13, 0, 0, 7), c.fill();
    // strips of sachets hung across the opening
    for (let i = 0; i < 13; i++) for (let k = 0; k < 4; k++) rect(stock[(i * 3 + k) % 8]!, 20 + i * 17, 2 + k * 13, 10, 11);
  });
  inside(PX.cloth, (w, h) => {
    room(w, h, '#e6dcc6');
    shelves(w, 38, 150, 16);
    for (let i = 0; i < 9; i++) {
      const x = 14 + i * 26;
      rect(stock[(i * 5) % 8]!, x, 50 + (i % 2) * 8, 20, 118);
      rect('rgba(255,220,120,0.75)', x, 150 + (i % 2) * 8, 20, 7);
    }
    table(w, h, '#9b8a6d');
  });
  inside(PX.counter, (w, h) => {
    room(w, h, '#e9edf0');
    shelves(w, 40, 150, 22);
    table(w, h, '#b9c6cd');
    rect('rgba(120,170,200,0.5)', 20, h - 78, w - 40, 38);
    for (let i = 0; i < 12; i++) rect(i % 3 ? '#1b1f26' : '#e9e9e9', 28 + i * 17, h - 68, 10, 20);
  });
  inside(PX.tiffin, (w, h) => {
    room(w, h, '#d8c48f');
    rect('#3d6f5a', 26, 118, w - 52, 60);
    for (let i = 0; i < 3; i++) rect('#5a3b22', 46 + i * 62, 150, 48, 6), rect('#2f2013', 66 + i * 62, 156, 7, 40);
    table(w, h, '#b8bcbd');
    for (const [x, s] of [[54, 22], [112, 17], [160, 24], [206, 15]] as const) (c.fillStyle = '#d5d9da'), c.beginPath(), c.ellipse(x, h - 94, s, s * 0.85, 0, 0, 7), c.fill(), rect('#7d8283', x - s, h - 94, s * 2, 3);
    c.globalAlpha = 0.25;
    for (let i = 0; i < 7; i++) (c.fillStyle = '#fff'), c.beginPath(), c.arc(70 + r() * 90, 40 + r() * 80, 14 + r() * 16, 0, 7), c.fill();
    c.globalAlpha = 1;
  });
  inside(PX.glassShop, (w, h) => {
    room(w, h, '#f0ece2');
    shelves(w, 60, 190, 44);
    const g = c.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, 'rgba(190,220,235,0.5)');
    g.addColorStop(0.5, 'rgba(90,120,140,0.12)');
    g.addColorStop(1, 'rgba(190,220,235,0.35)');
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    for (const x of [0, 84, 168, 250]) rect('#30353a', x, 0, 6, h);
    rect('#30353a', 0, 0, w, 7);
    rect('#c9ccd0', 150, 120, 5, 50);
  });
  inside(PX.lobby, (w, h) => {
    room(w, h, '#ddd6c8');
    rect('#8d6c48', 70, 120, 116, 50);
    for (const x of [0, 60, 124, 190, 250]) rect('#4a5258', x, 0, 6, h);
    rect('rgba(150,190,210,0.3)', 0, 0, w, h);
  });

  inside(PX.balconyDoor, (w, h) => {
    rect('#e6dfd2', 0, 0, w, h);
    rect('#6d4a2c', 34, 34, 82, h - 34);
    for (const y of [48, 140]) rect('#553820', 44, y, 28, 80), rect('#553820', 78, y, 28, 80);
    rect('#30383e', 142, 60, 88, 112);
    rect('#74848e', 148, 66, 36, 100), rect('#5d6b74', 188, 66, 36, 100);
    c.strokeStyle = '#22262a';
    c.lineWidth = 3;
    for (let i = 1; i < 6; i++) (c.beginPath(), c.moveTo(142 + i * 15, 60), c.lineTo(142 + i * 15, 172), c.stroke());
    grime(w, h, 18, 0.1);
  });
  inside(PX.oldWindow, (w, h) => {
    rect('#e9e2d3', 0, 0, w, h);
    rect('#cbbfa7', 44, 26, 168, 204);
    rect('#2c5b4c', 56, 40, 144, 178);
    for (const x of [62, 131]) {
      rect('#3b7763', x, 46, 63, 166);
      for (let y = 52; y < 206; y += 9) rect('#23493d', x + 6, y, 51, 4);
    }
    grime(w, h, 40, 0.2);
  });
  inside(PX.frontDoor, (w, h) => {
    rect('#e6dfd2', 0, 0, w, h);
    rect('#5a3216', 78, 30, 100, h - 30);
    rect('#7b4a24', 86, 40, 40, 200), rect('#7b4a24', 130, 40, 40, 200);
    rect('#e3b341', 72, 18, 112, 12);
    for (let i = 0; i < 12; i++) rect('#4d8a34', 74 + i * 9.4, 26, 6, 16);
  });
  inside(PX.grille, (w, h) => {
    rect('#39424a', 0, 0, w, h);
    for (let i = 0; i < 9; i++) rect('#d9d6cc', i * 31, 0, 5, h), rect('#d9d6cc', 0, i * 31, w, 5);
  });
  inside(PX.railing, (w, h) => {
    rect('#8a8d8c', 0, 0, w, h);
    for (let i = 0; i < 16; i++) rect('#eeeae0', i * 16 + 3, 0, 8, h);
    rect('#f4f0e6', 0, 0, w, 26);
  });
  inside(PX.gate, (w, h) => {
    rect('#23282c', 0, 0, w, h);
    for (let i = 0; i < 20; i++) rect('#4f5a62', i * 13 + 2, 8, 5, h);
    for (const y of [16, 120, 226]) rect('#66727a', 0, y, w, 9);
    rect('#66727a', w / 2 - 6, 0, 12, h);
  });
  inside(PX.posters, (w, h) => {
    rect('#dcd2bd', 0, 0, w, h);
    const words = [['திரைப்படம்', 'NOW SHOWING'], ['பொதுக்கூட்டம்', 'MEETING'], ['டியூஷன்', 'TUITION 10-12'], ['வேலை', 'JOBS'], ['விற்பனை', 'SALE'], ['யோகா', 'YOGA CLASS']];
    words.forEach(([a, b], i) => {
      c.save();
      c.translate(8 + (i % 3) * 82, 14 + Math.floor(i / 3) * 118);
      c.rotate((r() - 0.5) * 0.06);
      rect(stock[i]!, 0, 0, 76, 106);
      rect('rgba(255,255,255,0.86)', 5, 60, 66, 40);
      c.fillStyle = '#1a1a1a';
      c.textAlign = 'center';
      fitText(c, a!, 38, 76, 62, 18);
      fitText(c, b!, 38, 92, 60, 12);
      c.restore();
    });
    grime(w, h, 60, 0.3);
  });

  const ads: [Px, string, string, string, string][] = [
    [PX.ad0, 'உங்கள் கனவு இல்லம்', 'YOUR DREAM HOME ON OMR', '#0b3d63', '#ffd34d'],
    [PX.ad1, 'பட்டுத் திருவிழா', 'SILK FESTIVAL THIS WEEK', '#8c1238', '#ffe6a3'],
    [PX.ad2, 'மெதுவாக செல்லவும்', 'DRIVE SLOW · REACH HOME', '#0f6b46', '#ffffff'],
    [PX.ad3, 'கணினி பயிற்சி', 'LEARN TO CODE IN 90 DAYS', '#e9e4d6', '#1c2f6e'],
  ];
  for (const [p, ta, en, bg, fg] of ads)
    inside(p, (w, h) => {
      rect(bg, 0, 0, w, h);
      c.globalAlpha = 0.3;
      for (let i = 0; i < 6; i++) rect(fg, w - 210 + i * 34, h - 60 - ((i * 53) % 110), 26, 220);
      c.globalAlpha = 1;
      c.fillStyle = fg;
      c.textAlign = 'left';
      fitText(c, ta, 26, 86, w - 60, 62);
      fitText(c, en, 26, 158, w - 60, 34);
      rect(fg, 26, 196, 150, 7);
      grime(w, h, 24, 0.1);
    });

  for (const [p, a] of [[PX.awningRed, '#b8322a'], [PX.awningBlue, '#255f9c']] as [Px, string][])
    inside(p, (w, h) => {
      for (let i = 0; i < 8; i++) rect(i % 2 ? a : '#ece6d8', i * 32, 0, 32, h);
      grime(w, h, 50, 0.25);
    });
  inside(PX.tarp, (w, h) => {
    rect('#2c62a3', 0, 0, w, h);
    for (let i = 0; i < 30; i++) rect(`rgba(255,255,255,${r() * 0.12})`, 0, r() * h, w, 1 + r() * 7);
    grime(w, h, 50, 0.3);
  });
  inside(PX.sheet, (w, h) => {
    for (let x = 0; x < w; x += 16) {
      const g = c.createLinearGradient(x, 0, x + 16, 0);
      g.addColorStop(0, '#777c7e');
      g.addColorStop(0.5, '#c3c7c8');
      g.addColorStop(1, '#777c7e');
      c.fillStyle = g;
      c.fillRect(x, 0, 16, h);
    }
    for (let i = 0; i < 60; i++) rect(`rgba(120,62,26,${r() * 0.4})`, r() * w, r() * h, 3 + r() * 16, 4 + r() * 60);
  });
  inside(PX.wall, (w, h) => {
    rect('#e8e2d4', 0, 0, w, h);
    for (let i = 0; i < 90; i++) rect(`rgba(90,80,62,${r() * 0.13})`, r() * w, r() * h, 10 + r() * 50, 4 + r() * 30);
    const g = c.createLinearGradient(0, h, 0, h * 0.55);
    g.addColorStop(0, 'rgba(96,62,34,0.75)');
    g.addColorStop(1, 'rgba(96,62,34,0)');
    c.fillStyle = g;
    c.fillRect(0, 0, w, h);
    grime(w, h, 50, 0.25);
  });
  const plate = (p: Px, ta: string, en: string, bg: string, fg: string) =>
    inside(p, (w, h) => {
      rect(bg, 0, 0, w, h);
      c.fillStyle = fg;
      c.textAlign = 'center';
      fitText(c, ta, w / 2, 48, w - 40, 50);
      fitText(c, en, w / 2, 100, w - 60, 30);
    });
  plate(PX.stop, 'பேருந்து நிறுத்தம்', 'BUS STOP', '#0d4f8b', '#ffffff');
  plate(PX.campus, 'தொழில்நுட்ப வளாகம்', 'TECHNOLOGY CAMPUS', '#e9ebec', '#23343f');
  inside(PX.stopAd, (w, h) => {
    rect('#f2b61b', 0, 0, w, h);
    rect('#23262a', 14, 14, w - 28, 70);
    c.fillStyle = '#f2b61b';
    c.textAlign = 'center';
    fitText(c, 'வழித்தடம்', w / 2, 38, 200, 30);
    fitText(c, 'ROUTES', w / 2, 68, 180, 22);
    c.fillStyle = '#23262a';
    for (let i = 0; i < 6; i++) rect('#23262a', 34, 104 + i * 23, 120 + ((i * 37) % 60), 8), rect('#a83a16', 18, 102 + i * 23, 11, 12);
  });

  // ---- transparent band: ground pictures and small parts ----
  inside([0, 1792, 128, 256], (w, h) => {
    rect('#fff', 0, 0, w, h);
    for (let i = 0; i < 120; i++) rect(`rgba(90,84,74,${r() * 0.09})`, r() * w, r() * h, 3 + r() * 14, 3 + r() * 14);
  });
  inside(PX.fan, (w, h) => {
    rect('#dcdcd4', 0, 0, w, h);
    (c.fillStyle = '#3a3d3f'), c.beginPath(), c.arc(54, 64, 46, 0, 7), c.fill();
    c.strokeStyle = '#c4c6c4';
    c.lineWidth = 2;
    for (let k = 8; k < 46; k += 7) (c.beginPath(), c.arc(54, 64, k, 0, 7), c.stroke());
    for (let y = 20; y < 112; y += 8) rect('#a9aba6', 106, y, 16, 4);
  });
  inside(PX.manhole, () => {
    (c.fillStyle = '#7b776f'), c.beginPath(), c.arc(64, 64, 62, 0, 7), c.fill();
    (c.fillStyle = '#3b3632'), c.beginPath(), c.arc(64, 64, 49, 0, 7), c.fill();
    c.strokeStyle = '#5d554d';
    c.lineWidth = 4;
    for (let i = -4; i <= 4; i++) {
      const q = Math.sqrt(46 * 46 - (i * 10) ** 2);
      c.beginPath(), c.moveTo(64 + i * 10, 64 - q), c.lineTo(64 + i * 10, 64 + q), c.stroke();
      c.beginPath(), c.moveTo(64 - q, 64 + i * 10), c.lineTo(64 + q, 64 + i * 10), c.stroke();
    }
  });
  inside(PX.grate, (w, h) => {
    rect('#8b867c', 0, 0, w, h);
    rect('#2b2825', 10, 10, w - 20, h - 20);
    for (let i = 0; i < 8; i++) rect('#5b5650', 14 + i * 13, 10, 6, h - 20);
  });
  inside(PX.fruit, (w, h) => {
    rect('#5c4024', 0, 0, w, h);
    const cols = ['#e2a01e', '#c8321f', '#7fae2d', '#e8c22c', '#d9691d'];
    for (let y = 0; y < 8; y++) for (let x = 0; x < 9; x++) (c.fillStyle = cols[Math.floor(x / 2) % 5]!), c.beginPath(), c.arc(7 + x * 15 + (y % 2) * 6, 8 + y * 16, 8, 0, 7), c.fill();
  });
  inside(PX.menu, (w, h) => {
    rect('#17231c', 0, 0, w, h);
    c.fillStyle = '#f1efe2';
    c.textAlign = 'center';
    [['டீ', '15'], ['காபி', '20'], ['வடை', '10'], ['பஜ்ஜி', '10']].forEach(([a, b], i) => (fitText(c, a!, 44, 26 + i * 27, 70, 20), fitText(c, b!, 102, 26 + i * 27, 34, 18)));
  });
  /** Ragged blob: patches and holes never have straight edges. */
  const blob = (cx: number, cy: number, rx: number, ry: number, rough: number) => {
    c.beginPath();
    for (let i = 0; i < 40; i++) {
      const a = (i / 40) * Math.PI * 2;
      const k = 1 - rough * r();
      const q = Math.max(Math.abs(Math.cos(a)), Math.abs(Math.sin(a))) ** 0.7;
      c.lineTo(cx + (Math.cos(a) * rx * k) / q, cy + (Math.sin(a) * ry * k) / q);
    }
    c.closePath();
    c.fill();
  };
  const speckle = (w: number, h: number, n: number) => {
    c.globalCompositeOperation = 'source-atop';
    for (let i = 0; i < n; i++) rect(`rgba(${r() > 0.5 ? '150,142,130' : '10,9,8'},${r() * 0.35})`, r() * w, r() * h, 1.5 + r() * 3, 1.5 + r() * 3);
    c.globalCompositeOperation = 'source-over';
  };
  inside(PX.patch, (w, h) => {
    c.fillStyle = 'rgba(38,37,36,0.62)';
    blob(128, 128, 104, 104, 0.09);
    speckle(w, h, 900);
  });
  inside(PX.pothole, (w, h) => {
    c.fillStyle = 'rgba(112,98,80,0.85)';
    blob(128, 128, 98, 98, 0.24);
    c.fillStyle = 'rgba(46,38,31,0.95)';
    blob(124, 122, 74, 74, 0.26);
    speckle(w, h, 1100);
  });
  inside(PX.crack, () => {
    c.strokeStyle = 'rgba(18,17,16,0.5)';
    for (let k = 0; k < 7; k++) {
      let [x, y] = [r() * 256, k < 4 ? 0 : r() * 256];
      c.lineWidth = 1 + r() * 1.3;
      c.beginPath();
      c.moveTo(x, y);
      for (let i = 0; i < 16; i++) c.lineTo((x += (r() - 0.5) * 34), (y += 6 + r() * 14));
      c.stroke();
    }
  });
  inside(PX.breaker, (w, h) => {
    rect('#232323', 0, 0, w, h);
    c.fillStyle = '#d9a514';
    for (let i = -3; i < 6; i++) (c.beginPath(), c.moveTo(i * 64, h), c.lineTo(i * 64 + 32, h), c.lineTo(i * 64 + 160, 0), c.lineTo(i * 64 + 128, 0), c.fill());
    for (let i = 0; i < 500; i++) rect(`rgba(40,38,36,${r() * 0.7})`, r() * w, r() * h, 2 + r() * 9, 2 + r() * 4);
  });
  inside(PX.stain, () => {
    for (let i = 0; i < 26; i++) {
      const [x, y, q] = [70 + r() * 116, 50 + r() * 156, 8 + r() * 34];
      const g = c.createRadialGradient(x, y, 0, x, y, q);
      g.addColorStop(0, 'rgba(12,11,10,0.34)');
      g.addColorStop(1, 'rgba(12,11,10,0)');
      c.fillStyle = g;
      c.fillRect(x - q, y - q, q * 2, q * 2);
    }
  });
}

export interface StreetAtlas {
  day: DynamicTexture;
  night: DynamicTexture;
}

/** `size` 2048 normally, 1024 on low. Redrawn once the Tamil font has arrived; until then the system font stands in. */
export function streetAtlas(scene: Scene, size: number): StreetAtlas {
  const day = new DynamicTexture('street-atlas', { width: size, height: size }, scene, true, Texture.TRILINEAR_SAMPLINGMODE);
  const night = new DynamicTexture('street-atlas-lit', { width: size / 2, height: size / 2 }, scene, true, Texture.TRILINEAR_SAMPLINGMODE);
  day.hasAlpha = true;
  day.anisotropicFilteringLevel = 4;
  const draw = () => {
    paint(day.getContext() as unknown as Ctx, size);
    day.update();
    const c = night.getContext() as unknown as Ctx;
    c.fillStyle = '#000';
    c.fillRect(0, 0, size / 2, size / 2);
    const [from, to] = [size / S, size / 2 / S];
    for (const [[x, y, w, h], a] of LIT) {
      c.globalAlpha = a;
      c.drawImage((day.getContext() as unknown as Ctx).canvas, x * from, y * from, w * from, h * from, x * to, y * to, w * to, h * to);
    }
    c.globalAlpha = 1;
    night.update();
  };
  draw();
  void document.fonts?.load(`700 48px "Noto Sans Tamil"`, 'அ').then(
    (faces) => {
      if (faces.length && !scene.isDisposed) draw();
    },
    () => undefined, // offline: the system font stays
  );
  return { day, night };
}
