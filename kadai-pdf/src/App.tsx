import { useState } from 'react'
import { ImagesToPdf } from './components/ImagesToPdf'
import { ShrinkPdf } from './components/ShrinkPdf'

const TABS = [
  { id: 'images', label: '画像からPDF' },
  { id: 'pdf', label: 'PDFを圧縮' },
] as const

export function App() {
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('images')
  return (
    <>
      <header className="site-header">
        <h1>課題PDFメーカー</h1>
        <nav className="tabs" role="tablist" aria-label="機能の切り替え">
          {TABS.map(({ id, label }) => (
            <button key={id} role="tab" id={`tab-${id}`} aria-selected={tab === id} aria-controls={`panel-${id}`}
              onClick={() => setTab(id)}>
              {label}
            </button>
          ))}
        </nav>
      </header>
      {/* 切り替えても作業内容が消えないよう、両方を残しておく */}
      <main id="panel-images" role="tabpanel" aria-labelledby="tab-images" hidden={tab !== 'images'}>
        <ImagesToPdf active={tab === 'images'} />
      </main>
      <main id="panel-pdf" role="tabpanel" aria-labelledby="tab-pdf" hidden={tab !== 'pdf'}>
        <ShrinkPdf active={tab === 'pdf'} />
      </main>
      <footer className="site-footer">
        <p>無料・登録不要。ファイルはこの端末の中だけで処理し、どこにも送信しません。</p>
      </footer>
    </>
  )
}
