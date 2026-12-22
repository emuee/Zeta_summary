/** PDFのFlate画像に掛かっている予測符号を戻す。対応外の値なら null。 */
export function unpredict(
  data: Uint8Array, predictor: number, colors: number, bits: number, columns: number,
): Uint8Array | null {
  if (predictor === 1) return data
  const bpp = Math.max(1, (colors * bits) >> 3)
  const stride = Math.ceil((colors * bits * columns) / 8)
  if (predictor === 2) {
    if (bits !== 8) return null
    const out = data.slice()
    for (let row = 0; row + stride <= out.length; row += stride) {
      for (let i = bpp; i < stride; i++) out[row + i] += out[row + i - bpp]
    }
    return out
  }
  if (predictor < 10 || predictor > 15) return null
  const rows = Math.floor(data.length / (stride + 1))
  const out = new Uint8Array(rows * stride)
  for (let y = 0; y < rows; y++) {
    const filter = data[y * (stride + 1)]
    const src = y * (stride + 1) + 1
    const at = y * stride
    for (let i = 0; i < stride; i++) {
      const left = i >= bpp ? out[at + i - bpp] : 0
      const up = y ? out[at + i - stride] : 0
      const corner = y && i >= bpp ? out[at + i - stride - bpp] : 0
      let add = 0
      if (filter === 1) add = left
      else if (filter === 2) add = up
      else if (filter === 3) add = (left + up) >> 1
      else if (filter === 4) {
        const p = left + up - corner
        const dl = Math.abs(p - left)
        const du = Math.abs(p - up)
        const dc = Math.abs(p - corner)
        add = dl <= du && dl <= dc ? left : du <= dc ? up : corner
      } else if (filter !== 0) return null
      out[at + i] = data[src + i] + add
    }
  }
  return out
}
