import { useEffect, useRef, useState, type ReactNode } from 'react'

interface Props {
  accept: string
  multiple?: boolean
  compact?: boolean
  /** 表示中のタブだけがファイルのドロップを受け取る */
  active: boolean
  disabled?: boolean
  label: string
  children?: ReactNode
  onFiles: (files: File[]) => void
}

export function Dropzone({ accept, multiple, compact, active, disabled, label, children, onFiles }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const [over, setOver] = useState(false)
  const latest = useRef(onFiles)
  latest.current = onFiles

  // 画面のどこに落としても受け取る。枠を外したときにブラウザが画像を開いて作業が消えるのも防ぐ
  useEffect(() => {
    if (!active) return
    let depth = 0
    const hasFiles = (e: DragEvent) => !!e.dataTransfer?.types.includes('Files')
    const enter = (e: DragEvent) => {
      if (hasFiles(e) && ++depth && !disabled) setOver(true)
    }
    const leave = (e: DragEvent) => {
      if (hasFiles(e) && --depth <= 0) setOver(false)
    }
    const move = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault()
    }
    const drop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth = 0
      setOver(false)
      const files = [...(e.dataTransfer?.files ?? [])]
      if (files.length && !disabled) latest.current(multiple ? files : files.slice(0, 1))
    }
    const listeners = { dragenter: enter, dragleave: leave, dragover: move, drop }
    for (const [type, fn] of Object.entries(listeners)) window.addEventListener(type, fn as EventListener)
    return () => {
      for (const [type, fn] of Object.entries(listeners)) window.removeEventListener(type, fn as EventListener)
      setOver(false)
    }
  }, [active, disabled, multiple])

  return (
    <div className={`dropzone${compact ? ' compact' : ''}${over ? ' over' : ''}`}>
      <input ref={input} type="file" accept={accept} multiple={multiple} hidden
        onChange={(e) => {
          const files = [...(e.target.files ?? [])]
          e.target.value = '' // 同じファイルをもう一度選べるようにする
          if (files.length) onFiles(files)
        }} />
      <button type="button" className={compact ? 'button' : 'button primary'} disabled={disabled}
        onClick={() => input.current?.click()}>
        {label}
      </button>
      {children}
    </div>
  )
}
