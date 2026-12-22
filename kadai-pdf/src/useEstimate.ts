import { useEffect, useReducer, useRef, useState } from 'react'
import {
  autoLevel, encodeItem, itemsToProbe, probe, toEntries, type CompressItem, type CompressSettings,
} from './lib/compress'
import { estimateJpeg, estimateTotal } from './lib/sizeModel'

export interface Estimate {
  /** 推定バイト数。まだ測れていなければ null */
  bytes: number | null
  /** 推定に使った圧縮の強さ */
  level: number | null
  measured: number
  probing: boolean
}

const CUSTOM_SAMPLES = 6

/** 画像を裏で実際に圧縮して容量を測り、設定に応じた完成サイズを予測する。 */
export function useEstimate(
  items: CompressItem[], settings: CompressSettings, overhead: number, enabled: boolean,
): Estimate {
  const [, refresh] = useReducer((n: number) => n + 1, 0)
  const controller = useRef<AbortController | null>(null)
  const inFlight = useRef(new Set<string>())
  const { grayscale, custom, auto } = settings
  const params = auto ? null : custom

  const entries = toEntries(items, grayscale)
  const level = !items.length ? null : auto ? autoLevel(entries, settings, overhead) : settings.level
  const base = level === null || !items.length ? null : estimateTotal(entries, level)
  const needsProbe = enabled && items.length > 0 && (base === null || entries.some((e) => e.curve) || !!params)

  useEffect(() => {
    if (!enabled) return
    const c = (controller.current = new AbortController())
    return () => {
      c.abort()
      inFlight.current.clear()
    }
  }, [enabled])

  const pending = needsProbe ? itemsToProbe(items, grayscale) : []
  const pendingKey = pending.map((i) => i.id).join()
  useEffect(() => {
    const signal = controller.current?.signal
    if (!signal || signal.aborted) return
    for (const item of pending) {
      const key = `${item.id}/${grayscale}`
      if (inFlight.current.has(key)) continue
      inFlight.current.add(key)
      // 失敗した画像は平均値で代用されるので、ここでは何もしない
      probe(item, grayscale, signal, true).then(refresh, () => {})
    }
    // pendingKey が pending の中身を表す
  }, [pendingKey, grayscale, enabled])

  // 解像度・品質を個別指定したときは、その設定で実際に数枚圧縮して比率を求める
  const customKey = params && enabled ? `${params.maxLong}/${params.quality}/${grayscale}/${items.map((i) => i.id)}` : ''
  const [customSizes, setCustomSizes] = useState<{ key: string; sizes: Map<string, number> } | null>(null)
  useEffect(() => {
    if (!customKey || !params) return
    const c = new AbortController()
    const timer = setTimeout(async () => {
      const step = Math.max(1, items.length / CUSTOM_SAMPLES)
      const samples = items.filter((_, i) => Math.floor(i / step) !== Math.floor((i - 1) / step))
      try {
        const sizes = await Promise.all(samples.map((i) => encodeItem(i, params, grayscale, c.signal)))
        setCustomSizes({ key: customKey, sizes: new Map(samples.map((s, i) => [s.id, sizes[i].data.size])) })
      } catch {
        // 設定が変わって中断した場合。次の測定結果を待つ
      }
    }, 350)
    return () => {
      clearTimeout(timer)
      c.abort()
    }
  }, [customKey])

  const measured = entries.filter((e) => e.curve).length
  if (params) {
    const sizes = customSizes?.key === customKey ? customSizes.sizes : null
    const reference = estimateJpeg(entries, 0.5)
    let bytes: number | null = null
    if (sizes) {
      const known = [...sizes.values()].reduce((n, v) => n + v, 0)
      if (sizes.size === items.length) bytes = known + overhead
      else if (reference) {
        const knownRef = items.reduce((n, item, i) => n + (sizes.has(item.id) ? reference[i] : 0), 0)
        const allRef = reference.reduce((n, v) => n + v, 0)
        bytes = (known * allRef) / knownRef + overhead
      }
    }
    return { bytes, level: null, measured: sizes?.size ?? 0, probing: enabled && bytes === null }
  }
  return { bytes: base === null ? null : base + overhead, level, measured, probing: pending.length > 0 }
}
