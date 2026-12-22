import { encodeImage, type EncodeRequest, type EncodeResult, type Source } from './encodeCore'

interface Task {
  request: Omit<EncodeRequest, 'source'>
  getSource: () => Source | Promise<Source>
  pixels: number
  signal?: AbortSignal
  resolve: (r: EncodeResult) => void
  reject: (e: unknown) => void
}

/** 同時に展開してよい画素数。1200万画素の写真なら4枚＝約200MBに相当 */
const MAX_PIXELS_IN_FLIGHT = 50_000_000

const canUseWorker = (() => {
  try {
    const c = new OffscreenCanvas(1, 1)
    return typeof Worker !== 'undefined' && !!c.getContext('2d') && 'convertToBlob' in c
  } catch {
    return false
  }
})()

/** 画像処理の待ち行列。同時処理数と使用メモリを抑える。 */
class EncoderPool {
  private urgent: Task[] = []
  private background: Task[] = []
  private idle: Worker[] = []
  private running = 0
  private pixelsInFlight = 0
  private readonly size = canUseWorker
    ? Math.max(1, Math.min(matchMedia('(pointer: coarse)').matches ? 2 : 4, (navigator.hardwareConcurrency || 2) - 1))
    : 1

  run(options: {
    getSource: () => Source | Promise<Source>
    pixels: number
    request: Omit<EncodeRequest, 'source'>
    signal?: AbortSignal
    background?: boolean
  }): Promise<EncodeResult> {
    return new Promise((resolve, reject) => {
      const { getSource, pixels, request, signal } = options
      const queue = options.background ? this.background : this.urgent
      queue.push({ request, getSource, pixels, signal, resolve, reject })
      this.next()
    })
  }

  private next() {
    while (this.running < this.size) {
      const queue = this.urgent.length ? this.urgent : this.background
      const task = queue[0]
      if (!task) return
      if (task.signal?.aborted) {
        queue.shift()
        task.reject(task.signal.reason)
        continue
      }
      // 巨大な画像は1枚ずつ処理する
      if (this.running > 0 && this.pixelsInFlight + task.pixels > MAX_PIXELS_IN_FLIGHT) return
      queue.shift()
      this.running++
      this.pixelsInFlight += task.pixels
      this.execute(task)
        .then(task.resolve, task.reject)
        .finally(() => {
          this.running--
          this.pixelsInFlight -= task.pixels
          this.next()
        })
    }
  }

  private async execute(task: Task): Promise<EncodeResult> {
    const source = await task.getSource()
    const request: EncodeRequest = { ...task.request, source }
    if (!canUseWorker) {
      return encodeImage(request, (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h }))
    }
    const worker =
      this.idle.pop() ?? new Worker(new URL('./encode.worker.ts', import.meta.url), { type: 'module' })
    return new Promise((resolve, reject) => {
      const stop = (error: unknown) => {
        worker.terminate()
        cleanup()
        reject(error)
      }
      const onAbort = () => stop(task.signal!.reason)
      const cleanup = () => {
        worker.onmessage = worker.onerror = null
        task.signal?.removeEventListener('abort', onAbort)
      }
      worker.onmessage = ({ data }) => {
        cleanup()
        this.idle.push(worker)
        if (data.ok) resolve(data.result)
        else reject(new Error(data.message))
      }
      worker.onerror = () => stop(new Error('画像処理が停止しました（メモリ不足の可能性）'))
      if (task.signal?.aborted) return onAbort()
      task.signal?.addEventListener('abort', onAbort)
      const transfer: Transferable[] =
        source instanceof Blob ? [] : source instanceof ImageBitmap ? [source] : [source.rgba.buffer]
      worker.postMessage(request, transfer)
    })
  }
}

export const encoderPool = new EncoderPool()
