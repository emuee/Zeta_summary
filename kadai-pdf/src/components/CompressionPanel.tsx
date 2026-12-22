import { useState } from 'react'
import type { CompressSettings } from '../lib/compress'
import { MB, parseTargetMB } from '../lib/format'
import { approxDpi, mayBeUnreadable, paramsAt } from '../lib/ladder'
import { Segmented } from './Segmented'

export const DEFAULT_SETTINGS: CompressSettings = {
  auto: true, targetBytes: 15 * MB, priority: 'quality', level: 0.25, custom: null, grayscale: false,
}
const PRESETS = [5, 10, 15, 20]
/** 手動調整のとき、優先モードを選ぶと入る初期値 */
const PRIORITY_LEVEL = { quality: 0.25, size: 0.65 }

interface Props {
  settings: CompressSettings
  /** 自動調整で選ばれる見込みの強さ */
  autoLevel: number | null
  disabled: boolean
  allowGrayscale?: boolean
  onChange: (settings: CompressSettings) => void
}

export function CompressionPanel({ settings: s, autoLevel, disabled, allowGrayscale, onChange }: Props) {
  const [text, setText] = useState(s.targetBytes ? String(s.targetBytes / MB) : '')
  const invalid = text.trim() !== '' && parseTargetMB(text) === null
  const set = (patch: Partial<CompressSettings>) => onChange({ ...s, ...patch })
  const setTarget = (value: string) => {
    setText(value)
    const mb = parseTargetMB(value)
    set({ targetBytes: mb === null ? null : Math.floor(mb * MB) })
  }

  const level = s.auto ? autoLevel : s.level
  const params = !s.auto && s.custom ? s.custom : level === null ? null : paramsAt(level)
  const untouched = !s.custom && level !== null && level <= 0.005

  return (
    <div className="stack">
      <div className="field">
        <label htmlFor={`target-${allowGrayscale ? 'i' : 'p'}`}>目標容量</label>
        <div className="target-row">
          <div className="with-unit">
            <input id={`target-${allowGrayscale ? 'i' : 'p'}`} inputMode="decimal" value={text} disabled={disabled}
              placeholder="指定なし" aria-invalid={invalid} onChange={(e) => setTarget(e.target.value)} />
            <span>MB以下</span>
          </div>
          <div className="chips">
            {PRESETS.map((mb) => (
              <button key={mb} type="button" disabled={disabled} aria-pressed={parseTargetMB(text) === mb}
                onClick={() => setTarget(String(mb))}>{mb}MB</button>
            ))}
          </div>
        </div>
        {invalid && <p className="error-text">0より大きい数字を入力してください（例：15）</p>}
      </div>

      <Segmented legend="圧縮のしかた" disabled={disabled} value={s.auto ? 'auto' : 'manual'}
        options={[
          { value: 'auto', label: '自動', note: '目標容量に合わせる' },
          { value: 'manual', label: '手動', note: 'スライダーで決める' },
        ]}
        onChange={(v) => set({ auto: v === 'auto', level: v === 'manual' ? (autoLevel ?? s.level) : s.level })} />

      <Segmented legend="優先すること" disabled={disabled} value={s.priority}
        options={[
          { value: 'quality', label: '画質優先', note: s.auto ? '目標の範囲で最も高画質に' : '弱めに圧縮' },
          { value: 'size', label: '容量優先', note: s.auto ? '文字が読める範囲で小さく' : '強めに圧縮' },
        ]}
        onChange={(priority) => set({ priority, level: PRIORITY_LEVEL[priority] })} />

      <div className="field">
        <label htmlFor={`level-${allowGrayscale ? 'i' : 'p'}`} className="slider-label">
          <span>圧縮率</span>
          <span className="value">{level === null ? '測定中' : untouched ? '無圧縮' : `${s.auto ? '自動 ' : ''}${Math.round(level * 100)}%`}</span>
        </label>
        <input id={`level-${allowGrayscale ? 'i' : 'p'}`} type="range" min={0} max={100} step={1}
          disabled={disabled || (!s.auto && !!s.custom)} value={Math.round((level ?? 0) * 100)}
          onChange={(e) => set({ auto: false, level: Number(e.target.value) / 100 })} />
        <div className="slider-ends"><span>高画質</span><span>小さい容量</span></div>
        {params && (
          <p className="hint">
            {untouched
              ? '元の画像データをそのまま使います。'
              : `長辺${params.maxLong}pxまで・JPEG品質${Math.round(params.quality * 100)}（A4で約${approxDpi(params.maxLong)}dpi）`}
          </p>
        )}
        {params && !untouched && mayBeUnreadable(params) && (
          <p className="warn-text">小さな文字が読みづらくなる可能性があります。サムネイルを押すと仕上がりを確認できます。</p>
        )}
      </div>

      {!s.auto && (
        <div className="field">
          <label className="check">
            <input type="checkbox" checked={!!s.custom} disabled={disabled}
              onChange={(e) => set({ custom: e.target.checked ? paramsAt(s.level) : null })} />
            解像度とJPEG品質を別々に指定する
          </label>
          {s.custom && (
            <div className="custom-sliders">
              <label>
                <span className="slider-label"><span>解像度（長辺）</span><span className="value">{s.custom.maxLong}px</span></span>
                <input type="range" min={600} max={4096} step={8} value={s.custom.maxLong} disabled={disabled}
                  onChange={(e) => set({ custom: { ...s.custom!, maxLong: Number(e.target.value) } })} />
              </label>
              <label>
                <span className="slider-label"><span>JPEG品質</span><span className="value">{Math.round(s.custom.quality * 100)}</span></span>
                <input type="range" min={20} max={95} value={Math.round(s.custom.quality * 100)} disabled={disabled}
                  onChange={(e) => set({ custom: { ...s.custom!, quality: Number(e.target.value) / 100 } })} />
              </label>
            </div>
          )}
        </div>
      )}

      {allowGrayscale && (
        <label className="check">
          <input type="checkbox" checked={s.grayscale} disabled={disabled}
            onChange={(e) => set({ grayscale: e.target.checked })} />
          白黒にする（手書きノートなどを少し小さくできます）
        </label>
      )}
    </div>
  )
}
