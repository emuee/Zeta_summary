import type { CompressItem } from './compress'
import { encoderPool } from './encoderPool'
import { readImageInfo } from './imageInfo'

export interface Photo extends CompressItem {
  name: string
  file: File
  takenAt: string | null
  /** 向きを直したあとの寸法 */
  width: number
  height: number
  /** 利用者が指定した時計回りの回転回数 */
  turns: number
  thumbUrl: string
}

const REASONS = {
  heic: 'HEIC形式には対応していません。iPhoneの「設定 → カメラ → フォーマット」を「互換性優先」にするか、JPEGに変換してください',
  unknown: 'JPG・PNG・WebP以外のファイルです',
}

let nextId = 1

export async function loadPhoto(file: File): Promise<Photo> {
  if (!file.size) throw new Error('ファイルの中身が空です')
  const info = await readImageInfo(file)
  if (info.format === 'heic' || info.format === 'unknown') throw new Error(REASONS[info.format])
  let result
  try {
    result = await encoderPool.run({
      getSource: () => file,
      // 寸法が分かる前なので、大きめの写真とみなして同時処理数を抑える
      pixels: info.lossless ? info.lossless.width * info.lossless.height : 16_000_000,
      request: { outputs: [{ maxLong: 320, quality: 0.8 }], grayscale: false, sizesOnly: false },
    })
  } catch {
    throw new Error('画像が壊れているか、大きすぎて開けません')
  }
  return {
    id: `photo-${nextId++}`,
    name: file.name,
    file,
    takenAt: info.takenAt,
    lossless: info.lossless,
    width: result.sourceWidth,
    height: result.sourceHeight,
    pixels: result.sourceWidth * result.sourceHeight,
    turns: 0,
    thumbUrl: URL.createObjectURL(result.outputs[0].blob!),
    curves: {},
    getSource: () => file,
  }
}
