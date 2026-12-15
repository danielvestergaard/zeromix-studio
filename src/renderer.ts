import type { CatalogItem, KitchenStyleDef, Manifest, Mood, StudioParams } from './types';

const VERT_SRC = `#version 300 es
precision highp float;
const vec2 POS[3] = vec2[3](
  vec2(-1.0, -1.0),
  vec2( 3.0, -1.0),
  vec2(-1.0,  3.0)
);
out vec2 vUv;
void main() {
  vec2 p = POS[gl_VertexID];
  vUv = p * 0.5 + 0.5;
  gl_Position = vec4(p, 0.0, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;
precision highp sampler2DArray;

in vec2 vUv;
out vec4 fragColor;

uniform sampler2D uBareDay;
uniform sampler2D uBareNight;
uniform sampler2DArray uItemsDay;
uniform sampler2DArray uItemsNight;
uniform sampler2DArray uShadowsDay;
uniform sampler2DArray uShadowsNight;

uniform sampler2D uCloseupDay;
uniform sampler2D uCloseupNight;
uniform float uCloseupBlend;
uniform int uHasCloseup;

uniform sampler2D uMapNormals;
uniform sampler2D uMapDepth;
uniform sampler2D uMapMaterials;
uniform sampler2D uMapInstances;
uniform float uOpticsReveal;
uniform int uHasMaps;

uniform vec2 uViewport;
uniform vec2 uPlateSize;
uniform vec4 uCropRect; // x, y, w, h in top-down UV [0,1]

uniform float uMoodMix; // 0 = day, 1 = night
uniform float uDarkStyleMix; // 0 = light Jura, 1 = dark Pietra/Nero
uniform int uItemCount;
uniform float uItemWeight[24];
uniform float uItemIsSink[24];
uniform int uItemHoverIndex;
uniform float uHoverStrength;
uniform vec2 uCursorUv;
uniform float uShinePhase;

// Camera zoom
uniform vec2 uZoomCenter;
uniform float uZoomScale;

// Studio grading uniforms (pre-blended between day/night on CPU)
uniform float uItemBrightness;
uniform float uItemContrast;
uniform float uExposureEv;
uniform float uContrast;
uniform float uWarmth;
uniform float uSaturation;
uniform float uShadowStrength;
uniform float uShadowFloor;
uniform float uGlintStrength;
uniform float uGlintSharpness;
uniform float uGlintGain;
uniform float uGlintBand;

vec3 toLinear(vec3 c) {
  return pow(max(c, vec3(0.0)), vec3(2.2));
}

vec3 toSrgb(vec3 c) {
  return pow(max(c, vec3(0.0)), vec3(1.0 / 2.2));
}

vec3 applyGrade(vec3 c) {
  c *= pow(2.0, uExposureEv);
  c = (c - 0.5) * uContrast + 0.5;
  c.r *= (1.0 + uWarmth * 0.38);
  c.b *= (1.0 - uWarmth * 0.34);
  float luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(luma), c, uSaturation);
  return clamp(c, 0.0, 1.0);
}

vec2 screenToPlateUv(vec2 fragUv) {
  // Cover-fit 16:9 plate into viewport with zero distortion
  float vpAspect = uViewport.x / max(uViewport.y, 1.0);
  float plateAspect = uPlateSize.x / max(uPlateSize.y, 1.0);
  vec2 uv = vec2(fragUv.x, 1.0 - fragUv.y); // top-down
  if (vpAspect > plateAspect) {
    float scale = plateAspect / vpAspect;
    uv.y = (uv.y - 0.5) * scale + 0.5;
  } else {
    float scale = vpAspect / plateAspect;
    uv.x = (uv.x - 0.5) * scale + 0.5;
  }
  // Smooth camera zoom toward focus point
  uv = (uv - 0.5) / max(uZoomScale, 1.0) + uZoomCenter;
  return uv;
}

void main() {
  vec2 uv = screenToPlateUv(vUv);
  vec2 uvClamped = clamp(uv, vec2(0.0005), vec2(0.9995));

  // 1. Bare plate (Day <-> Night)
  vec3 bareDay = toLinear(texture(uBareDay, uvClamped).rgb);
  vec3 bareNight = toLinear(texture(uBareNight, uvClamped).rgb);
  vec3 col = mix(bareDay, bareNight, uMoodMix);

  // Crop-local UV
  vec2 cropUv = (uv - uCropRect.xy) / uCropRect.zw;
  bool inCrop = cropUv.x >= 0.0 && cropUv.x <= 1.0 && cropUv.y >= 0.0 && cropUv.y <= 1.0;

  // 2. Interleaved zIndex compositing: for each active item in zIndex order (sinks first, then faucets on top),
  //    multiply its linear-RGB cast shadow onto the scene so faucets cast real shadows & reflections onto the 125mm rear brass tap deck!
  if (inCrop) {
    for (int i = 0; i < 24; i++) {
      if (i >= uItemCount) break;
      float w = uItemWeight[i];
      if (w <= 0.001) continue;

      // Cast shadow from this layer onto everything underneath it (bare stone + any lower-zIndex brass deck)
      vec3 shDay = toLinear(texture(uShadowsDay, vec3(cropUv, float(i))).rgb);
      vec3 shNight = toLinear(texture(uShadowsNight, vec3(cropUv, float(i))).rgb);
      vec3 sh = mix(shDay, shNight, uMoodMix);
      sh = max(sh, vec3(uShadowFloor));
      vec3 shFactor = mix(vec3(1.0), sh, clamp(w * uShadowStrength, 0.0, 1.5));
      col *= shFactor;

      // Physically grounded base contact AO + crisp mildly-wavy vertical mirror reflection on the 125mm mirror-polished brass tap deck around tilt-shift 3D Ø55mm base (800.4, 400.2)
      if (uItemIsSink[i] < 0.5) {
        vec2 dBase = (uv - vec2(0.5955, 0.5293)) / vec2(0.0132, 0.0072);
        float r2 = dot(dBase, dBase);
        float aoRing = exp(-max(0.0, r2 - 0.52) * 1.85) * 0.48;
        // Chroma-ratio brass detection catches both luminous champagne-gold AND dark mirror-olive-gold brass while staying 0 on neutral Pietra Grey stone
        float brassRatio = (col.r - col.b) / max(col.r + 0.008, 0.01);
        float isBrassSurface = smoothstep(0.24, 0.52, brassRatio) * smoothstep(0.004, 0.022, col.r);
        // Subtle organic handmade sheet waviness distorting the crisp dark mirror reflection of the matte-black Ø45mm faucet column & lever forward along the deck
        float deckWave = sin(uv.y * 290.0 + uv.x * 75.0) * 0.0010 + cos(uv.y * 165.0 - uv.x * 115.0) * 0.0007;
        vec2 dRefl = vec2((uv.x - 0.5950 + deckWave) / 0.0094, (uv.y - 0.5435) / 0.0165);
        // Crisp mirror silhouette (super-gaussian edge) fading gently further from the base
        float colShape = exp(-pow(abs(dRefl.x), 3.0) * 1.15) * smoothstep(-1.1, -0.55, dRefl.y) * smoothstep(1.25, 0.10, dRefl.y);
        float brassRefl = colShape * isBrassSurface * 0.62;
        // Crisp dark reflection of the right-side mixer handle & warm brass lever pin on the mirror deck
        vec2 dHandle = vec2((uv.x - 0.6095 + deckWave * 0.8) / 0.0092, (uv.y - 0.5375) / 0.0082);
        float handleRefl = exp(-pow(dot(dHandle, dHandle), 1.35) * 1.45) * isBrassSurface * 0.34;
        float deckOccl = clamp((aoRing + brassRefl + handleRefl) * w, 0.0, 0.78);
        col *= (1.0 - deckOccl);
      }

      vec4 daySample = texture(uItemsDay, vec3(cropUv, float(i)));
      vec4 nightSample = texture(uItemsNight, vec3(cropUv, float(i)));
      float alpha = daySample.a * w;
      if (alpha <= 0.001) continue;

      vec3 itemSrgb = mix(daySample.rgb, nightSample.rgb, uMoodMix);
      // Native assets are calibrated directly for dark Pietra Grey; give subtle daylight lift only if switched to light Jura
      if (uItemIsSink[i] > 0.5 && uDarkStyleMix < 0.999) {
        vec3 lightBrass = clamp(itemSrgb * vec3(1.06, 1.05, 1.04), 0.0, 1.0);
        itemSrgb = mix(lightBrass, itemSrgb, uDarkStyleMix);
      }
      itemSrgb = clamp((itemSrgb - 0.5) * uItemContrast + 0.5, 0.0, 1.0) * uItemBrightness;
      vec3 itemLin = toLinear(clamp(itemSrgb, 0.0, 1.0));

      // Subtle hover or shine-preview brass specular glint strictly inside the item mask
      float glintMask = 0.0;
      if (i == uItemHoverIndex && uHoverStrength > 0.001) {
        glintMask = uHoverStrength;
      } else if (uShinePhase >= 0.0) {
        glintMask = 0.9;
      }

      if (glintMask > 0.001 && uGlintStrength > 0.001) {
        vec2 lightPos = (uShinePhase >= 0.0)
          ? vec2(mix(0.22, 0.86, uShinePhase), 0.35 + 0.2 * sin(uShinePhase * 3.14159))
          : uCursorUv;
        vec2 toLight = lightPos - uv;
        float dist = length(toLight);
        float band = exp(-pow(dist / max(uGlintBand, 0.04), 2.0));

        vec3 n = vec3(0.0, 0.25, 0.968);
        if (uHasMaps == 1) {
          vec3 nRgb = texture(uMapNormals, uvClamped).rgb * 2.0 - 1.0;
          n = normalize(vec3(-nRgb.x, nRgb.y, max(nRgb.z, 0.08)));
        }
        // Very mild handmade solid-brass sheet waviness normal perturbation for authentic liquid-mirror glint sweep
        if (uItemIsSink[i] > 0.5) {
          float wx = sin(uv.x * 58.0 + uv.y * 42.0) * 0.055 + cos(uv.x * 112.0 - uv.y * 74.0) * 0.032;
          float wy = cos(uv.x * 46.0 - uv.y * 86.0) * 0.050 + sin(uv.x * 94.0 + uv.y * 128.0) * 0.028;
          n = normalize(n + vec3(wx, wy, 0.0));
        }
        vec3 L = normalize(vec3(toLight.x * 2.4, -toLight.y * 2.4, 0.85));
        vec3 V = vec3(0.0, 0.0, 1.0);
        vec3 H = normalize(L + V);
        float specPow = (uItemIsSink[i] > 0.5) ? max(uGlintSharpness * 1.55, 28.0) : uGlintSharpness;
        float spec = pow(max(dot(n, H), 0.0), specPow) * uGlintGain;

        float lum = dot(itemLin, vec3(0.2126, 0.7152, 0.0722));
        float brassWarmth = smoothstep(0.04, 0.42, lum);
        vec3 brassTint = mix(vec3(1.0, 0.98, 0.90), vec3(1.0, 0.90, 0.62), 0.65);
        itemLin += brassTint * (spec * 0.72 + band * 0.18) * brassWarmth * uGlintStrength * glintMask;
      }

      col = mix(col, itemLin, clamp(alpha, 0.0, 1.0));
    }
  }

  // Convert composite back to sRGB and apply scene grade
  vec3 outSrgb = applyGrade(toSrgb(col));

  // 4. Mid-zoom crossfade to LRU-4 mipmapped 4K solo close-up with sharp anisotropic-style textureGrad
  if (uHasCloseup == 1 && uCloseupBlend > 0.001) {
    vec2 closeUv = vec2(vUv.x, 1.0 - vUv.y);
    // Cover-fit 16:9 closeup into viewport with gentle 3D-orbit cursor parallax ONLY in macro mode
    float vpAspect = uViewport.x / max(uViewport.y, 1.0);
    float plateAspect = 16.0 / 9.0;
    if (vpAspect > plateAspect) {
      float scale = plateAspect / vpAspect;
      closeUv.y = (closeUv.y - 0.5) * scale + 0.5;
    } else {
      float scale = vpAspect / plateAspect;
      closeUv.x = (closeUv.x - 0.5) * scale + 0.5;
    }
    vec2 orbitOffset = (uCursorUv - 0.5) * vec2(0.022, 0.016);
    closeUv = clamp((closeUv - 0.5) * 0.96 + 0.5 + orbitOffset, vec2(0.001), vec2(0.999));

    vec2 dx = dFdx(closeUv) * 0.62;
    vec2 dy = dFdy(closeUv) * 0.62;
    vec3 cDay = textureGrad(uCloseupDay, closeUv, dx, dy).rgb;
    vec3 cNight = textureGrad(uCloseupNight, closeUv, dx, dy).rgb;
    vec3 closeSrgb = applyGrade(mix(cDay, cNight, uMoodMix));

    // Subtle specular glint on 4K macro close-up
    if (uGlintStrength > 0.001) {
      vec2 toC = uCursorUv - vec2(vUv.x, 1.0 - vUv.y);
      float glint = exp(-dot(toC, toC) * 14.0) * uGlintStrength * 0.28;
      float lum = dot(closeSrgb, vec3(0.2126, 0.7152, 0.0722));
      closeSrgb += vec3(1.0, 0.87, 0.58) * glint * smoothstep(0.18, 0.75, lum);
    }

    outSrgb = mix(outSrgb, clamp(closeSrgb, 0.0, 1.0), smoothstep(0.0, 1.0, uCloseupBlend));
  }

  // 5. Space-key 5-band surface-map split (PHOTOGRAPH | NORMALS | DEPTH | MATERIALS | INSTANCES)
  if (uOpticsReveal > 0.001 && uHasMaps == 1) {
    float x = vUv.x;
    vec3 mapCol = outSrgb;
    if (x >= 0.2 && x < 0.4) {
      mapCol = texture(uMapNormals, uvClamped).rgb;
    } else if (x >= 0.4 && x < 0.6) {
      mapCol = texture(uMapDepth, uvClamped).rgb;
    } else if (x >= 0.6 && x < 0.8) {
      mapCol = texture(uMapMaterials, uvClamped).rgb;
    } else if (x >= 0.8) {
      mapCol = texture(uMapInstances, uvClamped).rgb;
    }
    // Crisp 1px hairlines between columns
    float seam = 0.0;
    for (int b = 1; b <= 4; b++) {
      float bx = float(b) * 0.2;
      seam = max(seam, 1.0 - smoothstep(0.0, 1.5 / max(uViewport.x, 1.0), abs(x - bx)));
    }
    mapCol = mix(mapCol, vec3(0.95, 0.94, 0.91), seam * 0.55);
    outSrgb = mix(outSrgb, mapCol, uOpticsReveal);
  }

  fragColor = vec4(outSrgb, 1.0);
}
`;

interface HitMask {
  id: string;
  zIndex: number;
  width: number;
  height: number;
  alpha: Uint8Array;
}

interface CloseupEntry {
  id: string;
  dayTex: WebGLTexture;
  nightTex: WebGLTexture;
  lastUsed: number;
}

interface StyleCacheEntry {
  bareDayTex: WebGLTexture;
  bareNightTex: WebGLTexture | null;
  overrideDayImgs: Map<string, HTMLImageElement>;
  overrideNightImgs: Map<string, HTMLImageElement>;
}

async function loadImageBitmap(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Failed to load image: ${url}`));
    img.src = url;
  });
}

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type);
  if (!sh) throw new Error('Unable to create shader');
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh) || 'unknown shader error';
    gl.deleteShader(sh);
    throw new Error(log);
  }
  return sh;
}

function createProgram(gl: WebGL2RenderingContext): WebGLProgram {
  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
  const prog = gl.createProgram();
  if (!prog) throw new Error('Unable to create WebGL2 program');
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    const log = gl.getProgramInfoLog(prog) || 'unknown link error';
    gl.deleteProgram(prog);
    throw new Error(log);
  }
  return prog;
}

export class ZeromixRenderer {
  private canvas: HTMLCanvasElement;
  private gl: WebGL2RenderingContext;
  private program!: WebGLProgram;
  private vao!: WebGLVertexArrayObject;
  private manifest: Manifest;
  private items: CatalogItem[];

  private bareDayTex!: WebGLTexture;
  private bareNightTex!: WebGLTexture;
  private itemsDayArr!: WebGLTexture;
  private itemsNightArr!: WebGLTexture;
  private shadowsDayArr!: WebGLTexture;
  private shadowsNightArr!: WebGLTexture;

  private mapNormalsTex: WebGLTexture | null = null;
  private mapDepthTex: WebGLTexture | null = null;
  private mapMaterialsTex: WebGLTexture | null = null;
  private mapInstancesTex: WebGLTexture | null = null;
  private mapsLoaded = false;
  private mapsLoading = false;

  private nightLoaded = false;
  private activeStyleId: string;
  private darkStyleMix = 1;
  private darkStyleTarget = 1;
  private styleCache = new Map<string, StyleCacheEntry>();
  private styleScratchCanvas: HTMLCanvasElement | null = null;
  private closeupCache = new Map<string, CloseupEntry>();
  private closeupLoading = new Set<string>();
  private activeCloseupId: string | null = null;
  private lruTick = 0;

  private hitMasks = new Map<string, HitMask>();

  // Animation state
  private targetMood: Mood = 'day';
  private moodMix = 0;
  private activeIds = new Set<string>();
  private itemWeights: number[];
  private hoveredId: string | null = null;
  private hoverStrength = 0;
  private cursorUv: [number, number] = [0.55, 0.55];

  private detailId: string | null = null;
  private showStackInDetail = false;
  private zoomProgress = 0;
  private closeupBlend = 0;
  private opticsTarget = 0;
  private opticsReveal = 0;
  private shinePhase = -1;

  private params: StudioParams;
  private rafId = 0;
  private lastTime = 0;
  private onFrameCb: ((state: { zoomCenterX: number; zoomCenterY: number; zoomScale: number; closeupBlend: number }) => void) | null = null;
  private destroyed = false;
  private uniforms: Record<string, WebGLUniformLocation | null> = {};

  constructor(canvas: HTMLCanvasElement, manifest: Manifest, params: StudioParams) {
    this.canvas = canvas;
    this.manifest = manifest;
    this.params = params;
    // Sort items by zIndex ascending for deterministic compositing
    this.items = [...manifest.items].sort((a, b) => a.zIndex - b.zIndex);
    this.itemWeights = this.items.map(() => 0);
    this.activeStyleId = manifest.defaultStyle ?? manifest.styles?.[0]?.id ?? 'pietra';
    const initStyle = this.getStyleDef(this.activeStyleId);
    this.darkStyleTarget = initStyle?.tone === 'light' ? 0 : 1;
    this.darkStyleMix = this.darkStyleTarget;

    const gl = canvas.getContext('webgl2', {
      alpha: false,
      antialias: true,
      depth: false,
      stencil: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL2 is required');
    this.gl = gl;

    this.initPipeline();
    this.canvas.addEventListener('webglcontextlost', this.onContextLost);
    this.canvas.addEventListener('webglcontextrestored', this.onContextRestored);
  }

  private initPipeline(): void {
    const gl = this.gl;
    this.program = createProgram(gl);
    const vao = gl.createVertexArray();
    if (!vao) throw new Error('Unable to create VAO');
    this.vao = vao;

    const names = [
      'uBareDay', 'uBareNight', 'uItemsDay', 'uItemsNight', 'uShadowsDay', 'uShadowsNight',
      'uCloseupDay', 'uCloseupNight', 'uCloseupBlend', 'uHasCloseup',
      'uMapNormals', 'uMapDepth', 'uMapMaterials', 'uMapInstances', 'uOpticsReveal', 'uHasMaps',
      'uViewport', 'uPlateSize', 'uCropRect', 'uMoodMix', 'uDarkStyleMix', 'uItemCount', 'uItemWeight', 'uItemIsSink',
      'uItemHoverIndex', 'uHoverStrength', 'uCursorUv', 'uShinePhase',
      'uZoomCenter', 'uZoomScale',
      'uItemBrightness', 'uItemContrast', 'uExposureEv', 'uContrast', 'uWarmth', 'uSaturation',
      'uShadowStrength', 'uShadowFloor', 'uGlintStrength', 'uGlintSharpness', 'uGlintGain', 'uGlintBand',
    ];
    for (const n of names) {
      this.uniforms[n] = gl.getUniformLocation(this.program, n);
    }

    // Create 1x1 fallback textures before async upload
    this.bareDayTex = this.createSolidTex(26, 25, 23, 255);
    this.bareNightTex = this.createSolidTex(26, 25, 23, 255);
    this.itemsDayArr = this.createEmptyArrayTex(4, 4, Math.max(1, this.items.length), [0, 0, 0, 0]);
    this.itemsNightArr = this.createEmptyArrayTex(4, 4, Math.max(1, this.items.length), [0, 0, 0, 0]);
    this.shadowsDayArr = this.createEmptyArrayTex(4, 4, Math.max(1, this.items.length), [255, 255, 255, 255]);
    this.shadowsNightArr = this.createEmptyArrayTex(4, 4, Math.max(1, this.items.length), [255, 255, 255, 255]);
  }

  private onContextLost = (ev: Event): void => {
    ev.preventDefault();
    cancelAnimationFrame(this.rafId);
  };

  private onContextRestored = (): void => {
    this.initPipeline();
    void this.loadDayAssets(() => {}).then(() => this.loadNightAssets());
    this.startLoop();
  };

  private createSolidTex(r: number, g: number, b: number, a: number): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([r, g, b, a]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  private createEmptyArrayTex(w: number, h: number, layers: number, fill: [number, number, number, number]): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    const data = new Uint8Array(w * h * layers * 4);
    for (let i = 0; i < w * h * layers; i++) {
      data[i * 4] = fill[0];
      data[i * 4 + 1] = fill[1];
      data[i * 4 + 2] = fill[2];
      data[i * 4 + 3] = fill[3];
    }
    gl.texImage3D(gl.TEXTURE_2D_ARRAY, 0, gl.RGBA8, w, h, layers, 0, gl.RGBA, gl.UNSIGNED_BYTE, data);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  private uploadTex2D(img: HTMLImageElement, mipmaps = true): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, img);
    if (mipmaps) {
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    } else {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    }
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  private uploadArrayTex(images: HTMLImageElement[]): WebGLTexture {
    const gl = this.gl;
    const w = this.manifest.cropRect.pixelWidth;
    const h = this.manifest.cropRect.pixelHeight;
    const layers = Math.max(1, images.length);
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, Math.floor(Math.log2(Math.max(w, h))) + 1, gl.RGBA8, w, h, layers);

    const scratch = document.createElement('canvas');
    scratch.width = w;
    scratch.height = h;
    const ctx = scratch.getContext('2d')!;

    for (let i = 0; i < images.length; i++) {
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(images[i], 0, 0, w, h);
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, i, w, h, 1, gl.RGBA, gl.UNSIGNED_BYTE, scratch);
    }
    gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return tex;
  }

  private buildCpuHitMask(item: CatalogItem, img: HTMLImageElement): void {
    const w = 320;
    const h = Math.round((this.manifest.cropRect.pixelHeight / this.manifest.cropRect.pixelWidth) * w);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const ctx = c.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(img, 0, 0, w, h);
    const rgba = ctx.getImageData(0, 0, w, h).data;
    const alpha = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) alpha[i] = rgba[i * 4 + 3];
    this.hitMasks.set(item.id, { id: item.id, zIndex: item.zIndex, width: w, height: h, alpha });
  }

  private getStyleDef(styleId: string): KitchenStyleDef | undefined {
    return this.manifest.styles?.find((s) => s.id === styleId);
  }

  private patchArraySlices(arrTex: WebGLTexture, overrideImgs: Map<string, HTMLImageElement>): void {
    if (overrideImgs.size === 0) return;
    const gl = this.gl;
    const w = this.manifest.cropRect.pixelWidth;
    const h = this.manifest.cropRect.pixelHeight;
    if (!this.styleScratchCanvas) {
      this.styleScratchCanvas = document.createElement('canvas');
      this.styleScratchCanvas.width = w;
      this.styleScratchCanvas.height = h;
    }
    const ctx = this.styleScratchCanvas.getContext('2d')!;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, arrTex);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
    let patched = false;
    for (const [itemId, img] of overrideImgs) {
      const idx = this.items.findIndex((it) => it.id === itemId);
      if (idx < 0) continue;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      gl.texSubImage3D(gl.TEXTURE_2D_ARRAY, 0, 0, 0, idx, w, h, 1, gl.RGBA, gl.UNSIGNED_BYTE, this.styleScratchCanvas);
      patched = true;
    }
    if (patched) gl.generateMipmap(gl.TEXTURE_2D_ARRAY);
  }

  private async ensureStyleLoaded(styleId: string, includeNight: boolean): Promise<StyleCacheEntry | null> {
    const def = this.getStyleDef(styleId);
    if (!def) return null;
    let entry = this.styleCache.get(styleId);
    if (!entry) {
      const bareDayImg = await loadImageBitmap(def.bareDay);
      const overrideDayImgs = new Map<string, HTMLImageElement>();
      await Promise.all(
        Object.entries(def.itemOverrides ?? {}).map(async ([itemId, urls]) => {
          overrideDayImgs.set(itemId, await loadImageBitmap(urls.day));
        })
      );
      entry = {
        bareDayTex: this.uploadTex2D(bareDayImg),
        bareNightTex: null,
        overrideDayImgs,
        overrideNightImgs: new Map(),
      };
      this.styleCache.set(styleId, entry);
    }
    if (includeNight && !entry.bareNightTex) {
      const bareNightImg = await loadImageBitmap(def.bareNight);
      await Promise.all(
        Object.entries(def.itemOverrides ?? {}).map(async ([itemId, urls]) => {
          entry!.overrideNightImgs.set(itemId, await loadImageBitmap(urls.night));
        })
      );
      entry.bareNightTex = this.uploadTex2D(bareNightImg);
    }
    return entry;
  }

  async setStyle(styleId: string, instant = false): Promise<void> {
    const def = this.getStyleDef(styleId);
    if (!def) return;
    this.activeStyleId = styleId;
    this.darkStyleTarget = def.tone === 'light' ? 0 : 1;
    if (instant) this.darkStyleMix = this.darkStyleTarget;

    const entry = await this.ensureStyleLoaded(styleId, this.nightLoaded);
    if (!entry || this.activeStyleId !== styleId) return;

    this.bareDayTex = entry.bareDayTex;
    this.patchArraySlices(this.itemsDayArr, entry.overrideDayImgs);

    if (this.nightLoaded && entry.bareNightTex) {
      this.bareNightTex = entry.bareNightTex;
      this.patchArraySlices(this.itemsNightArr, entry.overrideNightImgs);
    } else if (!this.nightLoaded) {
      this.bareNightTex = entry.bareDayTex;
    }
  }

  async preloadOtherStyles(): Promise<void> {
    for (const s of this.manifest.styles ?? []) {
      if (s.id === this.activeStyleId) continue;
      await this.ensureStyleLoaded(s.id, this.nightLoaded);
    }
  }

  async loadDayAssets(onProgress: (fraction: number) => void, initialStyleId?: string): Promise<void> {
    if (initialStyleId && this.getStyleDef(initialStyleId)) {
      this.activeStyleId = initialStyleId;
    }
    const styleDef = this.getStyleDef(this.activeStyleId);
    this.darkStyleTarget = styleDef?.tone === 'light' ? 0 : 1;
    this.darkStyleMix = this.darkStyleTarget;

    const total = 1 + this.items.length * 2;
    let done = 0;
    const tick = () => onProgress(++done / total);

    const bareDayUrl = styleDef?.bareDay ?? this.manifest.plates.day;
    const bareDayImg = await loadImageBitmap(bareDayUrl);
    tick();

    const overrideDayImgs = new Map<string, HTMLImageElement>();
    const itemDayImgs = await Promise.all(
      this.items.map(async (it) => {
        const overrideUrl = styleDef?.itemOverrides?.[it.id]?.day;
        const img = await loadImageBitmap(overrideUrl ?? it.assets.day);
        if (overrideUrl) overrideDayImgs.set(it.id, img);
        this.buildCpuHitMask(it, img);
        tick();
        return img;
      })
    );
    const shadowDayImgs = await Promise.all(
      this.items.map(async (it) => {
        const img = await loadImageBitmap(it.assets.shadowDay);
        tick();
        return img;
      })
    );

    const gl = this.gl;
    gl.deleteTexture(this.bareDayTex);
    gl.deleteTexture(this.itemsDayArr);
    gl.deleteTexture(this.shadowsDayArr);
    this.bareDayTex = this.uploadTex2D(bareDayImg);
    this.itemsDayArr = this.uploadArrayTex(itemDayImgs);
    this.shadowsDayArr = this.uploadArrayTex(shadowDayImgs);

    if (styleDef) {
      this.styleCache.set(styleDef.id, {
        bareDayTex: this.bareDayTex,
        bareNightTex: null,
        overrideDayImgs,
        overrideNightImgs: new Map(),
      });
    }

    if (!this.nightLoaded) {
      this.bareNightTex = this.bareDayTex;
      this.itemsNightArr = this.itemsDayArr;
      this.shadowsNightArr = this.shadowsDayArr;
    }
  }

  async loadNightAssets(): Promise<void> {
    if (this.nightLoaded) return;
    const styleDef = this.getStyleDef(this.activeStyleId);
    const bareNightUrl = styleDef?.bareNight ?? this.manifest.plates.night;
    const overrideNightImgs = new Map<string, HTMLImageElement>();
    const [bareNightImg, itemNightImgs, shadowNightImgs] = await Promise.all([
      loadImageBitmap(bareNightUrl),
      Promise.all(
        this.items.map(async (it) => {
          const overrideUrl = styleDef?.itemOverrides?.[it.id]?.night;
          const img = await loadImageBitmap(overrideUrl ?? it.assets.night);
          if (overrideUrl) overrideNightImgs.set(it.id, img);
          return img;
        })
      ),
      Promise.all(this.items.map((it) => loadImageBitmap(it.assets.shadowNight))),
    ]);
    this.bareNightTex = this.uploadTex2D(bareNightImg);
    this.itemsNightArr = this.uploadArrayTex(itemNightImgs);
    this.shadowsNightArr = this.uploadArrayTex(shadowNightImgs);
    this.nightLoaded = true;

    const cached = styleDef ? this.styleCache.get(styleDef.id) : undefined;
    if (cached) {
      cached.bareNightTex = this.bareNightTex;
      cached.overrideNightImgs = overrideNightImgs;
    }
  }

  async ensureMapsLoaded(): Promise<void> {
    if (this.mapsLoaded || this.mapsLoading) return;
    const { normals, depth, materials, instances } = this.manifest.maps;
    if (!normals || !depth || !materials || !instances) return;
    this.mapsLoading = true;
    try {
      const [nImg, dImg, mImg, iImg] = await Promise.all([
        loadImageBitmap(normals),
        loadImageBitmap(depth),
        loadImageBitmap(materials),
        loadImageBitmap(instances),
      ]);
      this.mapNormalsTex = this.uploadTex2D(nImg, false);
      this.mapDepthTex = this.uploadTex2D(dImg, false);
      this.mapMaterialsTex = this.uploadTex2D(mImg, false);
      this.mapInstancesTex = this.uploadTex2D(iImg, false);
      this.mapsLoaded = true;
    } finally {
      this.mapsLoading = false;
    }
  }

  async ensureCloseupLoaded(itemId: string): Promise<void> {
    const existing = this.closeupCache.get(itemId);
    if (existing) {
      existing.lastUsed = ++this.lruTick;
      return;
    }
    if (this.closeupLoading.has(itemId)) return;
    const item = this.items.find((i) => i.id === itemId);
    if (!item) return;

    this.closeupLoading.add(itemId);
    try {
      const [dayImg, nightImg] = await Promise.all([
        loadImageBitmap(item.assets.closeupDay),
        loadImageBitmap(item.assets.closeupNight),
      ]);
      // Evict LRU if cache > 4
      if (this.closeupCache.size >= 4) {
        let oldestKey: string | null = null;
        let oldestTick = Infinity;
        for (const [k, v] of this.closeupCache) {
          if (k !== this.activeCloseupId && v.lastUsed < oldestTick) {
            oldestTick = v.lastUsed;
            oldestKey = k;
          }
        }
        if (oldestKey) {
          const ev = this.closeupCache.get(oldestKey)!;
          this.gl.deleteTexture(ev.dayTex);
          this.gl.deleteTexture(ev.nightTex);
          this.closeupCache.delete(oldestKey);
        }
      }
      this.closeupCache.set(itemId, {
        id: itemId,
        dayTex: this.uploadTex2D(dayImg, true),
        nightTex: this.uploadTex2D(nightImg, true),
        lastUsed: ++this.lruTick,
      });
    } finally {
      this.closeupLoading.delete(itemId);
    }
  }

  setMood(mood: Mood, instant = false): void {
    this.targetMood = mood;
    if (instant) this.moodMix = mood === 'night' ? 1 : 0;
  }

  setActiveItems(ids: Set<string>, instant = false): void {
    this.activeIds = new Set(ids);
    if (instant) {
      this.items.forEach((it, idx) => {
        this.itemWeights[idx] = this.activeIds.has(it.id) ? 1 : 0;
      });
    }
  }

  setHoveredId(id: string | null): void {
    this.hoveredId = id;
  }

  setCursor(clientX: number, clientY: number): [number, number] {
    const rect = this.canvas.getBoundingClientRect();
    const nx = (clientX - rect.left) / Math.max(rect.width, 1);
    const ny = (clientY - rect.top) / Math.max(rect.height, 1);
    this.cursorUv = [nx, ny];
    return this.screenToPlateUvCpu(nx, ny);
  }

  setDetail(itemId: string | null, showStack = false, instant = false): void {
    this.detailId = itemId;
    this.showStackInDetail = showStack;
    if (itemId) {
      this.activeCloseupId = itemId;
      void this.ensureCloseupLoaded(itemId);
    }
    if (instant) {
      this.zoomProgress = itemId ? 1 : 0;
      this.closeupBlend = itemId && !showStack ? 1 : 0;
    }
  }

  setOptics(active: boolean, instant = false): void {
    this.opticsTarget = active ? 1 : 0;
    if (active) void this.ensureMapsLoaded();
    if (instant) this.opticsReveal = this.opticsTarget;
  }

  triggerShinePreview(): void {
    this.shinePhase = 0.0;
  }

  updateParams(params: StudioParams): void {
    this.params = params;
  }

  private screenToPlateUvCpu(nx: number, ny: number): [number, number] {
    const rect = this.canvas.getBoundingClientRect();
    const vpAspect = rect.width / Math.max(rect.height, 1);
    const plateAspect = this.manifest.plateWidth / this.manifest.plateHeight;
    let u = nx;
    let v = ny;
    if (vpAspect > plateAspect) {
      const scale = plateAspect / vpAspect;
      v = (v - 0.5) * scale + 0.5;
    } else {
      const scale = vpAspect / plateAspect;
      u = (u - 0.5) * scale + 0.5;
    }
    const detailItem = this.detailId ? this.items.find((i) => i.id === this.detailId) : null;
    const zEase = this.easeOutCubic(this.zoomProgress);
    const zScale = 1 + (detailItem ? (detailItem.zoomScale - 1) * zEase : 0);
    const zCenterX = 0.5 + (detailItem ? (detailItem.zoomFocus[0] - 0.5) * zEase : 0);
    const zCenterY = 0.5 + (detailItem ? (detailItem.zoomFocus[1] - 0.5) * zEase : 0);
    u = (u - 0.5) / zScale + zCenterX;
    v = (v - 0.5) / zScale + zCenterY;
    return [u, v];
  }

  hitTest(clientX: number, clientY: number): CatalogItem | null {
    if (this.detailId) return null;
    const [u, v] = this.setCursor(clientX, clientY);
    const cr = this.manifest.cropRect;
    const cu = (u - cr.x) / cr.w;
    const cv = (v - cr.y) / cr.h;
    if (cu < 0 || cu > 1 || cv < 0 || cv > 1) return null;

    // Reverse zIndex order: faucets (20) win over sinks (10)
    for (let i = this.items.length - 1; i >= 0; i--) {
      const item = this.items[i];
      if (!this.activeIds.has(item.id)) continue;
      const mask = this.hitMasks.get(item.id);
      if (!mask) continue;
      const mx = Math.min(mask.width - 1, Math.max(0, Math.floor(cu * mask.width)));
      const my = Math.min(mask.height - 1, Math.max(0, Math.floor(cv * mask.height)));
      const threshold = item.zone === 'vask' ? 210 : 32;
      if (mask.alpha[my * mask.width + mx] > threshold) {
        return item;
      }
    }
    return null;
  }

  private easeOutCubic(t: number): number {
    return 1 - Math.pow(1 - Math.max(0, Math.min(1, t)), 3);
  }

  resize(): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(1, Math.floor(this.canvas.clientWidth * dpr));
    const h = Math.max(1, Math.floor(this.canvas.clientHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  startLoop(): void {
    this.lastTime = performance.now();
    const frame = (now: number) => {
      if (this.destroyed) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - this.lastTime) / 1000));
      this.lastTime = now;
      this.step(dt);
      this.render();
      this.rafId = requestAnimationFrame(frame);
    };
    this.rafId = requestAnimationFrame(frame);
  }

  private step(dt: number): void {
    // Dark-style brass richness transition
    const dsSpeed = 1 / 0.25;
    if (this.darkStyleMix < this.darkStyleTarget) this.darkStyleMix = Math.min(this.darkStyleTarget, this.darkStyleMix + dt * dsSpeed);
    else if (this.darkStyleMix > this.darkStyleTarget) this.darkStyleMix = Math.max(this.darkStyleTarget, this.darkStyleMix - dt * dsSpeed);

    // Mood crossfade (~680ms configurable)
    const moodTarget = this.targetMood === 'night' ? 1 : 0;
    const moodSpeed = 1000 / Math.max(120, this.params.moodTransitionMs);
    if (this.moodMix < moodTarget) this.moodMix = Math.min(moodTarget, this.moodMix + dt * moodSpeed);
    else if (this.moodMix > moodTarget) this.moodMix = Math.max(moodTarget, this.moodMix - dt * moodSpeed);

    // Item pop-in/out (~240ms)
    const popSpeed = 1 / 0.24;
    for (let i = 0; i < this.items.length; i++) {
      const target = this.activeIds.has(this.items[i].id) ? 1 : 0;
      if (this.itemWeights[i] < target) this.itemWeights[i] = Math.min(target, this.itemWeights[i] + dt * popSpeed);
      else if (this.itemWeights[i] > target) this.itemWeights[i] = Math.max(target, this.itemWeights[i] - dt * popSpeed);
    }

    // Hover glint fade
    const hTarget = this.hoveredId ? 1 : 0;
    this.hoverStrength += (hTarget - this.hoverStrength) * Math.min(1, dt * 10);

    // Camera zoom (~460ms)
    const zTarget = this.detailId ? 1 : 0;
    const zSpeed = 1 / 0.46;
    if (this.zoomProgress < zTarget) this.zoomProgress = Math.min(zTarget, this.zoomProgress + dt * zSpeed);
    else if (this.zoomProgress > zTarget) this.zoomProgress = Math.max(zTarget, this.zoomProgress - dt * zSpeed);

    // Mid-zoom crossfade into 4K macro close-up
    const wantCloseup = Boolean(this.detailId && !this.showStackInDetail && this.zoomProgress > 0.52);
    const cTarget = wantCloseup ? 1 : 0;
    const cSpeed = 1 / 0.26;
    if (this.closeupBlend < cTarget) this.closeupBlend = Math.min(cTarget, this.closeupBlend + dt * cSpeed);
    else if (this.closeupBlend > cTarget) this.closeupBlend = Math.max(cTarget, this.closeupBlend - dt * cSpeed);

    // Space-bar optics split
    const oSpeed = 1 / 0.18;
    if (this.opticsReveal < this.opticsTarget) this.opticsReveal = Math.min(this.opticsTarget, this.opticsReveal + dt * oSpeed);
    else if (this.opticsReveal > this.opticsTarget) this.opticsReveal = Math.max(this.opticsTarget, this.opticsReveal - dt * oSpeed);

    // Shine preview sweep
    if (this.shinePhase >= 0) {
      this.shinePhase += dt * 0.85;
      if (this.shinePhase > 1.05) this.shinePhase = -1;
    }
  }

  render(): void {
    this.resize();
    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);

    const bind2D = (unit: number, tex: WebGLTexture | null, uniform: string) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex ?? this.bareDayTex);
      gl.uniform1i(this.uniforms[uniform], unit);
    };
    const bindArr = (unit: number, tex: WebGLTexture, uniform: string) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, tex);
      gl.uniform1i(this.uniforms[uniform], unit);
    };

    bind2D(0, this.bareDayTex, 'uBareDay');
    bind2D(1, this.bareNightTex, 'uBareNight');
    bindArr(2, this.itemsDayArr, 'uItemsDay');
    bindArr(3, this.itemsNightArr, 'uItemsNight');
    bindArr(4, this.shadowsDayArr, 'uShadowsDay');
    bindArr(5, this.shadowsNightArr, 'uShadowsNight');

    const closeup = this.activeCloseupId ? this.closeupCache.get(this.activeCloseupId) : undefined;
    bind2D(6, closeup?.dayTex ?? null, 'uCloseupDay');
    bind2D(7, closeup?.nightTex ?? null, 'uCloseupNight');
    gl.uniform1i(this.uniforms.uHasCloseup, closeup ? 1 : 0);
    gl.uniform1f(this.uniforms.uCloseupBlend, closeup ? this.closeupBlend : 0);

    bind2D(8, this.mapNormalsTex, 'uMapNormals');
    bind2D(9, this.mapDepthTex, 'uMapDepth');
    bind2D(10, this.mapMaterialsTex, 'uMapMaterials');
    bind2D(11, this.mapInstancesTex, 'uMapInstances');
    gl.uniform1i(this.uniforms.uHasMaps, this.mapsLoaded ? 1 : 0);
    gl.uniform1f(this.uniforms.uOpticsReveal, this.mapsLoaded ? this.opticsReveal : 0);

    gl.uniform2f(this.uniforms.uViewport, this.canvas.width, this.canvas.height);
    gl.uniform2f(this.uniforms.uPlateSize, this.manifest.plateWidth, this.manifest.plateHeight);
    const cr = this.manifest.cropRect;
    gl.uniform4f(this.uniforms.uCropRect, cr.x, cr.y, cr.w, cr.h);

    const smoothMood = this.moodMix * this.moodMix * (3 - 2 * this.moodMix);
    gl.uniform1f(this.uniforms.uMoodMix, smoothMood);
    gl.uniform1f(this.uniforms.uDarkStyleMix, this.darkStyleMix);
    gl.uniform1i(this.uniforms.uItemCount, this.items.length);

    const weights = new Float32Array(24);
    const isSinkArr = new Float32Array(24);
    for (let i = 0; i < this.items.length && i < 24; i++) {
      const w = this.itemWeights[i];
      weights[i] = w * w * (3 - 2 * w);
      isSinkArr[i] = this.items[i].zone === 'vask' ? 1 : 0;
    }
    gl.uniform1fv(this.uniforms.uItemWeight, weights);
    gl.uniform1fv(this.uniforms.uItemIsSink, isSinkArr);

    const hoverIdx = this.hoveredId ? this.items.findIndex((i) => i.id === this.hoveredId) : -1;
    gl.uniform1i(this.uniforms.uItemHoverIndex, hoverIdx);
    gl.uniform1f(this.uniforms.uHoverStrength, this.hoverStrength);
    gl.uniform2f(this.uniforms.uCursorUv, this.cursorUv[0], this.cursorUv[1]);
    gl.uniform1f(this.uniforms.uShinePhase, this.shinePhase);

    const detailItem = this.detailId ? this.items.find((i) => i.id === this.detailId) : null;
    const zEase = this.easeOutCubic(this.zoomProgress);
    const zScale = 1 + (detailItem ? (detailItem.zoomScale - 1) * zEase : 0);
    const zCenterX = 0.5 + (detailItem ? (detailItem.zoomFocus[0] - 0.5) * zEase : 0);
    const zCenterY = 0.5 + (detailItem ? (detailItem.zoomFocus[1] - 0.5) * zEase : 0);
    gl.uniform2f(this.uniforms.uZoomCenter, zCenterX, zCenterY);
    gl.uniform1f(this.uniforms.uZoomScale, zScale);

    // Blend per-mood Studio grading parameters smoothly
    const d = this.params.day;
    const n = this.params.night;
    const lerp = (a: number, b: number) => a + (b - a) * smoothMood;
    gl.uniform1f(this.uniforms.uItemBrightness, lerp(d.itemBrightness, n.itemBrightness));
    gl.uniform1f(this.uniforms.uItemContrast, lerp(d.itemContrast, n.itemContrast));
    gl.uniform1f(this.uniforms.uExposureEv, lerp(d.exposureEv, n.exposureEv));
    gl.uniform1f(this.uniforms.uContrast, lerp(d.contrast, n.contrast));
    gl.uniform1f(this.uniforms.uWarmth, lerp(d.warmth, n.warmth));
    gl.uniform1f(this.uniforms.uSaturation, lerp(d.saturation, n.saturation));

    gl.uniform1f(this.uniforms.uShadowStrength, this.params.shadowStrength);
    gl.uniform1f(this.uniforms.uShadowFloor, this.params.shadowFloor);
    gl.uniform1f(this.uniforms.uGlintStrength, this.params.glintStrength);
    gl.uniform1f(this.uniforms.uGlintSharpness, this.params.glintSharpness);
    gl.uniform1f(this.uniforms.uGlintGain, this.params.glintGain);
    gl.uniform1f(this.uniforms.uGlintBand, this.params.glintBand);

    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (this.onFrameCb) {
      this.onFrameCb({ zoomCenterX: zCenterX, zoomCenterY: zCenterY, zoomScale: zScale, closeupBlend: closeup ? this.closeupBlend : 0 });
    }
  }

  setOnFrame(cb: ((state: { zoomCenterX: number; zoomCenterY: number; zoomScale: number; closeupBlend: number }) => void) | null): void {
    this.onFrameCb = cb;
  }

  destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.rafId);
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.canvas.removeEventListener('webglcontextrestored', this.onContextRestored);
  }
}
