/**
 * 画像だけのPDFを組み立てる最小限のライター。
 * 画像データを Blob のまま連結するので、枚数が多くても中身をメモリに展開しない。
 */

export interface IccProfile {
  data: Uint8Array
  deflated: boolean
}

export interface EmbeddedImage {
  data: Blob
  width: number
  height: number
  filter: 'DCTDecode' | 'FlateDecode'
  components: 1 | 3
  bits: number
  /** EXIFの向き(1〜8)。描画時の行列で起こすので再圧縮は不要 */
  orientation: number
  palette?: Uint8Array
  icc?: IccProfile
}

export type PageSizeName = 'A4' | 'A3' | 'B5' | 'Letter' | 'fit'
export type PageOrientation = 'auto' | 'portrait' | 'landscape'

export interface PageLayout {
  size: PageSizeName
  orientation: PageOrientation
  marginMm: number
}

export interface PdfPage {
  image: EmbeddedImage
  /** 利用者が指定した時計回りの回転（90度単位の回数） */
  turns: number
  layout: PageLayout | { widthPt: number; heightPt: number }
}

const PT = 72 / 25.4
const SIZES: Record<Exclude<PageSizeName, 'fit'>, [number, number]> = {
  A4: [210 * PT, 297 * PT],
  A3: [297 * PT, 420 * PT],
  B5: [182 * PT, 257 * PT], // JIS B5（大学ノート・レポートのB5）
  Letter: [612, 792],
}

type Point = [number, number]
/** 画像を1×1の正方形とみなし(左下原点)、保存時の向きから正しい向きへ移す */
const ORIENT: Record<number, (u: number, v: number) => Point> = {
  1: (u, v) => [u, v],
  2: (u, v) => [1 - u, v],
  3: (u, v) => [1 - u, 1 - v],
  4: (u, v) => [u, 1 - v],
  5: (u, v) => [1 - v, 1 - u],
  6: (u, v) => [v, 1 - u],
  7: (u, v) => [v, u],
  8: (u, v) => [1 - v, u],
}

const num = (n: number) => String(Math.round(n * 1000) / 1000 || 0)

export function placeImage(page: PdfPage) {
  const { image, layout } = page
  const turns = ((page.turns % 4) + 4) % 4
  const swapped = image.orientation >= 5 !== (turns % 2 === 1)
  const w = swapped ? image.height : image.width
  const h = swapped ? image.width : image.height

  let pageW: number
  let pageH: number
  let margin = 0
  if ('widthPt' in layout) {
    pageW = layout.widthPt
    pageH = layout.heightPt
  } else {
    margin = layout.marginMm * PT
    if (layout.size === 'fit') {
      const scale = (297 * PT) / Math.max(w, h)
      pageW = w * scale + margin * 2
      pageH = h * scale + margin * 2
    } else {
      const landscape = layout.orientation === 'auto' ? w > h : layout.orientation === 'landscape'
      const [short, long] = SIZES[layout.size]
      ;[pageW, pageH] = landscape ? [long, short] : [short, long]
    }
  }
  const scale = Math.min((pageW - margin * 2) / w, (pageH - margin * 2) / h)
  const drawW = w * scale
  const drawH = h * scale
  const x = (pageW - drawW) / 2
  const y = (pageH - drawH) / 2

  const map = (u: number, v: number): Point => {
    let p = (ORIENT[image.orientation] ?? ORIENT[1])(u, v)
    for (let i = 0; i < turns; i++) p = [p[1], 1 - p[0]]
    return [x + p[0] * drawW, y + p[1] * drawH]
  }
  const o = map(0, 0)
  const ux = map(1, 0)
  const uy = map(0, 1)
  const matrix = [ux[0] - o[0], ux[1] - o[1], uy[0] - o[0], uy[1] - o[1], o[0], o[1]]
  return { pageW, pageH, matrix }
}

export function buildPdf(pages: PdfPage[]): Blob {
  const parts: BlobPart[] = []
  const offsets: number[] = [0]
  let position = 0
  const put = (part: string | Blob | Uint8Array) => {
    parts.push(part as BlobPart)
    // 文字列はASCIIだけを書くので、文字数＝バイト数
    position += typeof part === 'string' ? part.length : part instanceof Blob ? part.size : part.length
  }
  const object = (id: number, dict: string, stream?: string | Blob | Uint8Array) => {
    offsets[id] = position
    put(`${id} 0 obj\n`)
    if (stream === undefined) put(dict)
    else {
      const length = stream instanceof Blob ? stream.size : stream.length
      put(`<<${dict}/Length ${length}>>\nstream\n`)
      put(stream)
      put('\nendstream')
    }
    put('\nendobj\n')
  }

  put('%PDF-1.4\n')
  put(new Uint8Array([0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]))
  let nextId = 3
  const kids: string[] = []
  for (const page of pages) {
    const { image } = page
    const { pageW, pageH, matrix } = placeImage(page)
    const pageId = nextId++
    const contentId = nextId++
    const imageId = nextId++
    kids.push(`${pageId} 0 R`)
    object(
      pageId,
      `<</Type/Page/Parent 2 0 R/MediaBox[0 0 ${num(pageW)} ${num(pageH)}]` +
        `/Resources<</XObject<</I ${imageId} 0 R>>>>/Contents ${contentId} 0 R>>`,
    )
    object(contentId, '', `q ${matrix.map(num).join(' ')} cm /I Do Q`)

    let space = image.components === 3 || image.palette ? '/DeviceRGB' : '/DeviceGray'
    if (image.icc) {
      const iccId = nextId++
      const n = space === '/DeviceRGB' ? 3 : 1
      object(iccId, `/N ${n}/Alternate${space}${image.icc.deflated ? '/Filter/FlateDecode' : ''}`, image.icc.data)
      space = `[/ICCBased ${iccId} 0 R]`
    }
    if (image.palette) {
      const hex = Array.from(image.palette, (v) => v.toString(16).padStart(2, '0')).join('')
      space = `[/Indexed ${space} ${image.palette.length / 3 - 1}<${hex}>]`
    }
    const parms =
      image.filter === 'FlateDecode'
        ? `/DecodeParms<</Predictor 15/Colors ${image.components}/BitsPerComponent ${image.bits}/Columns ${image.width}>>`
        : ''
    object(
      imageId,
      `/Type/XObject/Subtype/Image/Width ${image.width}/Height ${image.height}` +
        `/ColorSpace${space}/BitsPerComponent ${image.bits}/Interpolate true/Filter/${image.filter}${parms}`,
      image.data,
    )
  }
  object(1, '<</Type/Catalog/Pages 2 0 R>>')
  object(2, `<</Type/Pages/Kids[${kids.join(' ')}]/Count ${kids.length}>>`)

  const xref = position
  put(`xref\n0 ${nextId}\n0000000000 65535 f \n`)
  for (let id = 1; id < nextId; id++) put(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`)
  put(`trailer\n<</Size ${nextId}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`)
  return new Blob(parts, { type: 'application/pdf' })
}
