import type { CompressItem } from './compress'
import { buildPdf, type EmbeddedImage } from './pdfWriter'
import { renderPage, type PDFDocumentProxy } from './pdfjs'

/** A4で約240dpi。文字を十分読める解像度で描き、ここから縮小していく */
const RENDER_LONG = 2800

export interface RasterJob {
  items: CompressItem[]
  overhead: number
  assemble: (images: EmbeddedImage[]) => Blob
}

/** 全ページを画像にして作り直す方式。文字情報・リンクは失われる。 */
export async function createRasterJob(doc: PDFDocumentProxy): Promise<RasterJob> {
  const sizes: { widthPt: number; heightPt: number }[] = []
  for (let n = 1; n <= doc.numPages; n++) {
    const { width, height } = (await doc.getPage(n)).getViewport({ scale: 1 })
    sizes.push({ widthPt: width, heightPt: height })
  }
  // 描画は1ページずつ。同時に描くとスマートフォンでメモリが足りなくなる
  let queue: Promise<unknown> = Promise.resolve()
  const items = sizes.map(({ widthPt, heightPt }, i): CompressItem => {
    const ratio = Math.min(widthPt, heightPt) / Math.max(widthPt, heightPt)
    return {
      id: `page-${i + 1}`,
      pixels: Math.round(RENDER_LONG * RENDER_LONG * ratio),
      lossless: null,
      curves: {},
      getSource: () => {
        const result = queue.then(async () => {
          const canvas = await renderPage(doc, i + 1, RENDER_LONG)
          const bitmap = await createImageBitmap(canvas)
          canvas.width = canvas.height = 0
          return bitmap
        })
        queue = result.catch(() => {})
        return result
      },
    }
  })
  return {
    items,
    overhead: 600 + sizes.length * 620,
    assemble: (images) => buildPdf(images.map((image, i) => ({ image, turns: 0, layout: sizes[i] }))),
  }
}
