export type Phase = 'analyze' | 'encode' | 'assemble'

export interface ProgressState {
  phase: Phase
  /** 目標に合わせた何回目の圧縮か */
  pass: number
  done: number
  total: number
  /** 完了した作業量の割合。総作業量は判明している分だけなので、再調整が入ると下がることがある */
  ratio: number
  /** 残り秒数。まだ計算できなければ null */
  eta: number | null
  /** eta を計算した時刻(ms) */
  at: number
}

/** 実際に終わった作業量と経過時間だけから、進捗と残り時間を出す。 */
export class ProgressTracker {
  private doneWork = 0
  private totalWork = 0
  /** 工程ごとの実績。測定と圧縮では同じ画像でも速さが違うので分けて測る */
  private readonly speed: Record<Phase, { work: number; seconds: number; count: number }> = {
    analyze: { work: 0, seconds: 0, count: 0 },
    encode: { work: 0, seconds: 0, count: 0 },
    assemble: { work: 0, seconds: 0, count: 0 },
  }
  private lastAt: number
  private state: Omit<ProgressState, 'ratio' | 'eta' | 'at'> = { phase: 'analyze', pass: 1, done: 0, total: 0 }

  constructor(
    private readonly emit: (s: ProgressState) => void,
    private readonly now: () => number = () => performance.now(),
  ) {
    this.lastAt = now()
  }

  plan(work: number) {
    this.totalWork += work
  }

  begin(phase: Phase, total: number, pass = 1) {
    this.state = { phase, pass, done: 0, total }
    this.lastAt = this.now()
    this.report()
  }

  advance(work: number, items = 1) {
    this.doneWork += work
    const speed = this.speed[this.state.phase]
    const now = this.now()
    speed.work += work
    speed.seconds += (now - this.lastAt) / 1000
    speed.count++
    this.lastAt = now
    this.state = { ...this.state, done: this.state.done + items }
    this.report()
  }

  private report() {
    // 今の工程の速さを優先し、まだ測れていなければ前の工程の速さで見積もる。
    // 1件目だけでは初期化の時間に引きずられるので、2件終わるまでは使わない
    const { analyze, encode } = this.speed
    const speed = [encode, analyze].find((s) => s.count >= 2 && s.seconds > 0)
    this.emit({
      ...this.state,
      ratio: this.totalWork ? Math.min(1, this.doneWork / this.totalWork) : 0,
      eta: speed ? (speed.seconds / speed.work) * (this.totalWork - this.doneWork) : null,
      at: this.now(),
    })
  }
}
