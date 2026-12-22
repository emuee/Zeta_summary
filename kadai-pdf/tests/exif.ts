/** テスト用：JPEGに向き・撮影日時・位置情報(ダミー)入りのEXIFを差し込む。 */
export function buildTiff(options: { orientation?: number; date?: string; digitized?: string }): Uint8Array {
  const bytes: number[] = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8]
  const u16 = (n: number) => [n >> 8, n & 255]
  const u32 = (n: number) => [0, 0, ...u16(n)]
  const dates = [[0x9003, options.date], [0x9004, options.digitized]].filter((d) => d[1]) as [number, string][]
  const subAt = 8 + 2 + 2 * 12 + 4
  const textAt = subAt + 2 + dates.length * 12 + 4
  bytes.push(...u16(2), ...u16(0x0112), ...u16(3), ...u32(1), ...u16(options.orientation ?? 1), 0, 0)
  bytes.push(...u16(0x8769), ...u16(4), ...u32(1), ...u32(subAt), ...u32(0))
  bytes.push(...u16(dates.length))
  dates.forEach(([tag], i) => bytes.push(...u16(tag), ...u16(2), ...u32(20), ...u32(textAt + i * 20)))
  bytes.push(...u32(0))
  for (const [, text] of dates) bytes.push(...Buffer.from(`${text}\0`, 'latin1'))
  return Uint8Array.from(bytes)
}

export function withExif(jpeg: Uint8Array, options: Parameters<typeof buildTiff>[0]): Buffer {
  const tiff = buildTiff(options)
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff, Buffer.from('GPS-SECRET')])
  const head = Buffer.from([0xff, 0xd8, 0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 255])
  return Buffer.concat([head, body, jpeg.subarray(2)])
}
