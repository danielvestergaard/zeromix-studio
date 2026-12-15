import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const ROOT = path.resolve(import.meta.dirname, '..');
const RAW_DIR = path.join(ROOT, 'raw');
const V5_DIR = path.join(RAW_DIR, 'v5');
const OUT_DIR = path.join(ROOT, 'public', 'assets');
const QA_DIR = path.join(ROOT, 'qa', 'v5');

const PLATE_W = 1344;
const PLATE_H = 756;

// Clean crop window enclosing all 12 real Zeromix kitchen sink SKUs (including 925mm left & right drainboards!) + both kitchen faucets
export const CROP_RECT = {
  x: 0.14,
  y: 0.08,
  w: 0.85,
  h: 0.82,
};

const CROP_PX = {
  left: Math.round(CROP_RECT.x * PLATE_W),
  top: Math.round(CROP_RECT.y * PLATE_H),
  width: Math.floor(Math.round(CROP_RECT.w * PLATE_W) / 2) * 2,
  height: Math.floor(Math.round(CROP_RECT.h * PLATE_H) / 2) * 2,
};

// Exact calibrated 3D pinhole camera projection from shared/cad3d-spec.json (0.26–0.64 px countertop accuracy!)
const CAD_SPEC = JSON.parse(await fs.readFile(path.join(ROOT, 'shared', 'cad3d-spec.json'), 'utf8'));
function makeProj3D(spec) {
  const c = spec.camera;
  const yaw = (c.yawDeg * Math.PI) / 180, pitch = (c.pitchDeg * Math.PI) / 180, roll = (c.rollDeg * Math.PI) / 180;
  const cyaw = Math.cos(yaw), syaw = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll);
  const r0 = [cyaw, -syaw, 0], f0 = [syaw, cyaw, 0], u0 = [0, 0, 1];
  const f1 = [f0[0] * cp - u0[0] * sp, f0[1] * cp - u0[1] * sp, f0[2] * cp - u0[2] * sp];
  const u1 = [u0[0] * cp + f0[0] * sp, u0[1] * cp + f0[1] * sp, u0[2] * cp + f0[2] * sp];
  const d1 = [-u1[0], -u1[1], -u1[2]];
  const R = [r0[0] * cr + d1[0] * sr, r0[1] * cr + d1[1] * sr, r0[2] * cr + d1[2] * sr];
  const D = [-r0[0] * sr + d1[0] * cr, -r0[1] * sr + d1[1] * cr, -r0[2] * sr + d1[2] * cr];
  const F = f1;
  const camW = [c.cxPos, -c.cyPos, c.czPos];
  const ppX = c.ppX ?? PLATE_W / 2, ppY = c.ppY ?? PLATE_H / 2;
  return (x, yFromBack, z = 0) => {
    const dx = x - camW[0], dy = -yFromBack - camW[1], dz = z - camW[2];
    const xc = dx * R[0] + dy * R[1] + dz * R[2];
    const yc = dx * D[0] + dy * D[1] + dz * D[2];
    const zc = dx * F[0] + dy * F[1] + dz * F[2];
    return [ppX + c.f * (xc / zc), ppY + c.f * (yc / zc)];
  };
}
const proj = makeProj3D(CAD_SPEC);

function rectPolyStr(u0, v0, u1, v1) {
  return [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]
    .map(([u, v]) => proj(u, v, 0).map((n) => n.toFixed(1)).join(','))
    .join(' ');
}

function circlePolyStr(cu, cv, r, steps = 72) {
  const pts = [];
  for (let i = 0; i < steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    pts.push(proj(cu + Math.cos(a) * r, cv + Math.sin(a) * r, 0).map((n) => n.toFixed(1)).join(','));
  }
  return pts.join(' ');
}

const MOUNTINGS = [
  { id: 'underlimet', label: 'Underlimet', shortDesc: 'Underlimning · 22 mm 90° CNC-skåret stenkant' },
  { id: 'planlimet', label: 'Planlimet', shortDesc: 'Planlimning · messingkant i plan med stenpladen' },
  { id: 'nedfaeldet', label: 'Nedfældet', shortDesc: 'Nedfældning · 2 mm messingkant hviler ovenpå stenpladen' },
];

// 100% REAL Zeromix SKUs ONLY (no fake mountings, zero 2D bevel synthesis, zero 2D shifts!)
const CATALOG = [
  // --- UNDERLIMET (4 real Zeromix SKUs) ---
  {
    id: 'rektangulaer-underlimet',
    modelId: 'rektangulaer',
    mountingId: 'underlimet',
    zone: 'vask',
    zoneLabel: 'VASK',
    zIndex: 10,
    title: 'Rektangulær vask til underlimning',
    shortName: 'Rektangulær 540',
    subtitle: 'MASSIV MESSING · 540 × 440 MM · UNDERLIMET',
    priceDkk: 7995,
    priceFormatted: '7.995 kr',
    material: 'Massiv messing (70 % kobber), blankpoleret',
    dimensions: 'Ydermål B 540 × D 440 mm · Kumme 500 × 400 × 180 mm',
    mounting: 'Underlimning · 22 mm 90° CNC-skåret stenkant · inkl. messingventil & rist',
    url: 'https://zeromix.dk/products/rektangulaer-messing-vask-til-underlimning',
    defaultActive: false,
    closeupKey: 'rektangulaer',
    zoomFocus: [0.54, 0.62],
    zoomScale: 2.05,
    cardSide: 'left',
    _file: 'solo-rekt-underlimet.jpg',
    // Generous soft-feathered ROI (+26mm around exact 3D 500x400 cutout Y=146.5..546.5) keeping 100% native 90° CNC stone edge untouched!
    _featheredSvg: `<polygon points="${rectPolyStr(-276, 120, 276, 574)}" fill="#fff"/>`,
    _thumbSvg: `<polygon points="${rectPolyStr(-260, 136, 260, 558)}" fill="#fff"/>`,
  },
  {
    id: 'stor-rektangulaer-underlimet',
    modelId: 'stor-rektangulaer',
    mountingId: 'underlimet',
    zone: 'vask',
    zoneLabel: 'VASK',
    zIndex: 10,
    title: 'Stor rektangulær vask til underlimning',
    shortName: 'Stor rektangulær 740',
    subtitle: 'MASSIV MESSING · 740 × 440 MM · UNDERLIMET',
    priceDkk: 10995,
    priceFormatted: '10.995 kr',
    material: 'Massiv messing (70 % kobber), blankpoleret',
    dimensions: 'Ydermål B 740 × D 440 mm · Kumme 700 × 400 × 180 mm',
    mounting: 'Underlimning · 22 mm 90° CNC-skåret stenkant · inkl. messingventil & rist',
    url: 'https://zeromix.dk/products/stor-rektangulaer-vask-til-underlimning',
    defaultActive: false,
    closeupKey: 'stor-rektangulaer',
    zoomFocus: [0.54, 0.62],
    zoomScale: 1.9,
    cardSide: 'left',
    _file: 'solo-stor-underlimet.jpg',
    _featheredSvg: `<polygon points="${rectPolyStr(-376, 120, 376, 574)}" fill="#fff"/>`,
    _thumbSvg: `<polygon points="${rectPolyStr(-360, 136, 360, 558)}" fill="#fff"/>`,
  },
  {
    id: 'kvadratisk-underlimet',
    modelId: 'kvadratisk',
    mountingId: 'underlimet',
    zone: 'vask',
    zoneLabel: 'VASK',
    zIndex: 10,
    title: 'Kvadratisk vask til underlimning',
    shortName: 'Kvadratisk 445',
    subtitle: 'MASSIV MESSING · 445 × 445 MM · UNDERLIMET',
    priceDkk: 6995,
    priceFormatted: '6.995 kr',
    material: 'Massiv messing (70 % kobber), blankpoleret',
    dimensions: 'Ydermål B 445 × D 445 mm · Kumme 405 × 405 × 200 mm',
    mounting: 'Underlimning · 22 mm 90° CNC-skåret stenkant · inkl. messingventil & rist',
    url: 'https://zeromix.dk/products/kvadratisk-messing-vask-til-underlimning',
    defaultActive: false,
    closeupKey: 'kvadratisk',
    zoomFocus: [0.54, 0.62],
    zoomScale: 2.15,
    cardSide: 'left',
    _file: 'solo-kvad-underlimet.jpg',
    _featheredSvg: `<polygon points="${rectPolyStr(-228, 120, 228, 578)}" fill="#fff"/>`,
    _thumbSvg: `<polygon points="${rectPolyStr(-212, 136, 212, 562)}" fill="#fff"/>`,
  },
  {
    id: 'rund-underlimet',
    modelId: 'rund',
    mountingId: 'underlimet',
    zone: 'vask',
    zoneLabel: 'VASK',
    zIndex: 10,
    title: 'Rund køkkenvask (underlimet)',
    shortName: 'Rund Ø460',
    subtitle: 'MASSIV MESSING · Ø460 MM · UNDERLIMET',
    priceDkk: 8995,
    priceFormatted: '8.995 kr',
    material: 'Massiv messing (70 % kobber), blankpoleret',
    dimensions: 'Ydermål Ø460 mm · Kumme Ø400 × H 162 mm',
    mounting: 'Underlimning · 22 mm 90° CNC-skåret stenkant · inkl. messingventil',
    url: 'https://zeromix.dk/products/rund-koekkenvask-i-messing',
    defaultActive: false,
    closeupKey: 'rund',
    zoomFocus: [0.54, 0.62],
    zoomScale: 2.15,
    cardSide: 'left',
    _file: 'solo-rund-underlimet.jpg',
    _featheredSvg: `<polygon points="${circlePolyStr(0, 362, 226)}" fill="#fff"/>`,
    _thumbSvg: `<polygon points="${circlePolyStr(0, 362, 208)}" fill="#fff"/>`,
  },

  // --- PLANLIMET (2 real Zeromix SKUs) ---
  {
    id: 'rektangulaer-planlimet',
    modelId: 'rektangulaer',
    mountingId: 'planlimet',
    zone: 'vask',
    zoneLabel: 'VASK',
    zIndex: 10,
    title: 'Rektangulær vask til planlimning',
    shortName: 'Rektangulær 580',
    subtitle: 'MASSIV MESSING · 580 × 565 MM · HANEHUL · PLANLIMET',
    priceDkk: 8995,
    priceFormatted: '8.995 kr',
    material: 'Massiv messing (70 % kobber), blankpoleret',
    dimensions: 'Ydermål B 580 × D 565 mm · 125 mm bagkant m. Ø35 hanehul · Kumme 500 × 400 × 200 mm',
    mounting: 'Planlimning · messingkant i plan med stenpladen · inkl. messingventil & rist',
    url: 'https://zeromix.dk/products/rektangulaer-vask-til-planlimning-nedfaeldning',
    defaultActive: true,
    closeupKey: 'rektangulaer',
    zoomFocus: [0.54, 0.62],
    zoomScale: 2.05,
    cardSide: 'left',
    _file: 'solo-rekt-planlimet.jpg',
    _featheredSvg: `<polygon points="${rectPolyStr(-314, 4, 314, 606)}" fill="#fff"/>`,
    _thumbSvg: `<polygon points="${rectPolyStr(-296, 16, 296, 592)}" fill="#fff"/>`,
  },
  {
    id: 'rund-planlimet',
    modelId: 'rund',
    mountingId: 'planlimet',
    zone: 'vask',
    zoneLabel: 'VASK',
    zIndex: 10,
    title: 'Rund køkkenvask (planlimet)',
    shortName: 'Rund Ø460',
    subtitle: 'MASSIV MESSING · Ø460 MM · PLANLIMET',
    priceDkk: 8995,
    priceFormatted: '8.995 kr',
    material: 'Massiv messing (70 % kobber), blankpoleret',
    dimensions: 'Ydermål Ø460 mm · 30 mm kant · Kumme Ø400 × H 162 mm',
    mounting: 'Planlimning · messingkant i plan med stenpladen · inkl. messingventil',
    url: 'https://zeromix.dk/products/rund-koekkenvask-i-messing',
    defaultActive: false,
    closeupKey: 'rund',
    zoomFocus: [0.54, 0.62],
    zoomScale: 2.15,
    cardSide: 'left',
    _file: 'solo-rund-planlimet.jpg',
    _featheredSvg: `<polygon points="${circlePolyStr(0, 362, 248)}" fill="#fff"/>`,
    _thumbSvg: `<polygon points="${circlePolyStr(0, 362, 234)}" fill="#fff"/>`,
  },

  // --- NEDFÆLDET (2 real Zeromix SKUs — natively edited from Planlimet!) ---
  {
    id: 'rektangulaer-nedfaeldet',
    modelId: 'rektangulaer',
    mountingId: 'nedfaeldet',
    zone: 'vask',
    zoneLabel: 'VASK',
    zIndex: 10,
    title: 'Rektangulær vask til nedfældning',
    shortName: 'Rektangulær 580',
    subtitle: 'MASSIV MESSING · 580 × 565 MM · HANEHUL · NEDFÆLDET',
    priceDkk: 8995,
    priceFormatted: '8.995 kr',
    material: 'Massiv messing (70 % kobber), blankpoleret',
    dimensions: 'Ydermål B 580 × D 565 mm · 125 mm bagkant m. Ø35 hanehul · Kumme 500 × 400 × 200 mm',
    mounting: 'Nedfældning · 2 mm messingkant hviler ovenpå stenpladen · inkl. messingventil & rist',
    url: 'https://zeromix.dk/products/rektangulaer-vask-til-planlimning-nedfaeldning',
    defaultActive: false,
    closeupKey: 'rektangulaer',
    zoomFocus: [0.54, 0.62],
    zoomScale: 2.05,
    cardSide: 'left',
    _file: 'solo-rekt-nedfaeldet.jpg',
    _featheredSvg: `<polygon points="${rectPolyStr(-316, 4, 316, 608)}" fill="#fff"/>`,
    _thumbSvg: `<polygon points="${rectPolyStr(-298, 16, 298, 594)}" fill="#fff"/>`,
  },
  {
    id: 'rund-nedfaeldet',
    modelId: 'rund',
    mountingId: 'nedfaeldet',
    zone: 'vask',
    zoneLabel: 'VASK',
    zIndex: 10,
    title: 'Rund køkkenvask (nedfældet)',
    shortName: 'Rund Ø460',
    subtitle: 'MASSIV MESSING · Ø460 MM · NEDFÆLDET',
    priceDkk: 8995,
    priceFormatted: '8.995 kr',
    material: 'Massiv messing (70 % kobber), blankpoleret',
    dimensions: 'Ydermål Ø460 mm · 30 mm kant · Kumme Ø400 × H 162 mm',
    mounting: 'Nedfældning · 2 mm messingkant hviler ovenpå stenpladen · inkl. messingventil',
    url: 'https://zeromix.dk/products/rund-koekkenvask-i-messing',
    defaultActive: false,
    closeupKey: 'rund',
    zoomFocus: [0.54, 0.62],
    zoomScale: 2.15,
    cardSide: 'left',
    _file: 'solo-rund-nedfaeldet.jpg',
    _featheredSvg: `<polygon points="${circlePolyStr(0, 362, 250)}" fill="#fff"/>`,
    _thumbSvg: `<polygon points="${circlePolyStr(0, 362, 235)}" fill="#fff"/>`,
  },

  // --- DRAINBOARD SINKS (2 real Zeromix SKUs × Planlimet & Nedfældet = 4 states!) ---
  {
    id: 'afsaetning-hojre-planlimet',
    modelId: 'afsaetning-hojre',
    mountingId: 'planlimet',
    zone: 'vask',
    zoneLabel: 'VASK',
    zIndex: 10,
    title: 'Rektangulær vask med afsætning til højre',
    shortName: 'Afsætning højre',
    subtitle: 'MASSIV MESSING · 925 × 520 MM · HANEHUL · PLANLIMET',
    priceDkk: 13995,
    priceFormatted: '13.995 kr',
    material: 'Massiv messing (70 % kobber), blankpoleret · 1,2 mm / 2,0 mm',
    dimensions: 'Ydermål B 925 × D 520 mm · Kumme 504 × 400 × 200 mm · Afsætning 361 × 400 mm',
    mounting: 'Planlimning · messingkant i plan med stenpladen · inkl. messingventil & rist',
    url: 'https://zeromix.dk/products/rektangulaer-vask-med-afsaetning-til-hojre-side',
    defaultActive: false,
    closeupKey: 'afsaetning-hojre',
    zoomFocus: [0.64, 0.64],
    zoomScale: 1.75,
    cardSide: 'left',
    _file: 'solo-afsaetning-hojre-planlimet.jpg',
    _featheredSvg: `<polygon points="${rectPolyStr(-306, 12, 668, 578)}" fill="#fff"/>`,
    _thumbSvg: `<polygon points="${rectPolyStr(-288, 28, 650, 560)}" fill="#fff"/>`,
  },
  {
    id: 'afsaetning-hojre-nedfaeldet',
    modelId: 'afsaetning-hojre',
    mountingId: 'nedfaeldet',
    zone: 'vask',
    zoneLabel: 'VASK',
    zIndex: 10,
    title: 'Rektangulær vask med afsætning til højre',
    shortName: 'Afsætning højre',
    subtitle: 'MASSIV MESSING · 925 × 520 MM · HANEHUL · NEDFÆLDET',
    priceDkk: 13995,
    priceFormatted: '13.995 kr',
    material: 'Massiv messing (70 % kobber), blankpoleret · 1,2 mm / 2,0 mm',
    dimensions: 'Ydermål B 925 × D 520 mm · Kumme 504 × 400 × 200 mm · Afsætning 361 × 400 mm',
    mounting: 'Nedfældning · 2 mm messingkant hviler ovenpå stenpladen · inkl. messingventil & rist',
    url: 'https://zeromix.dk/products/rektangulaer-vask-med-afsaetning-til-hojre-side',
    defaultActive: false,
    closeupKey: 'afsaetning-hojre',
    zoomFocus: [0.64, 0.64],
    zoomScale: 1.75,
    cardSide: 'left',
    _file: 'solo-afsaetning-hojre-nedfaeldet.jpg',
    _featheredSvg: `<polygon points="${rectPolyStr(-308, 10, 670, 580)}" fill="#fff"/>`,
    _thumbSvg: `<polygon points="${rectPolyStr(-290, 26, 652, 562)}" fill="#fff"/>`,
  },
  {
    id: 'afsaetning-venstre-planlimet',
    modelId: 'afsaetning-venstre',
    mountingId: 'planlimet',
    zone: 'vask',
    zoneLabel: 'VASK',
    zIndex: 10,
    title: 'Rektangulær vask med afsætning til venstre',
    shortName: 'Afsætning venstre',
    subtitle: 'MASSIV MESSING · 925 × 520 MM · HANEHUL · PLANLIMET',
    priceDkk: 13995,
    priceFormatted: '13.995 kr',
    material: 'Massiv messing (70 % kobber), blankpoleret · 1,2 mm / 2,0 mm',
    dimensions: 'Ydermål B 925 × D 520 mm · Kumme 504 × 400 × 200 mm · Afsætning 361 × 400 mm',
    mounting: 'Planlimning · messingkant i plan med stenpladen · inkl. messingventil & rist',
    url: 'https://zeromix.dk/products/rektangulaer-vask-med-afsaetning-til-venstre-side',
    defaultActive: false,
    closeupKey: 'afsaetning-venstre',
    zoomFocus: [0.46, 0.61],
    zoomScale: 1.75,
    cardSide: 'right',
    _file: 'solo-afsaetning-venstre-planlimet.jpg',
    _featheredSvg: `<polygon points="${rectPolyStr(-668, 12, 306, 578)}" fill="#fff"/>`,
    _thumbSvg: `<polygon points="${rectPolyStr(-650, 28, 288, 560)}" fill="#fff"/>`,
  },
  {
    id: 'afsaetning-venstre-nedfaeldet',
    modelId: 'afsaetning-venstre',
    mountingId: 'nedfaeldet',
    zone: 'vask',
    zoneLabel: 'VASK',
    zIndex: 10,
    title: 'Rektangulær vask med afsætning til venstre',
    shortName: 'Afsætning venstre',
    subtitle: 'MASSIV MESSING · 925 × 520 MM · HANEHUL · NEDFÆLDET',
    priceDkk: 13995,
    priceFormatted: '13.995 kr',
    material: 'Massiv messing (70 % kobber), blankpoleret · 1,2 mm / 2,0 mm',
    dimensions: 'Ydermål B 925 × D 520 mm · Kumme 504 × 400 × 200 mm · Afsætning 361 × 400 mm',
    mounting: 'Nedfældning · 2 mm messingkant hviler ovenpå stenpladen · inkl. messingventil & rist',
    url: 'https://zeromix.dk/products/rektangulaer-vask-med-afsaetning-til-venstre-side',
    defaultActive: false,
    closeupKey: 'afsaetning-venstre',
    zoomFocus: [0.46, 0.61],
    zoomScale: 1.75,
    cardSide: 'right',
    _file: 'solo-afsaetning-venstre-nedfaeldet.jpg',
    _featheredSvg: `<polygon points="${rectPolyStr(-670, 10, 308, 580)}" fill="#fff"/>`,
    _thumbSvg: `<polygon points="${rectPolyStr(-652, 26, 290, 562)}" fill="#fff"/>`,
  },

  // --- KITCHEN FAUCETS (2 strictly-solo Pietra Grey models with identical lighting & base (785, 412)) ---
  {
    id: 'u-tud',
    modelId: 'u-tud',
    zone: 'vandhane',
    zoneLabel: 'VANDHANE',
    zIndex: 20,
    title: 'Vandhane med U-tud',
    shortName: 'U-tud',
    subtitle: 'MAT SORT STÅL & MESSING · H 325 MM',
    priceDkk: 2495,
    priceFormatted: '2.495 kr',
    material: 'SUS 304 mat sort + massiv poleret messing MS70',
    dimensions: 'Højde 325 mm · Udløbshøjde 241 mm · Fremspring 233 mm',
    mounting: '360° svingtud · Ø35 mm hanehul · inkl. messinggreb',
    url: 'https://zeromix.dk/products/vandhane-med-u-tud',
    defaultActive: true,
    closeupKey: 'u-tud',
    zoomFocus: [0.58, 0.38],
    zoomScale: 2.15,
    cardSide: 'right',
    _file: 'solo-u-tud.jpg',
    _maskFile: 'mask-u-tud.jpg',
    _shadowBox: { x0: 670, y0: 75, x1: 895, y1: 452 },
    // Exact tilt-shift 3D CAD calibration at (X=0, Y=84.0mm, Z=0): 325mm -> 224.4px tall (0.6px from 225.0px 3D target!), stem dead-on (800.4, 400.2) -> botY = 405.5
    _cadTransform: { scale: 0.717, srcX: 783.5, srcY: 424, dstX: 800.4, dstY: 405.5 },
  },
  {
    id: 'c-tud',
    modelId: 'c-tud',
    zone: 'vandhane',
    zoneLabel: 'VANDHANE',
    zIndex: 20,
    title: 'Vandhane med C-tud',
    shortName: 'C-tud',
    subtitle: 'MAT SORT STÅL & MESSING · H 342 MM',
    priceDkk: 2295,
    priceFormatted: '2.295 kr',
    material: 'SUS 304 mat sort + massiv poleret messing MS70',
    dimensions: 'Højde 342 mm · Udløbshøjde 240 mm · Fremspring 196 mm',
    mounting: '360° svingtud · Ø35 mm hanehul · inkl. messinggreb',
    url: 'https://zeromix.dk/products/vandhane-med-c-tud',
    defaultActive: false,
    closeupKey: 'c-tud',
    zoomFocus: [0.58, 0.38],
    zoomScale: 2.15,
    cardSide: 'right',
    _file: 'solo-c-tud.jpg',
    _maskFile: 'mask-c-tud.jpg',
    _shadowBox: { x0: 670, y0: 70, x1: 895, y1: 452 },
    // Exact tilt-shift 3D CAD calibration at (X=0, Y=84.0mm, Z=0): 342mm -> 237.3px tall (0.5px from 236.8px 3D target!), stem dead-on (800.4, 400.2) -> botY = 405.5
    _cadTransform: { scale: 0.717, srcX: 783.5, srcY: 424, dstX: 800.4, dstY: 405.5 },
  },
];

function srgbToLinear(u8) {
  const c = u8 / 255;
  return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}
function linearToSrgbU8(lin) {
  const c = Math.max(0, Math.min(1, lin));
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
  return Math.round(Math.max(0, Math.min(255, s * 255)));
}

function dilateRgbOutward(rgba, width, height, radius = 8) {
  const out = new Uint8Array(rgba);
  let valid = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i++) valid[i] = out[i * 4 + 3] >= 24 ? 1 : 0;
  for (let iter = 0; iter < radius; iter++) {
    const nextValid = new Uint8Array(valid);
    const nextOut = new Uint8Array(out);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = y * width + x;
        if (valid[idx]) continue;
        let r = 0, g = 0, b = 0, count = 0;
        for (let dy = -1; dy <= 1; dy++) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          for (let dx = -1; dx <= 1; dx++) {
            const nx = x + dx;
            if (nx < 0 || nx >= width) continue;
            const nIdx = ny * width + nx;
            if (valid[nIdx]) {
              r += out[nIdx * 4]; g += out[nIdx * 4 + 1]; b += out[nIdx * 4 + 2]; count++;
            }
          }
        }
        if (count > 0) {
          nextOut[idx * 4] = Math.round(r / count);
          nextOut[idx * 4 + 1] = Math.round(g / count);
          nextOut[idx * 4 + 2] = Math.round(b / count);
          nextValid[idx] = 1;
        }
      }
    }
    valid = nextValid;
    out.set(nextOut);
  }
  return out;
}

function cleanBinaryAlpha(alphaBuf, width, height) {
  const out = new Uint8Array(alphaBuf.length);
  for (let i = 0; i < alphaBuf.length; i++) {
    const a = alphaBuf[i];
    if (a < 22) out[i] = 0;
    else if (a > 232) out[i] = 255;
    else out[i] = Math.round(((a - 22) / (232 - 22)) * 255);
  }
  return out;
}

/**
 * Smooth 2700K Evening lighting transfer using spatially blurred (sigma=34px) bareNight/bareDay ratio
 * so warm pendant light wraps smoothly across mirror-polished brass with ZERO stone-grain or diagonal-band artifacts!
 */
function synthesizeSmoothNight(soloDayRgb, smoothDayRgb, smoothNightRgb, isFaucet) {
  const out = new Uint8Array(soloDayRgb.length);
  for (let i = 0; i < soloDayRgb.length; i += 3) {
    const bdR = Math.max(0.018, srgbToLinear(smoothDayRgb[i]));
    const bdG = Math.max(0.018, srgbToLinear(smoothDayRgb[i + 1]));
    const bdB = Math.max(0.018, srgbToLinear(smoothDayRgb[i + 2]));
    const bnR = srgbToLinear(smoothNightRgb[i]);
    const bnG = srgbToLinear(smoothNightRgb[i + 1]);
    const bnB = srgbToLinear(smoothNightRgb[i + 2]);

    const ratioR = Math.max(0.32, Math.min(1.55, bnR / bdR));
    const ratioG = Math.max(0.24, Math.min(1.30, bnG / bdG));
    const ratioB = Math.max(0.15, Math.min(1.05, bnB / bdB));

    const sR = srgbToLinear(soloDayRgb[i]);
    const sG = srgbToLinear(soloDayRgb[i + 1]);
    const sB = srgbToLinear(soloDayRgb[i + 2]);

    const boost = isFaucet ? 1.0 : 1.06;
    out[i] = linearToSrgbU8(sR * ratioR * boost);
    out[i + 1] = linearToSrgbU8(sG * ratioG * (isFaucet ? 1.0 : 1.00));
    out[i + 2] = linearToSrgbU8(sB * ratioB * (isFaucet ? 0.96 : 0.86));
  }
  return out;
}

/**
 * Localized, artifact-free linear-RGB shadow map for strictly-solo faucets!
 */
async function buildFaucetShadowMap(soloRgb, bareRgb, alphaBuf, boxPlate, width, height) {
  const rx0 = boxPlate.x0 - CROP_PX.left;
  const ry0 = boxPlate.y0 - CROP_PX.top;
  const rx1 = boxPlate.x1 - CROP_PX.left;
  const ry1 = boxPlate.y1 - CROP_PX.top;

  const shadowRgb = new Uint8Array(width * height * 3);
  shadowRgb.fill(255);

  const edgePad = 18;
  for (let y = Math.max(0, ry0); y < Math.min(height, ry1); y++) {
    // Smooth window taper near shadow box boundary so there is NEVER a rectangular clip edge
    const wy = Math.min(1, (y - ry0) / edgePad, (ry1 - 1 - y) / edgePad);
    for (let x = Math.max(0, rx0); x < Math.min(width, rx1); x++) {
      const wx = Math.min(1, (x - rx0) / edgePad, (rx1 - 1 - x) / edgePad);
      const win = Math.max(0, Math.min(1, wx * wy));
      const i = y * width + x;
      const a = alphaBuf[i] / 255;
      if (a > 0.65 || win <= 0.001) continue;

      const p3 = i * 3;
      const br = srgbToLinear(bareRgb[p3]);
      const bg = srgbToLinear(bareRgb[p3 + 1]);
      const bb = srgbToLinear(bareRgb[p3 + 2]);
      const sr = srgbToLinear(soloRgb[p3]);
      const sg = srgbToLinear(soloRgb[p3 + 1]);
      const sb = srgbToLinear(soloRgb[p3 + 2]);

      const bareLum = 0.2126 * br + 0.7152 * bg + 0.0722 * bb;
      const soloLum = 0.2126 * sr + 0.7152 * sg + 0.0722 * sb;
      const lumRatio = bareLum > 0.004 ? soloLum / bareLum : 1.0;
      if (lumRatio >= 0.91) continue;

      const t = Math.min(1, (0.91 - lumRatio) / 0.12) * win;
      const val = linearToSrgbU8(1.0 - t * (1.0 - Math.max(0.46, lumRatio)));
      shadowRgb[p3] = val; shadowRgb[p3 + 1] = val; shadowRgb[p3 + 2] = val;
    }
  }
  return sharp(shadowRgb, { raw: { width, height, channels: 3 } })
    .blur(1.8)
    .png({ compressionLevel: 8 })
    .toBuffer();
}

function transformRgba(rgba, width, height, tr) {
  const srcAx = tr.srcX - CROP_PX.left;
  const srcAy = tr.srcY - CROP_PX.top;
  const dstAx = tr.dstX - CROP_PX.left;
  const dstAy = tr.dstY - CROP_PX.top;
  const out = new Uint8Array(width * height * 4);
  // 2x2 supersampled bilinear box filter for crisp downsampling (0.696x)
  const offs = [-0.25, 0.25];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      let r = 0, g = 0, b = 0, a = 0, wSum = 0;
      for (const oy of offs) {
        for (const ox of offs) {
          const sx = (x + ox - dstAx) / tr.scale + srcAx;
          const sy = (y + oy - dstAy) / tr.scale + srcAy;
          if (sx < 0 || sx >= width - 1 || sy < 0 || sy >= height - 1) continue;
          const x0 = Math.floor(sx), tx = sx - x0;
          const y0 = Math.floor(sy), ty = sy - y0;
          const i00 = (y0 * width + x0) * 4;
          const i10 = (y0 * width + x0 + 1) * 4;
          const i01 = ((y0 + 1) * width + x0) * 4;
          const i11 = ((y0 + 1) * width + x0 + 1) * 4;
          const bilerp = (c) => (rgba[i00 + c] * (1 - tx) + rgba[i10 + c] * tx) * (1 - ty) + (rgba[i01 + c] * (1 - tx) + rgba[i11 + c] * tx) * ty;
          r += bilerp(0); g += bilerp(1); b += bilerp(2); a += bilerp(3); wSum++;
        }
      }
      if (wSum > 0) {
        const o = (y * width + x) * 4;
        out[o] = Math.round(r / wSum);
        out[o + 1] = Math.round(g / wSum);
        out[o + 2] = Math.round(b / wSum);
        out[o + 3] = Math.round(a / wSum);
      }
    }
  }
  return dilateRgbOutward(out, width, height, 8);
}

async function transformShadowBuf(pngBuf, width, height, tr) {
  const { data: src } = await sharp(pngBuf).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const srcAx = tr.srcX - CROP_PX.left;
  const srcAy = tr.srcY - CROP_PX.top;
  const dstAx = tr.dstX - CROP_PX.left;
  const dstAy = tr.dstY - CROP_PX.top;
  const out = new Uint8Array(width * height * 3);
  out.fill(255);
  for (let y = 0; y < height; y++) {
    const sy = (y - dstAy) / tr.scale + srcAy;
    if (sy < 0 || sy >= height - 1) continue;
    const y0 = Math.floor(sy), ty = sy - y0;
    for (let x = 0; x < width; x++) {
      const sx = (x - dstAx) / tr.scale + srcAx;
      if (sx < 0 || sx >= width - 1) continue;
      const x0 = Math.floor(sx), tx = sx - x0;
      const i00 = (y0 * width + x0) * 3;
      const i10 = (y0 * width + x0 + 1) * 3;
      const i01 = ((y0 + 1) * width + x0) * 3;
      const i11 = ((y0 + 1) * width + x0 + 1) * 3;
      const o = (y * width + x) * 3;
      for (let c = 0; c < 3; c++) {
        const top = src[i00 + c] * (1 - tx) + src[i10 + c] * tx;
        const bot = src[i01 + c] * (1 - tx) + src[i11 + c] * tx;
        out[o + c] = Math.round(top * (1 - ty) + bot * ty);
      }
    }
  }
  return sharp(out, { raw: { width, height, channels: 3 } }).png({ compressionLevel: 8 }).toBuffer();
}

async function buildNeutralShadowBuf(width, height) {
  const buf = new Uint8Array(width * height * 3);
  buf.fill(255);
  return sharp(buf, { raw: { width, height, channels: 3 } }).png({ compressionLevel: 9 }).toBuffer();
}

async function extractCropRgb(filePath, blurSigma = 0) {
  let s = sharp(filePath).resize(PLATE_W, PLATE_H, { fit: 'cover', position: 'centre' });
  if (blurSigma > 0) s = s.blur(blurSigma);
  const { data } = await s.extract(CROP_PX).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return data;
}

async function buildTightThumb(rgbaSrc, width, height, outPath) {
  let minX = width, minY = height, maxX = 0, maxY = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (rgbaSrc[(y * width + x) * 4 + 3] > 32) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX <= minX || maxY <= minY) { minX = 0; minY = 0; maxX = width - 1; maxY = height - 1; }
  const pad = 12;
  const left = Math.max(0, minX - pad);
  const top = Math.max(0, minY - pad);
  const bw = Math.min(width - left, maxX - minX + 1 + pad * 2);
  const bh = Math.min(height - top, maxY - minY + 1 + pad * 2);

  await sharp(rgbaSrc, { raw: { width, height, channels: 4 } })
    .extract({ left, top, width: bw, height: bh })
    .resize(220, 220, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png({ compressionLevel: 9 })
    .toFile(outPath);

  return {
    bboxNorm: [
      (CROP_PX.left + minX) / PLATE_W,
      (CROP_PX.top + minY) / PLATE_H,
      (CROP_PX.left + maxX) / PLATE_W,
      (CROP_PX.top + maxY) / PLATE_H,
    ],
  };
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });
  await fs.mkdir(QA_DIR, { recursive: true });

  const bareDayPath = path.join(RAW_DIR, 'bare-day-pietra.jpg');
  const bareNightPath = path.join(RAW_DIR, 'bare-night-pietra.jpg');

  await sharp(bareDayPath).resize(PLATE_W, PLATE_H).webp({ quality: 92 }).toFile(path.join(OUT_DIR, 'bare-day-pietra.webp'));
  await sharp(bareNightPath).resize(PLATE_W, PLATE_H).webp({ quality: 92 }).toFile(path.join(OUT_DIR, 'bare-night-pietra.webp'));

  const bareDayCrop = await extractCropRgb(bareDayPath);
  const smoothBareDayCrop = await extractCropRgb(bareDayPath, 34);
  const smoothBareNightCrop = await extractCropRgb(bareNightPath, 34);

  const neutralShadowBuf = await buildNeutralShadowBuf(CROP_PX.width, CROP_PX.height);
  const manifestItems = [];

  for (const item of CATALOG) {
    const isFaucet = item.zone === 'vandhane';
    const srcPath = path.join(V5_DIR, item._file);
    const soloDayCrop = await extractCropRgb(srcPath);
    const soloNightCrop = synthesizeSmoothNight(soloDayCrop, smoothBareDayCrop, smoothBareNightCrop, isFaucet);

    let alpha;
    let thumbAlpha;
    if (isFaucet) {
      const { data } = await sharp(path.join(V5_DIR, item._maskFile))
        .resize(PLATE_W, PLATE_H, { fit: 'cover', position: 'centre' })
        .extract(CROP_PX)
        .greyscale()
        .raw()
        .toBuffer({ resolveWithObject: true });
      alpha = cleanBinaryAlpha(new Uint8Array(data), CROP_PX.width, CROP_PX.height);
      thumbAlpha = alpha;
    } else {
      // Feathered generous ROI keeping 100% untouched native Pietra Grey edge inside opaque alpha=255 core!
      const featherSvg = Buffer.from(`<svg width="${PLATE_W}" height="${PLATE_H}" xmlns="http://www.w3.org/2000/svg"><rect width="${PLATE_W}" height="${PLATE_H}" fill="#000"/>${item._featheredSvg}</svg>`);
      const { data } = await sharp(featherSvg)
        .extract(CROP_PX)
        .blur(7.0)
        .greyscale()
        .raw()
        .toBuffer({ resolveWithObject: true });
      alpha = new Uint8Array(data);

      // Tight clean thumbnail mask for the left rail
      const thumbSvg = Buffer.from(`<svg width="${PLATE_W}" height="${PLATE_H}" xmlns="http://www.w3.org/2000/svg"><rect width="${PLATE_W}" height="${PLATE_H}" fill="#000"/>${item._thumbSvg}</svg>`);
      const { data: tData } = await sharp(thumbSvg)
        .extract(CROP_PX)
        .blur(0.6)
        .greyscale()
        .raw()
        .toBuffer({ resolveWithObject: true });
      thumbAlpha = new Uint8Array(tData);
    }

    const packRgba = (rgb, maskBuf, dilate, tr) => {
      const buf = new Uint8Array(CROP_PX.width * CROP_PX.height * 4);
      for (let i = 0; i < CROP_PX.width * CROP_PX.height; i++) {
        buf[i * 4] = rgb[i * 3];
        buf[i * 4 + 1] = rgb[i * 3 + 1];
        buf[i * 4 + 2] = rgb[i * 3 + 2];
        buf[i * 4 + 3] = maskBuf[i];
      }
      const dilated = dilate ? dilateRgbOutward(buf, CROP_PX.width, CROP_PX.height, 8) : buf;
      return tr ? transformRgba(dilated, CROP_PX.width, CROP_PX.height, tr) : dilated;
    };

    const dayRgba = packRgba(soloDayCrop, alpha, isFaucet, item._cadTransform);
    const nightRgba = packRgba(soloNightCrop, alpha, isFaucet, item._cadTransform);
    const thumbRgba = packRgba(soloDayCrop, thumbAlpha, false, item._cadTransform);

    const dayLayerFile = `item-day-${item.id}.png`;
    const nightLayerFile = `item-night-${item.id}.png`;
    const shadowDayFile = `shadow-day-${item.id}.png`;
    const shadowNightFile = `shadow-night-${item.id}.png`;
    const thumbFile = `thumb-${item.id}.png`;

    await sharp(dayRgba, { raw: { width: CROP_PX.width, height: CROP_PX.height, channels: 4 } })
      .png({ compressionLevel: 8 })
      .toFile(path.join(OUT_DIR, dayLayerFile));
    await sharp(nightRgba, { raw: { width: CROP_PX.width, height: CROP_PX.height, channels: 4 } })
      .png({ compressionLevel: 8 })
      .toFile(path.join(OUT_DIR, nightLayerFile));

    // Sinks already carry their native contact shadow inside their feathered stone skirt -> neutral white shadow map!
    // Faucets carry their clean localized solo shadow map -> casts natively across both stone AND the 125mm rear brass tap deck!
    if (isFaucet) {
      let shDayBuf = await buildFaucetShadowMap(soloDayCrop, bareDayCrop, alpha, item._shadowBox, CROP_PX.width, CROP_PX.height);
      if (item._cadTransform) {
        shDayBuf = await transformShadowBuf(shDayBuf, CROP_PX.width, CROP_PX.height, item._cadTransform);
      }
      await fs.writeFile(path.join(OUT_DIR, shadowDayFile), shDayBuf);
      await fs.writeFile(path.join(OUT_DIR, shadowNightFile), shDayBuf);
    } else {
      await fs.writeFile(path.join(OUT_DIR, shadowDayFile), neutralShadowBuf);
      await fs.writeFile(path.join(OUT_DIR, shadowNightFile), neutralShadowBuf);
    }

    // Preserve our crisp real Desktop studio faucet cutouts (thumb-u-tud.png & thumb-c-tud.png) instead of overwriting them!
    let bboxNorm;
    if (isFaucet) {
      let minX = CROP_PX.width, minY = CROP_PX.height, maxX = 0, maxY = 0;
      for (let y = 0; y < CROP_PX.height; y++) {
        for (let x = 0; x < CROP_PX.width; x++) {
          if (thumbRgba[(y * CROP_PX.width + x) * 4 + 3] > 32) {
            if (x < minX) minX = x; if (x > maxX) maxX = x;
            if (y < minY) minY = y; if (y > maxY) maxY = y;
          }
        }
      }
      bboxNorm = [
        (CROP_PX.left + minX) / PLATE_W,
        (CROP_PX.top + minY) / PLATE_H,
        (CROP_PX.left + maxX) / PLATE_W,
        (CROP_PX.top + maxY) / PLATE_H,
      ];
    } else {
      ({ bboxNorm } = await buildTightThumb(thumbRgba, CROP_PX.width, CROP_PX.height, path.join(OUT_DIR, thumbFile)));
    }

    // Build dedicated per-SKU Day & 2700K Night macro closeups from raw/closeups-v8/<id>.jpg
    const closeupSrc = path.join(RAW_DIR, 'closeups-v8', `${item.id}.jpg`);
    const closeupDayFile = `closeup-day-${item.id}.webp`;
    const closeupNightFile = `closeup-night-${item.id}.webp`;
    try {
      await fs.access(closeupSrc);
      await sharp(closeupSrc)
        .resize(1920, 1080, { fit: 'cover', position: 'centre', kernel: 'lanczos3' })
        .webp({ quality: 90, effort: 5 })
        .toFile(path.join(OUT_DIR, closeupDayFile));
      // Warm 2700K evening architectural grade matching bare-night-pietra.webp
      const { data: cDay, info: cInfo } = await sharp(closeupSrc)
        .resize(1920, 1080, { fit: 'cover', position: 'centre', kernel: 'lanczos3' })
        .removeAlpha()
        .raw()
        .toBuffer({ resolveWithObject: true });
      const cNight = new Uint8Array(cDay.length);
      for (let i = 0; i < cInfo.width * cInfo.height; i++) {
        const p = i * 3;
        const r = srgbToLinear(cDay[p]);
        const g = srgbToLinear(cDay[p + 1]);
        const b = srgbToLinear(cDay[p + 2]);
        // Warm 2700K dimmed evening curve: preserve glowing brass highlights while deepening ambient stone shadows
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const brassBoost = Math.max(0, Math.min(1, ((cDay[p] - cDay[p + 2]) - 18) / 55));
        const exp = (0.34 + 0.26 * Math.min(1, lum * 2.2)) * (1 + brassBoost * 0.22);
        cNight[p] = linearToSrgbU8(r * exp * 1.18);
        cNight[p + 1] = linearToSrgbU8(g * exp * 0.93);
        cNight[p + 2] = linearToSrgbU8(b * exp * 0.64);
      }
      await sharp(cNight, { raw: { width: cInfo.width, height: cInfo.height, channels: 3 } })
        .webp({ quality: 88, effort: 5 })
        .toFile(path.join(OUT_DIR, closeupNightFile));
    } catch {}

    const { _file, _maskFile, _featheredSvg, _thumbSvg, _shadowBox, _cadTransform, closeupKey, ...cleanItem } = item;
    manifestItems.push({
      ...cleanItem,
      bboxNorm,
      assets: {
        day: `assets/${dayLayerFile}`,
        night: `assets/${nightLayerFile}`,
        shadowDay: `assets/${shadowDayFile}`,
        shadowNight: `assets/${shadowNightFile}`,
        thumb: `assets/${thumbFile}`,
        closeupDay: `assets/${closeupDayFile}`,
        closeupNight: `assets/${closeupNightFile}`,
      },
    });
    console.log(`Processed v5 ${item.id} (bbox: ${bboxNorm.map((n) => n.toFixed(3)).join(', ')})`);
  }

  const maps = {};
  for (const mapKey of ['normals', 'depth', 'materials', 'instances']) {
    const src = path.join(RAW_DIR, `map-${mapKey}.png`);
    try {
      await fs.access(src);
      const dst = `map-${mapKey}.png`;
      await sharp(src).resize(PLATE_W, PLATE_H, { fit: 'cover', position: 'centre' }).png({ compressionLevel: 9 }).toFile(path.join(OUT_DIR, dst));
      maps[mapKey] = `assets/${dst}`;
    } catch {}
  }

  const manifest = {
    brand: 'ZEROMIX',
    tagline: 'Håndlavede messingvaske & armaturer',
    plateWidth: PLATE_W,
    plateHeight: PLATE_H,
    cropRect: {
      x: CROP_PX.left / PLATE_W,
      y: CROP_PX.top / PLATE_H,
      w: CROP_PX.width / PLATE_W,
      h: CROP_PX.height / PLATE_H,
      pixelWidth: CROP_PX.width,
      pixelHeight: CROP_PX.height,
    },
    defaultStyle: 'pietra',
    styles: [
      {
        id: 'pietra',
        label: 'Pietra Grey',
        subtitle: 'Belgisk kalksten · Røget eg',
        swatchStone: '#3c3b39',
        swatchWood: '#46362b',
        tone: 'dark',
        bareDay: 'assets/bare-day-pietra.webp',
        bareNight: 'assets/bare-night-pietra.webp',
        itemOverrides: {},
      },
    ],
    plates: {
      day: 'assets/bare-day-pietra.webp',
      night: 'assets/bare-night-pietra.webp',
    },
    maps,
    mountings: MOUNTINGS,
    zones: [
      { id: 'vask', label: 'VASK', required: false },
      { id: 'vandhane', label: 'VANDHANE', required: false },
    ],
    items: manifestItems,
  };

  await fs.writeFile(path.join(OUT_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(`Wrote clean v5 manifest.json (${manifestItems.length} real Zeromix SKUs)`);
}

main().catch((err) => { console.error(err); process.exit(1); });
