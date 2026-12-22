import { deflateSync } from 'node:zlib'
import { expect, test, type Page } from '@playwright/test'
import { PDFDocument, PDFName, PDFString, StandardFonts } from 'pdf-lib'
import { create, download, file, makeImage, openWithPdfjs, upload } from './helpers'

const MB = 1e6

/** 検索できる文字・リンク・写真・可逆画像・透過画像を含むPDF */
async function samplePdf(page: Page) {
  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (let n = 1; n <= 3; n++) {
    const p = doc.addPage([595, 842])
    const jpg = await doc.embedJpg(await makeImage(page, { w: 3000, h: 2250, seed: n, quality: 0.97 }))
    p.drawImage(jpg, { x: 50, y: 400, width: 495, height: 371 })
    p.drawText(`Searchable text page ${n}`, { x: 50, y: 350, font, size: 18 })
    p.node.set(PDFName.of('Annots'), doc.context.obj([doc.context.register(doc.context.obj({
      Type: 'Annot', Subtype: 'Link', Rect: [50, 340, 300, 370], Border: [0, 0, 0],
      A: { S: 'URI', URI: PDFString.of('https://example.com/') },
    }))]))
  }
  const transparent = await doc.embedPng(await makeImage(page, { w: 900, h: 700, type: 'image/png', transparent: true }))
  doc.getPage(1).drawImage(transparent, { x: 50, y: 50, width: 300, height: 233 })
  // 予測符号付きの可逆RGB画像
  const [w, h] = [600, 400]
  const rows = Buffer.alloc((w * 3 + 1) * h)
  for (let y = 0; y < h; y++) {
    rows[y * (w * 3 + 1)] = 1
    for (let x = 0; x < w * 3; x++) rows[y * (w * 3 + 1) + 1 + x] = x < 3 ? y & 255 : (x * y * 7 + (x ^ y)) & 7
  }
  const flate = doc.context.register(doc.context.stream(deflateSync(rows), {
    Type: 'XObject', Subtype: 'Image', Width: w, Height: h, ColorSpace: 'DeviceRGB', BitsPerComponent: 8, Filter: 'FlateDecode',
    DecodeParms: { Predictor: 15, Colors: 3, BitsPerComponent: 8, Columns: w },
  }))
  const third = doc.getPage(2)
  third.node.setXObject(PDFName.of('Raw'), flate)
  const { pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject } = await import('pdf-lib')
  third.pushOperators(pushGraphicsState(), concatTransformationMatrix(300, 0, 0, 200, 50, 50), drawObject('Raw'), popGraphicsState())
  return Buffer.from(await doc.save())
}

test.beforeEach(async ({ page }) => {
  await page.goto('./')
})
const openTab = (page: Page) => page.getByRole('tab', { name: 'PDFを圧縮' }).click()

test('文字を残す方式：目標以下になり、文字とリンクが残る', async ({ page }) => {
  const source = await samplePdf(page)
  await openTab(page)
  await upload(page, [file('レポート.pdf', source)])
  await page.getByRole('textbox', { name: '目標容量' }).fill('4')
  await create(page)
  const { name, bytes, pdf } = await download(page)
  console.log(`[実測] PDF ${(source.length / MB).toFixed(2)}MB → ${(bytes.length / MB).toFixed(2)}MB（目標4MB・文字を維持）`)
  expect(source.length).toBeGreaterThan(8 * MB)
  expect(name).toBe('レポート_圧縮.pdf')
  expect(bytes.length).toBeLessThanOrEqual(4 * MB)
  expect(bytes.length).toBeGreaterThan(3 * MB)
  expect(pdf.getPageCount()).toBe(3)
  const doc = await openWithPdfjs(bytes)
  const p2 = await doc.getPage(2)
  expect((await p2.getTextContent()).items.map((i) => ('str' in i ? i.str : '')).join('')).toContain('Searchable text page 2')
  expect((await p2.getAnnotations())[0].url).toBe('https://example.com/')

  // 見比べるプレビューが両方描ける。圧縮後も見た目がほぼ同じ
  await page.getByRole('button', { name: '仕上がりをプレビュー' }).click()
  const shot = async () => {
    const canvas = page.getByTestId('preview-page').locator('canvas')
    await expect(canvas).toBeVisible()
    return canvas.evaluate((c: HTMLCanvasElement) => {
      const s = new OffscreenCanvas(60, 85)
      const ctx = s.getContext('2d')!
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(c, 0, 0, 60, 85)
      return [...ctx.getImageData(0, 0, 60, 85).data]
    })
  }
  for (let n = 1; n <= 3; n++) {
    await expect(page.getByRole('img', { name: `${n}ページ目のプレビュー` })).toBeVisible()
    const after = await shot()
    await page.getByTestId('preview-page').evaluate((e) => e.replaceChildren())
    await page.getByRole('button', { name: '元のPDF', exact: true }).click()
    const before = await shot()
    const diff = after.reduce((sum, v, i) => sum + Math.abs(v - before[i]), 0) / after.length
    expect(diff, `${n}ページ目の平均色差`).toBeLessThan(3)
    await page.getByTestId('preview-page').evaluate((e) => e.replaceChildren())
    await page.getByRole('button', { name: '圧縮後', exact: true }).click()
    await expect(page.getByTestId('preview-page').locator('canvas')).toBeVisible()
    if (n < 3) await page.getByRole('button', { name: '次のページ' }).click()
  }
})

test('文字を残す方式で届かなければ知らせ、警告付きの画像化に切り替えられる', async ({ page }) => {
  // 画像以外（フォント等を模した非圧縮データ）が大半を占めるPDF
  const doc = await PDFDocument.load(await samplePdf(page))
  const bulk = Buffer.alloc(3 * MB)
  for (let i = 0; i < bulk.length; i++) bulk[i] = Math.imul(i, 2654435761) >>> 24
  doc.catalog.set(PDFName.of('Bulk'), doc.context.register(doc.context.stream(bulk)))
  await openTab(page)
  await upload(page, [file('a.pdf', Buffer.from(await doc.save()))])
  await page.getByRole('textbox', { name: '目標容量' }).fill('2')
  await create(page)
  await expect(page.getByText(/目標の2.00MB以下にできませんでした/)).toBeVisible()
  await page.getByRole('button', { name: 'ページを画像化して作り直す' }).click()
  await expect(page.getByText(/文字の検索・コピー、リンク、しおり/)).toBeVisible()
  await expect(page.getByText(/PDFが完成しました/)).toBeVisible({ timeout: 90_000 })
  const { bytes, pdf } = await download(page)
  expect(bytes.length).toBeLessThanOrEqual(2 * MB)
  expect(pdf.getPage(0).getSize()).toEqual({ width: 595, height: 842 })
})

test('文字だけのPDF・暗号化・壊れたPDFを正しく案内する', async ({ page }) => {
  await openTab(page)
  await upload(page, [file('壊れ.pdf', Buffer.from('not a pdf'))])
  await expect(page.getByRole('alert')).toContainText('壊れている')

  const doc = await PDFDocument.create()
  const font = await doc.embedFont(StandardFonts.Helvetica)
  for (let i = 0; i < 5; i++) doc.addPage().drawText('text only', { font, x: 50, y: 500 })
  const plain = Buffer.from(await doc.save())
  doc.context.trailerInfo.Encrypt = doc.context.register(doc.context.obj({ Filter: 'Standard', V: 1, R: 2, O: PDFString.of('x'), U: PDFString.of('y'), P: -4 }))
  await upload(page, [file('暗号.pdf', Buffer.from(await doc.save({ useObjectStreams: false })))])
  await expect(page.getByRole('alert')).toContainText('パスワードや編集制限')

  await upload(page, [file('文字.pdf', plain)])
  await expect(page.getByText('圧縮できる画像がないため')).toBeVisible()
  await expect(page.getByText('すでに目標容量以下です')).toBeVisible()
  await create(page)
  expect((await download(page)).bytes.length).toBeLessThanOrEqual(plain.length)
})
