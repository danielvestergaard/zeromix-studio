import cadSpec from '../shared/cad3d-spec.json';

export type CadViewMode = 'off' | 'overlay' | 'model';

export interface CameraViewState {
  zoomCenterX: number;
  zoomCenterY: number;
  zoomScale: number;
  closeupBlend: number;
}

type Vec3 = [number, number, number];
type Vec2 = [number, number];

interface SinkSpec {
  file: string;
  label: string;
  kind: 'under-rect' | 'deck-rect' | 'drainboard-rect' | 'under-round' | 'rim-round';
  drainSide?: 'left' | 'right';
  bowlW?: number;
  bowlD: number;
  bowlH: number;
  trayW?: number;
  trayDepthInner?: number;
  trayDepthOuter?: number;
  outerW?: number;
  outerD: number;
  xMin?: number;
  xMax?: number;
  rearDeckD?: number;
  frontRimD?: number;
  sideRimW?: number;
  yRear?: number;
  yCenter?: number;
  stoneCutT?: number;
  lipZ?: number;
  cornerR?: number;
  outerR?: number;
  hasOverflow: boolean;
  overflowX?: number;
  overflowDrop?: number;
}

interface FaucetSpec {
  label: string;
  height: number;
  outletHeight: number;
  reach: number;
  tubeDiameter: number;
}

export class Cad3DOverlay {
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly plateW = cadSpec.plateWidth;
  private readonly plateH = cadSpec.plateHeight;

  // Precomputed architectural tilt-shift camera basis vectors
  private readonly f: number;
  private readonly ppX: number;
  private readonly ppY: number;
  private readonly R: Vec3;
  private readonly D: Vec3;
  private readonly F: Vec3;
  private readonly camW: Vec3;

  private mode: CadViewMode = 'off';
  private activeSinkId: string | null = null;
  private activeFaucetId: string | null = null;
  private view: CameraViewState = {
    zoomCenterX: 0.5,
    zoomCenterY: 0.5,
    zoomScale: 1,
    closeupBlend: 0,
  };

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Unable to initialize 2D context for 3D CAD overlay');
    this.ctx = ctx;

    const c = cadSpec.camera;
    this.f = c.f;
    this.ppX = c.ppX ?? this.plateW / 2;
    this.ppY = c.ppY ?? this.plateH / 2;
    const yaw = (c.yawDeg * Math.PI) / 180;
    const pitch = (c.pitchDeg * Math.PI) / 180;
    const roll = (c.rollDeg * Math.PI) / 180;
    const cyaw = Math.cos(yaw), syaw = Math.sin(yaw);
    const cp = Math.cos(pitch), sp = Math.sin(pitch);
    const cr = Math.cos(roll), sr = Math.sin(roll);

    const r0: Vec3 = [cyaw, -syaw, 0];
    const f0: Vec3 = [syaw, cyaw, 0];
    const u0: Vec3 = [0, 0, 1];

    const f1: Vec3 = [f0[0] * cp - u0[0] * sp, f0[1] * cp - u0[1] * sp, f0[2] * cp - u0[2] * sp];
    const u1: Vec3 = [u0[0] * cp + f0[0] * sp, u0[1] * cp + f0[1] * sp, u0[2] * cp + f0[2] * sp];
    const d1: Vec3 = [-u1[0], -u1[1], -u1[2]];

    this.R = [r0[0] * cr + d1[0] * sr, r0[1] * cr + d1[1] * sr, r0[2] * cr + d1[2] * sr];
    this.D = [-r0[0] * sr + d1[0] * cr, -r0[1] * sr + d1[1] * cr, -r0[2] * sr + d1[2] * cr];
    this.F = f1;
    this.camW = [c.cxPos, -c.cyPos, c.czPos];
  }

  getMode(): CadViewMode {
    return this.mode;
  }

  setMode(mode: CadViewMode): void {
    this.mode = mode;
    this.canvas.hidden = mode === 'off';
    if (mode !== 'off') this.draw();
  }

  setActiveProducts(sinkId: string | null, faucetId: string | null): void {
    this.activeSinkId = sinkId;
    this.activeFaucetId = faucetId;
    if (this.mode !== 'off') this.draw();
  }

  syncCameraView(view: CameraViewState): void {
    this.view = view;
    if (this.mode !== 'off') this.draw();
  }

  /** Project 3D world point (mm) -> plate pixel -> screen CSS pixel matching WebGL2 cover-fit & zoom 1:1 */
  private projectToScreen(x: number, yFromBack: number, z: number, cssW: number, cssH: number): Vec2 | null {
    const dx = x - this.camW[0];
    const dy = -yFromBack - this.camW[1];
    const dz = z - this.camW[2];
    const xc = dx * this.R[0] + dy * this.R[1] + dz * this.R[2];
    const yc = dx * this.D[0] + dy * this.D[1] + dz * this.D[2];
    const zc = dx * this.F[0] + dy * this.F[1] + dz * this.F[2];
    if (zc <= 40) return null;

    const plateX = this.ppX + this.f * (xc / zc);
    const plateY = this.ppY + this.f * (yc / zc);

    // Exact inverse of WebGL2 screenToPlateUv():
    // uvPlate = (uvCover - 0.5) / zoomScale + zoomCenter => uvCover = (uvPlate - zoomCenter) * zoomScale + 0.5
    const uvPlateX = plateX / this.plateW;
    const uvPlateY = plateY / this.plateH;
    let ux = (uvPlateX - this.view.zoomCenterX) * Math.max(this.view.zoomScale, 1) + 0.5;
    let uy = (uvPlateY - this.view.zoomCenterY) * Math.max(this.view.zoomScale, 1) + 0.5;

    const vpAspect = cssW / Math.max(cssH, 1);
    const plateAspect = this.plateW / this.plateH;
    if (vpAspect > plateAspect) {
      const scale = plateAspect / vpAspect;
      uy = (uy - 0.5) / scale + 0.5;
    } else {
      const scale = vpAspect / plateAspect;
      ux = (ux - 0.5) / scale + 0.5;
    }

    return [ux * cssW, uy * cssH];
  }

  private poly(pts: Vec3[], cssW: number, cssH: number, stroke: string, width = 1.2, dash: number[] = [], fill?: string): void {
    const projected: Vec2[] = [];
    for (const [x, y, z] of pts) {
      const p = this.projectToScreen(x, y, z, cssW, cssH);
      if (!p) return;
      projected.push(p);
    }
    if (projected.length < 2) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(projected[0][0], projected[0][1]);
    for (let i = 1; i < projected.length; i++) ctx.lineTo(projected[i][0], projected[i][1]);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke && width > 0) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = width;
      if (dash.length) ctx.setLineDash(dash);
      ctx.stroke();
    }
    ctx.restore();
  }

  private label3D(text: string, pt: Vec3, cssW: number, cssH: number, color = '#d8f6ff', offsetY = -8): void {
    const p = this.projectToScreen(pt[0], pt[1], pt[2], cssW, cssH);
    if (!p) return;
    const ctx = this.ctx;
    ctx.save();
    ctx.font = '500 10px "Space Grotesk", ui-monospace, monospace';
    const w = ctx.measureText(text).width + 10;
    const h = 17;
    const bx = p[0] - w / 2;
    const by = p[1] + offsetY - h / 2;
    ctx.fillStyle = 'rgba(11, 13, 16, 0.78)';
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.roundRect(bx, by, w, h, 3);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = color;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, p[0], p[1] + offsetY + 0.5);
    ctx.restore();
  }

  private roundedRect(x0: number, x1: number, y0: number, y1: number, z: number, r = 12, segs = 6): Vec3[] {
    const pts: Vec3[] = [];
    const corners: [number, number, number, number][] = [
      [x1 - r, y0 + r, -Math.PI / 2, 0],
      [x1 - r, y1 - r, 0, Math.PI / 2],
      [x0 + r, y1 - r, Math.PI / 2, Math.PI],
      [x0 + r, y0 + r, Math.PI, (3 * Math.PI) / 2],
    ];
    for (const [cx, cy, a0, a1] of corners) {
      for (let i = 0; i <= segs; i++) {
        const a = a0 + ((a1 - a0) * i) / segs;
        pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r, z]);
      }
    }
    pts.push(pts[0]);
    return pts;
  }

  private circle(cx: number, cy: number, cz: number, r: number, axis: 'Z' | 'Y' = 'Z', steps = 56): Vec3[] {
    const pts: Vec3[] = [];
    for (let i = 0; i <= steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      if (axis === 'Z') pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r, cz]);
      else pts.push([cx + Math.cos(a) * r, cy, cz + Math.sin(a) * r]);
    }
    return pts;
  }

  private drawKitchen3D(cssW: number, cssH: number, solid: boolean): void {
    const { counterD: D, upstandH: Hup, slabT: T } = cadSpec.camera;
    const xMin = -1100;
    const xMax = 1100;

    // 1. Back Wall elevation plane (Z = Hup .. +600mm)
    if (solid) {
      this.poly([[xMin, 0, Hup], [xMax, 0, Hup], [xMax, 0, 620], [xMin, 0, 620], [xMin, 0, Hup]], cssW, cssH, 'rgba(180,190,200,0.12)', 1, [], 'rgba(30, 34, 40, 0.55)');
    }
    for (const zTick of [200, 325, 400]) {
      this.poly([[xMin, 0, zTick], [xMax, 0, zTick]], cssW, cssH, solid ? 'rgba(180,210,235,0.14)' : 'rgba(180,220,255,0.08)', 0.75, [4, 6]);
    }

    // 2. 3D Smoked-Oak Base Cabinets (Left 600mm, Center 800mm sink module, Right 600mm)
    const cabY = D - 15;
    const cabZBot = -520;
    const modules: [number, number, boolean][] = [
      [-1000, -400, false],
      [-400, 400, true],
      [400, 1000, false],
    ];
    for (const [mx0, mx1, isCenter] of modules) {
      const faceFill = solid
        ? isCenter ? 'rgba(66, 48, 36, 0.58)' : 'rgba(46, 35, 28, 0.45)'
        : isCenter ? 'rgba(210, 168, 92, 0.04)' : undefined;
      const stroke = isCenter
        ? solid ? 'rgba(244, 201, 107, 0.82)' : 'rgba(244, 201, 107, 0.55)'
        : 'rgba(255, 255, 255, 0.22)';
      // Front door face
      this.poly(
        [[mx0, cabY, -T], [mx1, cabY, -T], [mx1, cabY, cabZBot], [mx0, cabY, cabZBot], [mx0, cabY, -T]],
        cssW, cssH, stroke, isCenter ? 1.4 : 0.9, [], faceFill
      );
      // Interior cabinet side gable wall receding to back wall (dashed X-ray!)
      if (isCenter) {
        this.poly([[mx0, 0, -T], [mx0, cabY, -T], [mx0, cabY, cabZBot], [mx0, 0, cabZBot]], cssW, cssH, 'rgba(244,201,107,0.28)', 0.9, [4, 4]);
        this.poly([[mx1, 0, -T], [mx1, cabY, -T], [mx1, cabY, cabZBot], [mx1, 0, cabZBot]], cssW, cssH, 'rgba(244,201,107,0.28)', 0.9, [4, 4]);
      }
    }

    // 3. 3D Countertop Stone Slab (top surface Z=0 + front edge thickness Z=0..-T)
    this.poly(
      [[xMin, 0, 0], [xMax, 0, 0], [xMax, D, 0], [xMin, D, 0], [xMin, 0, 0]],
      cssW, cssH, 'rgba(90, 224, 255, 0.42)', 1.2, [], solid ? 'rgba(44, 52, 58, 0.72)' : 'rgba(56, 232, 255, 0.03)'
    );
    this.poly(
      [[xMin, D, 0], [xMax, D, 0], [xMax, D, -T], [xMin, D, -T], [xMin, D, 0]],
      cssW, cssH, 'rgba(90, 224, 255, 0.55)', 1.2, [], solid ? 'rgba(30, 36, 41, 0.85)' : undefined
    );

    // 100mm Countertop Architectural Grid inside 800mm cabinet zone
    for (let X = -400; X <= 400; X += 100) {
      const isEdge = X === -400 || X === 400;
      if (X === 0) continue; // drawn as dedicated X=0 symmetry plane
      this.poly([[X, 0, 0], [X, D, 0]], cssW, cssH, isEdge ? 'rgba(244, 201, 107, 0.65)' : 'rgba(90, 224, 255, 0.16)', isEdge ? 1.2 : 0.7);
      this.poly([[X, 0, 0], [X, 0, Hup]], cssW, cssH, isEdge ? 'rgba(244, 201, 107, 0.45)' : 'rgba(90, 224, 255, 0.12)', 0.7);
    }
    for (let Y = 100; Y < D; Y += 100) {
      this.poly([[-400, Y, 0], [400, Y, 0]], cssW, cssH, 'rgba(90, 224, 255, 0.16)', 0.7);
    }

    // 4. 3D Stone Upstand / Backsplash (Z = 0 .. +Hup, thickness 18mm into wall)
    this.poly(
      [[xMin, 0, 0], [xMax, 0, 0], [xMax, 0, Hup], [xMin, 0, Hup], [xMin, 0, 0]],
      cssW, cssH, 'rgba(255, 168, 76, 0.55)', 1.2, [], solid ? 'rgba(52, 58, 64, 0.76)' : undefined
    );
    this.poly(
      [[xMin, -18, Hup], [xMax, -18, Hup], [xMax, 0, Hup], [xMin, 0, Hup]],
      cssW, cssH, 'rgba(255, 168, 76, 0.35)', 0.9, [], solid ? 'rgba(72, 78, 84, 0.65)' : undefined
    );

    // 5. X = 0 Universal Kitchen Symmetry Plane (emerald centerline)
    this.poly([[0, 0, Hup], [0, 0, 0], [0, D, 0], [0, D, -T]], cssW, cssH, 'rgba(64, 255, 152, 0.85)', 1.5, [6, 4]);

    // Architectural Kitchen Labels
    this.label3D('800 MM SKABSMODUL', [0, D, -T - 44], cssW, cssH, '#f4c96b', 0);
    this.label3D(`D ${Math.round(D)} MM`, [-435, D * 0.52, 0], cssW, cssH, '#88e8ff', -6);
  }

  private drawSink3D(s: SinkSpec, cssW: number, cssH: number, solid: boolean): void {
    const ovf = cadSpec.overflow;
    const drain = cadSpec.drain;
    const fa = cadSpec.faucetAnchor;

    if (s.kind === 'under-rect') {
      const hw = (s.bowlW ?? 500) / 2;
      const y0 = s.yRear ?? 146.5;
      const y1 = y0 + s.bowlD;
      const zStone = -(s.stoneCutT ?? 22);
      const zFloor = zStone - s.bowlH;
      const cr = s.cornerR ?? 12;

      // Bowl floor & hidden X-ray vertical walls
      const floorFill = solid ? 'rgba(176, 132, 46, 0.28)' : undefined;
      this.poly(this.roundedRect(-hw, hw, y0, y1, zFloor, cr), cssW, cssH, 'rgba(244, 201, 107, 0.55)', 1.1, [4, 3], floorFill);
      // Visible rear & left inner brass walls
      if (solid) {
        this.poly([[-hw, y0, zStone], [hw, y0, zStone], [hw, y0, zFloor], [-hw, y0, zFloor], [-hw, y0, zStone]], cssW, cssH, 'rgba(244,201,107,0.4)', 0.9, [], 'rgba(196, 150, 56, 0.34)');
        this.poly([[-hw, y0, zStone], [-hw, y1, zStone], [-hw, y1, zFloor], [-hw, y0, zFloor], [-hw, y0, zStone]], cssW, cssH, 'rgba(244,201,107,0.35)', 0.9, [], 'rgba(160, 118, 38, 0.32)');
      }
      for (const [cx, cy] of [[-hw, y0], [hw, y0], [hw, y1], [-hw, y1]] as [number, number][]) {
        this.poly([[cx, cy, 0], [cx, cy, zStone]], cssW, cssH, '#38e8ff', 1.4);
        this.poly([[cx, cy, zStone], [cx, cy, zFloor]], cssW, cssH, 'rgba(244, 201, 107, 0.65)', 1.1, cy === y1 ? [3, 3] : []);
      }
      // 22mm stone cutout bottom (brass top rim) + Z=0 CNC stone top edge
      this.poly(this.roundedRect(-hw, hw, y0, y1, zStone, cr), cssW, cssH, '#f4c96b', 1.6);
      this.poly(this.roundedRect(-hw, hw, y0, y1, 0, cr), cssW, cssH, '#38e8ff', 2.0);
      // X=0 vertical drop down rear wall & floor
      this.poly([[0, y0, 0], [0, y0, zFloor], [0, y1, zFloor]], cssW, cssH, 'rgba(64, 255, 152, 0.72)', 1.2, [3, 3]);
      // Ø33 / Ø13 mm overflow on rear inner wall at X=0
      const zOvf = zStone - ovf.centerDropBelowRim;
      this.poly(this.circle(0, y0, zOvf, ovf.outerDiameter / 2, 'Y'), cssW, cssH, '#ffe066', 1.8, [], solid ? 'rgba(244, 201, 107, 0.45)' : undefined);
      this.poly(this.circle(0, y0, zOvf, ovf.innerDiameter / 2, 'Y'), cssW, cssH, '#ffe066', 1.2, [], 'rgba(10, 12, 14, 0.75)');
      // Ø114 / Ø90 mm drain centered on bowl floor at X=0
      const cyDrain = y0 + s.bowlD / 2;
      this.poly(this.circle(0, cyDrain, zFloor, drain.outerDiameter / 2, 'Z'), cssW, cssH, 'rgba(136, 255, 96, 0.78)', 1.3, [4, 3]);
      this.poly(this.circle(0, cyDrain, zFloor, drain.innerDiameter / 2, 'Z'), cssW, cssH, 'rgba(136, 255, 96, 0.55)', 1.0, [3, 3]);

      this.label3D(`${s.bowlW} × ${s.bowlD} × ${s.bowlH} MM`, [0, y1, 0], cssW, cssH, '#38e8ff', 14);
    } else if (s.kind === 'deck-rect') {
      const hw = (s.bowlW ?? 500) / 2;
      const how = (s.outerW ?? 580) / 2;
      const y0 = s.yRear ?? 146.5;
      const y1 = y0 + s.bowlD;
      const oy0 = y0 - (s.rearDeckD ?? 125);
      const oy1 = y1 + (s.frontRimD ?? 40);
      const zTop = s.lipZ ?? 0;
      const zFloor = -s.bowlH;
      const cr = s.cornerR ?? 12;

      // Bowl floor + walls
      this.poly(this.roundedRect(-hw, hw, y0, y1, zFloor, cr), cssW, cssH, 'rgba(244, 201, 107, 0.55)', 1.1, [4, 3], solid ? 'rgba(176, 132, 46, 0.25)' : undefined);
      if (solid) {
        this.poly([[-hw, y0, zTop], [hw, y0, zTop], [hw, y0, zFloor], [-hw, y0, zFloor], [-hw, y0, zTop]], cssW, cssH, 'rgba(244,201,107,0.45)', 0.9, [], 'rgba(196, 150, 56, 0.34)');
        this.poly([[-hw, y0, zTop], [-hw, y1, zTop], [-hw, y1, zFloor], [-hw, y0, zFloor], [-hw, y0, zTop]], cssW, cssH, 'rgba(244,201,107,0.35)', 0.9, [], 'rgba(160, 118, 38, 0.32)');
      }
      for (const [cx, cy] of [[-hw, y0], [hw, y0], [hw, y1], [-hw, y1]] as [number, number][]) {
        this.poly([[cx, cy, zTop], [cx, cy, zFloor]], cssW, cssH, 'rgba(244, 201, 107, 0.65)', 1.1, cy === y1 ? [3, 3] : []);
      }
      // Outer 580x565 brass plate + inner bowl opening
      this.poly(this.roundedRect(-how, how, oy0, oy1, zTop, 6), cssW, cssH, '#38e8ff', 2.0, [], solid ? 'rgba(212, 175, 55, 0.22)' : undefined);
      if (zTop > 0.5) {
        this.poly(this.roundedRect(-how, how, oy0, oy1, 0, 6), cssW, cssH, 'rgba(56, 232, 255, 0.5)', 1.0);
      }
      this.poly(this.roundedRect(-hw, hw, y0, y1, zTop, cr), cssW, cssH, '#f4c96b', 1.8);
      // Ø35mm tap hole on 125mm deck
      this.poly(this.circle(fa.x, fa.y, zTop, fa.tapHoleDiameter / 2, 'Z'), cssW, cssH, '#ff5da2', 1.6, [], 'rgba(10, 12, 14, 0.65)');
      // X=0 vertical drop down rear wall
      this.poly([[0, y0, zTop], [0, y0, zFloor], [0, y1, zFloor]], cssW, cssH, 'rgba(64, 255, 152, 0.72)', 1.2, [3, 3]);
      // Ø33 / Ø13 mm overflow on rear wall
      const zOvf = zTop - ovf.centerDropBelowRim;
      this.poly(this.circle(0, y0, zOvf, ovf.outerDiameter / 2, 'Y'), cssW, cssH, '#ffe066', 1.8, [], solid ? 'rgba(244, 201, 107, 0.45)' : undefined);
      this.poly(this.circle(0, y0, zOvf, ovf.innerDiameter / 2, 'Y'), cssW, cssH, '#ffe066', 1.2, [], 'rgba(10, 12, 14, 0.75)');
      // Ø114 / Ø90 mm drain centered on floor
      const cyDrain = y0 + s.bowlD / 2;
      this.poly(this.circle(0, cyDrain, zFloor, drain.outerDiameter / 2, 'Z'), cssW, cssH, 'rgba(136, 255, 96, 0.78)', 1.3, [4, 3]);
      this.poly(this.circle(0, cyDrain, zFloor, drain.innerDiameter / 2, 'Z'), cssW, cssH, 'rgba(136, 255, 96, 0.55)', 1.0, [3, 3]);

      const lipNote = zTop > 0 ? ' · +2 MM KANT' : ' · PLAN';
      this.label3D(`${s.outerW} × ${s.outerD} MM${lipNote}`, [0, oy1, zTop], cssW, cssH, '#38e8ff', 14);
    } else if (s.kind === 'drainboard-rect') {
      const hw = (s.bowlW ?? 504) / 2;
      const xMin = s.xMin ?? -282;
      const xMax = s.xMax ?? 643;
      const y0 = s.yRear ?? 124;
      const y1 = y0 + s.bowlD;
      const oy0 = y0 - (s.rearDeckD ?? 90);
      const oy1 = y1 + (s.frontRimD ?? 30);
      const sideRim = s.sideRimW ?? 30;
      const zTop = s.lipZ ?? 0;
      const zFloor = -s.bowlH;
      const cr = s.cornerR ?? 12;
      const or = s.outerR ?? 10;
      const isRight = s.drainSide === 'right';
      const trayX0 = isRight ? hw : xMin + sideRim;
      const trayX1 = isRight ? xMax - sideRim : -hw;
      const zTrayInner = zTop - (s.trayDepthInner ?? 25);
      const zTrayOuter = zTop - (s.trayDepthOuter ?? 20);
      const zTrayL = isRight ? zTrayInner : zTrayOuter;
      const zTrayR = isRight ? zTrayOuter : zTrayInner;

      // Deep 504x400x200 bowl floor + walls (centered on X=0)
      this.poly(this.roundedRect(-hw, hw, y0, y1, zFloor, cr), cssW, cssH, 'rgba(244, 201, 107, 0.55)', 1.1, [4, 3], solid ? 'rgba(176, 132, 46, 0.25)' : undefined);
      if (solid) {
        this.poly([[-hw, y0, zTop], [hw, y0, zTop], [hw, y0, zFloor], [-hw, y0, zFloor], [-hw, y0, zTop]], cssW, cssH, 'rgba(244,201,107,0.45)', 0.9, [], 'rgba(196, 150, 56, 0.34)');
        this.poly([[-hw, y0, zTop], [-hw, y1, zTop], [-hw, y1, zFloor], [-hw, y0, zFloor], [-hw, y0, zTop]], cssW, cssH, 'rgba(244,201,107,0.35)', 0.9, [], 'rgba(160, 118, 38, 0.32)');
      }
      for (const [cx, cy] of [[-hw, y0], [hw, y0], [hw, y1], [-hw, y1]] as [number, number][]) {
        this.poly([[cx, cy, zTop], [cx, cy, zFloor]], cssW, cssH, 'rgba(244, 201, 107, 0.65)', 1.1, cy === y1 ? [3, 3] : []);
      }

      // Outer 925x520 brass plate + 2mm lip projection
      this.poly(this.roundedRect(xMin, xMax, oy0, oy1, zTop, or), cssW, cssH, '#38e8ff', 2.0, [], solid ? 'rgba(212, 175, 55, 0.22)' : undefined);
      if (zTop > 0.5) {
        this.poly(this.roundedRect(xMin, xMax, oy0, oy1, 0, or), cssW, cssH, 'rgba(56, 232, 255, 0.5)', 1.0);
      }
      // Combined 865x400 continuous inner recess rim (NO Z=0 wall between bowl & drainboard — the tray steps down -20..-25mm and drops directly into the deep bowl!)
      const innerMinX = isRight ? -hw : trayX0;
      const innerMaxX = isRight ? trayX1 : hw;
      this.poly(this.roundedRect(innerMinX, innerMaxX, y0, y1, zTop, cr), cssW, cssH, '#f4c96b', 1.8);
      // Sloped drainboard tray floor (Z = -20..-25mm) + waterfall drop lip at Z = -25mm into deep bowl
      this.poly(
        [[trayX0, y0, zTrayL], [trayX1, y0, zTrayR], [trayX1, y1, zTrayR], [trayX0, y1, zTrayL], [trayX0, y0, zTrayL]],
        cssW, cssH, 'rgba(244, 201, 107, 0.85)', 1.3, [], solid ? 'rgba(214, 172, 74, 0.32)' : undefined
      );
      const divX = isRight ? hw : -hw;
      const zDiv = zTop - (s.trayDepthInner ?? 25);
      this.poly([[divX, y0, zDiv], [divX, y1, zDiv]], cssW, cssH, '#ffe082', 1.8);
      // Vertical corners of the shallow -20..-25mm drainboard side walls
      const trayOuterX = isRight ? trayX1 : trayX0;
      this.poly([[trayOuterX, y0, zTop], [trayOuterX, y0, zTrayOuter]], cssW, cssH, 'rgba(244, 201, 107, 0.65)', 1.1);
      this.poly([[trayOuterX, y1, zTop], [trayOuterX, y1, zTrayOuter]], cssW, cssH, 'rgba(244, 201, 107, 0.65)', 1.1);
      // Ø35mm tap hole on 90mm rear deck centered on X=0
      this.poly(this.circle(fa.x, fa.y, zTop, fa.tapHoleDiameter / 2, 'Z'), cssW, cssH, '#ff5da2', 1.6, [], 'rgba(10, 12, 14, 0.65)');
      // X=0 symmetry drop down bowl
      this.poly([[0, y0, zTop], [0, y0, zFloor], [0, y1, zFloor]], cssW, cssH, 'rgba(64, 255, 152, 0.72)', 1.2, [3, 3]);
      // Ø33 / Ø13 mm overflow on rear wall at official X = ±209mm, Z = zTop - 43mm!
      const ovX = s.overflowX ?? (isRight ? 209 : -209);
      const zOvf = zTop - (s.overflowDrop ?? 43);
      this.poly(this.circle(ovX, y0, zOvf, ovf.outerDiameter / 2, 'Y'), cssW, cssH, '#ffe066', 1.8, [], solid ? 'rgba(244, 201, 107, 0.45)' : undefined);
      this.poly(this.circle(ovX, y0, zOvf, ovf.innerDiameter / 2, 'Y'), cssW, cssH, '#ffe066', 1.2, [], 'rgba(10, 12, 14, 0.75)');
      // Ø114 / Ø90 mm drain centered on bowl floor at X=0
      const cyDrain = y0 + s.bowlD / 2;
      this.poly(this.circle(0, cyDrain, zFloor, drain.outerDiameter / 2, 'Z'), cssW, cssH, 'rgba(136, 255, 96, 0.78)', 1.3, [4, 3]);
      this.poly(this.circle(0, cyDrain, zFloor, drain.innerDiameter / 2, 'Z'), cssW, cssH, 'rgba(136, 255, 96, 0.55)', 1.0, [3, 3]);

      const lipNote = zTop > 0 ? ' · +2 MM KANT' : ' · PLAN';
      const sideNote = isRight ? 'HØJRE' : 'VENSTRE';
      this.label3D(`${s.outerW} × ${s.outerD} MM · AFSÆTNING ${sideNote}${lipNote}`, [(xMin + xMax) / 2, oy1, zTop], cssW, cssH, '#38e8ff', 14);
    } else {
      // Round Ø460 (under-round or rim-round)
      const cyR = s.yCenter ?? 362;
      const rIn = s.bowlD / 2;
      const rOut = s.outerD / 2;
      const isUnder = s.kind === 'under-round';
      const zTop = isUnder ? 0 : (s.lipZ ?? 0);
      const zBrassTop = isUnder ? -(s.stoneCutT ?? 22) : zTop;
      const zFloor = zBrassTop - s.bowlH;

      this.poly(this.circle(0, cyR, zFloor, rIn * 0.85, 'Z'), cssW, cssH, 'rgba(244, 201, 107, 0.55)', 1.1, [4, 3], solid ? 'rgba(176, 132, 46, 0.26)' : undefined);
      if (!isUnder) {
        this.poly(this.circle(0, cyR, zTop, rOut, 'Z'), cssW, cssH, '#38e8ff', 2.0, [], solid ? 'rgba(212, 175, 55, 0.22)' : undefined);
        this.poly(this.circle(0, cyR, zTop, rIn, 'Z'), cssW, cssH, '#f4c96b', 1.7);
      } else {
        this.poly(this.circle(0, cyR, zBrassTop, rIn, 'Z'), cssW, cssH, '#f4c96b', 1.7);
        this.poly(this.circle(0, cyR, 0, rIn, 'Z'), cssW, cssH, '#38e8ff', 2.0);
      }
      this.poly(this.circle(0, cyR, zFloor, drain.outerDiameter / 2, 'Z'), cssW, cssH, 'rgba(136, 255, 96, 0.78)', 1.3, [4, 3]);
      this.label3D(`Ø${s.outerD} MM · KUMME Ø${s.bowlD} × ${s.bowlH}`, [0, cyR + rOut, zTop], cssW, cssH, '#38e8ff', 14);
    }
  }

  private drawFaucet3D(f: FaucetSpec, cssW: number, cssH: number, solid: boolean): void {
    const fa = cadSpec.faucetAnchor;
    const fx = fa.x, fy = fa.y;
    const rBase = fa.baseDiameter / 2;
    const rBody = fa.bodyDiameter / 2;
    const hBody = fa.bodyHeight;
    const Htot = f.height;
    const reach = f.reach;
    const zOut = f.outletHeight;

    // Base flange + body cylinder rings
    this.poly(this.circle(fx, fy, 0, rBase, 'Z'), cssW, cssH, '#ff5da2', 1.8, [], solid ? 'rgba(24, 24, 28, 0.72)' : undefined);
    this.poly(this.circle(fx, fy, 8, rBase, 'Z'), cssW, cssH, 'rgba(255, 93, 162, 0.7)', 1.1);
    this.poly(this.circle(fx, fy, hBody, rBody, 'Z'), cssW, cssH, '#ff5da2', 1.4);
    this.poly([[fx - rBody, fy, 8], [fx - rBody, fy, hBody]], cssW, cssH, 'rgba(255, 93, 162, 0.75)', 1.2);
    this.poly([[fx + rBody, fy, 8], [fx + rBody, fy, hBody]], cssW, cssH, 'rgba(255, 93, 162, 0.75)', 1.2);

    // Side mixer handle (+X right side, brass pin pointing straight up)
    this.poly([[fx + rBody, fy, 68], [fx + rBody + 58, fy, 68]], cssW, cssH, '#ff5da2', 2.0);
    this.poly([[fx + rBody + 44, fy, 68], [fx + rBody + 44, fy, 120]], cssW, cssH, '#ffe066', 2.0);

    // Spout arch centerline pointing STRAIGHT FORWARD along +Y (on X=0 plane directly over the sink bowl center!)
    const arch: Vec3[] = [[fx, fy, 0], [fx, fy, hBody]];
    if (f.label === 'U-tud') {
      const rBend = 34;
      arch.push([fx, fy, Htot - rBend]);
      for (let i = 0; i <= 10; i++) {
        const a = (i / 10) * (Math.PI / 2);
        arch.push([fx, fy + rBend - Math.cos(a) * rBend, Htot - rBend + Math.sin(a) * rBend]);
      }
      arch.push([fx, fy + reach - rBend, Htot]);
      for (let i = 0; i <= 10; i++) {
        const a = Math.PI / 2 + (i / 10) * (Math.PI / 2);
        arch.push([fx, fy + reach - rBend - Math.cos(a) * rBend, Htot - rBend + Math.sin(a) * rBend]);
      }
      arch.push([fx, fy + reach, zOut]);
    } else {
      const rArch = reach / 2;
      arch.push([fx, fy, Htot - rArch]);
      for (let i = 0; i <= 20; i++) {
        const a = (i / 20) * Math.PI;
        arch.push([fx, fy + rArch - Math.cos(a) * rArch, Htot - rArch + Math.sin(a) * rArch]);
      }
      arch.push([fx, fy + reach, zOut]);
    }
    this.poly(arch, cssW, cssH, '#ff5da2', solid ? 4.0 : 2.0);
    // Spout outlet circle + subtle water stream plumb line dropping straight down to Z=0 over the bowl center!
    this.poly(this.circle(fx, fy + reach, zOut, f.tubeDiameter / 2, 'Z', 24), cssW, cssH, '#ff5da2', 1.4);
    this.poly([[fx, fy + reach, zOut], [fx, fy + reach, 0]], cssW, cssH, 'rgba(255, 93, 162, 0.42)', 1.0, [3, 4]);

    // Height dimension callout line
    this.poly([[fx + 48, fy, 0], [fx + 48, fy, Htot]], cssW, cssH, 'rgba(255, 160, 200, 0.55)', 1.0, [3, 3]);
    this.label3D(`${f.label.toUpperCase()} · H ${Htot} MM · R ${reach} MM`, [fx, fy + reach * 0.45, Htot + 20], cssW, cssH, '#ff99c8', -6);
  }

  draw(): void {
    if (this.mode === 'off') return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const rect = this.canvas.getBoundingClientRect();
    const cssW = Math.max(1, rect.width);
    const cssH = Math.max(1, rect.height);
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }

    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    // Fade gracefully during 4K macro close-up takeover
    const alpha = Math.max(0, 1 - this.view.closeupBlend * 1.4);
    if (alpha <= 0.01) return;
    ctx.save();
    ctx.globalAlpha = alpha;

    const isSolid = this.mode === 'model';
    if (isSolid) {
      ctx.fillStyle = 'rgba(11, 13, 16, 0.92)';
      ctx.fillRect(0, 0, cssW, cssH);
    }

    this.drawKitchen3D(cssW, cssH, isSolid);

    const sinks = cadSpec.sinks as Record<string, SinkSpec>;
    if (this.activeSinkId && sinks[this.activeSinkId]) {
      this.drawSink3D(sinks[this.activeSinkId], cssW, cssH, isSolid);
    }

    const faucets = cadSpec.faucets as Record<string, FaucetSpec>;
    if (this.activeFaucetId && faucets[this.activeFaucetId]) {
      this.drawFaucet3D(faucets[this.activeFaucetId], cssW, cssH, isSolid);
    }

    ctx.restore();
  }
}
