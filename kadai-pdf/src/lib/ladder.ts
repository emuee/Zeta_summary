/** 圧縮の強さ(0〜1)と、実際の解像度・JPEG品質の対応表。 */

export interface EncodeParams {
  /** 長辺の上限(px) */
  maxLong: number
  /** JPEG品質 0〜1 */
  quality: number
}

// 文字は「解像度不足」で先に読めなくなるため、まず品質を下げ、解像度はゆっくり落とす。
// 最後の段(長辺1000px)はA4で約85dpi。これより下は判読が難しいので下限とする。
const STEPS: [level: number, maxLong: number, quality: number][] = [
  [0, 4096, 0.95],
  [0.25, 4096, 0.84], // スマホ写真(長辺約4000px)は、ここまで縮小せず品質だけで調整する
  [0.5, 2600, 0.76],
  [0.75, 1700, 0.62],
  [1, 1000, 0.4],
]

/** この値以下は「無圧縮」扱い（元データをそのまま使う） */
export const LOSSLESS_LEVEL = 0.005
/** 容量優先のとき、余裕があってもここまでは圧縮する（A4で約220dpi・品質76） */
export const SIZE_PRIORITY_LEVEL = 0.5
/** 容量を実測する段。間は対数補間する */
export const PROBE_LEVELS = [0.01, 0.12, 0.25, 0.36, 0.5, 0.65, 0.82, 1]
export const PROBE_PARAMS = PROBE_LEVELS.map(paramsAt)

export function paramsAt(level: number): EncodeParams {
  const t = Math.min(1, Math.max(0, level))
  const i = Math.max(1, STEPS.findIndex(([at]) => at >= t))
  const [t0, long0, q0] = STEPS[i - 1]
  const [t1, long1, q1] = STEPS[i]
  const f = (t - t0) / (t1 - t0)
  return {
    maxLong: Math.round(long0 * (long1 / long0) ** f),
    quality: Math.round((q0 + (q1 - q0) * f) * 1000) / 1000,
  }
}

/** A4の長辺(297mm)いっぱいに置いたときの印刷解像度の目安 */
export const approxDpi = (maxLong: number) => Math.round(maxLong / (297 / 25.4))

/** 細かい文字が読みづらくなり始める目安 */
export const mayBeUnreadable = (p: EncodeParams) => p.maxLong < 1400 || p.quality < 0.5
