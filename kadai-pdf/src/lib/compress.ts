import type { Source } from './encodeCore'
import { encoderPool } from './encoderPool'
import { LOSSLESS_LEVEL, PROBE_PARAMS, SIZE_PRIORITY_LEVEL, paramsAt, type EncodeParams } from './ladder'
import type { EmbeddedImage } from './pdfWriter'
import { ProgressTracker, type ProgressState } from './progress'
import { estimateJpeg, estimateTotal, solveLevel, type SizeEntry } from './sizeModel'

/** 圧縮対象。写真・既存PDF内の画像・画像化したページを同じ手順で扱う。 */
export interface CompressItem {
  id: string
  pixels: number
  lossless: EmbeddedImage | null
  getSource: () => Source | Promise<Source>
  /** 容量の実測結果。カラー用と白黒用で別に持つ */
  curves: { color?: number[]; gray?: number[] }
}

export interface CompressSettings {
  /** true: 目標容量に合わせて自動調整 / false: 下の level か custom を使う */
  auto: boolean
  targetBytes: number | null
  priority: 'quality' | 'size'
  level: number
  custom: EncodeParams | null
  grayscale: boolean
}

export interface CompressOutcome {
  blob: Blob
  params: EncodeParams | null // null は無圧縮
  targetBytes: number | null
  met: boolean
  passes: number
  /** 元データのまま使った枚数 */
  untouched: number
}

/** 多すぎる画像を全部測ると待たせるので、予測のための実測はここまで */
export const MAX_PROBES = 24
/** 目標ぴったりを狙うと誤差で超えやすいので、わずかに下を狙う */
const AIM = 0.985
/** 目標のこの割合を使えていれば十分とみなし、やり直さない */
const GOOD_ENOUGH = 0.93
const MAX_PASSES = 5
/** 画質の差が見て分からない、圧縮の強さの幅 */
const MIX_RANGE = 0.08

const curveKey = (grayscale: boolean) => (grayscale ? 'gray' : 'color')
const encodeWork = (item: CompressItem) => 0.3 + item.pixels / 1e6
/** 容量の測定は1枚につき8段階ぶん圧縮するため、本番の圧縮より重い（実測で4〜5倍） */
const probeWork = (item: CompressItem) => encodeWork(item) * 4.5

export const toEntries = (items: CompressItem[], grayscale: boolean): SizeEntry[] =>
  items.map((item) => ({
    pixels: item.pixels,
    losslessBytes: grayscale ? null : (item.lossless?.data.size ?? null),
    curve: item.curves[curveKey(grayscale)] ?? null,
  }))

/** まだ測っていない画像のうち、全体から均等に選んだもの */
export function itemsToProbe(items: CompressItem[], grayscale: boolean): CompressItem[] {
  const step = Math.max(1, items.length / MAX_PROBES)
  const picked = new Set<CompressItem>()
  for (let i = 0; i < items.length; i += step) picked.add(items[Math.floor(i)])
  return [...picked].filter((item) => !item.curves[curveKey(grayscale)])
}

export async function probe(item: CompressItem, grayscale: boolean, signal?: AbortSignal, background = false) {
  const { outputs } = await encoderPool.run({
    getSource: item.getSource,
    pixels: item.pixels,
    request: { outputs: PROBE_PARAMS, grayscale, sizesOnly: true },
    signal,
    background,
  })
  item.curves[curveKey(grayscale)] = outputs.map((o) => o.size)
}

/** 自動調整で使う圧縮の強さ。目標を超える見込みのときは最大の1を返す。 */
export function autoLevel(entries: SizeEntry[], s: CompressSettings, overhead: number): number | null {
  const min = s.priority === 'size' ? SIZE_PRIORITY_LEVEL : 0
  return solveLevel(entries, s.targetBytes === null ? Infinity : s.targetBytes * AIM - overhead, min)
}

export async function encodeItem(
  item: CompressItem, params: EncodeParams | null, grayscale: boolean, signal?: AbortSignal,
): Promise<EmbeddedImage> {
  if (!params && item.lossless && !grayscale) return item.lossless
  let jpeg
  try {
    const { outputs } = await encoderPool.run({
      getSource: item.getSource,
      pixels: item.pixels,
      request: { outputs: [params ?? paramsAt(0)], grayscale, sizesOnly: false },
      signal,
    })
    jpeg = outputs[0]
  } catch (error) {
    // 1枚だけ圧縮できないときは、元データを使えば全体は完成できる
    if (signal?.aborted || !item.lossless || grayscale) throw error
    return item.lossless
  }
  // 再圧縮して逆に大きくなるなら、画質の良い元データを使う
  if (item.lossless && !grayscale && item.lossless.data.size <= jpeg.size) return item.lossless
  return {
    data: jpeg.blob!, width: jpeg.width, height: jpeg.height,
    filter: 'DCTDecode', components: 3, bits: 8, orientation: 1,
  }
}

export async function compress(options: {
  items: CompressItem[]
  settings: CompressSettings
  /** 画像以外の部分の見込み容量 */
  overhead: number
  assemble: (images: EmbeddedImage[]) => Blob | Promise<Blob>
  signal: AbortSignal
  onProgress: (p: ProgressState) => void
}): Promise<CompressOutcome> {
  const { items, settings: s, signal } = options
  const progress = new ProgressTracker(options.onProgress)
  const target = s.targetBytes
  const encodeTotal = items.reduce((n, item) => n + encodeWork(item), 0)
  const assembleWork = 0.3 + encodeTotal * 0.02

  const runPass = async (params: EncodeParams | null, pass: number) => {
    progress.begin('encode', items.length, pass)
    const images = await Promise.all(
      items.map(async (item) => {
        const image = await encodeItem(item, params, s.grayscale, signal)
        progress.advance(encodeWork(item))
        return image
      }),
    )
    progress.begin('assemble', items.length, pass)
    const blob = await options.assemble(images)
    signal.throwIfAborted()
    progress.advance(assembleWork, items.length)
    return { images, blob }
  }
  const outcome = (r: { images: EmbeddedImage[]; blob: Blob }, params: EncodeParams | null, passes: number) => ({
    blob: r.blob,
    params,
    targetBytes: target,
    met: target === null || r.blob.size <= target,
    passes,
    untouched: r.images.filter((image, i) => image === items[i].lossless).length,
  })

  if (!s.auto || !items.length) {
    const params = s.custom ?? (s.level <= LOSSLESS_LEVEL ? null : paramsAt(s.level))
    progress.plan(encodeTotal + assembleWork)
    return outcome(await runPass(params, 1), params, 1)
  }

  // 元データのまま収まるなら、測定も再圧縮もしない
  const asIs = estimateTotal(toEntries(items, s.grayscale), 0)
  const allLossless = !s.grayscale && items.every((item) => item.lossless)
  const skipProbe =
    s.priority === 'quality' && allLossless && asIs !== null && (target === null || asIs + options.overhead * 1.05 <= target)
  const targets = skipProbe ? [] : itemsToProbe(items, s.grayscale)
  progress.plan(targets.reduce((n, item) => n + probeWork(item), 0) + encodeTotal + assembleWork)
  if (targets.length) {
    progress.begin('analyze', targets.length)
    await Promise.all(
      targets.map(async (item) => {
        try {
          await probe(item, s.grayscale, signal)
        } catch (error) {
          if (signal.aborted || !item.lossless || s.grayscale) throw error
        }
        progress.advance(probeWork(item))
      }),
    )
  }

  const entries = toEntries(items, s.grayscale)
  const minLevel = s.priority === 'size' ? SIZE_PRIORITY_LEVEL : 0
  let limit = target === null ? Infinity : target * AIM
  let best: { level: number; result: CompressOutcome; images: EmbeddedImage[] } | null = null
  let tooWeak = 0 // 目標を超えた中で、いちばん強い圧縮
  let tooWeakImages: EmbeddedImage[] | null = null
  let last: CompressOutcome | null = null

  for (let pass = 1; pass <= MAX_PASSES; pass++) {
    let level = skipProbe ? 0 : (solveLevel(entries, limit - options.overhead, minLevel) ?? 1)
    // 残り1回で一度も収まっていなければ、最大圧縮で確かめる
    if (pass === MAX_PASSES && !best) level = 1
    if (best) {
      if (best.level - Math.max(tooWeak, minLevel) < 0.01) break // これ以上は良くならない
      // 予測が既に試した範囲の外を指すときは、超えた点と収まった点の中間を試す
      if (level <= tooWeak || level >= best.level) level = (tooWeak + best.level) / 2
    }
    if (pass > 1) progress.plan(encodeTotal + assembleWork)

    const params = level <= LOSSLESS_LEVEL ? null : paramsAt(level)
    const r = await runPass(params, pass)
    last = outcome(r, params, pass)

    if (last.met) {
      if (!best || level < best.level) best = { level, result: last, images: r.images }
      if (target === null || level <= minLevel + 0.001 || last.blob.size >= target * GOOD_ENOUGH) break
    } else {
      if (level >= tooWeak) {
        tooWeak = level
        tooWeakImages = r.images
      }
      if (level >= 1) break // 最大まで圧縮しても届かない
      if (!best) limit *= 0.99
    }

    // 縮小が始まる境目などでは容量が段差状に変わり、間の値を狙えない。
    // 強さがほぼ同じ2回の結果を画像ごとに選び、追加の圧縮なしで目標近くまで画質を使う
    if (best && tooWeakImages && target !== null && best.level - tooWeak < MIX_RANGE) {
      const mixed: EmbeddedImage[] = [...best.images]
      let size = best.result.blob.size
      tooWeakImages.forEach((image, i) => {
        const grow = image.data.size - mixed[i].data.size
        if (grow <= 0 || size + grow > target * 0.997) return
        size += grow
        mixed[i] = image
      })
      const blob: Blob = await options.assemble(mixed)
      signal.throwIfAborted()
      if (blob.size <= target && blob.size > best.result.blob.size) {
        best = { level: best.level, images: mixed, result: outcome({ images: mixed, blob }, best.result.params, pass) }
        if (blob.size >= target * GOOD_ENOUGH) break
      }
    }

    // 予測と実測のずれを画像ごとに補正して、もう一度解き直す
    if (params) {
      const predicted = estimateJpeg(entries.map((e) => ({ ...e, correction: 1 })), level)!
      r.images.forEach((image, i) => {
        if (image !== items[i].lossless) entries[i].correction = image.data.size / predicted[i]
      })
    }
  }
  return { ...(best?.result ?? last!), passes: last!.passes }
}
