import { readFile } from 'node:fs/promises'
import { expect, type Locator, type Page } from '@playwright/test'
import { PDFDocument } from 'pdf-lib'
import { OPS, getDocument, type PDFDocumentProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'

export interface Upload { name: string; mimeType: string; buffer: Buffer }

/** 文字と写真風ノイズの入った画像をブラウザで作る。左上だけ赤い四角なので向きを判定できる。 */
export async function makeImage(page: Page, o: {
  w: number; h: number; type?: string; quality?: number; noise?: number; transparent?: boolean; seed?: number
}): Promise<Buffer> {
  const base64 = await page.evaluate(async ({ w, h, type = 'image/jpeg', quality = 0.95, noise = 40, transparent, seed = 1 }) => {
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    const ctx = canvas.getContext('2d')!
    if (!transparent) {
      const g = ctx.createLinearGradient(0, 0, w, h)
      g.addColorStop(0, '#f5efe0')
      g.addColorStop(1, `hsl(${(seed * 47) % 360} 40% 75%)`)
      ctx.fillStyle = g
      ctx.fillRect(0, 0, w, h)
      if (noise) {
        const tile = new ImageData(512, 512)
        let s = seed * 7919
        for (let i = 0; i < tile.data.length; i += 4) {
          s = (s * 1103515245 + 12345) & 0x7fffffff
          tile.data[i] = tile.data[i + 1] = tile.data[i + 2] = (s >> 16) & 255
          tile.data[i + 3] = noise
        }
        const t = new OffscreenCanvas(512, 512)
        t.getContext('2d')!.putImageData(tile, 0, 0)
        ctx.fillStyle = ctx.createPattern(t, 'repeat')!
        ctx.fillRect(0, 0, w, h)
      }
    }
    ctx.fillStyle = '#222'
    const size = Math.round(Math.max(w, h) / 70)
    ctx.font = `${size}px sans-serif`
    for (let y = h * 0.3; y < h * 0.95; y += size * 1.8) ctx.fillText('課題の解答：微分積分学 x²+2x+1=0 の解を求めよ。', w * 0.05, y)
    ctx.fillStyle = '#f00'
    ctx.fillRect(0, 0, w / 4, h / 4)
    const blob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!), type, quality))
    const bytes = new Uint8Array(await blob.arrayBuffer())
    let out = ''
    for (let i = 0; i < bytes.length; i += 32768) out += String.fromCharCode(...bytes.subarray(i, i + 32768))
    return btoa(out)
  }, o)
  return Buffer.from(base64, 'base64')
}

export const file = (name: string, buffer: Buffer): Upload => ({
  name, buffer,
  mimeType: name.endsWith('.pdf') ? 'application/pdf' : name.endsWith('.png') ? 'image/png' : name.endsWith('.webp') ? 'image/webp' : 'image/jpeg',
})

export const panel = (page: Page) => page.locator('main:visible')

export async function upload(page: Page, files: Upload[]) {
  // 50MBを超えるとPlaywrightが受け付けないため、分けて渡す
  let batch: Upload[] = []
  let size = 0
  const send = async () => {
    await panel(page).locator('input[type=file]').setInputFiles(batch)
    await expect(panel(page).getByText(/読み込んでいます/)).toHaveCount(0, { timeout: 60_000 })
    batch = []
    size = 0
  }
  for (const f of files) {
    if (size + f.buffer.length > 45e6) await send()
    batch.push(f)
    size += f.buffer.length
  }
  await send()
}

export const names = (page: Page) => page.locator('.photo').evaluateAll((l) => l.map((e) => (e as HTMLElement).dataset.name))

export async function create(page: Page) {
  await panel(page).locator('.button.large').click()
  await expect(panel(page).getByTestId('result')).toBeVisible({ timeout: 110_000 })
}

export async function download(page: Page) {
  const link: Locator = panel(page).getByTestId('result').locator('a[download]')
  const [d] = await Promise.all([page.waitForEvent('download'), link.click()])
  const bytes = await readFile(await d.path())
  return { name: d.suggestedFilename(), bytes, pdf: await PDFDocument.load(bytes, { updateMetadata: false }) }
}

export const openWithPdfjs = (bytes: Buffer): Promise<PDFDocumentProxy> =>
  getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise

/** 出力PDFをプレビューで描画し、赤い四角がある隅を返す（向きの確認） */
export async function redCorner(page: Page): Promise<string> {
  const canvas = panel(page).getByTestId('preview-page').locator('canvas')
  await expect(canvas).toBeVisible()
  return canvas.evaluate((c: HTMLCanvasElement) => {
    const ctx = c.getContext('2d')!
    const w = c.width
    const h = c.height
    // 用紙の余白を避けて、画像がある範囲を求める
    const at = (x: number, y: number) => [...ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data]
    const filled = ([r, g, b]: number[]) => r + g + b < 755
    let top = 0
    while (top < h / 2 && !filled(at(w / 2, top)) && !filled(at(w * 0.05, top)) && !filled(at(w * 0.95, top))) top++
    const bottom = h - top
    const hit = []
    for (const [name, x, y] of [['左上', 0.08, top + (bottom - top) * 0.08], ['右上', 0.92, top + (bottom - top) * 0.08],
      ['左下', 0.08, top + (bottom - top) * 0.92], ['右下', 0.92, top + (bottom - top) * 0.92]] as const) {
      const [r, g, b] = at(w * x, y)
      if (r > 200 && g < 60 && b < 60) hit.push(name)
    }
    return hit.join()
  })
}

export { OPS }
