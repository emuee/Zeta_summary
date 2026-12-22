import { expect, test } from '@playwright/test'
import { file, makeImage, names, upload } from './helpers'

test('スマートフォン：タッチで並べ替え、下部バーだけで作成・保存でき、横にはみ出さない', async ({ page }) => {
  await page.goto('./')
  await upload(page, [
    file('とても長いファイル名の画像ファイル_提出用_最終版_修正済み_その3.jpg', await makeImage(page, { w: 2000, h: 1500 })),
    file('b.jpg', await makeImage(page, { w: 1500, h: 2000 })),
    file('c.jpg', await makeImage(page, { w: 1500, h: 2000 })),
  ])
  const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  expect(await overflow()).toBeLessThanOrEqual(0)

  const handle = page.locator('.handle').nth(2)
  await handle.scrollIntoViewIfNeeded()
  const from = (await handle.boundingBox())!
  const to = (await page.locator('.handle').nth(0).boundingBox())!
  const cdp = await page.context().newCDPSession(page)
  const touch = (type: string, x: number, y: number) =>
    cdp.send('Input.dispatchTouchEvent', { type: type as 'touchStart', touchPoints: type === 'touchEnd' ? [] : [{ x, y }] })
  const x = from.x + 20
  const start = from.y + from.height / 2
  const end = to.y + to.height / 2 - 10
  await touch('touchStart', x, start)
  for (let i = 1; i <= 12; i++) {
    await touch('touchMove', x, start + ((end - start) * i) / 12)
    await page.waitForTimeout(20)
  }
  await touch('touchEnd', x, end)
  await expect.poll(async () => (await names(page))[0]).toBe('c.jpg')

  await page.waitForTimeout(300) // ドラッグ直後の誤タップ防止が解けるのを待つ
  await page.getByRole('button', { name: '1ページ目を下へ' }).tap()
  await expect.poll(async () => (await names(page))[1]).toBe('c.jpg')

  const bar = page.locator('.bottom-bar:visible')
  await bar.getByRole('button', { name: 'PDFを作成' }).tap()
  await expect(bar.getByRole('link', { name: 'ダウンロード' })).toBeVisible({ timeout: 60_000 })
  const [d] = await Promise.all([page.waitForEvent('download'), bar.getByRole('link', { name: 'ダウンロード' }).tap()])
  expect(d.suggestedFilename()).toBe('課題.pdf')
  expect(await overflow()).toBeLessThanOrEqual(0)

  // 指で押す部品は40px以上
  const small = await page.locator('main:visible button:visible, main:visible select:visible').evaluateAll((l) =>
    l.map((e) => ({ name: e.getAttribute('aria-label') ?? e.textContent, box: e.getBoundingClientRect() }))
      .filter((e) => e.box.height < 40 || e.box.width < 40).map((e) => e.name))
  expect(small).toEqual([])
})
