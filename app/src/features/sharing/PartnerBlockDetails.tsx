import { useEffect, useRef } from 'react'
import { BottomSheet } from '../../components/BottomSheet'
import { Popover } from '../../components/DatePicker'
import { EmojiText } from '../../components/EmojiText'
import { Button } from '../../components/kit'
import { useAppZone } from '../../lib/appZone'
import { timeRange } from '../calendar/eventTime'
import { cairoDateKey } from '../../lib/dateShortcuts'
import { formatDuration } from '../tasks/taskDisplay'
import type { LaneBlock } from './Lane'
import { Avatar } from './parts'

export interface PartnerBlockAnchor {
  id: string
  trigger: HTMLElement
}

export function PartnerBlockDetails({ block, anchor, phone, onClose }: {
  block?: LaneBlock
  anchor: PartnerBlockAnchor
  phone?: boolean
  onClose: () => void
}) {
  const zone = useAppZone()
  const trigger = useRef(anchor.trigger)
  const close = useRef(onClose)
  close.current = onClose
  const missing = !block
  useEffect(() => {
    if (missing) close.current()
  }, [missing])
  useEffect(() => {
    const original = anchor.trigger
    return () => { if (original.isConnected) original.focus({ preventScroll: true }) }
  }, [anchor])
  if (!block) return null

  const start = new Date(block.starts_at)
  const end = new Date(block.ends_at)
  const date = new Intl.DateTimeFormat('en', { weekday: 'short', month: 'short', day: 'numeric', timeZone: zone })
  const sameDay = cairoDateKey(start) === cairoDateKey(end)
  const title = <span className="sh-block-title"><EmojiText text={block.title ?? 'Busy'} /></span>
  const duration = formatDuration(Math.round((end.getTime() - start.getTime()) / 60_000))
  const body = (
    <div className="sh-block-details">
      <p><Avatar name={block.name} size={26} color={block.color} /> {block.name}</p>
      <p>{date.format(start)}{!sameDay && ` – ${date.format(end)}`}</p>
      <p>{timeRange(start, end, zone)}{duration && ` · ${duration}`}</p>
    </div>
  )
  if (phone) return <BottomSheet title={title} onClose={onClose}>{() => body}</BottomSheet>
  const rect = anchor.trigger.getBoundingClientRect()
  return (
    <Popover title={title} position={{ x: rect.right + 8, y: rect.top }} trigger={trigger} focusKey={null} onClose={onClose}
      footer={<Button type="button" variant="ghost" autoFocus onClick={onClose}>Close</Button>}>
      {body}
    </Popover>
  )
}
