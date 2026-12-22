import { useEffect, useRef, useState } from 'react'
import { encodeItem } from '../lib/compress'
import { formatBytes } from '../lib/format'
import type { EncodeParams } from '../lib/ladder'
import type { Photo } from '../lib/photos'
import { useObjectUrl } from './JobPanel'

interface Props {
  photo: Photo
  params: EncodeParams | null
  grayscale: boolean
  onClose: () => void
}

/** 今の設定で実際に圧縮した画像を見せ、文字が読めるかを作成前に確かめてもらう。 */
export function PhotoDialog({ photo, params, grayscale, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [blob, setBlob] = useState<Blob | null>(null)
  const [size, setSize] = useState<number | null>(null)
  const [zoom, setZoom] = useState(false)
  const [failed, setFailed] = useState(false)
  const url = useObjectUrl(blob)

  useEffect(() => {
    dialog.current?.showModal()
    const c = new AbortController()
    encodeItem(photo, params, grayscale, c.signal).then(
      (image) => {
        // 元データを使う場合は、向きの情報を持つ元ファイルのほうを表示する
        setBlob(image === photo.lossless ? photo.file : image.data)
        setSize(image.data.size)
      },
      () => c.signal.aborted || setFailed(true),
    )
    return () => c.abort()
  }, [])

  return (
    <dialog ref={dialog} className="photo-dialog" onClose={onClose} aria-label="圧縮後の見え方"
      onClick={(e) => e.target === dialog.current && dialog.current.close()}>
      <div className="dialog-head">
        <p>
          <strong>圧縮後の見え方</strong>
          <span>{size === null ? '圧縮しています…' : `${formatBytes(photo.file.size)} → ${formatBytes(size)}`}</span>
        </p>
        <button type="button" className="button" onClick={() => setZoom(!zoom)}>{zoom ? '全体を表示' : '原寸で表示'}</button>
        <button type="button" className="button" onClick={() => dialog.current?.close()}>閉じる</button>
      </div>
      <div className={zoom ? 'dialog-image zoom' : 'dialog-image'}>
        {failed ? <p className="error-text">この画像を圧縮できませんでした。</p> : url && <img src={url} alt={photo.name} />}
      </div>
    </dialog>
  )
}
