/**
 * bgRemoval.ts - Studio-grade background removal and chroma keying engine for Alteo.
 * Decoupled, pure-logic utilities for multi-point perimeter sampling, smoothstep edge feathering,
 * and despill color suppression.
 */

export type BgRemovalMode = 'auto' | 'all' | 'single' | 'picked' | 'green' | 'blue' | 'white' | 'black';

export interface RgbColor {
  r: number;
  g: number;
  b: number;
}

/**
 * Standard Hermite smoothstep interpolation for anti-aliased edge transitions
 */
export function smoothstep(minVal: number, maxVal: number, val: number): number {
  if (val <= minVal) return 0;
  if (val >= maxVal) return 1;
  const t = (val - minVal) / (maxVal - minVal);
  return t * t * (3 - 2 * t);
}

/**
 * Samples perimeter points along all four borders (top, bottom, left, right)
 * to accurately estimate ambient background lighting and distinct background color clusters.
 */
export function extractPerimeterSamples(
  data: Uint8ClampedArray | number[],
  width: number,
  height: number
): {
  avgR: number;
  avgG: number;
  avgB: number;
  clusters: RgbColor[];
} {
  const samplePoints: number[] = [];
  const stepX = Math.max(1, Math.floor(width / 16));
  const stepY = Math.max(1, Math.floor(height / 10));

  // Top edge (y = 2)
  for (let x = 0; x < width; x += stepX) {
    samplePoints.push((Math.min(2, height - 1) * width + x) * 4);
  }
  // Bottom edge (y = height - 3)
  for (let x = 0; x < width; x += stepX) {
    samplePoints.push((Math.max(0, height - 3) * width + x) * 4);
  }
  // Left edge (x = 2)
  for (let y = 0; y < height; y += stepY) {
    samplePoints.push((y * width + Math.min(2, width - 1)) * 4);
  }
  // Right edge (x = width - 3)
  for (let y = 0; y < height; y += stepY) {
    samplePoints.push((y * width + Math.max(0, width - 3)) * 4);
  }

  let sumR = 0;
  let sumG = 0;
  let sumB = 0;
  let valid = 0;
  const clusters: RgbColor[] = [];

  for (const idx of samplePoints) {
    if (idx >= 0 && idx < data.length - 3) {
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      sumR += r;
      sumG += g;
      sumB += b;
      valid++;

      const exists = clusters.some(
        (c) => Math.hypot(c.r - r, c.g - g, c.b - b) < 28
      );
      if (!exists && clusters.length < 8) {
        clusters.push({ r, g, b });
      }
    }
  }

  return {
    avgR: valid > 0 ? sumR / valid : 128,
    avgG: valid > 0 ? sumG / valid : 128,
    avgB: valid > 0 ? sumB / valid : 128,
    clusters,
  };
}

/**
 * Applies color despill suppression to remove green/blue fringe reflected on foreground subjects.
 */
export function applyChromaKeyDespill(
  r: number,
  g: number,
  b: number,
  mode: 'green' | 'blue' | 'picked' | 'all' | 'auto',
  despillPct: number
): { r: number; g: number; b: number } {
  const norm = Math.max(0, Math.min(1, despillPct / 100));
  if (norm <= 0) return { r, g, b };

  if (mode === 'green') {
    const maxRB = Math.max(r, b);
    if (g > maxRB) {
      const excess = (g - maxRB) * norm;
      return { r, g: Math.max(0, Math.min(255, Math.round(g - excess))), b };
    }
  } else if (mode === 'blue') {
    const maxRG = Math.max(r, g);
    if (b > maxRG) {
      const excess = (b - maxRG) * norm;
      return { r, g, b: Math.max(0, Math.min(255, Math.round(b - excess))) };
    }
  } else {
    // Neutral despill towards luminance for picked or ambient fringing
    const lum = Math.round(0.299 * r + 0.587 * g + 0.114 * b);
    return {
      r: Math.round(r * (1 - norm * 0.5) + lum * (norm * 0.5)),
      g: Math.round(g * (1 - norm * 0.5) + lum * (norm * 0.5)),
      b: Math.round(b * (1 - norm * 0.5) + lum * (norm * 0.5)),
    };
  }

  return { r, g, b };
}

/**
 * Computes smooth matte alpha (0 = transparent, 255 = fully opaque) for a pixel.
 */
export function computeMatteAlpha(
  r: number,
  g: number,
  b: number,
  mode: BgRemovalMode,
  keyColor: RgbColor,
  clusters: RgbColor[],
  tol: number,
  feather: number
): number {
  const tolFactor = tol * 3.4;
  const featherRange = Math.max(1, feather * 8);
  const innerTol = Math.max(0, tolFactor - featherRange);
  const outerTol = tolFactor + featherRange;

  if (mode === 'green') {
    const diff = g - Math.max(r, b);
    if (diff <= 0) return 255;
    const alphaRatio = 1 - smoothstep(innerTol * 0.25, outerTol * 0.75, diff * 2);
    return Math.round(Math.max(0, Math.min(255, 255 * alphaRatio)));
  }

  if (mode === 'blue') {
    const diff = b - Math.max(r, g);
    if (diff <= 0) return 255;
    const alphaRatio = 1 - smoothstep(innerTol * 0.25, outerTol * 0.75, diff * 2);
    return Math.round(Math.max(0, Math.min(255, 255 * alphaRatio)));
  }

  if (mode === 'white') {
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC === 0 ? 0 : (maxC - minC) / maxC;
    if (lum > 180 && sat < 0.2) {
      const dist = 255 - lum;
      const alphaFactor = smoothstep(innerTol * 0.4, outerTol * 0.8, dist * 3);
      return Math.round(Math.max(0, Math.min(255, 255 * alphaFactor)));
    }
    return 255;
  }

  if (mode === 'black') {
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    if (lum < 70) {
      const alphaFactor = smoothstep(innerTol * 0.4, outerTol * 0.8, lum * 3);
      return Math.round(Math.max(0, Math.min(255, 255 * alphaFactor)));
    }
    return 255;
  }

  if (mode === 'all' || mode === 'auto') {
    let minDist = Math.hypot(r - keyColor.r, g - keyColor.g, b - keyColor.b);
    for (const c of clusters) {
      const cd = Math.hypot(r - c.r, g - c.g, b - c.b);
      if (cd < minDist) minDist = cd;
    }
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const sat = maxC === 0 ? 0 : (maxC - minC) / maxC;

    if (minDist <= outerTol || (sat < 0.18 && (maxC > 215 || maxC < 40))) {
      const alphaFactor = smoothstep(innerTol, outerTol, minDist);
      return Math.round(Math.max(0, Math.min(255, 255 * alphaFactor)));
    }
    return 255;
  }

  // Single or Picked color
  const dist = Math.hypot(r - keyColor.r, g - keyColor.g, b - keyColor.b);
  if (dist <= outerTol) {
    const alphaFactor = smoothstep(innerTol, outerTol, dist);
    return Math.round(Math.max(0, Math.min(255, 255 * alphaFactor)));
  }

  return 255;
}
