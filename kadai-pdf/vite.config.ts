import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { defineConfig } from 'vitest/config'

// 「ファイルを外部に送らない」をブラウザ側でも強制する。
// connect-src が自サイトだけなので、仮に不正なコードが混ざっても他所へは送信できない。
const CSP = [
  "default-src 'none'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self' blob:",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self' blob: data:",
  "connect-src 'self' blob:",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

const csp: Plugin = {
  name: 'inject-csp',
  // Claude のアーティファクト版は、配信元が独自のCSPを付けるので入れない
  apply: (_, { command, mode }) => command === 'build' && mode !== 'artifact',
  transformIndexHtml: () => [
    { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CSP }, injectTo: 'head-prepend' },
  ],
}

export default defineConfig({
  base: './', // サブディレクトリ公開（GitHub Pages等）でも動くように相対パスにする
  plugins: [react(), csp],
  build: { target: ['chrome107', 'safari16', 'firefox110'], chunkSizeWarningLimit: 900 },
  worker: { format: 'es' },
  test: { include: ['tests/unit/**/*.test.ts'] },
})
