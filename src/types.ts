export type Mood = 'day' | 'night';
export type MountingId = 'underlimet' | 'planlimet' | 'nedfaeldet';

export interface MountingDef {
  id: MountingId;
  label: string;
  shortDesc: string;
}

export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
  pixelWidth: number;
  pixelHeight: number;
}

export interface ItemAssets {
  day: string;
  night: string;
  shadowDay: string;
  shadowNight: string;
  thumb: string;
  closeupDay: string;
  closeupNight: string;
}

export interface CatalogItem {
  id: string;
  modelId: string;
  mountingId?: MountingId;
  zone: string;
  zoneLabel: string;
  zIndex: number;
  title: string;
  shortName: string;
  subtitle: string;
  priceDkk: number;
  priceFormatted: string;
  material: string;
  dimensions: string;
  mounting: string;
  url: string;
  defaultActive: boolean;
  zoomFocus: [number, number];
  zoomScale: number;
  cardSide: 'left' | 'right';
  bboxNorm: [number, number, number, number];
  assets: ItemAssets;
}

export interface ZoneDef {
  id: string;
  label: string;
  required: boolean;
}

export interface KitchenStyleDef {
  id: string;
  label: string;
  subtitle: string;
  swatchStone: string;
  swatchWood: string;
  tone: 'dark' | 'light';
  bareDay: string;
  bareNight: string;
  itemOverrides: Record<string, { day: string; night: string }>;
}

export interface Manifest {
  brand: string;
  tagline: string;
  plateWidth: number;
  plateHeight: number;
  cropRect: CropRect;
  defaultStyle?: string;
  styles?: KitchenStyleDef[];
  plates: {
    day: string;
    night: string;
  };
  maps: {
    normals?: string;
    depth?: string;
    materials?: string;
    instances?: string;
  };
  mountings?: MountingDef[];
  zones: ZoneDef[];
  items: CatalogItem[];
}

export interface MoodGradeParams {
  itemBrightness: number;
  itemContrast: number;
  exposureEv: number;
  contrast: number;
  warmth: number;
  saturation: number;
}

export interface StudioParams {
  day: MoodGradeParams;
  night: MoodGradeParams;
  shadowStrength: number;
  shadowFloor: number;
  moodTransitionMs: number;
  glintStrength: number;
  glintSharpness: number;
  glintGain: number;
  glintBand: number;
  wordmarkSize: number;
  wordmarkTracking: number;
  selectorThumbSize: number;
  selectorTextSize: number;
  selectorShadow: number;
  detailBlur: number;
  detailSpread: number;
  detailSoftness: number;
}
