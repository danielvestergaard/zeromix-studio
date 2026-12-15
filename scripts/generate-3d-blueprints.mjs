import fs from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';

const ROOT = path.resolve(import.meta.dirname, '..');
const QA_DIR = path.join(ROOT, 'qa', 'v5');
const BP_DIR = path.join(QA_DIR, 'bp3d');
const SPEC = JSON.parse(await fs.readFile(path.join(ROOT, 'shared', 'cad3d-spec.json'), 'utf8'));
const W = SPEC.plateWidth;
const H = SPEC.plateHeight;

export function makeCadCamera(spec = SPEC) {
  const c = spec.camera;
  const yaw = (c.yawDeg * Math.PI) / 180;
  const pitch = (c.pitchDeg * Math.PI) / 180;
  const roll = (c.rollDeg * Math.PI) / 180;
  const cx = c.ppX ?? W / 2, cy = c.ppY ?? H / 2;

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
  const camW = [c.cxPos, -c.cyPos, c.czPos];

  function project(x, yFromBack, z) {
    const dx = x - camW[0];
    const dy = (-yFromBack) - camW[1];
    const dz = z - camW[2];
    const xc = dx * R[0] + dy * R[1] + dz * R[2];
    const yc = dx * D[0] + dy * D[1] + dz * D[2];
    const zc = dx * F[0] + dy * F[1] + dz * F[2];
    return [cx + c.f * (xc / zc), cy + c.f * (yc / zc), zc];
  }
  return { project };
}

function roundedRectPts(x0, x1, y0, y1, z, r = 12, segs = 6) {
  const pts = [];
  const corners = [
    [x1 - r, y0 + r, -Math.PI / 2, 0],
    [x1 - r, y1 - r, 0, Math.PI / 2],
    [x0 + r, y1 - r, Math.PI / 2, Math.PI],
    [x0 + r, y0 + r, Math.PI, (3 * Math.PI) / 2],
  ];
  for (const [ccx, ccy, a0, a1] of corners) {
    for (let i = 0; i <= segs; i++) {
      const a = a0 + ((a1 - a0) * i) / segs;
      pts.push([ccx + Math.cos(a) * r, ccy + Math.sin(a) * r, z]);
    }
  }
  pts.push(pts[0]);
  return pts;
}

function circlePts(cx, cy, cz, r, axis = 'Z', steps = 64) {
  const pts = [];
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * Math.PI * 2;
    if (axis === 'Z') pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r, cz]);
    else pts.push([cx + Math.cos(a) * r, cy, cz + Math.sin(a) * r]);
  }
  return pts;
}

function svgPoly(cam, pts3, stroke, width = 2.4, fill = 'none', fillOpacity = 0, dash = '') {
  const pts2 = pts3.map(([x, y, z]) => cam.project(x, y, z).slice(0, 2).map((n) => n.toFixed(1)).join(',')).join(' ');
  return `<polygon points="${pts2}" fill="${fill}" fill-opacity="${fillOpacity}" stroke="${stroke}" stroke-width="${width}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
}

function svgLine(cam, pts3, stroke, width = 2.0, dash = '') {
  const pts2 = pts3.map(([x, y, z]) => cam.project(x, y, z).slice(0, 2).map((n) => n.toFixed(1)).join(',')).join(' ');
  return `<polyline points="${pts2}" fill="none" stroke="${stroke}" stroke-width="${width}"${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;
}

async function main() {
  await fs.mkdir(BP_DIR, { recursive: true });
  const cam = makeCadCamera(SPEC);

  // Print exact 3D projected anchors so every downstream script & prompt shares the exact millimeter pixel truth!
  const [tapU, tapV] = cam.project(SPEC.faucetAnchor.x, SPEC.faucetAnchor.y, 0);
  const [uTopU, uTopV] = cam.project(0, SPEC.faucetAnchor.y, SPEC.faucets['u-tud'].height);
  const [cTopU, cTopV] = cam.project(0, SPEC.faucetAnchor.y, SPEC.faucets['c-tud'].height);
  const [baseL] = cam.project(-SPEC.faucetAnchor.baseDiameter / 2, SPEC.faucetAnchor.y, 0);
  const [baseR] = cam.project(+SPEC.faucetAnchor.baseDiameter / 2, SPEC.faucetAnchor.y, 0);
  console.log('=== UNIVERSAL 3D CAD ANCHOR (X = 0 mm, Y = 84.0 mm, Z = 0 mm) ===');
  console.log(`  Tap Hole / Faucet Base Center : (${tapU.toFixed(1)}, ${tapV.toFixed(1)})`);
  console.log(`  Ø55mm Base Projected Width    : ${(baseR - baseL).toFixed(1)} px`);
  console.log(`  U-tud (325mm) Projected Height: ${(tapV - uTopV).toFixed(1)} px (top y = ${uTopV.toFixed(1)})`);
  console.log(`  C-tud (342mm) Projected Height: ${(tapV - cTopV).toFixed(1)} px (top y = ${cTopV.toFixed(1)})`);

  const bareBuf = await sharp(path.join(ROOT, 'raw', 'bare-day-pietra.jpg')).resize(W, H).png().toBuffer();
  const overviewTiles = [];

  for (const [id, s] of Object.entries(SPEC.sinks)) {
    const defs = [];
    const els = [];
    const clipped = [];

    const pts2Str = (pts3) => pts3.map(([x, y, z]) => cam.project(x, y, z).slice(0, 2).map((n) => n.toFixed(1)).join(',')).join(' ');

    if (s.kind === 'under-rect') {
      const hw = s.bowlW / 2;
      const y0 = s.yRear, y1 = s.yRear + s.bowlD;
      const zStoneBot = -s.stoneCutT;
      const zFloor = zStoneBot - s.bowlH;

      // Clip interior bowl walls strictly inside the Z=0 countertop cutout aperture so ZERO lines bleed onto front stone or cabinet!
      defs.push(`<clipPath id="ap"><polygon points="${pts2Str(roundedRectPts(-hw, hw, y0, y1, 0, s.cornerR))}"/></clipPath>`);

      // Soft warm brass tint strictly inside cutout
      clipped.push(svgPoly(cam, roundedRectPts(-hw, hw, y0, y1, zStoneBot, s.cornerR), '#ffaa00', 2.2, '#b5892e', 0.24));
      clipped.push(svgPoly(cam, roundedRectPts(-hw, hw, y0, y1, zFloor, s.cornerR), '#ffd700', 1.6, '#8f691b', 0.22, '4,3'));
      // Visible rear-left and rear-right vertical inner brass corners
      clipped.push(svgLine(cam, [[-hw, y0, zStoneBot], [-hw, y0, zFloor]], '#ffd700', 2.0));
      clipped.push(svgLine(cam, [[hw, y0, zStoneBot], [hw, y0, zFloor]], '#ffd700', 2.0));
      // 22mm Stone cut vertical corners
      clipped.push(svgLine(cam, [[-hw, y0, 0], [-hw, y0, zStoneBot]], '#00ffff', 2.0));
      clipped.push(svgLine(cam, [[hw, y0, 0], [hw, y0, zStoneBot]], '#00ffff', 2.0));
      // EXACT 3D centered Ø33mm / Ø13mm overflow on rear vertical brass wall (X=0, Y=y0, Z=zStoneBot - 28mm)
      const zOvf = zStoneBot - SPEC.overflow.centerDropBelowRim;
      clipped.push(svgPoly(cam, circlePts(0, y0, zOvf, SPEC.overflow.outerDiameter / 2, 'Y'), '#ffff00', 2.2, '#ffff00', 0.25));
      clipped.push(svgPoly(cam, circlePts(0, y0, zOvf, SPEC.overflow.innerDiameter / 2, 'Y'), '#111111', 1.4, '#111111', 0.78));
      // Clipped group + crisp unclipped outer Z=0 cyan cutout rim
      els.push(`<g clip-path="url(#ap)">${clipped.join('')}</g>`);
      els.push(svgPoly(cam, roundedRectPts(-hw, hw, y0, y1, 0, s.cornerR), '#00ffff', 2.8));
    } else if (s.kind === 'deck-rect') {
      const hw = s.bowlW / 2, how = s.outerW / 2;
      const y0 = s.yRear, y1 = s.yRear + s.bowlD;
      const oy0 = y0 - s.rearDeckD, oy1 = y1 + s.frontRimD;
      const zTop = s.lipZ;
      const zFloor = -s.bowlH;

      defs.push(`<clipPath id="ap"><polygon points="${pts2Str(roundedRectPts(-hw, hw, y0, y1, zTop, s.cornerR))}"/></clipPath>`);

      // Outer 580x565 brass plate (bright cyan outline + warm gold tint)
      els.push(svgPoly(cam, roundedRectPts(-how, how, oy0, oy1, zTop, 6), '#00ffff', 2.8, '#d4af37', 0.24));
      // Interior bowl clipped cleanly inside the 500x400 bowl opening!
      clipped.push(svgPoly(cam, roundedRectPts(-hw, hw, y0, y1, zFloor, s.cornerR), '#ffd700', 1.6, '#7a5814', 0.30, '4,3'));
      clipped.push(svgLine(cam, [[-hw, y0, zTop], [-hw, y0, zFloor]], '#ffd700', 2.0));
      clipped.push(svgLine(cam, [[hw, y0, zTop], [hw, y0, zFloor]], '#ffd700', 2.0));
      const zOvf = zTop - SPEC.overflow.centerDropBelowRim;
      clipped.push(svgPoly(cam, circlePts(0, y0, zOvf, SPEC.overflow.outerDiameter / 2, 'Y'), '#ffff00', 2.2, '#ffff00', 0.25));
      clipped.push(svgPoly(cam, circlePts(0, y0, zOvf, SPEC.overflow.innerDiameter / 2, 'Y'), '#111111', 1.4, '#111111', 0.78));
      els.push(`<g clip-path="url(#ap)">${clipped.join('')}</g>`);
      els.push(svgPoly(cam, roundedRectPts(-hw, hw, y0, y1, zTop, s.cornerR), '#ffaa00', 2.4));
      // EXACT 3D centered Ø35mm tap hole on 125mm rear brass deck (X=0, Y=84mm, Z=zTop)
      els.push(svgPoly(cam, circlePts(0, SPEC.faucetAnchor.y, zTop, SPEC.faucetAnchor.tapHoleDiameter / 2, 'Z'), '#ff00ff', 2.4, '#000000', 0.80));
    } else if (s.kind === 'drainboard-rect') {
      const hw = s.bowlW / 2;
      const y0 = s.yRear, y1 = s.yRear + s.bowlD;
      const oy0 = y0 - s.rearDeckD, oy1 = y1 + s.frontRimD;
      const zTop = s.lipZ;
      const zFloor = -s.bowlH;
      const isRight = s.drainSide === 'right';
      const trayX0 = isRight ? hw : s.xMin + s.sideRimW;
      const trayX1 = isRight ? s.xMax - s.sideRimW : -hw;
      const zTrayL = zTop - (isRight ? s.trayDepthInner : s.trayDepthOuter);
      const zTrayR = zTop - (isRight ? s.trayDepthOuter : s.trayDepthInner);
      const innerMinX = isRight ? -hw : trayX0;
      const innerMaxX = isRight ? trayX1 : hw;
      const divX = isRight ? hw : -hw;
      const zDiv = zTop - s.trayDepthInner;
      const trayOuterX = isRight ? trayX1 : trayX0;
      const zTrayOuter = zTop - s.trayDepthOuter;

      // Clip ALL interior geometry (deep bowl + shallow -20..-25mm drainboard floor) strictly inside the unified 865x400 recess aperture!
      defs.push(`<clipPath id="ap"><polygon points="${pts2Str(roundedRectPts(innerMinX, innerMaxX, y0, y1, zTop, s.cornerR))}"/></clipPath>`);

      // Outer 925x520 brass plate (bright cyan outline + subtle warm gold tint)
      els.push(svgPoly(cam, roundedRectPts(s.xMin, s.xMax, oy0, oy1, zTop, s.outerR ?? 10), '#00ffff', 2.8, '#d4af37', 0.22));
      // Clipped interior: shallow -20..-25mm sloped drainboard tray + waterfall drop at Z=-25mm + deep 200mm bowl + real overflow!
      clipped.push(svgPoly(cam, [
        [trayX0, y0, zTrayL], [trayX1, y0, zTrayR], [trayX1, y1, zTrayR], [trayX0, y1, zTrayL],
      ], '#ffe082', 2.0, '#c89b3c', 0.30));
      clipped.push(svgLine(cam, [[trayOuterX, y0, zTop], [trayOuterX, y0, zTrayOuter]], '#ffd700', 1.8));
      clipped.push(svgLine(cam, [[divX, y0, zDiv], [divX, y1, zDiv]], '#ffe082', 2.4));
      clipped.push(svgPoly(cam, roundedRectPts(-hw, hw, y0, y1, zFloor, s.cornerR), '#ffd700', 1.6, '#7a5814', 0.28, '4,3'));
      clipped.push(svgLine(cam, [[-hw, y0, isRight ? zTop : zDiv], [-hw, y0, zFloor]], '#ffd700', 2.0));
      clipped.push(svgLine(cam, [[hw, y0, isRight ? zDiv : zTop], [hw, y0, zFloor]], '#ffd700', 2.0));
      const zOvf = zTop - s.overflowDrop;
      clipped.push(svgPoly(cam, circlePts(s.overflowX, y0, zOvf, SPEC.overflow.outerDiameter / 2, 'Y'), '#ffff00', 2.2, '#ffff00', 0.25));
      clipped.push(svgPoly(cam, circlePts(s.overflowX, y0, zOvf, SPEC.overflow.innerDiameter / 2, 'Y'), '#111111', 1.4, '#111111', 0.78));
      els.push(`<g clip-path="url(#ap)">${clipped.join('')}</g>`);
      // Continuous 865x400 top inner recess rim
      els.push(svgPoly(cam, roundedRectPts(innerMinX, innerMaxX, y0, y1, zTop, s.cornerR), '#ffaa00', 2.4));
      // EXACT 3D centered Ø35mm tap hole on 90mm rear brass deck (X=0, Y=84mm, Z=zTop)
      els.push(svgPoly(cam, circlePts(0, SPEC.faucetAnchor.y, zTop, SPEC.faucetAnchor.tapHoleDiameter / 2, 'Z'), '#ff00ff', 2.4, '#000000', 0.80));
    } else if (s.kind === 'under-round') {
      const rIn = s.bowlD / 2;
      const zStoneBot = -s.stoneCutT;
      const zFloor = zStoneBot - s.bowlH;
      defs.push(`<clipPath id="ap"><polygon points="${pts2Str(circlePts(0, s.yCenter, 0, rIn, 'Z'))}"/></clipPath>`);
      clipped.push(svgPoly(cam, circlePts(0, s.yCenter, zStoneBot, rIn, 'Z'), '#ffaa00', 2.2, '#c89b3c', 0.24));
      clipped.push(svgPoly(cam, circlePts(0, s.yCenter, zFloor, rIn * 0.85, 'Z'), '#ffd700', 1.4, '#8a6618', 0.22, '4,3'));
      els.push(`<g clip-path="url(#ap)">${clipped.join('')}</g>`);
      els.push(svgPoly(cam, circlePts(0, s.yCenter, 0, rIn, 'Z'), '#00ffff', 2.8));
    } else if (s.kind === 'rim-round') {
      const rIn = s.bowlD / 2, rOut = s.outerD / 2;
      const zTop = s.lipZ, zFloor = -s.bowlH;
      defs.push(`<clipPath id="ap"><polygon points="${pts2Str(circlePts(0, s.yCenter, zTop, rIn, 'Z'))}"/></clipPath>`);
      els.push(svgPoly(cam, circlePts(0, s.yCenter, zTop, rOut, 'Z'), '#00ffff', 2.8, '#d4af37', 0.24));
      clipped.push(svgPoly(cam, circlePts(0, s.yCenter, zFloor, rIn * 0.85, 'Z'), '#ffd700', 1.4, '#7a5814', 0.25, '4,3'));
      els.push(`<g clip-path="url(#ap)">${clipped.join('')}</g>`);
      els.push(svgPoly(cam, circlePts(0, s.yCenter, zTop, rIn, 'Z'), '#ffaa00', 2.4));
    }

    const outPath = path.join(BP_DIR, `bp3d-${id}.png`);
    const bpImg = await sharp(bareBuf)
      .composite([{ input: Buffer.from(`<svg width="${W}" height="${H}"><defs>${defs.join('')}</defs>${els.join('')}</svg>`) }])
      .png().toBuffer();
    await sharp(bpImg).toFile(outPath);

    const tile = await sharp(bpImg)
      .extract({ left: 320, top: 300, width: 820, height: 360 })
      .resize(492, 216)
      .composite([{ input: Buffer.from(`<svg width="492" height="216"><rect x="4" y="190" width="320" height="22" fill="rgba(0,0,0,0.85)"/><text x="10" y="205" fill="#fff" font-size="11" font-family="monospace">${s.label}</text></svg>`) }])
      .png().toBuffer();
    overviewTiles.push(tile);
  }

  const cols = 4;
  const rows = Math.ceil(overviewTiles.length / cols);
  await sharp({ create: { width: cols * 496 + 4, height: rows * 220 + 4, channels: 4, background: { r: 16, g: 16, b: 16, alpha: 1 } } })
    .composite(overviewTiles.map((input, i) => ({ input, left: 4 + (i % cols) * 496, top: 4 + Math.floor(i / cols) * 220 })))
    .png().toFile(path.join(QA_DIR, 'bp3d-overview-all12.png'));
  console.log(`Wrote qa/v5/bp3d-overview-all12.png + ${overviewTiles.length} full-res blueprints in qa/v5/bp3d/`);
}

main().catch((err) => { console.error(err); process.exit(1); });
