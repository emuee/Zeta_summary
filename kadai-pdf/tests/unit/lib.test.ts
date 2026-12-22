import { describe, expect, it } from 'vitest'
import { formatBytes, formatDuration, parseTargetMB, toPdfFileName } from '../../src/lib/format'
import { detectFormat, parseExif } from '../../src/lib/imageInfo'
import { PROBE_LEVELS, paramsAt } from '../../src/lib/ladder'
import { placeImage, type EmbeddedImage } from '../../src/lib/pdfWriter'
import { ProgressTracker, type ProgressState } from '../../src/lib/progress'
import { estimateTotal, solveLevel, type SizeEntry } from '../../src/lib/sizeModel'
import { sortItems } from '../../src/lib/sort'
import { unpredict } from '../../src/lib/unpredict'
import { buildTiff } from '../exif'

describe('ファイル名', () => {
  it.each([
    ['課題', '課題.pdf'], ['課題.pdf', '課題.pdf'], ['a.PDF.pdf', 'a.pdf'], ['', '課題.pdf'], ['  ', '課題.pdf'],
    ['第1回/レポート:最終?', '第1回_レポート_最終_.pdf'], ['..', '課題.pdf'], ['CON', '_CON.pdf'],
    ['a\u202efdp\n', 'afdp.pdf'], ['レポート.', 'レポート.pdf'], ['v1.2', 'v1.2.pdf'],
  ])('%j → %s', (input, expected) => expect(toPdfFileName(input)).toBe(expected))
  it('長すぎる名前は絵文字を壊さずに切る', () => {
    expect(toPdfFileName('😀'.repeat(200))).toBe('😀'.repeat(80) + '.pdf')
  })
})

describe('数値の入力と表示', () => {
  it('目標容量', () => {
    expect(parseTargetMB('１５')).toBe(15)
    expect(parseTargetMB('4.5MB')).toBe(4.5)
    for (const bad of ['', '0', '-3', 'abc']) expect(parseTargetMB(bad)).toBeNull()
  })
  it('容量と時間', () => {
    expect([formatBytes(24_600_000), formatBytes(8_234_000), formatBytes(345_600), formatBytes(20)]).toEqual(['24.6MB', '8.23MB', '346KB', '1KB'])
    expect([formatDuration(15.2), formatDuration(75), formatDuration(120)]).toEqual(['約15秒', '約1分15秒', '約2分'])
  })
})

describe('並べ替え', () => {
  const make = (name: string, takenAt: string | null = null) => ({ name, takenAt })
  const names = (list: { name: string }[]) => list.map((i) => i.name)
  it('数字を考慮した自然順', () => {
    const list = ['10.jpg', '2.jpg', 'IMG_12.png', '1.jpg', '３.jpg', 'IMG_9.png'].map((n) => make(n))
    expect(names(sortItems(list, 'name-asc'))).toEqual(['1.jpg', '2.jpg', '３.jpg', '10.jpg', 'IMG_9.png', 'IMG_12.png'])
    expect(names(sortItems(list, 'name-desc'))[0]).toBe('IMG_12.png')
  })
  it('撮影日時が不明な画像は、どちらの順でも最後', () => {
    const list = [make('x'), make('b', '2026-05-02T00:00:00.000'), make('a', '2025-01-01T00:00:00.000')]
    expect(names(sortItems(list, 'date-asc'))).toEqual(['a', 'b', 'x'])
    expect(names(sortItems(list, 'date-desc'))).toEqual(['b', 'a', 'x'])
  })
})

describe('画像の情報', () => {
  it('EXIFの撮影日時と向き', () => {
    expect(parseExif(buildTiff({ orientation: 6, date: '2026:04:01 09:08:07' }))).toEqual({ orientation: 6, takenAt: '2026-04-01T09:08:07.000' })
  })
  it('撮影日時が空欄なら取込日時を使い、どちらもなければ不明', () => {
    expect(parseExif(buildTiff({ date: '0000:00:00 00:00:00', digitized: '2026:04:02 00:00:00' })).takenAt).toBe('2026-04-02T00:00:00.000')
    expect(parseExif(buildTiff({})).takenAt).toBeNull()
  })
  it('途中で切れたEXIFでも落ちない', () => {
    const full = buildTiff({ orientation: 3, date: '2026:04:01 09:08:07' })
    for (let n = 0; n < full.length; n++) expect(() => parseExif(full.slice(0, n))).not.toThrow()
  })
  it('HEICを見分ける', () => {
    expect(detectFormat(new Uint8Array(Buffer.from('\0\0\0\x18ftypheic')))).toBe('heic')
  })
})

describe('ページへの配置', () => {
  const image = (width: number, height: number, orientation = 1): EmbeddedImage => ({
    data: new Blob(), width, height, orientation, filter: 'DCTDecode', components: 3, bits: 8,
  })
  const layout = { size: 'A4', orientation: 'auto', marginMm: 0 } as const
  it('横長の画像は横向きのA4になり、回転すると縦になる', () => {
    const a = placeImage({ image: image(4000, 3000), turns: 0, layout })
    const b = placeImage({ image: image(4000, 3000), turns: 1, layout })
    expect(a.pageW).toBeGreaterThan(a.pageH)
    expect(b.pageW).toBeLessThan(b.pageH)
  })
  it('どの向きでも用紙と余白の中に収まる', () => {
    for (let o = 1; o <= 8; o++) for (let turns = 0; turns < 4; turns++) {
      const p = placeImage({ image: image(4000, 1000, o), turns, layout: { size: 'B5', orientation: 'portrait', marginMm: 10 } })
      const [a, b, c, d, e, f] = p.matrix
      const min = (10 * 72) / 25.4 - 0.01
      for (const [u, v] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const x = a * u + c * v + e
        const y = b * u + d * v + f
        expect(x).toBeGreaterThan(min); expect(x).toBeLessThan(p.pageW - min)
        expect(y).toBeGreaterThan(min); expect(y).toBeLessThan(p.pageH - min)
      }
    }
  })
})

describe('容量の予測', () => {
  const entry = (scale: number, losslessBytes: number | null = null): SizeEntry => ({
    pixels: scale * 1e6, losslessBytes, curve: PROBE_LEVELS.map((t) => scale * 1e6 * Math.exp(-3 * t)),
  })
  it('段が進むほど解像度も品質も下がる', () => {
    for (let t = 0; t < 1; t += 0.05) {
      expect(paramsAt(t + 0.05).maxLong).toBeLessThanOrEqual(paramsAt(t).maxLong)
      expect(paramsAt(t + 0.05).quality).toBeLessThan(paramsAt(t).quality)
    }
  })
  it('目標に収まるうち、いちばん弱い圧縮を選ぶ', () => {
    const entries = [entry(4), entry(8), { ...entry(2), curve: null }]
    const limit = 5e6
    const level = solveLevel(entries, limit)!
    expect(estimateTotal(entries, level)!).toBeLessThanOrEqual(limit)
    expect(estimateTotal(entries, level - 0.01)!).toBeGreaterThan(limit)
  })
  it('元のままで収まれば無圧縮、最大でも無理なら1', () => {
    expect(solveLevel([entry(4, 3e6)], 3e6)).toBe(0)
    expect(solveLevel([entry(4, 9e6)], 1000)).toBe(1)
  })
  it('1枚も測れていなければ予測しない', () => {
    expect(estimateTotal([{ ...entry(1), curve: null }], 0.5)).toBeNull()
  })
})

describe('進捗と残り時間', () => {
  it('実際の速度から計算し、材料が足りないうちは出さない', () => {
    let now = 0
    const log: ProgressState[] = []
    const p = new ProgressTracker((s) => log.push(s), () => now)
    p.plan(10)
    p.begin('encode', 10)
    for (let i = 0; i < 5; i++) {
      now += 1000
      p.advance(1)
    }
    expect(log[0].eta).toBeNull()
    expect(log[1].eta).toBeNull()
    expect(log.at(-1)).toMatchObject({ done: 5, total: 10, ratio: 0.5, eta: 5 })
    p.plan(10) // 再調整で作業が増えたら、進捗も残り時間も正直に変わる
    now += 1000
    p.advance(1)
    expect(log.at(-1)).toMatchObject({ ratio: 0.3, eta: 14 })
  })
})

describe('PDF画像の予測符号', () => {
  it('PNGの全フィルターとTIFF方式を戻す', () => {
    const data = [0, 1, 2, 3, 1, 1, 1, 1, 2, 1, 1, 1, 3, 1, 1, 1, 4, 1, 1, 1]
    expect([...unpredict(Uint8Array.from(data), 15, 1, 8, 3)!]).toEqual([1, 2, 3, 1, 2, 3, 2, 3, 4, 2, 3, 4, 3, 4, 5])
    expect([...unpredict(Uint8Array.from([1, 1, 1, 5, 1, 1]), 2, 1, 8, 3)!]).toEqual([1, 2, 3, 5, 6, 7])
  })
})
