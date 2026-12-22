import { useEffect, useRef, useState } from 'react'
import { openPdf, renderPage, type PDFDocumentProxy } from '../lib/pdfjs'
import { Icon } from './Icon'

/** 完成したPDFの中身を1ページずつ確認する。元PDFがあれば見比べられる。 */
export function PdfPreview({ blob, original }: { blob: Blob; original?: Blob }) {
  const [open, setOpen] = useState(false)
  const [showOriginal, setShowOriginal] = useState(false)
  const [page, setPage] = useState(1)
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null)
  const [failed, setFailed] = useState(false)
  const holder = useRef<HTMLDivElement>(null)
  const source = showOriginal && original ? original : blob

  useEffect(() => {
    if (!open) return
    let current: PDFDocumentProxy | null = null
    let cancelled = false
    setFailed(false)
    openPdf(source).then((d) => {
      current = d
      if (cancelled) d.loadingTask.destroy()
      else setDoc(d)
    }).catch(() => cancelled || setFailed(true))
    return () => {
      cancelled = true
      setDoc(null)
      current?.loadingTask.destroy()
    }
  }, [open, source])

  useEffect(() => {
    if (!doc) return
    let cancelled = false
    renderPage(doc, page, 1600).then((canvas) => {
      if (cancelled) return
      canvas.setAttribute('role', 'img')
      canvas.setAttribute('aria-label', `${page}ページ目のプレビュー`)
      holder.current?.replaceChildren(canvas)
    }).catch(() => cancelled || setFailed(true))
    return () => {
      cancelled = true
    }
  }, [doc, page])

  if (!open) {
    return <button type="button" className="button" onClick={() => setOpen(true)}>仕上がりをプレビュー</button>
  }
  return (
    <div className="preview">
      <div className="preview-bar">
        <button type="button" className="icon-button" disabled={page <= 1} aria-label="前のページ"
          onClick={() => setPage(page - 1)}><Icon name="left" /></button>
        <span>{page} / {doc?.numPages ?? '…'}</span>
        <button type="button" className="icon-button" disabled={!doc || page >= doc.numPages} aria-label="次のページ"
          onClick={() => setPage(page + 1)}><Icon name="right" /></button>
        {original && (
          <div className="chips">
            <button type="button" aria-pressed={!showOriginal} onClick={() => setShowOriginal(false)}>圧縮後</button>
            <button type="button" aria-pressed={showOriginal} onClick={() => setShowOriginal(true)}>元のPDF</button>
          </div>
        )}
      </div>
      {failed ? <p className="error-text">プレビューを表示できませんでした。ダウンロードして確認してください。</p>
        : <div ref={holder} className="preview-page" data-testid="preview-page" />}
    </div>
  )
}
