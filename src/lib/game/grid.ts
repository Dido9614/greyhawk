import type { Calibration } from './state'

/**
 * Finds the strongest repeating line spacing in a 1-D edge profile.
 * Returns the period (pixels) and the offset of the first line.
 */
export function bestPeriod(profile: Float32Array, lo: number, hi: number, step = 0.1): { period: number; offset: number; power: number } {
  const n = profile.length
  let mean = 0
  for (let i = 0; i < n; i++) mean += profile[i]
  mean /= n
  let best = { period: 0, offset: 0, power: -1 }
  for (let g = lo; g <= hi; g += step) {
    const w = (2 * Math.PI) / g
    let re = 0,
      im = 0
    for (let i = 0; i < n; i++) {
      const v = profile[i] - mean
      re += v * Math.cos(w * i)
      im -= v * Math.sin(w * i)
    }
    const p = re * re + im * im
    if (p > best.power) {
      const phase = Math.atan2(-im, re) // position of the peak within one period
      best = { period: g, offset: (((phase / (2 * Math.PI)) * g) % g + g) % g, power: p }
    }
  }
  return best
}

/** Column and row profiles of absolute gray-level differences (where grid lines are). */
export function edgeProfiles(gray: Float32Array, w: number, h: number) {
  const px = new Float32Array(w)
  const py = new Float32Array(h)
  for (let y = 0; y < h; y++) {
    const row = y * w
    for (let x = 1; x < w; x++) px[x] += Math.abs(gray[row + x] - gray[row + x - 1])
  }
  for (let y = 1; y < h; y++) {
    const row = y * w,
      prev = (y - 1) * w
    let s = 0
    for (let x = 0; x < w; x++) s += Math.abs(gray[row + x] - gray[prev + x])
    py[y] = s
  }
  return { px, py }
}

/**
 * Estimates the grid of a battle map. `gray` is the image (possibly scaled down by `scale`).
 * Square sizes between 20 and 300 px of the original image are considered.
 */
export function estimateGrid(gray: Float32Array, w: number, h: number, scale = 1): Calibration & { confidence: number } {
  const { px, py } = edgeProfiles(gray, w, h)
  const lo = Math.max(6, 20 * scale)
  const hi = Math.min(w / 3, 300 * scale)
  const coarse = bestPeriod(px, lo, hi, 0.5)
  const fx = bestPeriod(px, Math.max(lo, coarse.period - 1), coarse.period + 1, 0.02)
  const fy = bestPeriod(py, Math.max(lo, fx.period - 1.5), fx.period + 1.5, 0.02)
  const period = (fx.period + fy.period) / 2
  // Confidence: how much the peak stands out from the average power.
  let avg = 0,
    k = 0
  for (let g = lo; g <= hi; g += 3) {
    avg += bestPeriod(px, g, g, 1).power
    k++
  }
  const confidence = avg > 0 ? coarse.power / (avg / k) : 0
  return {
    grid: Math.round((period / scale) * 100) / 100,
    ox: Math.round((fx.offset / scale) * 10) / 10,
    oy: Math.round((fy.offset / scale) * 10) / 10,
    confidence: Math.round(confidence * 10) / 10,
  }
}

/** Browser helper: grayscale pixels of an image, scaled so its long side is at most `maxSide`. */
export function grayFromImage(img: HTMLImageElement, maxSide = 2400) {
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight))
  const w = Math.max(1, Math.round(img.naturalWidth * scale))
  const h = Math.max(1, Math.round(img.naturalHeight * scale))
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(img, 0, 0, w, h)
  const d = ctx.getImageData(0, 0, w, h).data
  const gray = new Float32Array(w * h)
  for (let i = 0, j = 0; i < gray.length; i++, j += 4) gray[i] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2]
  return { gray, w, h, scale }
}
