import type { EmbeddedImage, IccProfile } from './pdfWriter'

export type ImageFormat = 'jpeg' | 'png' | 'webp' | 'heic' | 'unknown'

export interface ImageInfo {
  format: ImageFormat
  takenAt: string | null
  /** 画質を一切落とさずPDFに入れられる場合のデータ。できない形式なら null */
  lossless: EmbeddedImage | null
}

const ascii = (b: Uint8Array, at: number, len: number) => String.fromCharCode(...b.subarray(at, at + len))

/** 拡張子は当てにならないので、先頭バイトで形式を判定する。 */
export function detectFormat(b: Uint8Array): ImageFormat {
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpeg'
  if (b[0] === 0x89 && ascii(b, 1, 3) === 'PNG') return 'png'
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 4) === 'WEBP') return 'webp'
  if (ascii(b, 4, 4) === 'ftyp' && /^(hei|hev|mif1|msf1|heif)/.test(ascii(b, 8, 4))) return 'heic'
  return 'unknown'
}

export async function readImageInfo(file: Blob): Promise<ImageInfo> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  const format = detectFormat(bytes)
  try {
    if (format === 'jpeg') {
      const jpeg = parseJpeg(bytes)
      const { takenAt, orientation } = parseExif(jpeg.exif)
      const lossless = jpeg.embeddable
        ? {
            data: new Blob(jpeg.ranges.map(([from, to]) => file.slice(from, to))),
            width: jpeg.width,
            height: jpeg.height,
            filter: 'DCTDecode' as const,
            components: jpeg.components as 1 | 3,
            bits: 8,
            orientation,
            icc: jpeg.icc,
          }
        : null
      return { format, takenAt, lossless }
    }
    if (format === 'png') {
      const png = parsePng(bytes, file)
      return { format, takenAt: parseExif(png.exif).takenAt, lossless: png.lossless }
    }
    if (format === 'webp') return { format, takenAt: parseExif(findWebpExif(bytes)).takenAt, lossless: null }
  } catch {
    // ヘッダーが壊れていても、ブラウザが表示できる画像なら変換は続けられる
  }
  return { format, takenAt: null, lossless: null }
}

export interface ParsedJpeg {
  width: number
  height: number
  components: number
  embeddable: boolean
  /** 位置情報などの付加情報を除いた、残すべき範囲 */
  ranges: [number, number][]
  exif: Uint8Array | null
  icc?: IccProfile
}

export function parseJpeg(b: Uint8Array): ParsedJpeg {
  const out: ParsedJpeg = { width: 0, height: 0, components: 0, embeddable: false, ranges: [], exif: null }
  const iccChunks: { seq: number; data: Uint8Array }[] = []
  const keep = (from: number, to: number) => {
    const last = out.ranges.at(-1)
    if (last && last[1] === from) last[1] = to
    else out.ranges.push([from, to])
  }
  let frame = 0
  let precision = 0
  let pos = 2
  keep(0, 2)

  while (pos + 4 <= b.length) {
    if (b[pos] !== 0xff) return out // 壊れている
    const marker = b[pos + 1]
    if (marker === 0xff) {
      pos++
      continue
    }
    if (marker === 0xd9) break
    const end = pos + 2 + ((b[pos + 2] << 8) | b[pos + 3])
    if (end > b.length) return out
    const body = b.subarray(pos + 4, end)

    if (marker === 0xe1 && !out.exif && ascii(body, 0, 4) === 'Exif') out.exif = body.subarray(6)
    if (marker === 0xe2 && ascii(body, 0, 11) === 'ICC_PROFILE') iccChunks.push({ seq: body[12], data: body.slice(14) })
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      frame = marker
      precision = body[0]
      out.height = (body[1] << 8) | body[2]
      out.width = (body[3] << 8) | body[4]
      out.components = body[5]
    }
    // 付加情報（位置情報・サムネイル・コメント）は落とす。APP14だけは色の解釈に必要
    const isMeta = (marker >= 0xe0 && marker <= 0xef && marker !== 0xee) || marker === 0xfe
    if (!isMeta) keep(pos, end)
    pos = end

    if (marker === 0xda) {
      // 圧縮データ本体。次のマーカーまで読み飛ばす
      const start = pos
      for (;;) {
        pos = b.indexOf(0xff, pos)
        if (pos < 0 || pos + 1 >= b.length) return out // 途中で切れている
        const next = b[pos + 1]
        if (next === 0xff) pos++
        else if (next === 0 || (next >= 0xd0 && next <= 0xd7)) pos += 2
        else break
      }
      keep(start, pos)
    }
  }
  if (b[pos] !== 0xff || b[pos + 1] !== 0xd9) return out
  keep(pos, pos + 2)

  out.embeddable =
    frame >= 0xc0 && frame <= 0xc2 && precision === 8 && (out.components === 1 || out.components === 3) &&
    out.width > 0 && out.height > 0
  if (iccChunks.length) {
    iccChunks.sort((x, y) => x.seq - y.seq)
    const data = concat(iccChunks.map((c) => c.data))
    const space = ascii(data, 16, 4)
    if ((space === 'RGB ' && out.components === 3) || (space === 'GRAY' && out.components === 1)) {
      out.icc = { data, deflated: false }
    }
  }
  return out
}

function parsePng(b: Uint8Array, file: Blob): { exif: Uint8Array | null; lossless: EmbeddedImage | null } {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
  let exif: Uint8Array | null = null
  let palette: Uint8Array | undefined
  let icc: IccProfile | undefined
  let transparent = false
  let complete = false
  const idat: Blob[] = []
  for (let pos = 8; pos + 12 <= b.length; ) {
    const len = view.getUint32(pos)
    const type = ascii(b, pos + 4, 4)
    const from = pos + 8
    const to = from + len
    if (to + 4 > b.length) break
    if (type === 'IDAT') idat.push(file.slice(from, to))
    else if (type === 'eXIf') exif = b.subarray(from, to)
    else if (type === 'PLTE') palette = b.slice(from, to)
    else if (type === 'tRNS' || type === 'acTL') transparent = true
    else if (type === 'iCCP') {
      const zero = b.indexOf(0, from)
      if (zero > 0 && zero + 2 < to) icc = { data: b.slice(zero + 2, to), deflated: true }
    } else if (type === 'IEND') complete = true
    pos = to + 4
  }
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  const bits = b[24]
  const color = b[25]
  const interlaced = b[28] !== 0
  // PNGの圧縮データはPDFがそのまま読める。透過・16bit・インターレースは変換が必要
  const ok =
    complete && idat.length > 0 && !transparent && !interlaced && bits <= 8 &&
    (color === 0 || color === 2 || (color === 3 && !!palette))
  return {
    exif,
    lossless: ok
      ? {
          data: new Blob(idat), width, height, filter: 'FlateDecode', bits,
          components: color === 2 ? 3 : 1, orientation: 1,
          palette: color === 3 ? palette : undefined,
          icc: color === 0 ? undefined : icc,
        }
      : null,
  }
}

function findWebpExif(b: Uint8Array): Uint8Array | null {
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength)
  for (let pos = 12; pos + 8 <= b.length; ) {
    const len = view.getUint32(pos + 4, true)
    if (ascii(b, pos, 4) === 'EXIF') {
      const body = b.subarray(pos + 8, pos + 8 + len)
      return ascii(body, 0, 4) === 'Exif' ? body.subarray(6) : body
    }
    pos += 8 + len + (len & 1)
  }
  return null
}

/** EXIF(TIFF形式)から撮影日時と向きだけを読む。 */
export function parseExif(tiff: Uint8Array | null): { takenAt: string | null; orientation: number } {
  const result = { takenAt: null as string | null, orientation: 1 }
  if (!tiff || tiff.length < 8) return result
  const view = new DataView(tiff.buffer, tiff.byteOffset, tiff.byteLength)
  const le = ascii(tiff, 0, 2) === 'II'
  const u16 = (at: number) => view.getUint16(at, le)
  const u32 = (at: number) => view.getUint32(at, le)
  const readIfd = (at: number) => {
    const tags = new Map<number, number>() // タグ番号 → エントリの位置
    const count = u16(at)
    for (let i = 0; i < count; i++) tags.set(u16(at + 2 + i * 12), at + 2 + i * 12)
    return tags
  }
  const text = (entry: number | undefined) => {
    if (entry === undefined) return ''
    const len = u32(entry + 4)
    const at = len <= 4 ? entry + 8 : u32(entry + 8)
    return ascii(tiff, at, Math.min(len, 32)).replace(/\0[\s\S]*$/, '').trim()
  }
  try {
    const ifd0 = readIfd(u32(4))
    const o = ifd0.get(0x0112)
    if (o !== undefined && u16(o + 8) >= 1 && u16(o + 8) <= 8) result.orientation = u16(o + 8)
    const sub = ifd0.get(0x8769)
    if (sub !== undefined) {
      const exif = readIfd(u32(sub + 8))
      // DateTimeOriginal（撮影）→ DateTimeDigitized（取込）の順。更新日時は撮影日時ではないので使わない
      for (const [dateTag, subsecTag] of [[0x9003, 0x9291], [0x9004, 0x9292]]) {
        const m = /^(\d{4})\D(\d\d)\D(\d\d)\D(\d\d)\D(\d\d)\D(\d\d)/.exec(text(exif.get(dateTag)))
        if (!m || +m[1] < 1900 || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > 31) continue
        const subsec = (/^\d+/.exec(text(exif.get(subsecTag)))?.[0] ?? '').padEnd(3, '0').slice(0, 3)
        result.takenAt = `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}.${subsec}`
        break
      }
    }
  } catch {
    // 途中で切れたEXIF。読めた分だけ使う
  }
  return result
}

export function concat(chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0))
  let at = 0
  for (const c of chunks) {
    out.set(c, at)
    at += c.length
  }
  return out
}
