import { formatBytes } from '../lib/format'
import type { Estimate } from '../useEstimate'

interface Props {
  originalLabel: string
  originalBytes: number
  targetBytes: number | null
  estimate: Estimate
  /** 完成後の実測値。あれば推定の代わりに表示する */
  actualBytes: number | null
  count: number
}

/** 元の容量・予想（または実測）・目標を1本の目盛りで比べる黒板。 */
export function SizeBoard({ originalLabel, originalBytes, targetBytes, estimate, actualBytes, count }: Props) {
  const measured = actualBytes !== null
  const bytes = actualBytes ?? estimate.bytes
  const scale = Math.max(originalBytes, targetBytes ?? 0, bytes ?? 0) * 1.04
  const percent = (n: number) => `${(n / scale) * 100}%`
  const over = bytes !== null && targetBytes !== null && bytes > targetBytes
  const change = bytes === null ? null : Math.round((1 - bytes / originalBytes) * 100)

  return (
    <section className={`board${over ? ' over' : ''}`} aria-label="容量" data-testid="size-board">
      <p className="board-main">
        <span>{measured ? '完成したPDF（実測）' : '圧縮後の予想容量'}</span>
        <strong data-testid="board-bytes">
          {bytes === null ? '測定中…' : `${measured ? '' : '約'}${formatBytes(bytes)}`}
        </strong>
      </p>
      <div className="gauge" aria-hidden="true">
        <div className="gauge-original" style={{ width: percent(originalBytes) }} />
        <div className="gauge-fill" style={{ width: bytes === null ? 0 : percent(bytes) }} />
        {targetBytes !== null && <div className="gauge-target" style={{ left: percent(targetBytes) }} />}
      </div>
      <dl>
        <div><dt>{originalLabel}</dt><dd>{formatBytes(originalBytes)}</dd></div>
        <div>
          <dt>{measured ? '削減率' : '予想削減率'}</dt>
          <dd>{change === null ? '—' : change < 0 ? `${-change}%増加` : `${measured ? '' : '約'}${change}%`}</dd>
        </div>
        <div><dt>目標容量</dt><dd>{targetBytes === null ? 'なし' : formatBytes(targetBytes)}</dd></div>
      </dl>
      {over && !measured && <p className="board-note strong">この設定では目標を超える見込みです</p>}
      {!measured && (
        <p className="board-note">
          {estimate.measured > 0
            ? `推定値です。${count}枚中${estimate.measured}枚を実際に圧縮して計算しています${estimate.probing ? '（測定中）' : ''}。`
            : bytes === null ? '画像を実際に圧縮して測っています。' : '推定値です。元の画像データをそのまま使います。'}
        </p>
      )}
    </section>
  )
}
