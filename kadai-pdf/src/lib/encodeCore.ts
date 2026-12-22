import type { EncodeParams } from './ladder'

/** ワーカーとメインスレッドの両方で使う、画像のデコード・縮小・JPEG化。 */

export interface RawImage {
  rgba: Uint8ClampedArray<ArrayBuffer>
  width: number
  height: number
}
export type Source = Blob | ImageBitmap | RawImage

export interface EncodeRequest {
  source: Source
  outputs: EncodeParams[]
  grayscale: boolean
  /** true ならサイズだけ返す（容量予測用。大きなデータを受け渡さない） */
  sizesOnly: boolean
}
export interface EncodedJpeg {
  size: number
  width: number
  height: number
  blob: Blob | null
}
export interface EncodeResult {
  sourceWidth: number
  sourceHeight: number
  outputs: EncodedJpeg[]
}

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement
export type CanvasFactory = (w: number, h: number) => AnyCanvas

const context = (canvas: AnyCanvas, opts?: CanvasRenderingContext2DSettings) => {
  const ctx = canvas.getContext('2d', opts) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null
  if (!ctx) throw new Error('キャンバスを確保できませんでした（メモリ不足の可能性）')
  return ctx
}

const toJpeg = (canvas: AnyCanvas, quality: number): Promise<Blob> =>
  'convertToBlob' in canvas
    ? canvas.convertToBlob({ type: 'image/jpeg', quality })
    : new Promise((resolve, reject) =>
        canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('画像を圧縮できませんでした'))), 'image/jpeg', quality),
      )

// Safariはキャンバスのメモリを解放するのが遅いため、使い終えたら明示的に縮める
const release = (canvas: AnyCanvas) => {
  canvas.width = 0
  canvas.height = 0
}

export async function encodeImage(req: EncodeRequest, createCanvas: CanvasFactory): Promise<EncodeResult> {
  const { source } = req
  const bitmap =
    source instanceof ImageBitmap
      ? source
      : source instanceof Blob
        ? await createImageBitmap(source, { imageOrientation: 'from-image' })
        : await createImageBitmap(new ImageData(source.rgba, source.width, source.height))
  try {
    const outputs: EncodedJpeg[] = []
    for (const { maxLong, quality } of req.outputs) {
      const canvas = drawScaled(bitmap, maxLong, req.grayscale, createCanvas)
      const { width, height } = canvas
      const blob = await toJpeg(canvas, quality)
      release(canvas)
      if (blob.type !== 'image/jpeg' || !blob.size) throw new Error('画像を圧縮できませんでした')
      outputs.push({ size: blob.size, width, height, blob: req.sizesOnly ? null : blob })
    }
    return { sourceWidth: bitmap.width, sourceHeight: bitmap.height, outputs }
  } finally {
    bitmap.close()
  }
}

function drawScaled(bitmap: ImageBitmap, maxLong: number, grayscale: boolean, createCanvas: CanvasFactory): AnyCanvas {
  const scale = Math.min(1, maxLong / Math.max(bitmap.width, bitmap.height))
  const width = Math.max(1, Math.round(bitmap.width * scale))
  const height = Math.max(1, Math.round(bitmap.height * scale))

  // 一気に縮めると細い文字の線が飛ぶブラウザがあるため、半分ずつ縮小する
  let from: ImageBitmap | AnyCanvas = bitmap
  let w = bitmap.width
  let h = bitmap.height
  while (w / 2 > width && h / 2 > height) {
    w = Math.round(w / 2)
    h = Math.round(h / 2)
    const half = createCanvas(w, h)
    paint(context(half), from, w, h)
    if (from !== bitmap) release(from as AnyCanvas)
    from = half
  }
  const canvas = createCanvas(width, height)
  const ctx = context(canvas, { willReadFrequently: grayscale })
  // JPEGは透過できないので、透明部分が黒くならないよう白で塗っておく
  ctx.fillStyle = '#fff'
  ctx.fillRect(0, 0, width, height)
  paint(ctx, from, width, height)
  if (from !== bitmap) release(from as AnyCanvas)

  if (grayscale) {
    const image = ctx.getImageData(0, 0, width, height)
    const d = image.data
    for (let i = 0; i < d.length; i += 4) {
      d[i] = d[i + 1] = d[i + 2] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8
    }
    ctx.putImageData(image, 0, 0)
  }
  return canvas
}

function paint(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  from: CanvasImageSource, w: number, h: number,
) {
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(from, 0, 0, w, h)
}
