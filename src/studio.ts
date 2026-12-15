import type { Mood, StudioParams } from './types';

const STORAGE_KEY = 'zeromix-studio-params-v4';

export const DEFAULT_STUDIO_PARAMS: StudioParams = {
  day: {
    itemBrightness: 1.0,
    itemContrast: 1.02,
    exposureEv: 0.0,
    contrast: 1.0,
    warmth: 0.02,
    saturation: 1.0,
  },
  night: {
    itemBrightness: 1.04,
    itemContrast: 1.06,
    exposureEv: 0.02,
    contrast: 1.04,
    warmth: 0.06,
    saturation: 1.02,
  },
  shadowStrength: 0.92,
  shadowFloor: 0.24,
  moodTransitionMs: 680,
  glintStrength: 0.42,
  glintSharpness: 18.0,
  glintGain: 1.15,
  glintBand: 0.34,
  wordmarkSize: 18,
  wordmarkTracking: 0.28,
  selectorThumbSize: 36,
  selectorTextSize: 10,
  selectorShadow: 0.32,
  detailBlur: 22,
  detailSpread: 0.72,
  detailSoftness: 0.85,
};

export function loadStudioParams(): StudioParams {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return structuredClone(DEFAULT_STUDIO_PARAMS);
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_STUDIO_PARAMS,
      ...parsed,
      day: { ...DEFAULT_STUDIO_PARAMS.day, ...(parsed.day ?? {}) },
      night: { ...DEFAULT_STUDIO_PARAMS.night, ...(parsed.night ?? {}) },
    };
  } catch {
    return structuredClone(DEFAULT_STUDIO_PARAMS);
  }
}

export function saveStudioParams(params: StudioParams): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(params));
  } catch {
    // ignore storage quota errors
  }
}

export function applyStudioCssVars(params: StudioParams): void {
  const root = document.documentElement.style;
  root.setProperty('--wordmark-size', `${params.wordmarkSize}px`);
  root.setProperty('--wordmark-tracking', `${params.wordmarkTracking}em`);
  root.setProperty('--thumb-size', `${params.selectorThumbSize}px`);
  root.setProperty('--selector-text-size', `${params.selectorTextSize}px`);
  root.setProperty('--selector-shadow', `${params.selectorShadow}`);
  root.setProperty('--detail-blur', `${params.detailBlur}px`);
  root.setProperty('--detail-spread', `${params.detailSpread}`);
  root.setProperty('--detail-softness', `${params.detailSoftness}`);
}

interface SliderSpec {
  label: string;
  min: number;
  max: number;
  step: number;
  get: (p: StudioParams, mood: Mood) => number;
  set: (p: StudioParams, mood: Mood, val: number) => void;
  format?: (val: number) => string;
}

interface SectionSpec {
  title: (mood: Mood) => string;
  sliders: SliderSpec[];
}

const SECTIONS: SectionSpec[] = [
  {
    title: (m) => `MESSING & ARMATUR (${m.toUpperCase()})`,
    sliders: [
      {
        label: 'Item Brightness',
        min: 0.75,
        max: 1.35,
        step: 0.01,
        get: (p, m) => p[m].itemBrightness,
        set: (p, m, v) => { p[m].itemBrightness = v; },
      },
      {
        label: 'Item Contrast',
        min: 0.8,
        max: 1.35,
        step: 0.01,
        get: (p, m) => p[m].itemContrast,
        set: (p, m, v) => { p[m].itemContrast = v; },
      },
    ],
  },
  {
    title: (m) => `${m.toUpperCase()} GRADE`,
    sliders: [
      {
        label: 'Exposure EV',
        min: -0.6,
        max: 0.6,
        step: 0.02,
        get: (p, m) => p[m].exposureEv,
        set: (p, m, v) => { p[m].exposureEv = v; },
      },
      {
        label: 'Contrast',
        min: 0.8,
        max: 1.3,
        step: 0.01,
        get: (p, m) => p[m].contrast,
        set: (p, m, v) => { p[m].contrast = v; },
      },
      {
        label: 'Warmth',
        min: -0.25,
        max: 0.25,
        step: 0.01,
        get: (p, m) => p[m].warmth,
        set: (p, m, v) => { p[m].warmth = v; },
      },
      {
        label: 'Saturation',
        min: 0.65,
        max: 1.35,
        step: 0.01,
        get: (p, m) => p[m].saturation,
        set: (p, m, v) => { p[m].saturation = v; },
      },
    ],
  },
  {
    title: () => 'SHADOWS & LIGHTING',
    sliders: [
      {
        label: 'Shadow Strength',
        min: 0,
        max: 1.6,
        step: 0.02,
        get: (p) => p.shadowStrength,
        set: (p, _m, v) => { p.shadowStrength = v; },
      },
      {
        label: 'Shadow Floor',
        min: 0.05,
        max: 0.7,
        step: 0.01,
        get: (p) => p.shadowFloor,
        set: (p, _m, v) => { p.shadowFloor = v; },
      },
      {
        label: 'Mood Transition',
        min: 180,
        max: 1400,
        step: 20,
        get: (p) => p.moodTransitionMs,
        set: (p, _m, v) => { p.moodTransitionMs = v; },
        format: (v) => `${Math.round(v)} ms`,
      },
    ],
  },
  {
    title: () => 'BRASS GLINT',
    sliders: [
      {
        label: 'Glint Strength',
        min: 0,
        max: 1.2,
        step: 0.02,
        get: (p) => p.glintStrength,
        set: (p, _m, v) => { p.glintStrength = v; },
      },
      {
        label: 'Specular Sharpness',
        min: 4,
        max: 48,
        step: 1,
        get: (p) => p.glintSharpness,
        set: (p, _m, v) => { p.glintSharpness = v; },
      },
      {
        label: 'Specular Gain',
        min: 0.4,
        max: 2.2,
        step: 0.05,
        get: (p) => p.glintGain,
        set: (p, _m, v) => { p.glintGain = v; },
      },
      {
        label: 'Sweep Band',
        min: 0.1,
        max: 0.8,
        step: 0.02,
        get: (p) => p.glintBand,
        set: (p, _m, v) => { p.glintBand = v; },
      },
    ],
  },
  {
    title: () => 'EDITORIAL UI',
    sliders: [
      {
        label: 'Wordmark Size',
        min: 13,
        max: 28,
        step: 1,
        get: (p) => p.wordmarkSize,
        set: (p, _m, v) => { p.wordmarkSize = v; },
        format: (v) => `${Math.round(v)}px`,
      },
      {
        label: 'Wordmark Tracking',
        min: 0.1,
        max: 0.5,
        step: 0.02,
        get: (p) => p.wordmarkTracking,
        set: (p, _m, v) => { p.wordmarkTracking = v; },
      },
      {
        label: 'Selector Thumb',
        min: 40,
        max: 80,
        step: 2,
        get: (p) => p.selectorThumbSize,
        set: (p, _m, v) => { p.selectorThumbSize = v; },
        format: (v) => `${Math.round(v)}px`,
      },
      {
        label: 'Detail Panel Blur',
        min: 4,
        max: 42,
        step: 1,
        get: (p) => p.detailBlur,
        set: (p, _m, v) => { p.detailBlur = v; },
        format: (v) => `${Math.round(v)}px`,
      },
    ],
  },
];

export function renderStudioControls(
  container: HTMLElement,
  params: StudioParams,
  mood: Mood,
  onChange: () => void
): void {
  container.innerHTML = '';
  for (const section of SECTIONS) {
    const group = document.createElement('div');
    group.className = 'studio-group';
    const heading = document.createElement('div');
    heading.className = 'studio-group__title';
    heading.textContent = section.title(mood);
    group.appendChild(heading);

    for (const s of section.sliders) {
      const row = document.createElement('label');
      row.className = 'studio-row';
      const top = document.createElement('div');
      top.className = 'studio-row__top';
      const name = document.createElement('span');
      name.textContent = s.label;
      const valEl = document.createElement('span');
      valEl.className = 'studio-row__val';
      const cur = s.get(params, mood);
      valEl.textContent = s.format ? s.format(cur) : cur.toFixed(2);
      top.append(name, valEl);

      const input = document.createElement('input');
      input.type = 'range';
      input.min = String(s.min);
      input.max = String(s.max);
      input.step = String(s.step);
      input.value = String(cur);
      input.addEventListener('input', () => {
        const next = parseFloat(input.value);
        s.set(params, mood, next);
        valEl.textContent = s.format ? s.format(next) : next.toFixed(2);
        saveStudioParams(params);
        applyStudioCssVars(params);
        onChange();
      });

      row.append(top, input);
      group.appendChild(row);
    }
    container.appendChild(group);
  }
}
