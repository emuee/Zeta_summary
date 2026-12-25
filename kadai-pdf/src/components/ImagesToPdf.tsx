import { useMemo, useRef, useState } from 'react'
import { compress, type CompressSettings } from '../lib/compress'
import { formatBytes } from '../lib/format'
import { paramsAt, LOSSLESS_LEVEL } from '../lib/ladder'
import { buildPdf, type PageLayout, type PageOrientation, type PageSizeName } from '../lib/pdfWriter'
import { loadPhoto, type Photo } from '../lib/photos'
import { sortItems, type SortMode } from '../lib/sort'
import { useEstimate } from '../useEstimate'
import { useJob } from '../useJob'
import { CompressionPanel, DEFAULT_SETTINGS } from './CompressionPanel'
import { Dropzone } from './Dropzone'
import { JobPanel } from './JobPanel'
import { PhotoDialog } from './PhotoDialog'
import { PhotoList } from './PhotoList'
import { SizeBoard } from './SizeBoard'

const SORT_LABELS: Record<SortMode, string> = {
  manual: '手動', 'name-asc': 'ファイル名（昇順）', 'name-desc': 'ファイル名（降順）',
  'date-asc': '撮影日時（古い順）', 'date-desc': '撮影日時（新しい順）',
}

export function ImagesToPdf({ active }: { active: boolean }) {
  const [photos, setPhotos] = useState<Photo[]>([])
  const [sort, setSort] = useState<SortMode>('manual')
  const [layout, setLayout] = useState<PageLayout>({ size: 'A4', orientation: 'auto', marginMm: 0 })
  const [settings, setSettings] = useState<CompressSettings>(DEFAULT_SETTINGS)
  const [fileName, setFileName] = useState('課題')
  const [loading, setLoading] = useState<{ done: number; total: number } | null>(null)
  const [failures, setFailures] = useState<{ name: string; reason: string }[]>([])
  const [preview, setPreview] = useState<Photo | null>(null)
  const [confirming, setConfirming] = useState(false)
  const sortRef = useRef(sort)
  sortRef.current = sort
  const { state, start, reset } = useJob()
  const running = state.status === 'running'

  const overhead = useMemo(
    () => 400 + photos.reduce((n, p) => n + 620 + (p.lossless?.icc?.data.length ?? 0), 0), [photos])
  const estimate = useEstimate(photos, settings, overhead, active && !running && !loading)
  const originalBytes = photos.reduce((n, p) => n + p.file.size, 0)
  const undated = photos.filter((p) => !p.takenAt).length

  /** 画像や設定を変えたら、できあがったPDFは古くなるので消す */
  const change = <T,>(setter: (v: T) => void) => (value: T) => {
    reset()
    setter(value)
  }
  const updatePhotos = change<Photo[] | ((p: Photo[]) => Photo[])>(setPhotos)

  const addFiles = async (files: File[]) => {
    reset()
    setFailures([])
    setLoading({ done: 0, total: files.length })
    // 同時に開くのは4枚まで。結果は選んだ順に一覧へ加える
    let next = 0
    const slots: (Photo | null)[] = []
    let shown = 0
    const worker = async () => {
      while (next < files.length) {
        const i = next++
        try {
          slots[i] = await loadPhoto(files[i])
        } catch (error) {
          slots[i] = null
          setFailures((f) => [...f, { name: files[i].name, reason: (error as Error).message }])
        }
        const ready: Photo[] = []
        while (slots[shown] !== undefined) {
          const p = slots[shown++]
          if (p) ready.push(p)
        }
        if (ready.length) setPhotos((p) => sortItems([...p, ...ready], sortRef.current))
        setLoading((l) => l && { ...l, done: l.done + 1 })
      }
    }
    await Promise.all(Array.from({ length: 4 }, worker))
    setLoading(null)
  }

  const remove = (id: string) => {
    const photo = photos.find((p) => p.id === id)
    if (photo) URL.revokeObjectURL(photo.thumbUrl)
    updatePhotos((list) => list.filter((p) => p.id !== id))
  }
  const clear = () => {
    if (!confirming) {
      setConfirming(true)
      setTimeout(() => setConfirming(false), 4000)
      return
    }
    setConfirming(false)
    photos.forEach((p) => URL.revokeObjectURL(p.thumbUrl))
    updatePhotos([])
    setFailures([])
  }

  const create = (s = settings) =>
    start(photos.length, (signal, onProgress) =>
      compress({
        items: photos, settings: s, overhead, signal, onProgress,
        assemble: (images) => buildPdf(images.map((image, i) => ({ image, turns: photos[i].turns, layout }))),
      }))
  const recreate = (patch: Partial<CompressSettings>) => {
    const s = { ...settings, ...patch }
    setSettings(s)
    create(s)
  }

  const level = settings.auto ? (estimate.level ?? 0.5) : settings.level
  const previewParams = !settings.auto && settings.custom ? settings.custom : level <= LOSSLESS_LEVEL ? null : paramsAt(level)
  const accept = 'image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp'

  const status = (
    <>
      {loading && <p className="notice" role="status">画像を読み込んでいます（{loading.total}枚中{loading.done}枚）</p>}
      {failures.length > 0 && (
        <div className="notice bad" role="alert">
          <p>{failures.length}件のファイルを追加できませんでした。</p>
          <ul>{failures.slice(0, 5).map((f, i) => <li key={i}>{f.name}：{f.reason}</li>)}</ul>
          {failures.length > 5 && <p>ほか{failures.length - 5}件</p>}
        </div>
      )}
    </>
  )

  if (!photos.length) {
    return (
      <div className="start">
        <h2>写真を選ぶだけで、提出できるサイズのPDFに</h2>
        <p>複数の画像を並べ替えて1つのPDFにまとめ、15MB以下など指定した容量に自動で合わせます。</p>
        <Dropzone accept={accept} multiple active={active} disabled={!!loading} label="画像を選ぶ" onFiles={addFiles}>
          <p className="desktop-only">または、ここに画像をドラッグ＆ドロップ</p>
          <p className="hint">JPG・PNG・WebP／まとめて選択できます</p>
        </Dropzone>
        {status}
      </div>
    )
  }

  return (
    <div className="workspace">
      <div className="column">
        <section className="card" aria-label="画像の一覧と並べ替え">
          <div className="card-head">
            <h2>画像 {photos.length}枚</h2>
            <button type="button" className="text-button" disabled={running || !!loading} onClick={clear}>{confirming ? 'もう一度押すとすべて外します' : 'すべて外す'}</button>
          </div>
          <Dropzone accept={accept} multiple compact active={active} disabled={running || !!loading} label="画像を追加" onFiles={addFiles}>
            <label className="sort">
              <span>並び順</span>
              <select value={sort} disabled={running} onChange={(e) => {
                const mode = e.target.value as SortMode
                setSort(mode)
                updatePhotos((p) => sortItems(p, mode))
              }}>
                {Object.entries(SORT_LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
          </Dropzone>
          {status}
          {sort.startsWith('date') && undated > 0 && (
            <p className="notice" role="status">
              {undated === photos.length
                ? 'どの画像にも撮影日時の情報がないため、並び順は変わりません。ファイル名順か手動で並べ替えてください。'
                : `${undated}枚は撮影日時の情報がないため、最後に並べました。手動で動かせます。`}
            </p>
          )}
          <PhotoList photos={photos} disabled={running} onPreview={setPreview} onRemove={remove}
            onReorder={(p) => {
              setSort('manual')
              updatePhotos(p)
            }}
            onRotate={(id) => updatePhotos((l) => l.map((p) => (p.id === id ? { ...p, turns: (p.turns + 1) % 4 } : p)))} />
        </section>
      </div>

      <div className="column side">
        <section className="card" aria-label="ページの設定">
          <h2>ページ</h2>
          <div className="selects">
            <label>
              <span>サイズ</span>
              <select value={layout.size} disabled={running}
                onChange={(e) => change(setLayout)({ ...layout, size: e.target.value as PageSizeName })}>
                <option value="A4">A4</option><option value="B5">B5</option><option value="A3">A3</option>
                <option value="Letter">レター</option><option value="fit">画像に合わせる</option>
              </select>
            </label>
            <label>
              <span>向き</span>
              <select value={layout.orientation} disabled={running || layout.size === 'fit'}
                onChange={(e) => change(setLayout)({ ...layout, orientation: e.target.value as PageOrientation })}>
                <option value="auto">自動</option><option value="portrait">縦</option><option value="landscape">横</option>
              </select>
            </label>
            <label>
              <span>余白</span>
              <select value={layout.marginMm} disabled={running}
                onChange={(e) => change(setLayout)({ ...layout, marginMm: Number(e.target.value) })}>
                <option value={0}>なし</option><option value={5}>5mm</option><option value={10}>10mm</option><option value={20}>20mm</option>
              </select>
            </label>
          </div>
        </section>

        <section className="card" aria-label="容量と圧縮の設定">
          <h2>容量</h2>
          <CompressionPanel settings={settings} autoLevel={settings.auto ? estimate.level : null} disabled={running}
            allowGrayscale onChange={change(setSettings)} />
        </section>

        <SizeBoard originalLabel="元画像の合計" originalBytes={originalBytes} targetBytes={settings.targetBytes}
          estimate={estimate} count={photos.length} actualBytes={state.status === 'done' ? state.outcome.blob.size : null} />

        <JobPanel state={state} fileName={fileName} onFileName={setFileName} fallbackName="課題" action="PDFを作成" unit="枚"
          ready={!loading} summary={estimate.bytes === null ? '容量を測定中' : `予想 約${formatBytes(estimate.bytes)}`}
          onStart={() => create()} onReset={reset}
          advice={() => settings.auto ? (
            <div className="advice">
              <p>読める画質の下限まで圧縮しても、画像{photos.length}枚ではこの容量に収まりません。次の方法を試してください。</p>
              <ul>
                <li>目標容量を大きくする</li>
                <li>画像を減らすか、2つ以上のPDFに分けて提出する</li>
                <li>余白や背景を切り取った画像に差し替える</li>
              </ul>
              {!settings.grayscale && (
                <button type="button" className="button" onClick={() => recreate({ grayscale: true })}>白黒にして作り直す</button>
              )}
            </div>
          ) : (
            <div className="advice">
              <p>圧縮率を手動で指定しているため、目標容量には合わせていません。</p>
              <button type="button" className="button" onClick={() => recreate({ auto: true, custom: null })}>目標に合わせて作り直す</button>
            </div>
          )} />
      </div>
      {preview && <PhotoDialog photo={preview} params={previewParams} grayscale={settings.grayscale} onClose={() => setPreview(null)} />}
    </div>
  )
}
