import type { Theme } from './types';

export const HUES: { name: string; dark: string; light: string }[] = [
  { name: 'Lime', dark: '#c6f36b', light: '#4f7d00' },
  { name: 'Iris', dark: '#9d8cff', light: '#5a45e0' },
  { name: 'Aqua', dark: '#4fe0c8', light: '#00876f' },
  { name: 'Amber', dark: '#ffb547', light: '#b86200' },
  { name: 'Coral', dark: '#ff7088', light: '#cf2a4a' },
  { name: 'Sky', dark: '#62bfff', light: '#0f6fc2' },
  { name: 'Orchid', dark: '#e889ff', light: '#9b34bd' },
  { name: 'Bone', dark: '#e4e6ee', light: '#2c303b' },
];

export const hue = (i: number, t: Theme) => {
  const h = HUES[((i % HUES.length) + HUES.length) % HUES.length];
  return t === 'dark' ? h.dark : h.light;
};

const rgbCache = new Map<string, [number, number, number]>();
function rgb(hex: string): [number, number, number] {
  let c = rgbCache.get(hex);
  if (!c) {
    const n = parseInt(hex.slice(1), 16);
    c = [n >> 16, (n >> 8) & 255, n & 255];
    rgbCache.set(hex, c);
  }
  return c;
}

export function rgba(hex: string, a: number) {
  const [r, g, b] = rgb(hex);
  return `rgba(${r},${g},${b},${a})`;
}

export function mix(a: string, b: string, t: number) {
  const x = rgb(a);
  const y = rgb(b);
  const c = x.map((v, i) => Math.round(v + (y[i] - v) * t));
  return '#' + c.map((v) => v.toString(16).padStart(2, '0')).join('');
}

export interface Palette {
  bg: string;
  bg2: string;
  dot: string;
  text: string;
  dim: string;
  node: string;
  accent: string;
  ink: string;
  shadow: string;
  laser: string;
}

export const THEME: Record<Theme, Palette> = {
  dark: {
    bg: '#07080d',
    bg2: '#0e1120',
    dot: 'rgba(170,180,220,0.16)',
    text: '#eef0f7',
    dim: 'rgba(238,240,247,0.36)',
    node: '#10121b',
    accent: '#c6f36b',
    ink: '#0a0b10',
    shadow: 'rgba(0,0,0,0.55)',
    laser: '#ff4d6d',
  },
  light: {
    bg: '#f3f0e8',
    bg2: '#fbf9f4',
    dot: 'rgba(60,50,30,0.2)',
    text: '#1b1c22',
    dim: 'rgba(27,28,34,0.36)',
    node: '#fffdf8',
    accent: '#5a45e0',
    ink: '#fffdf8',
    shadow: 'rgba(70,50,20,0.2)',
    laser: '#e8173f',
  },
};
