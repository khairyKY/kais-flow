import { useMemo, useState } from 'react'
import { EmojiText } from '../../components/EmojiText'
import { useIsMobile } from '../../components/BottomSheet'
import { Chip } from '../../components/kit'
import { ErrorCard, Skeleton } from '../../components/States'
import { useAppZone } from '../../lib/appZone'
import { zoneDateKey } from '../../lib/dateShortcuts'
import { useMotionEnabled } from '../../lib/motion'
import { seasonOf, type Season } from '../../lib/seasons'
import { useFocusStore } from '../focus/focusStore'
import { useTasks } from '../tasks/api'
import { GardenPlot } from './GardenPlot'
import { planPlot } from './plot'
import { SeedGrid } from './SeedChip'
import { DEFAULT_SPECIES, formatMinutes, SPECIES } from './species'
import { useGarden, useGardenArrival } from './useGarden'

const MONTHS: Record<Season, string> = {
  spring: 'Mar – May',
  summer: 'Jun – Aug',
  autumn: 'Sep – Nov',
  winter: 'Dec – Feb',
}

export function GardenPage() {
  const phone = useIsMobile()
  const zone = useAppZone()
  const motion = useMotionEnabled()
  const [seasonKey, setSeasonKey] = useState<string>()
  const [bedKey, setBedKey] = useState<string | null>(null)
  const garden = useGarden(seasonKey)
  const { season, seasons, trees, areas, points } = garden
  const currentKey = seasonOf(zoneDateKey(new Date(), zone)).key
  const arrivalId = useGardenArrival(trees, season.key, motion && !garden.pending && !garden.error && season.key === currentKey)
  const settingsSeed = useFocusStore((state) => state.settings.seedSpecies)
  const { data: tasks } = useTasks()
  const plan = useMemo(() => planPlot({ trees, areas, seasonKey: season.key }), [trees, areas, season.key])
  const fit = () => setBedKey(null)
  if (garden.error) return <ErrorCard message="Couldn’t read the garden." onRetry={garden.retry} />
  if (garden.pending) return <Skeleton variant="card" />

  return (
    <div className="garden-page">
      <header>
        <h1>{season.label}</h1>
        <p className="garden-meta">
          {MONTHS[season.season]} · {trees.length} {trees.length === 1 ? 'tree' : 'trees'} · {formatMinutes(garden.totalMinutes)} focused · {garden.withered} withered
        </p>
      </header>
      <div className="garden-chips" role="group" aria-label="Garden beds">
        <Chip selected={bedKey === null} onClick={fit}>All</Chip>
        {plan.beds.map((bed) => (
          <Chip key={bed.key} selected={bed.key === bedKey} onClick={() => setBedKey(bed.key)}><EmojiText text={bed.name} /></Chip>
        ))}
      </div>
      <GardenPlot key={season.key} mode="full" W={phone ? 34 : 86} phone={phone} season={season}
        plan={plan} bedKey={bedKey} onFit={fit} tasks={tasks} arrivalId={arrivalId} />

      <section className="garden-page-section" aria-labelledby="garden-seasons">
        <h2 id="garden-seasons">Past seasons</h2>
        {seasons.length < 2 ? <p className="garden-meta">Your next season will line up here</p> : (
          <div className="garden-chips" role="group" aria-label="Garden season">
            {seasons.map((entry) => (
              <Chip key={entry.key} selected={entry.key === season.key} onClick={() => {
                setSeasonKey(entry.key === currentKey ? undefined : entry.key)
                fit()
              }}>{entry.label}</Chip>
            ))}
          </div>
        )}
      </section>
      <section className="garden-page-section" aria-labelledby="garden-seeds">
        <h2 id="garden-seeds">Seeds</h2>
        <p className="garden-meta">{points.total} points since September · {garden.unlocked} of {SPECIES.length} open</p>
        <dl className="garden-point-list">
          <div><dt>Focus minutes</dt><dd>{points.minutes}</dd></div>
          <div><dt>Tasks</dt><dd>{points.tasks}</dd></div>
          <div><dt>Routines</dt><dd>{points.routines}</dd></div>
          <div><dt>Journal</dt><dd>{points.journal}</dd></div>
        </dl>
        <SeedGrid points={points.total} chosen={garden.isUnlocked(settingsSeed) ? settingsSeed : DEFAULT_SPECIES} />
      </section>
    </div>
  )
}
