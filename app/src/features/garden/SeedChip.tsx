import { memo, useRef, useState } from 'react'
import { BottomSheet, useIsMobile } from '../../components/BottomSheet'
import { Popover } from '../../components/DatePicker'
import { Icon } from '../../components/Icon'
import { Button } from '../../components/kit'
import { ErrorCard, Skeleton } from '../../components/States'
import { uiZoom } from '../../lib/uiScale'
import { useFocusStore } from '../focus/focusStore'
import { DEFAULT_SPECIES, plantSrc, SPECIES, speciesById, unlockAt } from './species'
import { useGarden } from './useGarden'
import './garden.css'

export function SeedGrid({ points, chosen, onChoose, focusChosen = false }: {
  points: number; chosen: string; onChoose?: (id: string) => void; focusChosen?: boolean
}) {
  return (
    <ul className="garden-seeds">
      {SPECIES.map((species, index) => {
        const goal = unlockAt(index)
        const locked = points < goal
        const selected = !locked && species.id === chosen
        const contents = (
          <>
            <img src={plantSrc(species.id, 'grown')} alt="" width={112} height={112} loading="lazy" draggable={false} />
            <span className="garden-seed-name">{species.name}</span>
            <span className="garden-meta">{locked ? `Opens at ${goal} points` : selected ? 'Chosen' : 'Open'}</span>
            {locked && <progress value={points} max={goal} aria-label={`Points toward ${species.name}`} />}
          </>
        )
        return (
          <li key={species.id} className="garden-seed" data-locked={locked || undefined} data-chosen={selected || undefined}>
            {onChoose && !locked
              ? <button type="button" className="garden-seed-content" aria-pressed={selected} autoFocus={focusChosen && selected}
                  onClick={() => onChoose(species.id)}>{contents}</button>
              : <div className="garden-seed-content">{contents}</div>}
          </li>
        )
      })}
    </ul>
  )
}

export const SeedChip = memo(function SeedChip({ locked }: { locked: boolean }) {
  const mobile = useIsMobile()
  const settingsSeed = useFocusStore((state) => state.settings.seedSpecies)
  const roundSpecies = useFocusStore((state) => state.roundSpecies)
  const anchor = useRef<HTMLButtonElement>(null)
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null)
  const garden = useGarden()
  const ready = !garden.pending && !garden.error
  const chosen = (!ready || garden.isUnlocked(settingsSeed)) ? settingsSeed : DEFAULT_SPECIES
  const species = speciesById(locked ? roundSpecies ?? chosen : chosen) ?? speciesById(DEFAULT_SPECIES)!
  if (locked && position) setPosition(null)

  function close() {
    setPosition(null)
    anchor.current?.focus({ preventScroll: true })
  }

  function choose(id: string, dismiss: () => void) {
    if (!garden.isUnlocked(id)) return
    const { settings, saveSettings, pomodoroStartIso } = useFocusStore.getState()
    if (pomodoroStartIso) return
    if (settings.seedSpecies !== id) saveSettings({ ...settings, seedSpecies: id })
    dismiss()
  }

  function content(dismiss: () => void) {
    if (garden.error) return <ErrorCard message="Couldn’t read your seeds." onRetry={garden.retry} />
    if (garden.pending) return <Skeleton variant="card" />
    return <SeedGrid points={garden.points.total} chosen={species.id} onChoose={(id) => choose(id, dismiss)} focusChosen={!mobile} />
  }
  return (
    <>
      <button ref={anchor} className="garden-seed-chip" type="button" disabled={locked}
        aria-haspopup="dialog" aria-expanded={!!position} title={locked ? 'Locked while the round grows' : undefined}
        onClick={(event) => {
          if (position) return close()
          const rect = event.currentTarget.getBoundingClientRect()
          setPosition({ x: rect.left, y: rect.bottom + 4 * uiZoom() })
        }}>
        <span className="garden-seed-thumb"><img src={plantSrc(species.id, 'grown')} alt="" draggable={false} /></span>
        {species.name}
        {locked && <Icon name="lock" size={14} />}
      </button>
      {position && (mobile ? (
        <BottomSheet title="Choose a seed" detent="medium" onClose={close}
          footer={(dismiss) => <Button variant="ghost" onClick={dismiss}>Close</Button>}>{content}</BottomSheet>
      ) : (
        <Popover title="Choose a seed" position={position} trigger={anchor} onClose={close} focusKey={null}
          footer={<Button variant="ghost" onClick={close}>Close</Button>}>
          <div className="garden-seed-picker">{content(close)}</div>
        </Popover>
      ))}
    </>
  )
})
