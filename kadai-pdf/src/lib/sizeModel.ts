import { LOSSLESS_LEVEL, PROBE_LEVELS } from './ladder'

/** 1画像ぶんの容量モデル。curve は PROBE_LEVELS の各段で実際に圧縮したサイズ。 */
export interface SizeEntry {
  pixels: number
  losslessBytes: number | null
  curve: number[] | null
  /** 本番の圧縮結果から求めた補正係数 */
  correction?: number
}

function interpolate(curve: number[], level: number): number {
  const t = Math.min(1, Math.max(PROBE_LEVELS[0], level))
  const i = Math.max(1, PROBE_LEVELS.findIndex((at) => at >= t))
  const f = (t - PROBE_LEVELS[i - 1]) / (PROBE_LEVELS[i] - PROBE_LEVELS[i - 1])
  return curve[i - 1] * (curve[i] / curve[i - 1]) ** f
}

/** 未測定の画像に使う、1画素あたりの平均的な容量 */
function averageCurve(entries: SizeEntry[]): number[] | null {
  const measured = entries.filter((e) => e.curve)
  if (!measured.length) return null
  const pixels = measured.reduce((n, e) => n + e.pixels, 0)
  return PROBE_LEVELS.map((_, i) => measured.reduce((n, e) => n + e.curve![i], 0) / pixels)
}

/** 再圧縮した場合の推定バイト数（元データ流用は考慮しない） */
export function estimateJpeg(entries: SizeEntry[], level: number): number[] | null {
  const average = averageCurve(entries)
  if (!average) return null
  return entries.map(
    (e) =>
      (e.curve ? interpolate(e.curve, level) : interpolate(average, level) * e.pixels) * (e.correction ?? 1),
  )
}

/** 画像データ合計の推定。実測が1枚もなければ null */
export function estimateTotal(entries: SizeEntry[], level: number): number | null {
  if (level <= LOSSLESS_LEVEL && entries.every((e) => e.losslessBytes !== null)) {
    return entries.reduce((n, e) => n + e.losslessBytes!, 0)
  }
  const jpeg = estimateJpeg(entries, level)
  if (!jpeg) return null
  return entries.reduce((n, e, i) => {
    if (e.losslessBytes === null) return n + jpeg[i]
    return n + (level <= LOSSLESS_LEVEL ? e.losslessBytes : Math.min(e.losslessBytes, jpeg[i]))
  }, 0)
}

/** 上限に収まる、いちばん弱い圧縮を探す。minLevel より弱くはしない。 */
export function solveLevel(entries: SizeEntry[], limit: number, minLevel = 0): number | null {
  const at = (level: number) => estimateTotal(entries, level)
  const first = at(minLevel)
  if (first === null) return null
  if (first <= limit) return minLevel
  let lo = Math.max(minLevel, PROBE_LEVELS[0])
  let hi = 1
  if (at(lo)! <= limit) return lo
  if (at(hi)! > limit) return 1
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2
    if (at(mid)! <= limit) hi = mid
    else lo = mid
  }
  return hi
}
