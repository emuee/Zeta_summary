import { encodeImage, type EncodeRequest } from './encodeCore'

const scope = self as unknown as { onmessage: (e: MessageEvent<EncodeRequest>) => void; postMessage(m: unknown): void }

scope.onmessage = async (event) => {
  try {
    scope.postMessage({ ok: true, result: await encodeImage(event.data, (w, h) => new OffscreenCanvas(w, h)) })
  } catch (error) {
    scope.postMessage({ ok: false, message: error instanceof Error ? error.message : String(error) })
  }
}
