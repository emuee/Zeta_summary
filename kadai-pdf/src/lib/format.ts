/** 提出サイトの上限が 1000² と 1024² のどちらでも必ず収まるよう、小さい方で数える。 */
export const MB = 1_000_000

export function formatBytes(bytes: number): string {
  if (bytes >= MB) {
    const mb = bytes / MB
    return `${mb.toFixed(mb >= 100 ? 0 : mb >= 10 ? 1 : 2)}MB`
  }
  return `${Math.max(bytes > 0 ? 1 : 0, Math.round(bytes / 1000))}KB`
}

export function formatDuration(seconds: number): string {
  const s = Math.max(1, Math.round(seconds))
  return s < 60 ? `約${s}秒` : `約${Math.floor(s / 60)}分${s % 60 ? `${s % 60}秒` : ''}`
}

/** 目標容量の入力。全角数字も受け付け、使えない値は null。 */
export function parseTargetMB(text: string): number | null {
  const n = Number(text.normalize('NFKC').replace(/mb$/i, '').trim() || NaN)
  return Number.isFinite(n) && n > 0 && n <= 2000 ? n : null
}

const RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i

/** 入力をどのOSでも保存できるファイル名（.pdf付き）にする。 */
export function toPdfFileName(input: string, fallback = '課題'): string {
  let name = input
    .normalize('NFC')
    // 制御文字と、表示の向きを変えて拡張子を偽装できる文字は取り除く
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '')
    .replace(/[\\/:*?"<>|]/g, '_')
    .trim()
    .replace(/(\.pdf)+$/i, '')
    .replace(/^[.\s]+|[.\s]+$/g, '')
  name = [...name].slice(0, 80).join('').trim()
  if (!name) name = fallback
  if (RESERVED.test(name)) name = `_${name}`
  return `${name}.pdf`
}
