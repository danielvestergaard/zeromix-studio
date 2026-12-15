import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const ROOT = path.resolve(import.meta.dirname, '..');
const V5_DIR = path.join(ROOT, 'raw', 'v5');
const BACKUP_DIR = path.join(V5_DIR, 'backup-v7-mirror-raw');
const QA_DIR = path.join(ROOT, 'qa', 'v5');
const SPEC = JSON.parse(await fs.readFile(path.join(ROOT, 'shared', 'cad3d-spec.json'), 'utf8'));
const W = SPEC.plateWidth;
const H = SPEC.plateHeight;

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
  const ppX = c.ppX ?? W / 2, ppY = c.ppY ?? H / 2;
  return (x, yFromBack, z = 0) => {
    const dx = x - camW[0], dy = -yFromBack - camW[1], dz = z - camW[2];
    const xc = dx * R[0] + dy * R[1] + dz * R[2];
    const yc = dx * D[0] + dy * D[1] + dz * D[2];
    const zc = dx * F[0] + dy * F[1] + dz * F[2];
    return [ppX + c.f * (xc / zc), ppY + c.f * (yc / zc)];
  };
}

function solveHomography(dstPts, srcPts) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [u, v] = dstPts[i], [x, y] = srcPts[i];
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); b.push(x);
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y]); b.push(y);
  }
  const n = 8;
  for (let i = 0; i < n; i++) {
    let maxR = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[maxR][i])) maxR = r;
    [A[i], A[maxR]] = [A[maxR], A[i]];
    [b[i], b[maxR]] = [b[maxR], b[i]];
    const piv = A[i][i];
    for (let c = i; c < n; c++) A[i][c] /= piv;
    b[i] /= piv;
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const f = A[r][i];
      for (let c = i; c < n; c++) A[r][c] -= f * A[i][c];
      b[r] -= f * b[i];
    }
  }
  const Hm = [...b, 1];
  return (u, v) => {
    const w = Hm[6] * u + Hm[7] * v + Hm[8];
    return [(Hm[0] * u + Hm[1] * v + Hm[2]) / w, (Hm[3] * u + Hm[4] * v + Hm[5]) / w];
  };
}

function sampleRgbBilinear(buf, fx, fy) {
  const x0 = Math.max(0, Math.min(W - 2, Math.floor(fx)));
  const y0 = Math.max(0, Math.min(H - 2, Math.floor(fy)));
  const tx = fx - x0, ty = fy - y0;
  const out = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const a = buf[(y0 * W + x0) * 3 + c] * (1 - tx) + buf[(y0 * W + x0 + 1) * 3 + c] * tx;
    const b = buf[((y0 + 1) * W + x0) * 3 + c] * (1 - tx) + buf[((y0 + 1) * W + x0 + 1) * 3 + c] * tx;
    out[c] = a * (1 - ty) + b * ty;
  }
  return out;
}

function cubicWeight(t) {
  const a = -0.5;
  const at = Math.abs(t);
  if (at <= 1) return (a + 2) * at * at * at - (a + 3) * at * at + 1;
  if (at < 2) return a * at * at * at - 5 * a * at * at + 8 * a * at - 4 * a;
  return 0;
}

function sampleBicubic(buf, fx, fy) {
  const x0 = Math.floor(fx), y0 = Math.floor(fy);
  const tx = fx - x0, ty = fy - y0;
  const wx = [cubicWeight(tx + 1), cubicWeight(tx), cubicWeight(tx - 1), cubicWeight(tx - 2)];
  const wy = [cubicWeight(ty + 1), cubicWeight(ty), cubicWeight(ty - 1), cubicWeight(ty - 2)];
  let r = 0, g = 0, b = 0;
  for (let j = 0; j < 4; j++) {
    const py = Math.max(0, Math.min(H - 1, y0 - 1 + j));
    const wj = wy[j];
    for (let i = 0; i < 4; i++) {
      const px = Math.max(0, Math.min(W - 1, x0 - 1 + i));
      const w = wj * wx[i];
      const idx = (py * W + px) * 3;
      r += buf[idx] * w;
      g += buf[idx + 1] * w;
      b += buf[idx + 2] * w;
    }
  }
  return [
    Math.max(0, Math.min(255, Math.round(r))),
    Math.max(0, Math.min(255, Math.round(g))),
    Math.max(0, Math.min(255, Math.round(b))),
  ];
}

// Compute a clean scalar "inside-sink" score at (fx, fy):
//   - For deck/rim/drainboard brass sinks (Planlimet/Nedfældet): warm brass chroma (R - B) plus dark-mirror bare-delta
//   - For undermount sinks (Underlimet): subtract bare-day-pietra.jpg to CANCEL OUT all Pietra Grey dark stone veins 100%!
function insideScore(rgb, bareRgb, fx, fy, isBrassOuter, darkMirrorSafe = false) {
  const [r, g, b] = sampleRgbBilinear(rgb, fx, fy);
  const chroma = r - b;
  if (isBrassOuter) {
    if (!darkMirrorSafe) return chroma;
    const [br, bg, bb] = sampleRgbBilinear(bareRgb, fx, fy);
    const bareChroma = br - bb;
    return Math.max(chroma, (chroma - bareChroma) * 1.45);
  }
  const [br, bg, bb] = sampleRgbBilinear(bareRgb, fx, fy);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const lumBare = 0.2126 * br + 0.7152 * bg + 0.0722 * bb;
  const shadowDrop = Math.max(0, lumBare - lum) * 1.35; // Cancels marble veins; triggers cleanly on 22mm dark cut shadow wall!
  const brassDelta = Math.max(0, chroma - (br - bb)) * 1.25; // Triggers cleanly on brass front/right inner wall!
  return Math.max(shadowDrop, brassDelta);
}

/**
 * Cast a ray crossing a theoretical CAD boundary point (px, py) along outward unit normal (nx, ny):
 * s < 0 = INSIDE sink, s > 0 = OUTSIDE sink (stone).
 */
function findBoundaryCrossing(rgb, bareRgb, px, py, nx, ny, isBrassOuter, thresh, searchRadius = 14, darkMirrorSafe = false) {
  const vals = [];
  for (let s = searchRadius; s >= -searchRadius; s -= 0.5) {
    vals.push([s, insideScore(rgb, bareRgb, px + nx * s, py + ny * s, isBrassOuter, darkMirrorSafe)]);
  }
  for (let i = 1; i < vals.length - 8; i++) {
    if (vals[i - 1][1] < thresh && vals[i][1] >= thresh) {
      let sustained = 0;
      for (let k = 0; k < 8; k++) if (vals[i + k][1] >= thresh * 0.80) sustained++;
      if (sustained >= 6) {
        const [sOut, vOut] = vals[i - 1];
        const [sIn, vIn] = vals[i];
        const frac = (thresh - vOut) / Math.max(1e-6, vIn - vOut);
        return sOut + (sIn - sOut) * frac;
      }
    }
  }
  return null;
}

// Fit straight line ax + by + c = 0 via median-filtered least squares from 2D points
function fitEdgeLine(pts) {
  if (pts.length < 3) return null;
  // Determine orientation (more horizontal or more vertical)
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const spanX = Math.max(...xs) - Math.min(...xs);
  const spanY = Math.max(...ys) - Math.min(...ys);
  // RANSAC for outlier rejection (ignores corner rounding or stone specks!)
  let best = { a: 0, b: 1, c: 0, inl: -1, err: 1e9 };
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const dx = pts[j][0] - pts[i][0], dy = pts[j][1] - pts[i][1];
      const len = Math.hypot(dx, dy);
      if (len < 15) continue;
      const a = -dy / len, b = dx / len, c = -(a * pts[i][0] + b * pts[i][1]);
      let inl = 0, err = 0;
      for (const [x, y] of pts) {
        const d = Math.abs(a * x + b * y + c);
        if (d < 1.8) { inl++; err += d * d; }
      }
      if (inl > best.inl || (inl === best.inl && err < best.err)) best = { a, b, c, inl, err };
    }
  }
  const inliers = pts.filter(([x, y]) => Math.abs(best.a * x + best.b * y + best.c) < 2.2);
  if (inliers.length < 3) return best;
  // Total least squares (PCA) on inliers
  let mx = 0, my = 0;
  for (const [x, y] of inliers) { mx += x; my += y; }
  mx /= inliers.length; my /= inliers.length;
  let sxx = 0, syy = 0, sxy = 0;
  for (const [x, y] of inliers) { const dx = x - mx, dy = y - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy; }
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  const a = -Math.sin(angle), b = Math.cos(angle);
  const c = -(a * mx + b * my);
  return { a, b, c, inl: inliers.length };
}

function intersectLines(L1, L2) {
  const det = L1.a * L2.b - L2.a * L1.b;
  return [(L1.b * L2.c - L2.b * L1.c) / det, (L2.a * L1.c - L1.a * L2.c) / det];
}

// For Underlimet rear & left edges (flat stone top -> shadowed 22mm vertical stone cliff),
// find the exact sharp inward luminance cliff (max lum(s+2) - lum(s-2)) strictly within s in [-9, +9]!
function findStoneCliffCrossing(rgb, px, py, nx, ny) {
  let bestS = null, bestGrad = -1e9;
  const lumAt = (s) => {
    const [r, g, b] = sampleRgbBilinear(rgb, px + nx * s, py + ny * s);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  for (let s = -9; s <= 9; s += 0.5) {
    // Outward side (s + 2) is lighter stone top; inward side (s - 2) is dark 22mm shadowed cut wall!
    const grad = lumAt(s + 2.0) - lumAt(s - 2.0);
    // Also verify inward side is genuinely darker than stone top (< 58)
    if (grad > bestGrad && lumAt(s - 2.5) < 62) {
      bestGrad = grad;
      bestS = s;
    }
  }
  return bestGrad > 12 ? bestS : null;
}

function detectRectCorners(rgb, bareRgb, cadPts, isBrassOuter, searchRadius = 14, darkMirrorSafe = false) {
  // cadPts = [RL, RR, FR, FL] in clockwise screen order!
  // Edge 0 = Rear (RL->RR), Edge 1 = Right (RR->FR), Edge 2 = Front (FR->FL), Edge 3 = Left (FL->RL)
  const cx = cadPts.reduce((s, p) => s + p[0], 0) / 4;
  const cy = cadPts.reduce((s, p) => s + p[1], 0) / 4;
  const thresh = isBrassOuter ? (darkMirrorSafe ? 20 : 24) : 22;

  const edges = [];
  for (let e = 0; e < 4; e++) {
    const p0 = cadPts[e], p1 = cadPts[(e + 1) % 4];
    const ex = p1[0] - p0[0], ey = p1[1] - p0[1];
    const len = Math.hypot(ex, ey);
    let nx = ey / len, ny = -ex / len;
    const midX = (p0[0] + p1[0]) / 2, midY = (p0[1] + p1[1]) / 2;
    if (nx * (midX - cx) + ny * (midY - cy) < 0) { nx = -nx; ny = -ny; }

    const hits = [];
    // For Underlimet: Rear (e=0) & Left (e=3) are sharp dark 22mm stone cliffs; Right (e=1) & Front (e=2) are stone-to-brass boundaries!
    const useCliff = !isBrassOuter && (e === 0 || e === 3);
    const useBrass = isBrassOuter || (!isBrassOuter && (e === 1 || e === 2));

    for (let k = 0; k <= 28; k++) {
      const t = 0.12 + (0.76 * k) / 28;
      const sx = p0[0] + ex * t, sy = p0[1] + ey * t;
      const s = useCliff
        ? findStoneCliffCrossing(rgb, sx, sy, nx, ny)
        : findBoundaryCrossing(rgb, bareRgb, sx, sy, nx, ny, useBrass, thresh, searchRadius, darkMirrorSafe);
      if (s !== null) hits.push([sx + nx * s, sy + ny * s]);
    }
    edges.push(fitEdgeLine(hits));
  }
  return [
    intersectLines(edges[3], edges[0]),
    intersectLines(edges[0], edges[1]),
    intersectLines(edges[1], edges[2]),
    intersectLines(edges[2], edges[3]),
  ];
}

function detectRoundCardinals(rgb, bareRgb, proj, s, isBrassOuter) {
  // Sample 36 radial rays around the 3D circle; fit optimal affine (dx, dy, sx, sy) shift/scale to match all 36 detected boundary points!
  const r = isBrassOuter ? s.outerD / 2 : s.bowlD / 2;
  const z = isBrassOuter ? s.lipZ : 0;
  const [ccx, ccy] = proj(0, s.yCenter, z);
  const thresh = isBrassOuter ? 24 : 20;

  const pairs = []; // [cadPt, detPt]
  for (let k = 0; k < 36; k++) {
    const a = (k / 36) * Math.PI * 2;
    const [px, py] = proj(Math.cos(a) * r, s.yCenter + Math.sin(a) * r, z);
    const vx = px - ccx, vy = py - ccy;
    const vlen = Math.hypot(vx, vy);
    const nx = vx / vlen, ny = vy / vlen;
    const ds = findBoundaryCrossing(rgb, bareRgb, px, py, nx, ny, isBrassOuter, thresh);
    if (ds !== null) pairs.push([[px, py], [px + nx * ds, py + ny * ds]]);
  }

  // Fit 2D affine mapping cadPt -> detPt via least squares (robust across all 36 rays!)
  // x_det = a0*x + a1*y + a2, y_det = b0*x + b1*y + b2
  const fitAff = (dim) => {
    const M = [[0,0,0],[0,0,0],[0,0,0]], v = [0,0,0];
    for (const [[x, y], det] of pairs) {
      const row = [x, y, 1];
      for (let i = 0; i < 3; i++) {
        v[i] += row[i] * det[dim];
        for (let j = 0; j < 3; j++) M[i][j] += row[i] * row[j];
      }
    }
    // Gaussian elimination 3x3
    for (let i = 0; i < 3; i++) {
      const piv = M[i][i];
      for (let j = i; j < 3; j++) M[i][j] /= piv;
      v[i] /= piv;
      for (let r = 0; r < 3; r++) {
        if (r === i) continue;
        const f = M[r][i];
        for (let j = i; j < 3; j++) M[r][j] -= f * M[i][j];
        v[r] -= f * v[i];
      }
    }
    return v;
  };
  const ax = fitAff(0), ay = fitAff(1);
  const cadCardinals = [
    proj(0, s.yCenter - r, z),
    proj(r, s.yCenter, z),
    proj(0, s.yCenter + r, z),
    proj(-r, s.yCenter, z),
  ];
  const detCardinals = cadCardinals.map(([x, y]) => [ax[0] * x + ax[1] * y + ax[2], ay[0] * x + ay[1] * y + ay[2]]);
  return { cadCardinals, detCardinals, raysHit: pairs.length };
}

function getCadAnchors(proj, s) {
  if (s.kind === 'under-rect') {
    const hw = s.bowlW / 2, y0 = s.yRear, y1 = y0 + s.bowlD;
    return [[-hw, y0, 0], [hw, y0, 0], [hw, y1, 0], [-hw, y1, 0]].map((p) => proj(...p));
  }
  if (s.kind === 'deck-rect') {
    const how = s.outerW / 2, y0 = s.yRear, y1 = y0 + s.bowlD;
    const oy0 = y0 - s.rearDeckD, oy1 = y1 + s.frontRimD;
    return [[-how, oy0, s.lipZ], [how, oy0, s.lipZ], [how, oy1, s.lipZ], [-how, oy1, s.lipZ]].map((p) => proj(...p));
  }
  if (s.kind === 'drainboard-rect') {
    const y0 = s.yRear, y1 = y0 + s.bowlD;
    const oy0 = y0 - s.rearDeckD, oy1 = y1 + s.frontRimD;
    return [[s.xMin, oy0, s.lipZ], [s.xMax, oy0, s.lipZ], [s.xMax, oy1, s.lipZ], [s.xMin, oy1, s.lipZ]].map((p) => proj(...p));
  }
  const r = s.kind === 'under-round' ? s.bowlD / 2 : s.outerD / 2;
  const z = s.kind === 'under-round' ? 0 : s.lipZ;
  return [[0, s.yCenter - r, z], [r, s.yCenter, z], [0, s.yCenter + r, z], [-r, s.yCenter, z]].map((p) => proj(...p));
}

async function main() {
  await fs.mkdir(BACKUP_DIR, { recursive: true });
  const onlyArg = process.argv.find((a) => a.startsWith('--only='))?.split('=')[1] ?? '';
  const proj = makeProj3D(SPEC);
  const { data: bareRgb } = await sharp(path.join(ROOT, 'raw', 'bare-day-pietra.jpg')).resize(W, H).removeAlpha().raw().toBuffer({ resolveWithObject: true });

  for (const s of Object.values(SPEC.sinks)) {
    const bak = path.join(BACKUP_DIR, s.file);
    const live = path.join(V5_DIR, s.file);
    try { await fs.access(bak); } catch { await fs.copyFile(live, bak); }
  }

  // Remember refined Planlimet srcPts for each drainboard so its pixel-locked Nedfældet edit snaps with 0.00px toggle shift!
  const refinedDrainSrcPts = new Map();

  for (const [id, s] of Object.entries(SPEC.sinks)) {
    if (onlyArg === 'drainboards' && s.kind !== 'drainboard-rect') continue;
    const bak = path.join(BACKUP_DIR, s.file);
    const dst = path.join(V5_DIR, s.file);
    const { data: srcBuf } = await sharp(bak).resize(W, H).removeAlpha().raw().toBuffer({ resolveWithObject: true });

    const isDrainboard = s.kind === 'drainboard-rect';
    const isBrassOuter = s.kind === 'deck-rect' || s.kind === 'rim-round' || isDrainboard;
    const isRect = s.kind === 'under-rect' || s.kind === 'deck-rect' || isDrainboard;

    const detect = (buf) => isRect
      ? detectRectCorners(buf, bareRgb, getCadAnchors(proj, s), isBrassOuter, isDrainboard ? 38 : 20, isDrainboard)
      : detectRoundCardinals(buf, bareRgb, proj, s, isBrassOuter).detCardinals;

    const cadPts = getCadAnchors(proj, s);

    // 2-pass exact refinement composing directly back onto pristine srcBuf (single bicubic resample, ZERO double-blur!)
    const warpFromSrc = (pts) => {
      const invW = solveHomography(cadPts, pts);
      const out = new Uint8Array(W * H * 3);
      out.set(srcBuf);
      const xs = cadPts.map((p) => p[0]), ys = cadPts.map((p) => p[1]);
      const minX = Math.max(0, Math.floor(Math.min(...xs) - 55));
      const maxX = Math.min(W - 1, Math.ceil(Math.max(...xs) + 55));
      const minY = Math.max(0, Math.floor(Math.min(...ys) - 45));
      const maxY = Math.min(H - 1, Math.ceil(Math.max(...ys) + 55));
      for (let y = minY; y <= maxY; y++) {
        for (let x = minX; x <= maxX; x++) {
          const margin = Math.min(x - minX, maxX - x, y - minY, maxY - y);
          const blend = margin >= 18 ? 1 : margin / 18;
          const [sx, sy] = invW(x, y);
          const fx = x + (sx - x) * blend;
          const fy = y + (sy - y) * blend;
          const [r, g, b] = sampleBicubic(srcBuf, fx, fy);
          const idx = (y * W + x) * 3;
          out[idx] = r; out[idx + 1] = g; out[idx + 2] = b;
        }
      }
      return { out, invW };
    };

    let srcPts;
    let maxBefore;
    let outBuf;
    const planKey = id.endsWith('-nedfaeldet') ? id.replace('-nedfaeldet', '-planlimet') : null;
    if (isDrainboard && planKey && refinedDrainSrcPts.has(planKey)) {
      // Lock Nedfældet directly to its pixel-locked Planlimet source corners (accounting for lipZ = +2mm!) so Planlimet <-> Nedfældet has 0.00px jump!
      srcPts = refinedDrainSrcPts.get(planKey);
      maxBefore = Math.max(...cadPts.map(([cx, cy], i) => Math.hypot(srcPts[i][0] - cx, srcPts[i][1] - cy)));
      ({ out: outBuf } = warpFromSrc(srcPts));
    } else {
      srcPts = detect(srcBuf);
      maxBefore = Math.max(...cadPts.map(([cx, cy], i) => Math.hypot(srcPts[i][0] - cx, srcPts[i][1] - cy)));
      let invW;
      ({ out: outBuf, invW } = warpFromSrc(srcPts));
      const midPts = detect(outBuf);
      // Map residual midPts back through invW to refine srcPts in pristine source coordinates!
      srcPts = midPts.map(([mx, my]) => invW(mx, my));
      ({ out: outBuf } = warpFromSrc(srcPts));
      if (isDrainboard && id.endsWith('-planlimet')) {
        refinedDrainSrcPts.set(id, srcPts);
      }
    }

    const postPts = detect(outBuf);
    const afterErrs = cadPts.map(([cx, cy], i) => Math.hypot(postPts[i][0] - cx, postPts[i][1] - cy));
    const maxAfter = Math.max(...afterErrs);

    await sharp(outBuf, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 97 }).toFile(dst);
    console.log(`${id.padEnd(30)} | BEFORE max=${maxBefore.toFixed(2)}px -> AFTER max=${maxAfter.toFixed(2)}px | srcDeltas=${srcPts.map((p,i)=>`(${(p[0]-cadPts[i][0]).toFixed(1)},${(p[1]-cadPts[i][1]).toFixed(1)})`).join(' ')}`);
  }
}

main().catch((err) => { console.error(err); process.exit(1); });
