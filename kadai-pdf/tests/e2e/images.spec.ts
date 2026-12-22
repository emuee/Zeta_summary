import { writeFileSync } from 'node:fs'
import { crc32, deflateSync } from 'node:zlib'
import { expect, test } from '@playwright/test'
import { formatBytes } from '../../src/lib/format'
import { withExif } from '../exif'
import { create, download, file, makeImage, names, redCorner, upload } from './helpers'

const MB = 1e6

test.beforeEach(async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
  Object.assign(page, { errors })
  await page.goto('./')
})
test.afterEach(async ({ page }) => {
  expect((page as unknown as { errors: string[] }).errors).toEqual([])
})

test('16MB超の写真を並べ替え、15MB以下のPDFにして、好きな名前で保存できる', async ({ page }) => {
  const outside: string[] = []
  page.on('request', (r) => {
    if (!/^(blob:|data:|http:\/\/localhost:4173)/.test(r.url()) || r.method() !== 'GET') outside.push(r.url())
  })
  const files = []
  for (const n of [10, 1, 2]) files.push(file(`${n}.jpg`, await makeImage(page, { w: 4000, h: 3000, seed: n, quality: 0.97 })))
  const total = files.reduce((n, f) => n + f.buffer.length, 0)
  expect(total).toBeGreaterThan(16 * MB)
  await upload(page, files)
  expect(await names(page)).toEqual(['10.jpg', '1.jpg', '2.jpg'])

  await page.getByLabel('並び順').selectOption('name-asc')
  expect(await names(page)).toEqual(['1.jpg', '2.jpg', '10.jpg'])
  await page.getByLabel('並び順').selectOption('name-desc')
  expect(await names(page)).toEqual(['10.jpg', '2.jpg', '1.jpg'])

  await page.getByRole('textbox', { name: 'ファイル名' }).fill('数学/第1回')
  await create(page)
  const { name, bytes, pdf } = await download(page)
  expect(name).toBe('数学_第1回.pdf')
  expect(pdf.getPageCount()).toBe(3)
  expect(bytes.length).toBeLessThanOrEqual(15 * MB)
  expect(bytes.length).toBeGreaterThan(13.5 * MB) // 余らせすぎず画質に使っている
  console.log(`[実測] 元${(total / MB).toFixed(2)}MB → ${(bytes.length / MB).toFixed(2)}MB（目標15MB）`)

  // 保存直前の改名は、作り直さなくても効く
  await page.getByRole('textbox', { name: 'ファイル名' }).fill('最終版.pdf')
  expect((await download(page)).name).toBe('最終版.pdf')
  expect(outside).toEqual([])
})

test('目標容量ごとに達成し、予測と実測のずれが小さい', async ({ page }) => {
  const files = []
  for (let n = 1; n <= 8; n++) {
    files.push(file(`${n}.jpg`, await makeImage(page, { w: n % 2 ? 4000 : 2400, h: 3000, seed: n, noise: 10 + n * 6 })))
  }
  await upload(page, files)
  const board = page.getByTestId('board-bytes').first()
  for (const target of [10, 5, 3]) {
    await page.getByRole('textbox', { name: '目標容量' }).fill(String(target))
    await create(page)
    const { bytes } = await download(page)
    expect(bytes.length).toBeLessThanOrEqual(target * MB)
    expect(bytes.length).toBeGreaterThan(target * MB * 0.85)
    console.log(`[実測] 目標${target}MB → ${(bytes.length / MB).toFixed(2)}MB・${(await page.getByTestId('result').textContent())!.match(/長辺.*?。/)?.[0]}`)
  }
  // 手動スライダー：動かすと予測が更新され、作ると実測に置き換わる
  const errors: number[] = []
  let previous = Infinity
  for (const level of ['20', '40', '60', '85']) {
    await page.getByRole('slider', { name: '圧縮率' }).fill(level)
    await expect(page.getByText(/8枚中8枚を実際に圧縮して計算しています。/)).toBeVisible({ timeout: 60_000 })
    const shown = (await board.textContent())!.replace('約', '')
    const predicted = parseFloat(shown) / (shown.endsWith('KB') ? 1000 : 1)
    expect(predicted).toBeLessThan(previous)
    previous = predicted
    await create(page)
    const actual = (await download(page)).bytes.length / MB
    await expect(board).toHaveText(formatBytes(actual * MB))
    errors.push(Math.abs(predicted / actual - 1))
  }
  console.log(`[実測] 予測誤差 ${errors.map((e) => `${(e * 100).toFixed(1)}%`).join(' / ')}`)
  expect(Math.max(...errors)).toBeLessThan(0.1)
})

test('達成できない目標は成功扱いにせず、理由と代替案を出す', async ({ page }) => {
  const files = []
  for (let n = 1; n <= 4; n++) files.push(file(`${n}.jpg`, await makeImage(page, { w: 3000, h: 4000, seed: n, noise: 60 })))
  await upload(page, files)
  await page.getByRole('textbox', { name: '目標容量' }).fill('0.1')
  await expect(page.getByText('この設定では目標を超える見込みです')).toBeVisible({ timeout: 30_000 })
  await create(page)
  await expect(page.getByText(/目標の100KB以下にできませんでした/)).toBeVisible()
  await expect(page.getByText(/2つ以上のPDFに分けて/)).toBeVisible()
  await expect(page.getByText('PDFが完成しました')).toHaveCount(0)
  await expect(page.getByRole('link', { name: '目標を超えたままダウンロード' }).first()).toBeVisible()
  await page.getByRole('button', { name: '白黒にして作り直す' }).click()
  await expect(page.getByTestId('result')).toBeVisible({ timeout: 60_000 })
  await expect(page.getByLabel('白黒にする')).toBeChecked()
})

test('EXIFの向き8種類が、無圧縮でも再圧縮でも正しい向きになる', async ({ page }) => {
  // 保存データの左上が赤のとき、正しい表示で赤が来る隅
  const expected = ['左上', '右上', '右下', '左下', '左上', '右上', '右下', '左下']
  const jpeg = await makeImage(page, { w: 1200, h: 900, noise: 0 })
  await upload(page, expected.map((_, i) => file(`${i + 1}.jpg`, withExif(jpeg, { orientation: i + 1 }))))
  for (const level of ['0', '80']) {
    await page.getByRole('slider', { name: '圧縮率' }).fill(level)
    await create(page)
    if (level === '0') expect((await download(page)).bytes.includes('GPS-SECRET')).toBe(false) // 位置情報を持ち出さない
    await page.getByRole('button', { name: '仕上がりをプレビュー' }).click()
    for (let i = 0; i < 8; i++) {
      await expect(page.getByRole('img', { name: `${i + 1}ページ目のプレビュー` })).toBeVisible()
      expect(await redCorner(page), `向き${i + 1} 圧縮率${level}`).toBe(expected[i])
      if (i < 7) await page.getByRole('button', { name: '次のページ' }).click()
    }
  }
})

test('回転ボタンの結果がPDFに反映される', async ({ page }) => {
  await upload(page, [file('a.jpg', await makeImage(page, { w: 1200, h: 900, noise: 0 }))])
  await page.getByRole('button', { name: '1ページ目を右に90度回転' }).click()
  await create(page)
  const size = (await download(page)).pdf.getPage(0).getSize()
  expect(size.height).toBeGreaterThan(size.width)
  await page.getByRole('button', { name: '仕上がりをプレビュー' }).click()
  expect(await redCorner(page)).toBe('右上')
})

test('撮影日時順。情報がない画像は知らせたうえで最後に置き、手動で動かせる', async ({ page }) => {
  const jpeg = await makeImage(page, { w: 400, h: 300 })
  await upload(page, [
    file('情報なし.jpg', jpeg),
    file('夏.jpg', withExif(jpeg, { date: '2026:08:01 10:00:00' })),
    file('春.jpg', withExif(jpeg, { date: '2026:04:01 10:00:00' })),
  ])
  await expect(page.getByText('撮影日時の情報なし')).toHaveCount(1)
  await page.getByLabel('並び順').selectOption('date-asc')
  expect(await names(page)).toEqual(['春.jpg', '夏.jpg', '情報なし.jpg'])
  await expect(page.getByText(/1枚は撮影日時の情報がない/)).toBeVisible()
  await page.getByLabel('並び順').selectOption('date-desc')
  expect(await names(page)).toEqual(['夏.jpg', '春.jpg', '情報なし.jpg'])
  // 日時順のまま追加しても順番が保たれる
  await upload(page, [file('秋.jpg', withExif(jpeg, { date: '2026:10:01 10:00:00' }))])
  expect(await names(page)).toEqual(['秋.jpg', '夏.jpg', '春.jpg', '情報なし.jpg'])
  await page.getByRole('button', { name: '4ページ目を上へ' }).click()
  expect(await names(page)).toEqual(['秋.jpg', '夏.jpg', '情報なし.jpg', '春.jpg'])
  await expect(page.getByLabel('並び順')).toHaveValue('manual')
})

test('マウスのドラッグとキーボードで並べ替えでき、PDFの順番になる', async ({ page }) => {
  await upload(page, [
    file('横.jpg', await makeImage(page, { w: 800, h: 400 })),
    file('縦.jpg', await makeImage(page, { w: 400, h: 800 })),
    file('正方形.jpg', await makeImage(page, { w: 500, h: 500 })),
  ])
  const box = async (i: number) => (await page.locator('.photo').nth(i).boundingBox())!
  const from = await box(0)
  const to = await box(2)
  await page.mouse.move(from.x + 250, from.y + 30)
  await page.mouse.down()
  await page.mouse.move(to.x + 250, to.y + 60, { steps: 15 })
  await page.mouse.up()
  await expect.poll(() => names(page)).toEqual(['縦.jpg', '正方形.jpg', '横.jpg'])

  await page.getByRole('button', { name: '1ページ目をドラッグして並べ替え' }).focus()
  for (const key of ['Space', 'ArrowDown', 'Space']) {
    await page.keyboard.press(key)
    await page.waitForTimeout(300)
  }
  await expect.poll(() => names(page)).toEqual(['正方形.jpg', '縦.jpg', '横.jpg'])

  await page.getByLabel('サイズ').selectOption('fit')
  await create(page)
  const sizes = (await download(page)).pdf.getPages().map((p) => Math.round((p.getWidth() / p.getHeight()) * 10) / 10)
  expect(sizes).toEqual([1, 0.5, 2])
})

test('透過PNG・WebP・可逆PNGを扱え、透明部分は白になる', async ({ page }) => {
  await upload(page, [
    file('透過.png', await makeImage(page, { w: 800, h: 600, type: 'image/png', transparent: true })),
    file('写真.webp', await makeImage(page, { w: 800, h: 600, type: 'image/webp' })),
    file('不透明.png', await makeImage(page, { w: 800, h: 600, type: 'image/png', noise: 0 })),
  ])
  await create(page)
  expect((await download(page)).pdf.getPageCount()).toBe(3)
  await page.getByRole('button', { name: '仕上がりをプレビュー' }).click()
  expect(await redCorner(page)).toBe('左上')
  const pixel = await page.getByTestId('preview-page').locator('canvas').evaluate((c: HTMLCanvasElement) =>
    [...c.getContext('2d')!.getImageData(c.width * 0.97, c.height * 0.5, 1, 1).data])
  expect(Math.min(...pixel)).toBeGreaterThan(250)
})

test('壊れたファイルや非対応形式は理由を示して除き、残りは使える', async ({ page }) => {
  const jpeg = await makeImage(page, { w: 400, h: 300 })
  await upload(page, [
    file('良い.jpg', jpeg),
    file('壊れ.jpg', Buffer.concat([jpeg.subarray(0, 100)])),
    file('空.jpg', Buffer.alloc(0)),
    file('iPhone.jpg', Buffer.from('\0\0\0\x18ftypheic\0\0\0\0', 'latin1')),
    file('文書.jpg', Buffer.from('これは画像ではありません')),
  ])
  expect(await names(page)).toEqual(['良い.jpg'])
  await expect(page.getByText('4件のファイルを追加できませんでした。')).toBeVisible()
  await expect(page.getByText(/HEIC形式には対応していません/)).toBeVisible()
  await create(page)
})

test('1億画素の画像も処理できる', async ({ page }) => {
  await upload(page, [file('巨大.jpg', await makeImage(page, { w: 12000, h: 9000, quality: 0.8, noise: 15 }))])
  await page.getByRole('textbox', { name: '目標容量' }).fill('3')
  await create(page)
  const { bytes } = await download(page)
  expect(bytes.length).toBeLessThanOrEqual(3 * MB)
})

test('40枚を処理でき、進捗と残り時間が実際の処理に沿って進み、中止もできる', async ({ page }) => {
  const files = []
  const bases = [1, 2, 3, 4]
  const images = []
  for (const s of bases) images.push(await makeImage(page, { w: 3000, h: 4000, seed: s, noise: 30, quality: 0.85 }))
  for (let n = 0; n < 40; n++) files.push(file(`${n + 1}.jpg`, images[n % 4]))
  await upload(page, files)
  await page.locator('.button.large:visible').click()
  await expect(page.getByTestId('progress')).toBeVisible()
  await page.getByTestId('progress').getByRole('button', { name: '中止' }).click()
  await expect(page.getByTestId('progress')).toHaveCount(0)

  // 画面に出た文言をすべて記録する
  await page.evaluate(() => {
    const log: { t: number; text: string }[] = ((window as unknown as { log: unknown }).log = [])
    new MutationObserver(() => {
      const text = document.querySelector('.progress-detail')?.textContent
      if (text && text !== log.at(-1)?.text) log.push({ t: performance.now(), text })
    }).observe(document.body, { subtree: true, childList: true, characterData: true })
  })
  await create(page)
  const { log, end } = await page.evaluate(() => ({ log: (window as unknown as { log: { t: number; text: string }[] }).log, end: performance.now() }))
  expect(log[0].text).toContain('計算中')
  expect(log.some((l) => /40枚中\d+枚を処理済み/.test(l.text))).toBe(true)
  const samples = log.flatMap((l) => {
    const m = /残り約(\d+)秒/.exec(l.text)
    return m ? [{ said: +m[1], real: (end - l.t) / 1000 }] : []
  })
  expect(samples.length).toBeGreaterThan(3)
  console.log(`[実測] 残り時間の推移（表示/実際）${samples.filter((_, i) => i % Math.ceil(samples.length / 10) === 0).map((x) => `${x.said}/${x.real.toFixed(1)}`).join(' ')}`)
  const mid = samples[Math.floor(samples.length / 2)]
  console.log(`[実測] 残り時間の表示${mid.said}秒 → 実際${mid.real.toFixed(1)}秒（途中経過${log.length}件）`)
  expect(Math.abs(mid.said - mid.real)).toBeLessThan(Math.max(3, mid.real * 0.6))
  const { bytes, pdf } = await download(page)
  expect(pdf.getPageCount()).toBe(40)
  expect(bytes.length).toBeLessThanOrEqual(15 * MB)
})

test('解像度と品質を個別に指定でき、予測もその設定で測る', async ({ page }) => {
  await upload(page, [file('a.jpg', await makeImage(page, { w: 4000, h: 3000 })), file('b.jpg', await makeImage(page, { w: 4000, h: 3000, seed: 2 }))])
  await page.getByRole('radio', { name: /手動/ }).check()
  await page.getByLabel('解像度とJPEG品質を別々に指定する').check()
  await page.getByRole('slider', { name: '解像度（長辺）' }).fill('1504')
  await page.getByRole('slider', { name: 'JPEG品質' }).fill('60')
  const board = page.getByTestId('board-bytes').first()
  await expect(board).toHaveText(/^約/, { timeout: 20_000 })
  const predicted = await board.textContent()
  await create(page)
  expect(Math.abs(parseFloat((await board.textContent())!) / parseFloat(predicted!.slice(1)) - 1)).toBeLessThan(0.01)
  await expect(page.getByText(/長辺1504pxまで・JPEG品質60（/).last()).toBeVisible()
})

test('サムネイルから圧縮後の見え方を確認できる', async ({ page }) => {
  await upload(page, [file('a.jpg', await makeImage(page, { w: 2000, h: 1500 }))])
  await page.getByRole('button', { name: 'a.jpgの圧縮後の見え方を確認' }).click()
  await expect(page.getByRole('dialog').getByRole('img')).toBeVisible()
  await page.getByRole('button', { name: '原寸で表示' }).click()
  await page.getByRole('button', { name: '閉じる' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('ファイルをドロップして追加できる', async ({ page }) => {
  const data = (await makeImage(page, { w: 300, h: 200 })).toString('base64')
  await page.evaluate((b64) => {
    const dt = new DataTransfer()
    dt.items.add(new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], 'drop.jpg', { type: 'image/jpeg' }))
    for (const type of ['dragenter', 'dragover', 'drop']) document.body.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: dt }))
  }, data)
  await expect.poll(() => names(page)).toEqual(['drop.jpg'])
})

test('縮小の境目にかかる目標でも、画質の余地を余らせない', async ({ page }) => {
  const files = []
  for (let n = 1; n <= 5; n++) {
    files.push(file(`${n}.jpg`, await makeImage(page, { w: n % 2 ? 3000 : 4000, h: n % 2 ? 4000 : 3000, seed: n, quality: 0.96 })))
  }
  await upload(page, files)
  await create(page)
  const { bytes } = await download(page)
  console.log(`[実測] 境目の目標15MB → ${(bytes.length / MB).toFixed(2)}MB`)
  expect(bytes.length).toBeLessThanOrEqual(15 * MB)
  expect(bytes.length).toBeGreaterThan(13.5 * MB)
})

test('不透明なPNGは、RGB・パレットとも劣化なしでそのまま入る', async ({ page }) => {
  const [w, h] = [400, 300]
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const out = Buffer.alloc(body.length + 8)
    out.writeUInt32BE(data.length)
    body.copy(out, 4)
    out.writeUInt32BE(crc32(body), body.length + 4)
    return out
  }
  const png = (color: number) => {
    const bpp = color === 2 ? 3 : 1
    const rows = Buffer.alloc((w * bpp + 1) * h)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const red = x < w / 4 && y < h / 4
      const at = y * (w * bpp + 1) + 1 + x * bpp
      if (color === 2) rows.set(red ? [255, 0, 0] : [10, 120, 200], at)
      else rows[at] = red ? 1 : 0
    }
    const ihdr = Buffer.alloc(13)
    ihdr.writeUInt32BE(w)
    ihdr.writeUInt32BE(h, 4)
    ihdr.set([8, color, 0, 0, 0], 8)
    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]), chunk('IHDR', ihdr),
      ...(color === 3 ? [chunk('PLTE', Buffer.from([10, 120, 200, 255, 0, 0]))] : []),
      chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0)),
    ])
  }
  await upload(page, [file('rgb.png', png(2)), file('palette.png', png(3))])
  await create(page)
  await expect(page.getByText(/画質を落とさず、元のデータをそのまま使いました/)).toBeVisible()
  await page.getByRole('button', { name: '仕上がりをプレビュー' }).click()
  for (const n of [1, 2]) {
    await expect(page.getByRole('img', { name: `${n}ページ目のプレビュー` })).toBeVisible()
    expect(await redCorner(page)).toBe('左上')
    const pixel = await page.getByTestId('preview-page').locator('canvas').evaluate((c: HTMLCanvasElement) =>
      [...c.getContext('2d')!.getImageData(c.width * 0.5, c.height * 0.5, 1, 1).data])
    expect(pixel).toEqual([10, 120, 200, 255])
    if (n === 1) await page.getByRole('button', { name: '次のページ' }).click()
  }
  if (process.env.KEEP_PDF) writeFileSync(process.env.KEEP_PDF, (await download(page)).bytes)
})
