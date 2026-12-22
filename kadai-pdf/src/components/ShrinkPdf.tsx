import { useEffect, useRef, useState } from 'react'
import { compress, type CompressItem, type CompressSettings } from '../lib/compress'
import type { StructureJob } from '../lib/existingPdf'
import { formatBytes } from '../lib/format'
import { openPdf, type PDFDocumentProxy } from '../lib/pdfjs'
import { createRasterJob, type RasterJob } from '../lib/rasterPdf'
import { useEstimate } from '../useEstimate'
import { useJob } from '../useJob'
import { CompressionPanel, DEFAULT_SETTINGS } from './CompressionPanel'
import { Dropzone } from './Dropzone'
import { JobPanel } from './JobPanel'
import { Segmented } from './Segmented'
import { SizeBoard } from './SizeBoard'

interface Loaded {
  file: File
  doc: PDFDocumentProxy
  structure: StructureJob
  raster: RasterJob
}
const NO_ITEMS: CompressItem[] = []

export function ShrinkPdf({ active }: { active: boolean }) {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [method, setMethod] = useState<'structure' | 'raster'>('structure')
  const [settings, setSettings] = useState<CompressSettings>(DEFAULT_SETTINGS)
  const [fileName, setFileName] = useState('')
  const { state, start, reset } = useJob()
  const running = state.status === 'running'
  const current = useRef<Loaded | null>(null)
  current.current = loaded
  useEffect(() => () => void current.current?.doc.loadingTask.destroy(), [])

  const job = loaded && (method === 'structure' ? loaded.structure : loaded.raster)
  const estimate = useEstimate(job?.items ?? NO_ITEMS, settings, job?.overhead ?? 0, active && !running && !!loaded)

  const open = async ([file]: File[]) => {
    reset()
    setError('')
    setLoading(true)
    let doc: PDFDocumentProxy | null = null
    try {
      const { createStructureJob } = await import('../lib/existingPdf')
      const structure = await createStructureJob(file)
      doc = await openPdf(file)
      const raster = await createRasterJob(doc)
      loaded?.doc.loadingTask.destroy()
      setLoaded({ file, doc, structure, raster })
      setMethod('structure')
      setFileName(`${file.name.replace(/\.pdf$/i, '')}_圧縮`)
    } catch (e) {
      doc?.loadingTask.destroy()
      setError(e instanceof Error && e.name === 'Error' && e.message ? e.message : 'PDFを開けませんでした。ファイルが壊れている可能性があります。')
    } finally {
      setLoading(false)
    }
  }

  const status = (
    <>
      {loading && <p className="notice" role="status">PDFを読み込んでいます</p>}
      {error && <p className="notice bad" role="alert">{error}</p>}
    </>
  )

  if (!loaded || !job) {
    return (
      <div className="start">
        <h2>容量オーバーのPDFを、提出できるサイズに</h2>
        <p>PDFの中の画像を圧縮して、指定した容量に合わせます。文字やリンクは残せます。</p>
        <Dropzone accept="application/pdf,.pdf" active={active} disabled={loading} label="PDFを選ぶ" onFiles={open}>
          <p className="desktop-only">または、ここにPDFをドラッグ＆ドロップ</p>
        </Dropzone>
        {status}
      </div>
    )
  }

  const { file, doc, structure } = loaded
  const nothingToDo = method === 'structure' && !structure.items.length
  const change = <T,>(setter: (v: T) => void) => (value: T) => {
    reset()
    setter(value)
  }
  const run = (m = method, s = settings) => {
    const j = m === 'structure' ? structure : loaded.raster
    start(doc.numPages, async (signal, onProgress) => {
      const outcome = await compress({ items: j.items, settings: s, overhead: j.overhead, assemble: j.assemble, signal, onProgress })
      if (outcome.blob.size < file.size) return outcome
      // 作り直して大きくなるなら、元のPDFを渡すほうがよい
      return { ...outcome, blob: file, params: null, met: s.targetBytes === null || file.size <= s.targetBytes }
    })
  }

  return (
    <div className="workspace">
      <div className="column">
        <section className="card" aria-label="元のPDF">
          <h2>元のPDF</h2>
          <p className="pdf-name">{file.name}</p>
          <p className="hint">{formatBytes(file.size)}・{doc.numPages}ページ・圧縮できる画像{structure.items.length}枚</p>
          <Dropzone accept="application/pdf,.pdf" compact active={active} disabled={running || loading} label="別のPDFを選ぶ" onFiles={open} />
          {status}
          {settings.targetBytes !== null && file.size <= settings.targetBytes && (
            <p className="notice good">元のPDFはすでに目標容量以下です。このまま提出できます。</p>
          )}
        </section>

        <section className="card" aria-label="圧縮の方式">
          <Segmented legend="方式" value={method} disabled={running} onChange={change(setMethod)}
            options={[
              { value: 'structure', label: '文字を残す', note: '画像だけを圧縮（おすすめ）' },
              { value: 'raster', label: 'ページを画像化', note: '文字が多いPDFも小さくしやすい' },
            ]} />
          {method === 'raster' && (
            <p className="notice bad" role="alert">
              すべてのページが画像になります。文字の検索・コピー、リンク、しおり、入力フォーム、読み上げは使えなくなります。
              文字だけのPDFは、かえって大きくなることがあります。
            </p>
          )}
          {nothingToDo && (
            <p className="notice">このPDFには圧縮できる画像がないため、この方式ではほとんど小さくなりません。</p>
          )}
          {method === 'structure' && structure.skipped > 0 && (
            <p className="hint">印刷用の色など、安全に圧縮できない画像{structure.skipped}枚は元のまま残します。</p>
          )}
          {structure.signed && <p className="notice bad">電子署名付きのPDFです。圧縮すると署名は無効になります。</p>}
        </section>
      </div>

      <div className="column side">
        <section className="card" aria-label="容量と圧縮の設定">
          <h2>容量</h2>
          <CompressionPanel settings={settings} autoLevel={settings.auto ? estimate.level : null}
            disabled={running || nothingToDo} onChange={change(setSettings)} />
        </section>
        <SizeBoard originalLabel="元のPDF" originalBytes={file.size} targetBytes={settings.targetBytes} count={job.items.length}
          estimate={nothingToDo ? { bytes: Math.min(structure.overhead, file.size), level: null, measured: 0, probing: false } : estimate}
          actualBytes={state.status === 'done' ? state.outcome.blob.size : null} />
        <JobPanel state={state} fileName={fileName} onFileName={setFileName} fallbackName="圧縮済み" action="PDFを圧縮"
          unit={method === 'raster' ? 'ページ' : '枚の画像'} ready={!loading} original={file}
          summary={estimate.bytes === null ? '容量を測定中' : `予想 約${formatBytes(estimate.bytes)}`}
          onStart={() => run()} onReset={reset}
          advice={() => settings.auto || nothingToDo ? (
            <div className="advice">
              <p>
                {method === 'structure'
                  ? '画像を下限まで圧縮しても届きません。残りの容量は、文字のフォントや図形など画像以外のデータです。'
                  : `文字が読める下限まで圧縮しても、${doc.numPages}ページではこの容量に収まりません。`}
              </p>
              <ul>
                <li>目標容量を大きくする</li>
                <li>ページを分けて、2つ以上のPDFとして提出する</li>
                {method === 'structure' && <li>ページを画像化する（文字の検索・コピーやリンクは失われます）</li>}
              </ul>
              {method === 'structure' && (
                <button type="button" className="button" onClick={() => {
                  setMethod('raster')
                  run('raster')
                }}>ページを画像化して作り直す</button>
              )}
            </div>
          ) : (
            <div className="advice">
              <p>圧縮率を手動で指定しているため、目標容量には合わせていません。</p>
              <button type="button" className="button" onClick={() => {
                const s = { ...settings, auto: true, custom: null }
                setSettings(s)
                run(method, s)
              }}>目標に合わせて作り直す</button>
            </div>
          )} />
      </div>
    </div>
  )
}
