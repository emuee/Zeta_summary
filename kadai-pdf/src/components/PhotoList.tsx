import {
  DndContext, KeyboardSensor, MouseSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent,
} from '@dnd-kit/core'
import { SortableContext, arrayMove, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { formatBytes } from '../lib/format'
import type { Photo } from '../lib/photos'
import { Icon } from './Icon'

interface Props {
  photos: Photo[]
  disabled: boolean
  onReorder: (photos: Photo[]) => void
  onRotate: (id: string) => void
  onRemove: (id: string) => void
  onPreview: (photo: Photo) => void
}

const formatDate = (iso: string) => iso.slice(0, 16).replaceAll('-', '/').replace('T', ' ')

export function PhotoList(props: Props) {
  const { photos, onReorder } = props
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { distance: 3 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const move = (from: number, to: number) => onReorder(arrayMove(photos, from, to))
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    move(photos.findIndex((p) => p.id === active.id), photos.findIndex((p) => p.id === over.id))
  }
  const position = (id: unknown) => photos.findIndex((p) => p.id === id) + 1

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={onDragEnd}
      accessibility={{
        screenReaderInstructions: { draggable: 'スペースキーで持ち上げ、上下キーで移動、もう一度スペースキーで確定、Escで取り消します。' },
        announcements: {
          onDragStart: ({ active }) => `${position(active.id)}ページ目を持ち上げました`,
          onDragOver: ({ over }) => (over ? `${position(over.id)}ページ目の位置です` : undefined),
          onDragEnd: ({ over }) => (over ? `${position(over.id)}ページ目に置きました` : '元の位置に戻しました'),
          onDragCancel: () => '移動を取り消しました',
        },
      }}>
      <SortableContext items={photos} strategy={verticalListSortingStrategy} disabled={props.disabled}>
        <ol className="photo-list">
          {photos.map((photo, i) => (
            <Row key={photo.id} {...props} photo={photo} index={i} onMove={(to) => move(i, to)} />
          ))}
        </ol>
      </SortableContext>
    </DndContext>
  )
}

function Row({ photo, index, photos, disabled, onMove, onRotate, onRemove, onPreview }:
  Props & { photo: Photo; index: number; onMove: (to: number) => void }) {
  const { setNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({ id: photo.id })
  const page = index + 1
  return (
    <li ref={setNodeRef} className={isDragging ? 'photo dragging' : 'photo'} data-name={photo.name}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      // マウスは行のどこでも掴める。タッチは行を掴むとスクロールできなくなるので、つまみだけ
      onMouseDown={listeners?.onMouseDown as React.MouseEventHandler | undefined}>
      <span className="page-number" aria-label={`${page}ページ目`}>{page}</span>
      <button type="button" className="thumb" onClick={() => onPreview(photo)} title="圧縮後の見え方を確認"
        aria-label={`${photo.name}の圧縮後の見え方を確認`}>
        <img src={photo.thumbUrl} alt="" draggable={false} style={{ rotate: `${photo.turns * 90}deg` }} />
      </button>
      <div className="photo-info">
        <span className="photo-name" title={photo.name}>{photo.name}</span>
        <span className="photo-meta">
          {formatBytes(photo.file.size)}・{photo.width}×{photo.height}
        </span>
        <span className={photo.takenAt ? 'photo-meta' : 'photo-meta missing'}>
          {photo.takenAt ? `撮影 ${formatDate(photo.takenAt)}` : '撮影日時の情報なし'}
        </span>
      </div>
      <div className="photo-actions">
        <button type="button" className="icon-button" disabled={disabled || index === 0}
          onClick={() => onMove(index - 1)} aria-label={`${page}ページ目を上へ`} title="上へ"><Icon name="up" /></button>
        <button type="button" className="icon-button" disabled={disabled || index === photos.length - 1}
          onClick={() => onMove(index + 1)} aria-label={`${page}ページ目を下へ`} title="下へ"><Icon name="down" /></button>
        <button type="button" className="icon-button" disabled={disabled}
          onClick={() => onRotate(photo.id)} aria-label={`${page}ページ目を右に90度回転`} title="右に回転"><Icon name="rotate" /></button>
        <button type="button" className="icon-button" disabled={disabled}
          onClick={() => onRemove(photo.id)} aria-label={`${page}ページ目を削除`} title="削除"><Icon name="close" /></button>
      </div>
      <button type="button" className="handle" disabled={disabled} {...attributes}
        onTouchStart={listeners?.onTouchStart as React.TouchEventHandler | undefined}
        onKeyDown={listeners?.onKeyDown as React.KeyboardEventHandler | undefined}
        aria-label={`${page}ページ目をドラッグして並べ替え`}><Icon name="grip" /></button>
    </li>
  )
}
