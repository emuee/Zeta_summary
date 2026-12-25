import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { CompressOutcome } from '../lib/compress'
import { formatBytes, formatDuration, toPdfFileName } from '../lib/format'
import { isHosted, saveViaHost } from '../lib/hostSave'
import { approxDpi } from '../lib/ladder'
import type { ProgressState } from '../lib/progress'
import type { JobState } from '../useJob'
import { PdfPreview } from './PdfPreview'

interface Props {
  state: JobState
  fileName: string
  onFileName: (name: string) => void
  fallbackName: string
  /** 作成ボタンの文言 */
  action: string
  ready: boolean
  unit: string
  /** スマートフォン下部バーに出す一言 */
  summary: string
  /** 目標に届かなかったときの代替案 */
  advice?: (outcome: CompressOutcome) => ReactNode
  original?: Blob
  onStart: () => void
  onReset: () => void
}

export function JobPanel(props: Props) {
  const { state, fileName, onFileName, action, ready, unit, onStart, onReset } = props
  const finalName = toPdfFileName(fileName, props.fallbackName)
  const section = useRef<HTMLElement>(null)
  const running = state.status === 'running'
  const done = state.status === 'done'

  useEffect(() => {
    if (running || done) section.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
  }, [running, done])

  const url = useObjectUrl(done ? state.outcome.blob : null)
  const missed = done && !state.outcome.met
  const [saveMessage, setSaveMessage] = useState('')
  const saveLabel = missed ? '目標を超えたままダウンロード' : 'ダウンロード'
  const saveClass = missed ? 'button' : 'button primary'
  const download = done && isHosted ? (
    <button type="button" className={saveClass}
      onClick={() => saveViaHost(state.outcome.blob, finalName).then(setSaveMessage)}>{saveLabel}</button>
  ) : url && (
    <a className={saveClass} href={url} download={finalName}>{saveLabel}</a>
  )

  return (
    <section className="card" ref={section} aria-label="ファイル名と作成">
      <div className="field">
        <label htmlFor={`name-${unit}`}>ファイル名</label>
        <div className="with-unit wide">
          <input id={`name-${unit}`} value={fileName} maxLength={120} autoComplete="off" enterKeyHint="done"
            onChange={(e) => onFileName(e.target.value)} />
          <span>.pdf</span>
        </div>
        {finalName !== `${fileName}.pdf` && <p className="hint">「{finalName}」として保存します</p>}
      </div>

      {(state.status === 'idle' || state.status === 'error') && (
        <>
          {state.status === 'error' && (
            <p className="notice bad" role="alert">作成できませんでした：{state.message}</p>
          )}
          <button type="button" className="button primary large" disabled={!ready} onClick={onStart}>{action}</button>
        </>
      )}
      {running && <Progress progress={state.progress} unit={unit} onCancel={onReset} />}
      {done && (
        <div className="result" data-testid="result">
          <p className={missed ? 'notice bad' : 'notice good'} role="status">
            {missed
              ? `目標の${formatBytes(state.outcome.targetBytes!)}以下にできませんでした。実測は${formatBytes(state.outcome.blob.size)}です。`
              : `PDFが完成しました。${formatBytes(state.outcome.blob.size)}（実測）・${state.pageCount}ページ`}
          </p>
          {missed && props.advice?.(state.outcome)}
          <div className="button-row">
            {download}
            <ShareButton blob={state.outcome.blob} name={finalName} />
          </div>
          {saveMessage && <p className="notice" role="status">{saveMessage}</p>}
          <p className="hint">{describe(state.outcome, unit)}</p>
          <PdfPreview blob={state.outcome.blob} original={props.original} />
          <button type="button" className="text-button" onClick={onReset}>設定に戻ってやり直す</button>
        </div>
      )}

      {/* スマートフォンでは、どこまでスクロールしていても次の操作に手が届くようにする */}
      <div className="bottom-bar">
        {running ? (
          <>
            <span>{state.progress ? `進捗${Math.floor(state.progress.ratio * 100)}％` : '準備中'}</span>
            <button type="button" className="button" onClick={onReset}>中止</button>
          </>
        ) : done ? (
          <><span>{formatBytes(state.outcome.blob.size)}（実測）</span>{download}</>
        ) : (
          <>
            <span>{props.summary}</span>
            <button type="button" className="button primary" disabled={!ready} onClick={onStart}>{action}</button>
          </>
        )}
      </div>
    </section>
  )
}

function describe({ params, untouched, passes }: CompressOutcome, unit: string): string {
  const retry = passes > 1 ? `目標に合わせて${passes}回圧縮し直しました。` : ''
  if (!params) return `画質を落とさず、元のデータをそのまま使いました。${retry}`
  return (
    `長辺${params.maxLong}pxまで・JPEG品質${Math.round(params.quality * 100)}（A4で約${approxDpi(params.maxLong)}dpi）。` +
    (untouched ? `${untouched}${unit}は元データのほうが小さいため、そのまま使いました。` : '') + retry
  )
}

const PHASE = {
  analyze: () => '画像を測定しています',
  encode: (pass: number) => (pass > 1 ? `目標に合わせて再調整しています（${pass}回目）` : '画像を圧縮しています'),
  assemble: () => 'PDFを組み立てています',
}

function Progress({ progress: p, unit, onCancel }: { progress: ProgressState | null; unit: string; onCancel: () => void }) {
  // 次の1枚が終わるまでの間も、経過した分だけ残り時間を減らして見せる
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(performance.now()), 500)
    return () => clearInterval(timer)
  }, [])
  const percent = Math.floor((p?.ratio ?? 0) * 100)
  const eta = p?.eta == null ? null : p.eta - Math.max(0, now - p.at) / 1000
  return (
    <div className="progress" data-testid="progress">
      <p className="progress-phase" role="status">{p ? PHASE[p.phase](p.pass) : '準備しています'}</p>
      <progress max={100} value={percent} aria-label="進捗" />
      <p className="progress-detail">
        <span>進捗{percent}％</span>
        <span>{p ? `${p.total}${unit}中${p.done}${unit}を処理済み` : '—'}</span>
        <span>{eta === null ? '残り時間を計算中' : eta < 1 ? 'まもなく完了' : `残り${formatDuration(eta)}`}</span>
      </p>
      <button type="button" className="button" onClick={onCancel}>中止</button>
    </div>
  )
}

function ShareButton({ blob, name }: { blob: Blob; name: string }) {
  const touch = matchMedia('(pointer: coarse)').matches
  const file = touch ? new File([blob], name, { type: 'application/pdf' }) : null
  if (!file || !navigator.canShare?.({ files: [file] })) return null
  return (
    <button type="button" className="button" onClick={() => navigator.share({ files: [file] }).catch(() => {})}>
      共有・アプリに保存
    </button>
  )
}

export function useObjectUrl(blob: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!blob) return
    const u = URL.createObjectURL(blob)
    setUrl(u)
    return () => {
      setUrl(null)
      URL.revokeObjectURL(u)
    }
  }, [blob])
  return url
}
