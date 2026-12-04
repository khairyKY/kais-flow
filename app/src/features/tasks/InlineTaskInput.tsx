import { useState, type CSSProperties } from 'react'
import { cairoDateKey, zoneWallTimeToIso } from '../../lib/dateShortcuts'
import { appZone } from '../../lib/appZone'
import { createTask, toastAdded } from './api'
import './inlineTaskInput.css'

/** Local task entry: the displayed day is authoritative; a title never opens global capture. */
export function InlineTaskInput({ day, placeholder = 'Add a task…', style }: { day?: string; placeholder?: string; style?: CSSProperties }) {
  const [title, setTitle] = useState('')
  return <input
    className="kf-inline-task-input"
    aria-label={placeholder}
    placeholder={placeholder}
    value={title}
    style={style}
    onChange={(e) => setTitle(e.target.value)}
    onKeyDown={(e) => {
      if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
      e.preventDefault()
      e.stopPropagation()
      const text = title.trim()
      if (!text) return
      const [y, m, d] = (day ?? cairoDateKey(new Date())).split('-').map(Number)
      const task = createTask({ title: text, dueAt: zoneWallTimeToIso(appZone(), y, m, d, 9) })
      toastAdded(task, null)
      setTitle('')
    }}
  />
}
