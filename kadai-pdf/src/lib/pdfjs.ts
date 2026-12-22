import type { PDFDocumentProxy } from 'pdfjs-dist'

export type { PDFDocumentProxy }

/** PDF.js は大きいので、必要になったときだけ読み込む。古めの端末でも動く legacy 版を使う。 */
let loading: Promise<typeof import('pdfjs-dist')> | undefined
const load = () =>
  (loading ??= Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs') as Promise<typeof import('pdfjs-dist')>,
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]).then(([lib, worker]) => {
    lib.GlobalWorkerOptions.workerSrc = worker.default
    return lib
  }).catch((error) => {
    loading = undefined
    throw error
  }))

export async function openPdf(file: Blob): Promise<PDFDocumentProxy> {
  const lib = await load()
  const asset = (dir: string) => new URL(`pdfjs/${dir}/`, document.baseURI).href
  return lib.getDocument({
    data: new Uint8Array(await file.arrayBuffer()),
    cMapUrl: asset('cmaps'),
    standardFontDataUrl: asset('standard_fonts'),
    wasmUrl: asset('wasm'),
  }).promise
}

/** 1ページを白地の新しいキャンバスに描く。 */
export async function renderPage(doc: PDFDocumentProxy, pageNumber: number, longSide: number) {
  const page = await doc.getPage(pageNumber)
  const base = page.getViewport({ scale: 1 })
  const viewport = page.getViewport({ scale: longSide / Math.max(base.width, base.height) })
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(viewport.width))
  canvas.height = Math.max(1, Math.round(viewport.height))
  await page.render({ canvas, viewport, background: '#fff' }).promise
  page.cleanup()
  return canvas
}
