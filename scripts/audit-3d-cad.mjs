import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const ROOT = path.resolve(import.meta.dirname, '..');
const QA_DIR = path.join(ROOT, 'qa', 'v5');
const W = 1344;
const H = 756;

// ============================================================================
// 1. EXACT SUB-PIXEL ARCHITECTURAL LINE MEASUREMENTS ON raw/bare-day-pietra.jpg
// ============================================================================
async function fitLineRansac(pts) {
  let best = { m: 0, b: 0, inliers: -1, err: 1e9 };
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const dx = pts[j][0] - pts[i][0];
      if (Math.abs(dx) < 80) continue;
      const m = (pts[j][1] - pts[i][1]) / dx;
      const b = pts[i][1] - m * pts[i][0];
      let inliers = 0, errSum = 0;
      for (const [x, y] of pts) {
        const d = Math.abs(y - (m * x + b));
        if (d < 4.0) { inliers++; errSum += d * d; }
      }
      if (inliers > best.inliers || (inliers === best.inliers && errSum < best.err)) {
        best = { m, b, inliers, err: errSum };
      }
    }
  }
  // Least-squares refit on inliers
  const inl = pts.filter(([x, y]) => Math.abs(y - (best.m * x + best.b)) < 4.5);
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const [x, y] of inl) { sx += x; sy += y; sxx += x * x; sxy += x * y; }
  const n = inl.length;
  const m = (n * sxy - sx * sy) / (n * sxx - sx * sx);
  const b = (sy - m * sx) / n;
  return { m, b, inliers: n, pts: inl };
}

async function measureBareArchitecture() {
  const { data } = await sharp(path.join(ROOT, 'raw', 'bare-day-pietra.jpg'))
    .resize(W, H).greyscale().raw().toBuffer({ resolveWithObject: true });

  const x1Pts = [], x2Pts = [], x3Pts = [], x4Pts = [];
  for (let x = 60; x <= 1280; x += 20) {
    // X1: Top edge of 80mm stone upstand (light wall -> dark stone, strong negative vertical gradient)
    const e1 = Math.round(205 + x * (198 / 1344));
    let b1 = e1, s1 = -1e9;
    for (let y = e1 - 14; y <= e1 + 14; y++) {
      let g = 0;
      for (let dx = -3; dx <= 3; dx++) g += data[(y - 2) * W + x + dx] - data[(y + 2) * W + x + dx];
      if (g > s1) { s1 = g; b1 = y; }
    }
    x1Pts.push([x, b1]);

    // X2: Back crease where upstand meets countertop (local minimum / shadow groove)
    const e2 = Math.round(258 + x * (216 / 1344));
    let b2 = e2, s2 = 1e9;
    for (let y = e2 - 14; y <= e2 + 14; y++) {
      let v = 0;
      for (let dx = -4; dx <= 4; dx++) v += data[y * W + x + dx];
      if (v < s2) { s2 = v; b2 = y; }
    }
    x2Pts.push([x, b2]);

    // X3: Front bright specular bevel edge of 650mm countertop (local brightness peak)
    const e3 = Math.round(402 + x * (312 / 1344));
    let b3 = e3, s3 = -1e9;
    for (let y = Math.max(2, e3 - 14); y <= Math.min(H - 3, e3 + 14); y++) {
      let v = 0;
      for (let dx = -4; dx <= 4; dx++) v += data[y * W + x + dx];
      if (v > s3) { s3 = v; b3 = y; }
    }
    x3Pts.push([x, b3]);

    // X4: Bottom underside edge of 22mm stone countertop (stone edge -> dark shadow above cabinet doors)
    const e4 = Math.round(418 + x * (326 / 1344));
    if (e4 + 14 < H - 3) {
      let b4 = e4, s4 = -1e9;
      for (let y = e4 - 10; y <= e4 + 12; y++) {
        let g = 0;
        for (let dx = -3; dx <= 3; dx++) g += data[(y - 2) * W + x + dx] - data[(y + 2) * W + x + dx];
        if (g > s4) { s4 = g; b4 = y; }
      }
      x4Pts.push([x, b4]);
    }
  }

  const L1 = await fitLineRansac(x1Pts);
  const L2 = await fitLineRansac(x2Pts);
  const L3 = await fitLineRansac(x3Pts);
  const L4 = await fitLineRansac(x4Pts);

  // Measure left and right cabinet door vertical seams (dark vertical reveal grooves)
  const leftSeamPts = [], rightSeamPts = [];
  for (let y = 520; y <= 745; y += 10) {
    let bx = 340, bd = 1e9;
    for (let x = 328; x <= 352; x++) {
      let v = 0; for (let dy = -3; dy <= 3; dy++) v += data[(y + dy) * W + x];
      if (v < bd) { bd = v; bx = x; }
    }
    leftSeamPts.push([bx, y]);
  }
  for (let y = 660; y <= 745; y += 10) {
    let bx = 954, bd = 1e9;
    for (let x = 942; x <= 966; x++) {
      let v = 0; for (let dy = -3; dy <= 3; dy++) v += data[(y + dy) * W + x];
      if (v < bd) { bd = v; bx = x; }
    }
    rightSeamPts.push([bx, y]);
  }

  // Fit x = mx * y + bx for vertical seams
  const fitVert = (pts) => {
    let sy = 0, sx = 0, syy = 0, syx = 0;
    for (const [x, y] of pts) { sy += y; sx += x; syy += y * y; syx += y * x; }
    const n = pts.length;
    const mx = (n * syx - sy * sx) / (n * syy - sy * sy);
    const bx = (sx - mx * sy) / n;
    return { mx, bx };
  };
  const LS = fitVert(leftSeamPts);
  const RS = fitVert(rightSeamPts);

  console.log('Measured bare Pietra Grey architectural lines:');
  console.log(`  X1 (upstand top,  Z=+80, Y=0):   y = ${L1.m.toFixed(5)}*x + ${L1.b.toFixed(2)} (${L1.inliers} inliers)`);
  console.log(`  X2 (back crease,  Z=0,   Y=0):   y = ${L2.m.toFixed(5)}*x + ${L2.b.toFixed(2)} (${L2.inliers} inliers)`);
  console.log(`  X3 (front bevel,  Z=0,   Y=650): y = ${L3.m.toFixed(5)}*x + ${L3.b.toFixed(2)} (${L3.inliers} inliers)`);
  console.log(`  X4 (front under,  Z=-22, Y=650): y = ${L4.m.toFixed(5)}*x + ${L4.b.toFixed(2)} (${L4.inliers} inliers)`);
  console.log(`  Left  cab seam (X=-400): x = ${LS.mx.toFixed(5)}*y + ${LS.bx.toFixed(2)}  (at y=530: x=${(LS.mx * 530 + LS.bx).toFixed(1)}, at y=740: x=${(LS.mx * 740 + LS.bx).toFixed(1)})`);
  console.log(`  Right cab seam (X=+400): x = ${RS.mx.toFixed(5)}*y + ${RS.bx.toFixed(2)}  (at y=665: x=${(RS.mx * 665 + RS.bx).toFixed(1)}, at y=740: x=${(RS.mx * 740 + RS.bx).toFixed(1)})`);

  // Compute VP_X from X2 & X3
  const vpx = (L3.b - L2.b) / (L2.m - L3.m);
  const vpy = L2.m * vpx + L2.b;
  console.log(`  VP_X (from X2 & X3) = (${vpx.toFixed(1)}, ${vpy.toFixed(1)})`);
  console.log(`  X1 at VP_X.x: ${(L1.m * vpx + L1.b).toFixed(1)} (vs VP_X.y=${vpy.toFixed(1)})`);
  console.log(`  X4 at VP_X.x: ${(L4.m * vpx + L4.b).toFixed(1)} (vs VP_X.y=${vpy.toFixed(1)})`);

  return { L1, L2, L3, L4, LS, RS, vpx, vpy };
}

// ============================================================================
// 2. TRUE 3D PINHOLE CAMERA MODEL + COORDINATE-DESCENT NONLINEAR LEAST SQUARES
// ============================================================================
// World coordinates (mm):
//   X: left-to-right along counter (X=0 = exact center of 800mm cabinet, X=-400 left seam, X=+400 right seam)
//   Y: back-to-front along counter (Y=0 = back wall crease, Y=+650 = front bevel edge)
//   Z: vertical UP from countertop surface (Z=0 = countertop surface, Z=+80 = upstand top, Z=-22 = stone bottom)
function makeCamera(p) {
  const { f, yaw, pitch, roll, cxPos, cyPos, czPos } = p;
  const cx = W / 2, cy = H / 2;
  const cyaw = Math.cos(yaw), syaw = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cr = Math.cos(roll), sr = Math.sin(roll);

  const r0 = [cyaw, -syaw, 0];
  const f0 = [syaw, cyaw, 0];
  const u0 = [0, 0, 1];

  const f1 = [f0[0] * cp - u0[0] * sp, f0[1] * cp - u0[1] * sp, f0[2] * cp - u0[2] * sp];
  const u1 = [u0[0] * cp + f0[0] * sp, u0[1] * cp + f0[1] * sp, u0[2] * cp + f0[2] * sp];
  const d1 = [-u1[0], -u1[1], -u1[2]];

  const R = [r0[0] * cr + d1[0] * sr, r0[1] * cr + d1[1] * sr, r0[2] * cr + d1[2] * sr];
  const D = [-r0[0] * sr + d1[0] * cr, -r0[1] * sr + d1[1] * cr, -r0[2] * sr + d1[2] * cr];
  const F = f1;
  const camW = [cxPos, -cyPos, czPos];

  function project(x, yFromBack, z) {
    const dx = x - camW[0];
    const dy = (-yFromBack) - camW[1];
    const dz = z - camW[2];
    const xc = dx * R[0] + dy * R[1] + dz * R[2];
    const yc = dx * D[0] + dy * D[1] + dz * D[2];
    const zc = dx * F[0] + dy * F[1] + dz * F[2];
    return [cx + f * (xc / zc), cy + f * (yc / zc), zc];
  }

  // Exact inverse ray-plane intersection: pixel (u, v) -> 3D (X_mm, Y_from_back_mm, Z_plane_mm)
  function unprojectToZ(u, v, zPlane = 0) {
    const xn = (u - cx) / f;
    const yn = (v - cy) / f;
    // Ray direction in world coords: dir = xn*R + yn*D + 1*F
    const dirX = xn * R[0] + yn * D[0] + F[0];
    const dirY = xn * R[1] + yn * D[1] + F[1];
    const dirZ = xn * R[2] + yn * D[2] + F[2];
    const t = (zPlane - camW[2]) / dirZ;
    const wx = camW[0] + t * dirX;
    const wy = camW[1] + t * dirY;
    return [wx, -wy, zPlane];
  }

  // Exact inverse ray-plane intersection onto vertical wall Y = yWallFromBack -> (X_mm, yWall, Z_mm)
  function unprojectToY(u, v, yWallFromBack) {
    const xn = (u - cx) / f;
    const yn = (v - cy) / f;
    const dirX = xn * R[0] + yn * D[0] + F[0];
    const dirY = xn * R[1] + yn * D[1] + F[1];
    const dirZ = xn * R[2] + yn * D[2] + F[2];
    const targetWy = -yWallFromBack;
    const t = (targetWy - camW[1]) / dirY;
    const wx = camW[0] + t * dirX;
    const wz = camW[2] + t * dirZ;
    return [wx, yWallFromBack, wz];
  }

  return { project, unprojectToZ, unprojectToY, params: p };
}

function solveCamera(arch) {
  // Let countertop depth D (standard Danish kitchen 600-650mm) & upstand height H_up (70-90mm)
  // refine cleanly alongside the 7 pinhole camera params so ALL 4 architectural horizontal lines + BOTH cabinet seams hit <1px!
  // Scale anchor: middle smoked-oak cabinet width = EXACTLY 800.0 mm (X = -400 to +400)!
  const evalLoss = (p) => {
    const cam = makeCamera(p);
    let loss = 0;
    const D = p.counterD;
    const Hup = p.upstandH;
    const slabT = p.slabT;

    for (const X of [-600, -400, -200, 0, 200, 400, 600]) {
      const [u1, v1, z1] = cam.project(X, 0, Hup);
      if (z1 <= 50) return 1e12;
      if (u1 >= 60 && u1 <= 1280) { const e = v1 - (arch.L1.m * u1 + arch.L1.b); loss += e * e * 4.0; }

      const [u2, v2] = cam.project(X, 0, 0);
      if (u2 >= 60 && u2 <= 1280) { const e = v2 - (arch.L2.m * u2 + arch.L2.b); loss += e * e * 5.0; }

      const [u3, v3] = cam.project(X, D, 0);
      if (u3 >= 60 && u3 <= 1280) { const e = v3 - (arch.L3.m * u3 + arch.L3.b); loss += e * e * 5.0; }

      const [u4, v4] = cam.project(X, D, -slabT);
      if (u4 >= 60 && u4 <= 1280) { const e = v4 - (arch.L4.m * u4 + arch.L4.b); loss += e * e * 3.0; }
    }

    // Left & right 800mm cabinet door seams (recessed 15mm behind countertop front bevel)
    for (const Z of [-40, -100, -160, -220]) {
      const [u, v] = cam.project(-400, D - 15, Z);
      const e = u - (arch.LS.mx * v + arch.LS.bx);
      loss += e * e * 8.0;
    }
    for (const Z of [-40, -80, -120]) {
      const [u, v] = cam.project(400, D - 15, Z);
      const e = u - (arch.RS.mx * v + arch.RS.bx);
      loss += e * e * 8.0;
    }

    // Cross-check countertop Y-axis vanishing direction from Plan 580 inner edges (X=-250 & X=+250)
    for (const sl of [{ X: -250, dxdy: -1.797 }, { X: 250, dxdy: -1.102 }]) {
      const [uA, vA] = cam.project(sl.X, 150, 0);
      const [uB, vB] = cam.project(sl.X, 550, 0);
      const predSlope = (uB - uA) / (vB - vA);
      const e = (predSlope - sl.dxdy) * 50;
      loss += e * e * 1.5;
    }

    // Soft physical priors on standard Danish kitchen dims (countertop depth ~620-650mm, upstand ~80mm, slab ~22mm)
    loss += ((D - 635) / 25) ** 2 * 4.0;
    loss += ((Hup - 80) / 8) ** 2 * 4.0;
    loss += ((slabT - 22) / 3) ** 2 * 4.0;
    if (Math.abs(p.roll) > 0.025) loss += (Math.abs(p.roll) - 0.025) ** 2 * 1e7;
    if (p.f < 900) loss += (900 - p.f) ** 2;
    if (p.f > 3000) loss += (p.f - 3000) ** 2;
    return loss;
  };

  let p = { f: 1500, yaw: -0.52, pitch: 0.30, roll: 0.0, cxPos: 800, cyPos: 1850, czPos: 620, counterD: 635, upstandH: 80, slabT: 22 };
  let step = { f: 200, yaw: 0.08, pitch: 0.05, roll: 0.004, cxPos: 200, cyPos: 200, czPos: 120, counterD: 20, upstandH: 6, slabT: 3 };
  const keys = Object.keys(p);

  let bestLoss = evalLoss(p);
  for (let round = 0; round < 55; round++) {
    for (let iter = 0; iter < 90; iter++) {
      for (const k of keys) {
        const orig = p[k];
        p[k] = orig + step[k];
        const lPlus = evalLoss(p);
        if (lPlus < bestLoss) { bestLoss = lPlus; continue; }
        p[k] = orig - step[k];
        const lMinus = evalLoss(p);
        if (lMinus < bestLoss) { bestLoss = lMinus; continue; }
        p[k] = orig;
      }
    }
    for (const k of keys) step[k] *= 0.72;
  }

  const cam = makeCamera(p);
  const equiv35mm = (p.f / W) * 36;
  console.log('\nSolved TRUE 3D Pinhole Camera (anchored to 800mm cabinet):');
  console.log(`  f = ${p.f.toFixed(1)} px (~${equiv35mm.toFixed(1)}mm full-frame equiv)`);
  console.log(`  Camera Pos (mm): X = ${p.cxPos.toFixed(1)}, Y_from_back = ${p.cyPos.toFixed(1)}, Z_above_counter = ${p.czPos.toFixed(1)}`);
  console.log(`  Angles (deg): yaw = ${(p.yaw * 180 / Math.PI).toFixed(2)}°, pitch = ${(p.pitch * 180 / Math.PI).toFixed(2)}°, roll = ${(p.roll * 180 / Math.PI).toFixed(2)}°`);
  console.log(`  Solved Kitchen Dims: counterD = ${p.counterD.toFixed(1)} mm, upstandH = ${p.upstandH.toFixed(1)} mm, slabT = ${p.slabT.toFixed(1)} mm`);
  console.log(`  Final weighted loss = ${bestLoss.toFixed(2)}`);

  const checkLine = (name, Y, Z, L) => {
    let maxE = 0;
    for (const X of [-400, 0, 400]) {
      const [u, v] = cam.project(X, Y, Z);
      const e = Math.abs(v - (L.m * u + L.b));
      if (e > maxE) maxE = e;
    }
    console.log(`  Max residual on ${name}: ${maxE.toFixed(2)} px`);
  };
  checkLine(`X1 (upstand top Z=+${p.upstandH.toFixed(1)})`, 0, p.upstandH, arch.L1);
  checkLine('X2 (back crease Z=0)', 0, 0, arch.L2);
  checkLine(`X3 (front bevel Y=${p.counterD.toFixed(1)})`, p.counterD, 0, arch.L3);
  checkLine(`X4 (front under Z=-${p.slabT.toFixed(1)})`, p.counterD, -p.slabT, arch.L4);

  return cam;
}

// ============================================================================
// 3. 3D CAD WIREFRAME RENDERING PRIMITIVES (SVG PROJECTED THROUGH TRUE CAMERA!)
// ============================================================================
function poly3D(cam, pts3, stroke, width = 1.5, dash = '', opacity = 0.9) {
  const pts2 = pts3.map(([x, y, z]) => cam.project(x, y, z).slice(0, 2).map(n => n.toFixed(1)).join(',')).join(' ');
  const dAttr = dash ? ` stroke-dasharray="${dash}"` : '';
  return `<polyline points="${pts2}" fill="none" stroke="${stroke}" stroke-width="${width}" stroke-opacity="${opacity}"${dAttr}/>`;
}

function circle3D(cam, cx, cy, cz, r, axis = 'Z', stroke = '#ff0', width = 1.5, dash = '', steps = 48) {
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    if (axis === 'Z') pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r, cz]);
    else if (axis === 'Y') pts.push([cx + Math.cos(a) * r, cy, cz + Math.sin(a) * r]);
    else pts.push([cx, cy + Math.cos(a) * r, cz + Math.sin(a) * r]);
  }
  return poly3D(cam, pts, stroke, width, dash, 0.95);
}

function box3D(cam, x0, x1, y0, y1, z0, z1, stroke, width = 1.4, dash = '', opacity = 0.85) {
  const top = [[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [x0, y0, z1]];
  const bot = [[x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], [x0, y0, z0]];
  const v1 = [[x0, y0, z0], [x0, y0, z1]];
  const v2 = [[x1, y0, z0], [x1, y0, z1]];
  const v3 = [[x1, y1, z0], [x1, y1, z1]];
  const v4 = [[x0, y1, z0], [x0, y1, z1]];
  return [
    poly3D(cam, top, stroke, width, dash, opacity),
    poly3D(cam, bot, stroke, width * 0.8, dash || '3,2', opacity * 0.7),
    poly3D(cam, v1, stroke, width * 0.8, dash, opacity * 0.75),
    poly3D(cam, v2, stroke, width * 0.8, dash, opacity * 0.75),
    poly3D(cam, v3, stroke, width * 0.8, dash, opacity * 0.75),
    poly3D(cam, v4, stroke, width * 0.8, dash, opacity * 0.75),
  ].join('');
}

function renderFaucet3D(cam, fx, fy, type = 'u-tud') {
  const els = [];
  // Ø55mm base flange (r=27.5mm) at Z=0 and Z=8mm
  els.push(circle3D(cam, fx, fy, 0, 27.5, 'Z', '#ff2288', 1.8));
  els.push(circle3D(cam, fx, fy, 8, 27.5, 'Z', '#ff2288', 1.1));
  // Ø35mm tap hole inside base (r=17.5mm) at Z=0
  els.push(circle3D(cam, fx, fy, 0, 17.5, 'Z', '#ffffff', 1.4, '2,2'));
  // Ø45mm body cylinder top at Z=105mm
  els.push(circle3D(cam, fx, fy, 105, 22.5, 'Z', '#ff2288', 1.2));
  // Vertical stem axis from Z=0 to top arch
  const Htot = type === 'c-tud' ? 342 : 325;
  const reach = type === 'c-tud' ? 196 : 233;
  const outletZ = 240;
  // Centerline of faucet spout pointing straight forward along +Y (or let's check both straight +Y and slightly angled!)
  // Wait: in our kitchen photo, the faucet spout points toward the LEFT-FRONT (along -X? Let's check!!)!
  // Let's draw BOTH the vertical stem axis + the spout pointing straight along -X (leftward over bowl, wait NO: in our kitchen the spout points LEFT along -X, NOT forward along +Y! Look at U-tud: handle is on +X right, spout points toward -X left!! Wait: check if spout points along -X or +Y!)
  // Draw vertical stem (0..Htot) and center cross at base (fx, fy, 0)
  els.push(poly3D(cam, [[fx, fy, 0], [fx, fy, Htot]], '#ff2288', 1.8));
  // Draw arch pointing along -X (leftward, matching Zeromix studio photo orientation where handle is on right and spout bends left!)
  const archPts = [];
  if (type === 'u-tud') {
    archPts.push([fx, fy, 105], [fx, fy, Htot - 35]);
    for (let i = 0; i <= 8; i++) { const a = (i / 8) * Math.PI / 2; archPts.push([fx - 35 + Math.cos(a) * 35, fy, Htot - 35 + Math.sin(a) * 35]); }
    archPts.push([fx - reach + 35, fy, Htot]);
    for (let i = 0; i <= 8; i++) { const a = Math.PI / 2 + (i / 8) * Math.PI / 2; archPts.push([fx - reach + 35 + Math.cos(a) * 35, fy, Htot - 35 + Math.sin(a) * 35]); }
    archPts.push([fx - reach, fy, outletZ]);
  } else {
    const rArch = reach / 2;
    archPts.push([fx, fy, 105], [fx, fy, Htot - rArch]);
    for (let i = 0; i <= 16; i++) { const a = (i / 16) * Math.PI; archPts.push([fx - rArch + Math.cos(a) * rArch, fy, Htot - rArch + Math.sin(a) * rArch]); }
    archPts.push([fx - reach, fy, outletZ]);
  }
  els.push(poly3D(cam, archPts, '#ff66aa', 1.6, '4,2', 0.9));
  return els.join('');
}

async function main() {
  const arch = await measureBareArchitecture();
  const cam = solveCamera(arch);
  const { counterD, upstandH, slabT } = cam.params;

  // --------------------------------------------------------------------------
  // QA 1: Verify 3D Camera Calibration on bare-day-pietra.jpg!
  // --------------------------------------------------------------------------
  const calSvg = [];
  for (let X = -600; X <= 600; X += 100) {
    const isCab = X === -400 || X === 400;
    const isCenter = X === 0;
    calSvg.push(poly3D(cam, [[X, 0, 0], [X, counterD, 0]], isCenter ? '#00ff66' : isCab ? '#ffdd00' : '#00e5ff', isCenter ? 2.4 : isCab ? 2.0 : 0.9, '', isCenter ? 0.95 : 0.65));
    calSvg.push(poly3D(cam, [[X, 0, 0], [X, 0, upstandH]], isCenter ? '#00ff66' : '#00e5ff', isCenter ? 2.0 : 0.9, '', 0.7));
    if (isCab) {
      calSvg.push(poly3D(cam, [[X, counterD - 15, -slabT], [X, counterD - 15, -250]], '#ffdd00', 2.2, '', 0.95));
    }
  }
  for (let Y = 0; Y <= counterD; Y += 100) {
    calSvg.push(poly3D(cam, [[-600, Y, 0], [600, Y, 0]], '#00e5ff', Y === 0 ? 2.0 : 0.9, '', 0.65));
  }
  calSvg.push(poly3D(cam, [[-600, counterD, 0], [600, counterD, 0]], '#00e5ff', 2.0, '', 0.95));
  calSvg.push(poly3D(cam, [[-600, counterD, -slabT], [600, counterD, -slabT]], '#00e5ff', 1.4, '4,3', 0.85));
  calSvg.push(poly3D(cam, [[-600, 0, upstandH], [600, 0, upstandH]], '#ff8800', 2.0, '', 0.95));
  calSvg.push(`<rect x="14" y="14" width="760" height="30" fill="rgba(0,0,0,0.82)"/><text x="24" y="34" fill="#fff" font-size="14" font-family="monospace">TRUE 3D CAMERA (D=${counterD.toFixed(0)}mm, upstand=${upstandH.toFixed(0)}mm) · GREEN=X:0 · YELLOW=800mm cab</text>`);

  await sharp(path.join(ROOT, 'raw', 'bare-day-pietra.jpg'))
    .resize(W, H)
    .composite([{ input: Buffer.from(`<svg width="${W}" height="${H}">${calSvg.join('')}</svg>`) }])
    .png().toFile(path.join(QA_DIR, 'cad3d-camera-verify.png'));
  console.log('\nWrote qa/v5/cad3d-camera-verify.png');

  // --------------------------------------------------------------------------
  // Exact 3D Inverse Ray-Plane Discrepancy Report (in MILLIMETERS!)
  // --------------------------------------------------------------------------
  console.log('\n=== EXACT 3D DISCREPANCY REPORT (BACK-PROJECTED TO MILLIMETERS) ===');
  const [fX, fY] = cam.unprojectToZ(804.0, 416.0, 0);
  console.log(`  Current Faucet Base (804.0, 416.0) on Z=0       -> X = ${fX.toFixed(1)} mm (vs cabinet X=0), Y = ${fY.toFixed(1)} mm from back wall`);
  const [oldFX, oldFY] = cam.unprojectToZ(780.8, 412.2, 0);
  console.log(`  Previous Faucet Base (780.8, 412.2) on Z=0      -> X = ${oldFX.toFixed(1)} mm (vs cabinet X=0), Y = ${oldFY.toFixed(1)} mm from back wall`);

  // Back-project the actual measured inner top corners (Z=-22 for undermount, Z=0 for Planlimet) of our 4 rectangular sinks!
  const measuredSinks = [
    { name: 'Rekt 540 (Underlimet, spec 500x400)', zRim: -22, rl: [608, 419], rr: [927, 469], fl: [478, 480], fr: [818, 558], ovfPx: [802, 471] },
    { name: 'Stor 740 (Underlimet, spec 700x400)', zRim: -22, rl: [556, 405], rr: [1010, 476], fl: [445, 476], fr: [940, 567], ovfPx: [802, 467] },
    { name: 'Kvad 445 (Underlimet, spec 405x405)', zRim: -22, rl: [645, 421], rr: [895, 460], fl: [524, 488], fr: [792, 549], ovfPx: [802, 465] },
    { name: 'Plan 580 (Planlimet,  spec 500x400)', zRim: 0,   rl: [605, 410], rr: [939, 462], fl: [490, 474], fr: [842, 550], ovfPx: [802, 448] },
  ];
  const sink3DFits = {};
  for (const ms of measuredSinks) {
    const pRL = cam.unprojectToZ(ms.rl[0], ms.rl[1], ms.zRim);
    const pRR = cam.unprojectToZ(ms.rr[0], ms.rr[1], ms.zRim);
    const pFL = cam.unprojectToZ(ms.fl[0], ms.fl[1], ms.zRim);
    const pFR = cam.unprojectToZ(ms.fr[0], ms.fr[1], ms.zRim);
    const rearW = Math.hypot(pRR[0] - pRL[0], pRR[1] - pRL[1]);
    const frontW = Math.hypot(pFR[0] - pFL[0], pFR[1] - pFL[1]);
    const leftD = Math.hypot(pFL[0] - pRL[0], pFL[1] - pRL[1]);
    const rightD = Math.hypot(pFR[0] - pRR[0], pFR[1] - pRR[1]);
    const cxRear = (pRL[0] + pRR[0]) / 2;
    const cyRear = (pRL[1] + pRR[1]) / 2;
    const cxFront = (pFL[0] + pFR[0]) / 2;
    const cyFront = (pFL[1] + pFR[1]) / 2;
    const cxSink = (cxRear + cxFront) / 2;
    const ovf3D = cam.unprojectToY(ms.ovfPx[0], ms.ovfPx[1], cyRear);
    // Where TRUE 3D X = cxSink projects for faucet (at Y = cyRear - 62.5, Z = 0) AND overflow (at Y = cyRear, Z = zRim - 27)!
    const trueTapPx = cam.project(cxRear, cyRear - 62.5, 0);
    const trueOvfPx = cam.project(cxRear, cyRear, ms.zRim - 27);
    const faucetOnWallOvfPx = cam.project(fX, cyRear, ms.zRim - 27);
    sink3DFits[ms.name] = { cxRear, cyRear, trueTapPx, trueOvfPx };
    console.log(`\n  [${ms.name}]`);
    console.log(`    Rendered Bowl 3D Size : W_rear=${rearW.toFixed(0)}mm, W_front=${frontW.toFixed(0)}mm | D_left=${leftD.toFixed(0)}mm, D_right=${rightD.toFixed(0)}mm`);
    console.log(`    Rendered Bowl 3D Pos  : X_center_rear=${cxRear.toFixed(1)}mm, X_center_front=${cxFront.toFixed(1)}mm (avg X=${cxSink.toFixed(1)}mm vs cabinet 0mm) | Y_rear=${cyRear.toFixed(1)}mm -> Y_front=${cyFront.toFixed(1)}mm`);
    console.log(`    Faucet Discrepancy    : Current faucet X=${fX.toFixed(1)}mm vs Sink X=${cxRear.toFixed(1)}mm -> DELTA = ${(fX - cxRear).toFixed(1)} mm (${fX > cxRear ? 'FAUCET TOO FAR RIGHT' : 'FAUCET TOO FAR LEFT'})`);
    console.log(`    Overflow Discrepancy  : Current ovf X=${ovf3D[0].toFixed(1)}mm vs Sink X=${cxRear.toFixed(1)}mm -> DELTA = ${(ovf3D[0] - cxRear).toFixed(1)} mm | Z=${ovf3D[2].toFixed(1)}mm (${(ms.zRim - ovf3D[2]).toFixed(1)}mm below rim)`);
    console.log(`    TRUE 3D MATCHED PIXELS: If faucet centered on THIS sink -> Tap=(${trueTapPx[0].toFixed(1)}, ${trueTapPx[1].toFixed(1)}), Ovf=(${trueOvfPx[0].toFixed(1)}, ${trueOvfPx[1].toFixed(1)})`);
    console.log(`    TRUE 3D BELOW FAUCET  : Directly below current faucet X=${fX.toFixed(1)}mm on rear wall -> Ovf=(${faucetOnWallOvfPx[0].toFixed(1)}, ${faucetOnWallOvfPx[1].toFixed(1)})`);
  }

  // --------------------------------------------------------------------------
  // QA 2: Project TRUE 3D CAD WIREFRAMES onto ALL 8 REAL ZEROMIX SKUs + U-tud!
  // --------------------------------------------------------------------------
  const manifest = JSON.parse(await fs.readFile(path.join(ROOT, 'public', 'assets', 'manifest.json'), 'utf8'));
  const uItem = manifest.items.find((i) => i.id === 'u-tud');
  const fxCrop = Math.round(manifest.cropRect.x * W);
  const fyCrop = Math.round(manifest.cropRect.y * H);
  const fwCrop = Math.round(manifest.cropRect.w * W);
  const fhCrop = Math.round(manifest.cropRect.h * H);
  const faucetPng = await sharp(path.join(ROOT, 'public', Object.values(uItem.assets)[0].replace(/^\//, '')))
    .resize(fwCrop, fhCrop).png().toBuffer();

  // Check Y placement matching actual measured bowl Y_rear (~175mm) and faucet Y (~105mm) on cabinet center X=0!
  const Y_TAP = 105;
  const Y_BOWL_REAR = 170;

  const SKUS = [
    { file: 'solo-rekt-underlimet.jpg', label: 'Underlimet · Rekt 540 (500x400x180)', type: 'under', bw: 500, bd: 400, bh: 180, hasOvf: true },
    { file: 'solo-stor-underlimet.jpg', label: 'Underlimet · Stor 740 (700x400x180)', type: 'under', bw: 700, bd: 400, bh: 180, hasOvf: true },
    { file: 'solo-kvad-underlimet.jpg', label: 'Underlimet · Kvad 445 (405x405x200)', type: 'under', bw: 405, bd: 405, bh: 200, hasOvf: true },
    { file: 'solo-rund-underlimet.jpg', label: 'Underlimet · Rund Ø460 (Ø400x162)',   type: 'under-round', br: 200, or: 230, bh: 162, hasOvf: false },
    { file: 'solo-rekt-planlimet.jpg',  label: 'Planlimet · Rekt 580x565 (500x400)', type: 'deck', bw: 500, bd: 400, bh: 200, ow: 580, od: 565, lipZ: 0, hasOvf: true },
    { file: 'solo-rund-planlimet.jpg',  label: 'Planlimet · Rund Ø460 (Ø400x162)',    type: 'round', br: 200, or: 230, bh: 162, lipZ: 0, hasOvf: false },
    { file: 'solo-rekt-nedfaeldet.jpg', label: 'Nedfældet · Rekt 580x565 (+2mm)',     type: 'deck', bw: 500, bd: 400, bh: 200, ow: 580, od: 565, lipZ: 2, hasOvf: true },
    { file: 'solo-rund-nedfaeldet.jpg', label: 'Nedfældet · Rund Ø460 (+2mm)',        type: 'round', br: 200, or: 230, bh: 162, lipZ: 2, hasOvf: false },
  ];

  const tiles = [];
  for (const s of SKUS) {
    const svg = [];
    // 1. X=0 Symmetry plane slicing from back wall -> tap hole -> rear wall -> down through overflow -> drain!
    svg.push(poly3D(cam, [[0, 0, 80], [0, 0, 0], [0, Y_BOWL_REAR, 0]], '#00ff66', 1.6, '5,3', 0.9));

    if (s.type === 'under') {
      const hw = s.bw / 2;
      const y0 = Y_BOWL_REAR, y1 = Y_BOWL_REAR + s.bd;
      // 22mm stone cutout box (Z=0 to Z=-22) in cyan, inner brass bowl (Z=-22 to Z=-22-bh) in light blue
      svg.push(box3D(cam, -hw, hw, y0, y1, -22, 0, '#00e5ff', 1.8, '', 0.95));
      svg.push(box3D(cam, -hw, hw, y0, y1, -22 - s.bh, -22, '#66ccff', 1.1, '3,2', 0.7));
      // Vertical drop on X=0 from rear stone rim down rear brass wall to floor + across floor to front!
      svg.push(poly3D(cam, [[0, y0, 0], [0, y0, -22 - s.bh], [0, y1, -22 - s.bh]], '#00ff66', 1.5, '3,2', 0.9));
      // True 3D Ø33mm / Ø13mm overflow on rear inner brass wall at X=0, Z = -22 - 28 = -50mm!
      svg.push(circle3D(cam, 0, y0, -50, 16.5, 'Y', '#ffdd00', 2.0));
      svg.push(circle3D(cam, 0, y0, -50, 6.5, 'Y', '#ffdd00', 1.2));
      // True 3D Ø114mm drain centered on bowl floor at (X=0, Y=y0+bd/2, Z=-22-bh)
      svg.push(circle3D(cam, 0, y0 + s.bd / 2, -22 - s.bh, 57, 'Z', '#88ff00', 1.5));
    } else if (s.type === 'deck') {
      const hw = s.bw / 2, how = s.ow / 2;
      const y0 = Y_BOWL_REAR, y1 = Y_BOWL_REAR + s.bd;
      const oy0 = y0 - 125, oy1 = y1 + 40;
      // Outer brass flange (580x565) at Z=lipZ
      svg.push(poly3D(cam, [[-how, oy0, s.lipZ], [how, oy0, s.lipZ], [how, oy1, s.lipZ], [-how, oy1, s.lipZ], [-how, oy0, s.lipZ]], '#00e5ff', 1.8));
      // Inner brass bowl (500x400x200) from Z=lipZ down to Z=-bh
      svg.push(box3D(cam, -hw, hw, y0, y1, -s.bh, s.lipZ, '#66ccff', 1.4, '', 0.85));
      // X=0 plane down rear inner wall
      svg.push(poly3D(cam, [[0, y0, s.lipZ], [0, y0, -s.bh], [0, y1, -s.bh]], '#00ff66', 1.5, '3,2', 0.9));
      // True 3D Ø33mm / Ø13mm overflow at X=0, Y=y0, Z = -28mm!
      svg.push(circle3D(cam, 0, y0, -28, 16.5, 'Y', '#ffdd00', 2.0));
      svg.push(circle3D(cam, 0, y0, -28, 6.5, 'Y', '#ffdd00', 1.2));
      // True 3D Ø114mm drain centered on bowl floor
      svg.push(circle3D(cam, 0, y0 + s.bd / 2, -s.bh, 57, 'Z', '#88ff00', 1.5));
    } else if (s.type === 'under-round') {
      const cyR = 385;
      svg.push(circle3D(cam, 0, cyR, 0, s.br, 'Z', '#00e5ff', 1.8));
      svg.push(circle3D(cam, 0, cyR, -22, s.br, 'Z', '#66ccff', 1.4));
      svg.push(circle3D(cam, 0, cyR, -22 - s.bh, s.br * 0.88, 'Z', '#66ccff', 1.0, '3,2'));
      svg.push(poly3D(cam, [[0, cyR - s.br, 0], [0, cyR + s.br, 0]], '#00ff66', 1.4, '4,3', 0.85));
    } else if (s.type === 'round') {
      const cyR = 385;
      svg.push(circle3D(cam, 0, cyR, s.lipZ, s.or, 'Z', '#00e5ff', 1.8));
      svg.push(circle3D(cam, 0, cyR, s.lipZ, s.br, 'Z', '#66ccff', 1.5));
      svg.push(circle3D(cam, 0, cyR, -s.bh, s.br * 0.88, 'Z', '#66ccff', 1.0, '3,2'));
      svg.push(poly3D(cam, [[0, cyR - s.or, s.lipZ], [0, cyR + s.or, s.lipZ]], '#00ff66', 1.4, '4,3', 0.85));
    }

    // 2. True 3D Faucet at (X=0, Y=Y_TAP, Z=0)
    svg.push(renderFaucet3D(cam, 0, Y_TAP, 'u-tud'));

    const full = await sharp(path.join(ROOT, 'raw', 'v5', s.file))
      .resize(W, H)
      .composite([
        { input: faucetPng, left: fxCrop, top: fyCrop },
        { input: Buffer.from(`<svg width="${W}" height="${H}">${svg.join('')}</svg>`) },
      ])
      .png().toBuffer();

    const crop = await sharp(full).extract({ left: 390, top: 155, width: 690, height: 465 }).resize(518, 349).png().toBuffer();
    const lbl = Buffer.from(`<svg width="518" height="349"><rect x="4" y="320" width="380" height="24" fill="rgba(0,0,0,0.85)"/><text x="10" y="336" fill="#fff" font-size="12" font-family="monospace">${s.label}</text></svg>`);
    tiles.push(await sharp(crop).composite([{ input: lbl }]).png().toBuffer());
  }

  await sharp({ create: { width: 4 * 522 + 4, height: 2 * 353 + 44, channels: 4, background: { r: 16, g: 16, b: 16, alpha: 1 } } })
    .composite([
      { input: Buffer.from(`<svg width="${4 * 522 + 4}" height="40"><text x="12" y="26" fill="#fff" font-size="15" font-family="monospace">TRUE 3D CAD OVERLAY (X=0 CABINET CENTER) · CYAN=3D Sink CAD · MAGENTA=3D U-tud · YELLOW=3D Ø33 Overflow · GREEN=X:0 Plane · LIME=3D Drain</text></svg>`), left: 0, top: 0 },
      ...tiles.map((input, i) => ({ input, left: 4 + (i % 4) * 522, top: 40 + Math.floor(i / 4) * 353 })),
    ])
    .png().toFile(path.join(QA_DIR, 'cad3d-overlay-all8.png'));
  console.log('Wrote qa/v5/cad3d-overlay-all8.png');
}

main().catch((err) => { console.error(err); process.exit(1); });
