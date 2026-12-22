import {
  PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFObject, PDFRawStream, PDFRef,
  decodePDFRawStream,
} from 'pdf-lib'
import type { CompressItem } from './compress'
import type { RawImage } from './encodeCore'
import { parseJpeg } from './imageInfo'
import type { EmbeddedImage } from './pdfWriter'
import { unpredict } from './unpredict'

/** これより小さい画像はロゴや罫線が多く、触っても減らないので対象外 */
const MIN_IMAGE_BYTES = 8_000

export class UnsupportedPdfError extends Error {}

export interface StructureJob {
  items: CompressItem[]
  overhead: number
  assemble: (images: EmbeddedImage[]) => Promise<Blob>
  /** 色形式などの理由で圧縮できなかった画像の数 */
  skipped: number
  signed: boolean
}

const N = PDFName.of

/** 文字・リンク・図形をそのまま残し、PDFの中の画像だけを圧縮する方式。 */
export async function createStructureJob(file: Blob): Promise<StructureJob> {
  let doc: PDFDocument
  try {
    doc = await PDFDocument.load(await file.arrayBuffer(), { updateMetadata: false })
  } catch (error) {
    // pdf-lib の例外は instanceof で判別できないため、文面で見分ける
    if (error instanceof Error && /encrypted/i.test(error.message)) {
      throw new UnsupportedPdfError('パスワードや編集制限が設定されたPDFには対応していません。')
    }
    throw new UnsupportedPdfError('PDFの構造を読み取れませんでした。ファイルが壊れている可能性があります。')
  }
  const { context } = doc
  removeUnreachable(doc)

  // 透過情報として使われている画像は、JPEG化すると縁がにじむので触らない
  const masks = new Set<PDFRef>()
  const images: [PDFRef, PDFRawStream][] = []
  for (const [ref, object] of context.enumerateIndirectObjects()) {
    if (!(object instanceof PDFRawStream) || object.dict.lookup(N('Subtype')) !== N('Image')) continue
    images.push([ref, object])
    for (const key of ['SMask', 'Mask']) {
      const mask = object.dict.get(N(key))
      if (mask instanceof PDFRef) masks.add(mask)
    }
  }

  const targets: { ref: PDFRef; stream: PDFRawStream; components: 1 | 3 }[] = []
  const items: CompressItem[] = []
  let skipped = 0
  for (const [ref, stream] of images) {
    if (masks.has(ref) || stream.contents.length < MIN_IMAGE_BYTES) continue
    const image = readImage(stream)
    if (!image) {
      skipped++
      continue
    }
    targets.push({ ref, stream, components: image.components })
    items.push({
      id: ref.toString(),
      pixels: image.width * image.height,
      curves: {},
      getSource: image.getSource,
      // 小さくならない画像は元のまま残す、という印としても使う
      lossless: {
        data: new Blob([stream.contents as Uint8Array<ArrayBuffer>]),
        width: image.width, height: image.height, components: image.components,
        filter: 'DCTDecode', bits: 8, orientation: 1,
      },
    })
  }

  const save = () => doc.save({ useObjectStreams: true, addDefaultPage: false, updateFieldAppearances: false })
  const overhead = (await save()).length - targets.reduce((n, t) => n + t.stream.contents.length, 0)

  return {
    items,
    overhead,
    skipped,
    signed: hasSignature(doc),
    assemble: async (encoded) => {
      for (const [i, { ref, stream, components }] of targets.entries()) {
        const image = encoded[i]
        if (image === items[i].lossless) {
          context.assign(ref, stream)
          continue
        }
        const dict = stream.dict.clone(context)
        dict.set(N('Filter'), N('DCTDecode'))
        dict.delete(N('DecodeParms'))
        dict.set(N('Width'), PDFNumber.of(image.width))
        dict.set(N('Height'), PDFNumber.of(image.height))
        dict.set(N('BitsPerComponent'), PDFNumber.of(8))
        // 出力は常にRGB。元がグレーのときだけ色空間を付け替える
        if (components === 1) dict.set(N('ColorSpace'), N('DeviceRGB'))
        context.assign(ref, PDFRawStream.of(dict, new Uint8Array(await image.data.arrayBuffer())))
      }
      return new Blob([(await save()) as Uint8Array<ArrayBuffer>], { type: 'application/pdf' })
    },
  }
}

function readImage(stream: PDFRawStream) {
  const { dict } = stream
  const number = (d: PDFDict, key: string) => {
    const v = d.lookup(N(key))
    return v instanceof PDFNumber ? v.asNumber() : undefined
  }
  const width = number(dict, 'Width')
  const height = number(dict, 'Height')
  if (!width || !height || width < 2 || height < 2) return null
  if (dict.has(N('ImageMask')) || dict.has(N('Decode')) || dict.lookup(N('Mask')) instanceof PDFArray) return null
  const smask = dict.lookup(N('SMask'))
  if (smask instanceof PDFRawStream && smask.dict.has(N('Matte'))) return null
  if (number(dict, 'BitsPerComponent') !== 8) return null
  const components = countComponents(dict.lookup(N('ColorSpace')))
  if (!components) return null

  const single = (value: PDFObject | undefined) =>
    value instanceof PDFArray ? (value.size() === 1 ? value.lookup(0) : undefined) : value
  const filter = single(dict.lookup(N('Filter')))

  if (filter === N('DCTDecode')) {
    const jpeg = parseJpeg(stream.contents)
    if (!jpeg.embeddable || jpeg.components !== components) return null
    // 色プロファイルを外して渡し、ブラウザに色を変換させない（元の色空間の指定を維持するため）
    const blob = new Blob(
      jpeg.ranges.map(([from, to]) => stream.contents.subarray(from, to) as Uint8Array<ArrayBuffer>),
      { type: 'image/jpeg' },
    )
    return { width: jpeg.width, height: jpeg.height, components, getSource: () => blob }
  }
  if (filter === N('FlateDecode')) {
    const parms = single(dict.lookup(N('DecodeParms')))
    const predictor = (parms instanceof PDFDict && number(parms, 'Predictor')) || 1
    if (![1, 2, 10, 11, 12, 13, 14, 15].includes(predictor)) return null
    return {
      width, height, components,
      getSource: (): RawImage => {
        const pixels = unpredict(decodePDFRawStream(stream).decode(), predictor, components, 8, width)
        if (!pixels || pixels.length < width * height * components) throw new Error('PDF内の画像を読み取れませんでした')
        const rgba = new Uint8ClampedArray(width * height * 4)
        for (let i = 0, p = 0; i < rgba.length; i += 4, p += components) {
          rgba[i] = pixels[p]
          rgba[i + 1] = pixels[components === 3 ? p + 1 : p]
          rgba[i + 2] = pixels[components === 3 ? p + 2 : p]
          rgba[i + 3] = 255
        }
        return { rgba, width, height }
      },
    }
  }
  return null
}

function countComponents(space: PDFObject | undefined): 1 | 3 | null {
  if (space === N('DeviceRGB')) return 3
  if (space === N('DeviceGray')) return 1
  if (space instanceof PDFArray) {
    const kind = space.lookup(0)
    if (kind === N('CalRGB')) return 3
    if (kind === N('CalGray')) return 1
    if (kind === N('ICCBased')) {
      const profile = space.lookup(1)
      const n = profile instanceof PDFRawStream ? profile.dict.lookup(N('N')) : undefined
      const count = n instanceof PDFNumber ? n.asNumber() : 0
      return count === 3 ? 3 : count === 1 ? 1 : null
    }
  }
  return null // CMYK・索引色・特色は、変換で色が変わる恐れがあるので触らない
}

/** 編集を重ねたPDFに残る、どこからも参照されていないデータを取り除く。 */
function removeUnreachable({ context }: PDFDocument) {
  const seen = new Set<PDFRef>()
  const stack: (PDFObject | undefined)[] = [context.trailerInfo.Root, context.trailerInfo.Info, context.trailerInfo.ID]
  while (stack.length) {
    const object = stack.pop()
    if (object instanceof PDFRef) {
      if (seen.has(object)) continue
      seen.add(object)
      stack.push(context.lookup(object))
    } else if (object instanceof PDFDict) stack.push(...object.values())
    else if (object instanceof PDFArray) stack.push(...object.asArray())
    else if (object instanceof PDFRawStream) stack.push(object.dict)
  }
  for (const [ref] of context.enumerateIndirectObjects()) if (!seen.has(ref)) context.delete(ref)
}

function hasSignature(doc: PDFDocument): boolean {
  const form = doc.catalog.lookup(N('AcroForm'))
  const flags = form instanceof PDFDict ? form.lookup(N('SigFlags')) : undefined
  return flags instanceof PDFNumber && (flags.asNumber() & 1) === 1
}
