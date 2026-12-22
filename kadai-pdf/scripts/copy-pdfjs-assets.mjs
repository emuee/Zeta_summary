// PDF.js が実行時に読む文字マップ・代替フォント・デコーダーを public/ に複製する。
// 外部CDNに頼らず、同じサイトだけで動かすため。
import { cpSync, rmSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const from = fileURLToPath(new URL('../node_modules/pdfjs-dist/', import.meta.url))
const to = fileURLToPath(new URL('../public/pdfjs/', import.meta.url))
rmSync(to, { recursive: true, force: true })
for (const dir of ['cmaps', 'standard_fonts', 'wasm']) {
  cpSync(from + dir, to + dir, { recursive: true })
}
