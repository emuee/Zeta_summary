export type SortMode = 'manual' | 'name-asc' | 'name-desc' | 'date-asc' | 'date-desc'

interface Sortable {
  name: string
  /** "YYYY-MM-DDTHH:mm:ss.sss" 形式（文字列比較で時系列になる）。不明なら null */
  takenAt: string | null
}

const collator = new Intl.Collator('ja', { numeric: true, sensitivity: 'base' })
const splitName = (name: string) => {
  const n = name.normalize('NFKC')
  const dot = n.lastIndexOf('.')
  return dot > 0 ? [n.slice(0, dot), n.slice(dot)] : [n, '']
}

/** 数字を数として比べる自然順（1, 2, 10）。 */
export function compareNames(a: string, b: string): number {
  const [aBase, aExt] = splitName(a)
  const [bBase, bExt] = splitName(b)
  return collator.compare(aBase, bBase) || collator.compare(aExt, bExt)
}

export function sortItems<T extends Sortable>(items: readonly T[], mode: SortMode): T[] {
  const out = [...items]
  if (mode === 'manual') return out
  const sign = mode.endsWith('desc') ? -1 : 1
  if (mode.startsWith('name')) return out.sort((a, b) => sign * compareNames(a.name, b.name))
  // 撮影日時が不明な画像は、昇順・降順どちらでも最後に置く
  return out.sort((a, b) => {
    if (!a.takenAt || !b.takenAt) return Number(!a.takenAt) - Number(!b.takenAt)
    if (a.takenAt === b.takenAt) return compareNames(a.name, b.name)
    return sign * (a.takenAt < b.takenAt ? -1 : 1)
  })
}
