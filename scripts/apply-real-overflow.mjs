import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import { makeCadCamera } from './generate-3d-blueprints.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const V5_DIR = path.join(ROOT, 'raw', 'v5');
const QA_DIR = path.join(ROOT, 'qa', 'v5');
const SPEC = JSON.parse(await fs.readFile(path.join(ROOT, 'shared', 'cad3d-spec.json'), 'utf8'));

const W = SPEC.plateWidth;
const H = SPEC.plateHeight;

async function loadRgb(filePath) {
  const { data } = await sharp(filePath).resize(W, H).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return data;
}

function clampU8(v) {
  return Math.max(0, Math.min(255, Math.round(v)));
}

function sampleRgb(buf, fx, fy, bw = W, bh = H) {
  const x0 = Math.max(0, Math.min(bw - 2, Math.floor(fx)));
  const y0 = Math.max(0, Math.min(bh - 2, Math.floor(fy)));
  const tx = Math.max(0, Math.min(1, fx - x0));
  const ty = Math.max(0, Math.min(1, fy - y0));
  const i00 = (y0 * bw + x0) * 3;
  const i10 = (y0 * bw + x0 + 1) * 3;
  const i01 = ((y0 + 1) * bw + x0) * 3;
  const i11 = ((y0 + 1) * bw + x0 + 1) * 3;
  const out = [0, 0, 0];
  for (let c = 0; c < 3; c++) {
    const top = buf[i00 + c] * (1 - tx) + buf[i10 + c] * tx;
    const bot = buf[i01 + c] * (1 - tx) + buf[i11 + c] * tx;
    out[c] = top * (1 - ty) + bot * ty;
  }
  return out;
}

/**
 * Cleanly erase an old AI overflow strictly inside its tight footprint along the rear vertical brass wall's +0.176 slope,
 * with corner-safe directional sampling so adjacent waterfall bends and vertical mirror reflections remain untouched.
 */
function eraseOldOverflow(rgb, cx, cy, rx = 15, ry = 16, slope = 0.176, mode = 'both') {
  const out = new Uint8Array(rgb);
  const pad = 2;
  for (let dy = -(ry + pad); dy <= ry + pad; dy++) {
    for (let dx = -(rx + pad); dx <= rx + pad; dx++) {
      const dist = Math.hypot(dx / rx, dy / ry);
      if (dist >= 1.15) continue;
      const tMask = dist <= 0.82 ? 1.0 : Math.max(0, 1.0 - (dist - 0.82) / 0.33);
      const a = tMask * tMask * (3 - 2 * tMask);
      const x = Math.round(cx + dx);
      const y = Math.round(cy + dy);
      const lx = cx - (rx + 3.5);
      const rxPos = cx + (rx + 3.5);
      const ly = y + (lx - x) * slope;
      const ryPos = y + (rxPos - x) * slope;

      let fillR, fillG, fillB;
      if (mode === 'left') {
        [fillR, fillG, fillB] = sampleRgb(rgb, lx - Math.max(0, dx * 0.12), ly);
      } else if (mode === 'right') {
        [fillR, fillG, fillB] = sampleRgb(rgb, rxPos + Math.max(0, -dx * 0.12), ryPos);
      } else {
        const u = Math.max(-1, Math.min(1, dx / (rx + 2)));
        const wRight = (u + 1) * 0.5;
        const [lr, lg, lb] = sampleRgb(rgb, lx, ly);
        const [rr, rg, rb] = sampleRgb(rgb, rxPos, ryPos);
        fillR = lr * (1 - wRight) + rr * wRight;
        fillG = lg * (1 - wRight) + rg * wRight;
        fillB = lb * (1 - wRight) + rb * wRight;
      }
      const p = (y * W + x) * 3;
      out[p] = clampU8(out[p] * (1 - a) + fillR * a);
      out[p + 1] = clampU8(out[p + 1] * (1 - a) + fillG * a);
      out[p + 2] = clampU8(out[p + 2] * (1 - a) + fillB * a);
    }
  }
  return out;
}

/**
 * Physically-grounded 3D kitchen-camera renderer for Zeromix's real mirror-polished solid-brass overflow grommet
 * (Ø33 mm outer, Ø13 mm open bore, 3.8 mm proud cylindrical collar with machined chamfer bevel):
 *
 * Key photographic realism insight:
 *  - Because the flat front face of the brass grommet is mirror-polished AND parallel to the vertical rear
 *    brass bowl wall, it reflects the EXACT SAME warm honey-gold kitchen environment & hue as the wall directly
 *    behind it (shifted slightly by its 3.8mm protrusion + gentle turned-brass specular gradient) — NEVER a
 *    foreign olive-tinted matte disc pasted on top!
 *  - The machined outer bevel catches a crisp champagne-gold highlight along its upper-right arc and wraps
 *    into a dark warm-espresso collar seam ONLY where the proud cylinder meets the wall (zero 360° dark sticker ring!).
 *  - Inside the Ø13 mm open circular bore, the recessed cylindrical brass throat transitions from a warm golden
 *    lower-left chamfer catch-light into a deep warm shadow matching the bowl's real shadow tone.
 */
function buildInSituGrommetRenderer() {
  const c = SPEC.camera;
  const yaw = (c.yawDeg * Math.PI) / 180;
  const pitch = (c.pitchDeg * Math.PI) / 180;
  const roll = (c.rollDeg * Math.PI) / 180;
  const cyaw = Math.cos(yaw), syaw = Math.sin(yaw);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  const cr = Math.cos(roll), sr = Math.sin(roll);
  const r0 = [cyaw, -syaw, 0], f0 = [syaw, cyaw, 0], u0 = [0, 0, 1];
  const f1 = [f0[0] * cp - u0[0] * sp, f0[1] * cp - u0[1] * sp, f0[2] * cp - u0[2] * sp];
  const u1 = [u0[0] * cp + f0[0] * sp, u0[1] * cp + f0[1] * sp, u0[2] * cp + f0[2] * sp];
  const d1 = [-u1[0], -u1[1], -u1[2]];
  const R = [r0[0] * cr + d1[0] * sr, r0[1] * cr + d1[1] * sr, r0[2] * cr + d1[2] * sr];
  const D = [-r0[0] * sr + d1[0] * cr, -r0[1] * sr + d1[1] * cr, -r0[2] * sr + d1[2] * cr];
  const F = f1;
  const camW = [c.cxPos, -c.cyPos, c.czPos];
  const ppX = c.ppX;
  const ppY = c.ppY;
  const cam = makeCadCamera(SPEC);

  // Real Zeromix grommet dimensions in mm (from real photos 4061/4068/4080/4089 + CAD drawing):
  const R_out = 16.0; // Ø32 mm machined solid-brass outer diameter
  const R_bev = 14.0; // 2.0 mm smooth rounded/chamfered outer bevel
  const R_in = 6.4;   // Ø12.8 mm open circular bore (~40% of outer diameter)
  const H_bar = 3.8;  // 3.8 mm proud cylindrical collar (subtle, flush architectural profile!)

  function applyGrommetInSitu(cleanWallRgb, ox, oy, oz, wallSampleMode = 'both') {
    const out = new Uint8Array(cleanWallRgb);
    const [cu, cv] = cam.project(ox, oy + H_bar * 0.4, oz);

    // Measure local rear brass wall's TRUE warm amber-gold color & luminance so highlights & shadows
    // share the EXACT white balance and brass alloy hue of THIS specific sink photograph!
    let wr = 0, wg = 0, wb = 0, wn = 0;
    for (let dy = -15; dy <= 15; dy++) {
      for (let dx = -15; dx <= 15; dx++) {
        if (wallSampleMode === 'left' && dx > 2) continue;
        if (wallSampleMode === 'right' && dx < -2) continue;
        const d = Math.hypot(dx, dy);
        if (d >= 10 && d <= 15) {
          const p = (Math.round(cv + dy) * W + Math.round(cu + dx)) * 3;
          wr += cleanWallRgb[p];
          wg += cleanWallRgb[p + 1];
          wb += cleanWallRgb[p + 2];
          wn++;
        }
      }
    }
    const baseR = wr / wn, baseG = wg / wn, baseB = wb / wn;
    const baseLum = Math.max(35, 0.2126 * baseR + 0.7152 * baseG + 0.0722 * baseB);
    // Warm golden specular highlight tint derived directly from this sink's own brass chromaticity!
    const normR = baseR / baseLum;
    const normG = baseG / baseLum;
    const normB = baseB / baseLum;
    const specHi = [
      Math.min(255, normR * 208 + 26),
      Math.min(255, normG * 194 + 22),
      Math.min(255, normB * 158 + 18),
    ];
    const deepShade = [baseR * 0.14, baseG * 0.12, baseB * 0.10];

    const outW = 34;
    const outH = 36;
    const x0 = Math.round(cu - outW / 2);
    const y0 = Math.round(cv - outH / 2);
    const SS = 5;

    // Buffer grommet RGBA + contact shadow so we can apply realistic 0.4px camera lens PSF match before compositing
    const gRgba = new Float32Array(outW * outH * 4);
    const wallShadow = new Float32Array(outW * outH); // subtle directional wall reflection shadow

    for (let py = 0; py < outH; py++) {
      for (let px = 0; px < outW; px++) {
        let rr = 0, gg = 0, bb = 0, aa = 0;
        let shAcc = 0;

        for (let sy = 0; sy < SS; sy++) {
          for (let sx = 0; sx < SS; sx++) {
            const u = x0 + px + (sx + 0.5) / SS;
            const v = y0 + py + (sy + 0.5) / SS;
            const xc = (u - ppX) / c.f;
            const yc = (v - ppY) / c.f;
            const dirX = xc * R[0] + yc * D[0] + F[0];
            const dirY = xc * R[1] + yc * D[1] + F[1];
            const dirZ = xc * R[2] + yc * D[2] + F[2];

            // Intersect ray with rear wall (Y = oy) to check subtle directional contact reflection shadow
            const tWall = (-oy - camW[1]) / dirY;
            const wx = camW[0] + dirX * tWall - ox;
            const wz = camW[2] + dirZ * tWall - oz;
            // Subtle shadow tucked slightly below-right (away from upper-left daylight) around base collar
            const rSh = Math.hypot(wx - 1.2, wz + 1.8);
            if (rSh > R_out - 0.5 && rSh < R_out + 4.2) {
              const t = 1 - (rSh - (R_out - 0.5)) / 4.7;
              shAcc += t * t * 0.34;
            }

            // 1. Intersect ray with FRONT VERTICAL FACE plane (Y = oy + H_bar)
            const tFront = (-(oy + H_bar) - camW[1]) / dirY;
            const fx = camW[0] + dirX * tFront - ox;
            const fz = camW[2] + dirZ * tFront - oz;
            const rFront = Math.hypot(fx, fz);

            let hit = false;
            let col = [0, 0, 0];

            // Real mirror reflection of the kitchen room sampled right off this sink's own parallel rear brass wall
            // (shifted subtly by ~1.5px due to 3.8mm front offset so it reads as a separate real mirror plane!)
            const [mr, mg, mb] = sampleRgb(cleanWallRgb, u + 1.6, v - 1.1);

            if (rFront <= R_out) {
              hit = true;
              const nx = fx / R_out;
              const nz = fz / R_out;
              const ang = Math.atan2(fz, fx);

              if (rFront < R_in) {
                // Inside Ø12.8 mm circular bore: recessed cylindrical brass pipe + warm inner chamfer
                const ax = camW[0] - ox, az = camW[2] - oz;
                const A = dirX * dirX + dirZ * dirZ;
                const B = 2 * (ax * dirX + az * dirZ);
                const C = ax * ax + az * az - R_in * R_in;
                const disc = B * B - 4 * A * C;
                let throat = [...deepShade];
                if (disc >= 0) {
                  const tHit = (-B + Math.sqrt(disc)) / (2 * A);
                  const yHit = -(camW[1] + tHit * dirY);
                  const depthInside = (oy + H_bar) - yHit;
                  if (depthInside >= 0 && depthInside <= 7.5) {
                    const hx = (camW[0] + tHit * dirX - ox) / R_in;
                    const hz = (camW[2] + tHit * dirZ - oz) / R_in;
                    const rimDecay = Math.exp(-depthInside / 2.6);
                    // Lower-left inner cylindrical wall catches warm golden bounced sink light (matches 4061/4068/4080!)
                    const innerCatch = Math.pow(Math.max(0, -hx * 0.45 - hz * 0.89), 1.4);
                    const warm = rimDecay * (0.14 + 0.72 * innerCatch);
                    throat = [
                      deepShade[0] * (1 - warm) + specHi[0] * 0.82 * warm,
                      deepShade[1] * (1 - warm) + specHi[1] * 0.78 * warm,
                      deepShade[2] * (1 - warm) + specHi[2] * 0.68 * warm,
                    ];
                  }
                }
                // Crisp 1.1 mm inner brass chamfer rim around the bore
                if (rFront > R_in - 1.1) {
                  const tMix = (rFront - (R_in - 1.1)) / 1.1;
                  const innerSpec = Math.pow(Math.max(0, Math.cos(ang - (-115 * Math.PI) / 180)), 1.8);
                  const rimCol = [
                    mr * (0.95 + 0.35 * innerSpec) + specHi[0] * 0.45 * innerSpec,
                    mg * (0.95 + 0.35 * innerSpec) + specHi[1] * 0.45 * innerSpec,
                    mb * (0.95 + 0.35 * innerSpec) + specHi[2] * 0.45 * innerSpec,
                  ];
                  col = [
                    throat[0] * (1 - tMix) + rimCol[0] * tMix,
                    throat[1] * (1 - tMix) + rimCol[1] * tMix,
                    throat[2] * (1 - tMix) + rimCol[2] * tMix,
                  ];
                } else {
                  col = throat;
                }
              } else if (rFront <= R_bev) {
                // Mirror-polished flat machined brass donut face!
                // Reflects the EXACT same warm kitchen brass environment as the wall behind it, with subtle
                // radial lathe-turned luster and gentle upper-left daylight sheen so it blends 100% natively!
                const faceGrad = 0.94 + (-nx * 0.14 + nz * 0.22);
                const topSheen = Math.pow(Math.max(0, -nx * 0.35 + nz * 0.93), 2.8) * 0.22;
                // Tiny subtle inner-rim crease just outside R_in
                const innerAo = rFront < R_in + 1.2 ? 0.88 + 0.12 * ((rFront - R_in) / 1.2) : 1.0;
                col = [
                  (mr * 0.78 + baseR * 0.22) * faceGrad * innerAo + specHi[0] * topSheen,
                  (mg * 0.78 + baseG * 0.22) * faceGrad * innerAo + specHi[1] * topSheen,
                  (mb * 0.78 + baseB * 0.22) * faceGrad * innerAo + specHi[2] * topSheen,
                ];
              } else {
                // Smooth 2.0 mm machined outer chamfer bevel curving around into the cylindrical collar!
                // Upper-right/top catches gleaming champagne-gold rim catch-light; lower-left gently catches
                // subtle warm bounced bowl light (NO thick black outline!).
                const tBev = (rFront - R_bev) / (R_out - R_bev);
                const topSpec = Math.pow(Math.max(0, Math.cos(ang - (65 * Math.PI) / 180)), 2.2);
                const botRim = Math.pow(Math.max(0, Math.cos(ang - (-115 * Math.PI) / 180)), 2.5);
                const darkRoll = Math.pow(Math.max(0, Math.cos(ang - (-25 * Math.PI) / 180)), 1.6);
                const bevelEnv = 0.72 + 0.42 * botRim - 0.34 * darkRoll;
                const hiMix = Math.sin(tBev * Math.PI) * (0.72 * topSpec + 0.18 * botRim);
                const faceBase = [mr * 0.75 + baseR * 0.25, mg * 0.75 + baseG * 0.25, mb * 0.75 + baseB * 0.25];
                col = [
                  faceBase[0] * bevelEnv * (1 - hiMix) + specHi[0] * hiMix,
                  faceBase[1] * bevelEnv * (1 - hiMix) + specHi[1] * hiMix,
                  faceBase[2] * bevelEnv * (1 - hiMix) + specHi[2] * hiMix,
                ];
              }
            } else {
              // 2. Outer cylindrical barrel (3.8 mm proud wall, visible ONLY as a slim 1.5px crescent on upper-right!)
              const ax = camW[0] - ox, az = camW[2] - oz;
              const A = dirX * dirX + dirZ * dirZ;
              const B = 2 * (ax * dirX + az * dirZ);
              const C = ax * ax + az * az - R_out * R_out;
              const disc = B * B - 4 * A * C;
              if (disc >= 0) {
                const tCyl = (-B - Math.sqrt(disc)) / (2 * A);
                const yCyl = -(camW[1] + tCyl * dirY);
                if (yCyl >= oy && yCyl <= oy + H_bar) {
                  hit = true;
                  const tFromBack = (yCyl - oy) / H_bar; // 0 = wall seam, 1 = front bevel lip
                  const hx = camW[0] + tCyl * dirX - ox;
                  const hz = camW[2] + tCyl * dirZ - oz;
                  const ang = Math.atan2(hz, hx);
                  // Machined double-ring look from real 4068: dark crevice at wall seam (t~0.15), bright gold collar highlight near t~0.7!
                  const topSpec = Math.pow(Math.max(0, Math.cos(ang - (72 * Math.PI) / 180)), 2.0);
                  const seamDark = 0.32 + 0.68 * Math.pow(tFromBack, 0.75);
                  const hi = topSpec * Math.sin(tFromBack * Math.PI) * 0.85;
                  col = [
                    baseR * 0.55 * seamDark * (1 - hi) + specHi[0] * hi,
                    baseG * 0.52 * seamDark * (1 - hi) + specHi[1] * hi,
                    baseB * 0.48 * seamDark * (1 - hi) + specHi[2] * hi,
                  ];
                }
              }
            }

            if (hit) {
              rr += col[0];
              gg += col[1];
              bb += col[2];
              aa += 1;
            }
          }
        }

        const idx = py * outW + px;
        wallShadow[idx] = shAcc / (SS * SS);
        if (aa > 0) {
          gRgba[idx * 4] = rr / aa;
          gRgba[idx * 4 + 1] = gg / aa;
          gRgba[idx * 4 + 2] = bb / aa;
          gRgba[idx * 4 + 3] = aa / (SS * SS);
        }
      }
    }

    // Subtle 0.4px camera lens PSF convolution (3x3 Gaussian [0.06, 0.12, 0.06; 0.12, 0.28, 0.12; ...] -> actually sharp 0.82 center + 0.045 cardinals)
    // so the grommet matches the exact native photographic sharpness of the 1344x756 kitchen plate!
    const blurRgba = new Float32Array(gRgba.length);
    for (let py = 0; py < outH; py++) {
      for (let px = 0; px < outW; px++) {
        let pr = 0, pg = 0, pb = 0, pa = 0;
        const taps = [
          [0, 0, 0.76],
          [-1, 0, 0.06], [1, 0, 0.06], [0, -1, 0.06], [0, 1, 0.06],
        ];
        for (const [ox1, oy1, w] of taps) {
          const sx = Math.max(0, Math.min(outW - 1, px + ox1));
          const sy = Math.max(0, Math.min(outH - 1, py + oy1));
          const s = (sy * outW + sx) * 4;
          const a = gRgba[s + 3];
          pr += gRgba[s] * a * w;
          pg += gRgba[s + 1] * a * w;
          pb += gRgba[s + 2] * a * w;
          pa += a * w;
        }
        const d = (py * outW + px) * 4;
        if (pa > 1e-4) {
          blurRgba[d] = pr / pa;
          blurRgba[d + 1] = pg / pa;
          blurRgba[d + 2] = pb / pa;
          blurRgba[d + 3] = pa;
        }
      }
    }

    // Composite directional subtle contact shadow + mirror-matched solid-brass grommet onto rear wall!
    for (let py = 0; py < outH; py++) {
      for (let px = 0; px < outW; px++) {
        const tx = x0 + px;
        const ty = y0 + py;
        const dp = (ty * W + tx) * 3;
        const idx = py * outW + px;
        const sh = wallShadow[idx];
        let wr0 = out[dp] * (1 - sh);
        let wg0 = out[dp + 1] * (1 - sh);
        let wb0 = out[dp + 2] * (1 - sh);

        const a = blurRgba[idx * 4 + 3];
        if (a > 0.002) {
          wr0 = wr0 * (1 - a) + blurRgba[idx * 4] * a;
          wg0 = wg0 * (1 - a) + blurRgba[idx * 4 + 1] * a;
          wb0 = wb0 * (1 - a) + blurRgba[idx * 4 + 2] * a;
        }
        out[dp] = clampU8(wr0);
        out[dp + 1] = clampU8(wg0);
        out[dp + 2] = clampU8(wb0);
      }
    }

    return { rgb: out, cu, cv };
  }

  return { applyGrommetInSitu };
}

const ERASE_OVERRIDES = {
  'rektangulaer-underlimet':       { dx: 0, dy: 2, eraseRx: 16, eraseRy: 18, mode: 'both' },
  'stor-rektangulaer-underlimet':  { dx: 1, dy: 3, eraseRx: 18, eraseRy: 20, mode: 'both' },
  'kvadratisk-underlimet':         { dx: 0, dy: 1, eraseRx: 16, eraseRy: 18, mode: 'both' },
  'rektangulaer-planlimet':        { dx: 0, dy: 1, eraseRx: 16, eraseRy: 17, mode: 'both' },
  'rektangulaer-nedfaeldet':       { dx: 0, dy: 1, eraseRx: 16, eraseRy: 17, mode: 'both' },
  'afsaetning-hojre-planlimet':    { dx: -2, dy: -2, eraseRx: 14, eraseRy: 15, mode: 'left' },
  'afsaetning-hojre-nedfaeldet':   { dx: -2, dy: -2, eraseRx: 14, eraseRy: 15, mode: 'left' },
  'afsaetning-venstre-planlimet':  { dx: 2, dy: 0, eraseRx: 11, eraseRy: 12, mode: 'right' },
  'afsaetning-venstre-nedfaeldet': { dx: 2, dy: 0, eraseRx: 11, eraseRy: 12, mode: 'right' },
};

async function makeLabeledTile(buf, title) {
  const label = Buffer.from(
    `<svg width="260" height="220"><rect x="4" y="4" width="252" height="20" fill="rgba(0,0,0,0.82)"/><text x="8" y="18" font-family="monospace" font-size="10.5" fill="#fff">${title}</text></svg>`
  );
  return sharp(buf).composite([{ input: label }]).png().toBuffer();
}

async function main() {
  const { applyGrommetInSitu } = buildInSituGrommetRenderer();
  const cam = makeCadCamera(SPEC);
  const renderedTiles = [];

  for (const [id, s] of Object.entries(SPEC.sinks)) {
    if (s.kind.includes('round')) continue;
    const ov = ERASE_OVERRIDES[id];
    const ox = s.overflowX ?? 0;
    const oy = s.yRear;
    const oz = s.kind === 'under-rect'
      ? -s.stoneCutT - SPEC.overflow.centerDropBelowRim
      : s.kind === 'drainboard-rect'
        ? s.lipZ - s.overflowDrop
        : s.lipZ - SPEC.overflow.centerDropBelowRim;

    const [projU, projV] = cam.project(ox, oy, oz);
    const filePath = path.join(V5_DIR, s.file);
    const srcRgb = await loadRgb(filePath);
    const erasedRgb = eraseOldOverflow(srcRgb, Math.round(projU) + ov.dx, Math.round(projV) + ov.dy, ov.eraseRx, ov.eraseRy, 0.165, ov.mode);
    const { rgb: finalRgb, cu, cv } = applyGrommetInSitu(erasedRgb, ox, oy, oz, ov.mode);

    await sharp(finalRgb, { raw: { width: W, height: H, channels: 3 } }).jpeg({ quality: 97 }).toFile(filePath);
    console.log(`Updated ${s.file.padEnd(40)} -> in-situ mirror-matched brass Ø32/13mm grommet at px(${cu.toFixed(1)}, ${cv.toFixed(1)})`);

    const cropW = 65;
    const cropH = 55;
    const left = Math.max(0, Math.min(W - cropW, Math.round(cu - cropW / 2)));
    const top = Math.max(0, Math.min(H - cropH, Math.round(cv - cropH / 2)));
    const zoomBuf = await sharp(finalRgb, { raw: { width: W, height: H, channels: 3 } })
      .extract({ left, top, width: cropW, height: cropH })
      .resize(260, 220, { kernel: 'nearest' })
      .png()
      .toBuffer();
    renderedTiles.push(await makeLabeledTile(zoomBuf, `${id} (${Math.round(cu)},${Math.round(cv)})`));
  }

  const realCrops = [
    { label: 'REAL 4061', file: 'Messingvaske4061.png', left: 1472, top: 342, w: 160, h: 136 },
    { label: 'REAL 4080', file: 'Messingvaske4080.png', left: 1450, top: 470, w: 170, h: 144 },
    { label: 'REAL 4068', file: 'Messingvaske4068.png', left: 1445, top: 422, w: 160, h: 136 },
    { label: 'REAL 4056', file: 'Messingvaske4056.png', left: 1530, top: 455, w: 165, h: 140 },
    { label: 'REAL 4089 (DRAINBOARD)', file: 'Messingvaske4089.png', left: 1320, top: 440, w: 150, h: 128 },
  ];
  const realTiles = [];
  for (const rc of realCrops) {
    const b = await sharp(path.join(ROOT, 'refs', 'real-desktop', rc.file))
      .extract({ left: rc.left, top: rc.top, width: rc.w, height: rc.h })
      .resize(260, 220)
      .png()
      .toBuffer();
    realTiles.push(await makeLabeledTile(b, rc.label));
  }

  const cols = 5;
  const rows = 3;
  const composites = [
    ...realTiles.map((input, i) => ({ input, left: 4 + i * 264, top: 4 })),
    ...renderedTiles.slice(0, 5).map((input, i) => ({ input, left: 4 + i * 264, top: 228 })),
    ...renderedTiles.slice(5, 9).map((input, i) => ({ input, left: 4 + i * 264, top: 452 })),
  ];
  await sharp({ create: { width: cols * 264 + 4, height: rows * 224 + 4, channels: 4, background: { r: 16, g: 16, b: 16, alpha: 1 } } })
    .composite(composites)
    .png()
    .toFile(path.join(QA_DIR, 'audit-all9-overflows-vs-real.png'));
  console.log('Wrote qa/v5/audit-all9-overflows-vs-real.png (IN-SITU MIRROR-MATCHED BRASS at 400%)');
}

main().catch((err) => { console.error(err); process.exit(1); });
