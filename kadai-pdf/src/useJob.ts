import { useCallback, useRef, useState } from 'react'
import type { CompressOutcome } from './lib/compress'
import type { ProgressState } from './lib/progress'

export type JobState =
  | { status: 'idle' }
  | { status: 'running'; progress: ProgressState | null }
  | { status: 'done'; outcome: CompressOutcome; pageCount: number }
  | { status: 'error'; message: string }

/** 時間のかかる圧縮処理の、実行・中止・結果を管理する。 */
export function useJob() {
  const [state, setState] = useState<JobState>({ status: 'idle' })
  const controller = useRef<AbortController | null>(null)

  const start = useCallback(
    async (
      pageCount: number,
      work: (signal: AbortSignal, onProgress: (p: ProgressState) => void) => Promise<CompressOutcome>,
    ) => {
      controller.current?.abort()
      const c = (controller.current = new AbortController())
      const update = (next: JobState) => {
        if (controller.current === c && !c.signal.aborted) setState(next)
      }
      setState({ status: 'running', progress: null })
      try {
        const outcome = await work(c.signal, (progress) => update({ status: 'running', progress }))
        update({ status: 'done', outcome, pageCount })
      } catch (error) {
        c.signal.aborted || console.error(error)
        update({
          status: 'error',
          message: error instanceof Error && error.message ? error.message : '原因不明のエラーが発生しました',
        })
      }
    },
    [],
  )
  /** 実行中なら中止し、結果も消す */
  const reset = useCallback(() => {
    controller.current?.abort()
    setState({ status: 'idle' })
  }, [])
  return { state, start, reset }
}
