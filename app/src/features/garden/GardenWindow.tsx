import { memo, useMemo, useState } from 'react'
import { Link } from 'react-router'
import { EmojiText } from '../../components/EmojiText'
import { ErrorCard, Skeleton } from '../../components/States'
import { useMotionEnabled } from '../../lib/motion'
import { useFocusStore } from '../focus/focusStore'
import { GardenPlot } from './GardenPlot'
import { planPlot } from './plot'
import { speciesById, type Stage } from './species'
import { useGardenArrival, useGardenSeason } from './useGarden'

type Growing = { species: string; stage: Stage }
type WindowProps = { growing: Growing | null; areaId: string | null; phone: boolean }
type SeasonData = ReturnType<typeof useGardenSeason>
function WindowPlot({ trees, areas, season, growing, areaId, phone }: WindowProps & Pick<SeasonData, 'trees' | 'areas' | 'season'>) {
  const motion = useMotionEnabled()
  const minutes = useFocusStore((state) => state.mode === 'stopwatch' ? 25 : state.roundSec / 60)
  const roundStarted = useFocusStore((state) => !!state.pomodoroStartIso)
  const plan = useMemo(() => planPlot({ trees, areas, seasonKey: season.key, growing: { areaId } }), [trees, areas, season.key, areaId])
  const freshTreeId = useGardenArrival(trees, season.key, motion)
  const arrivalId = !growing || (growing.stage === 'seed' && !roundStarted) ? freshTreeId : null
  const preview = arrivalId ? null : growing

  const focusTile = arrivalId ? plan.trees.find((tree) => tree.id === arrivalId) : plan.growingTile
  const bed = plan.beds.find((item) => item.key === plan.growingTile?.bedKey)?.name ?? 'Commons'
  return (
    <>
      <GardenPlot mode="window" W={phone ? 66 : 112} phone={phone} plan={plan} season={season}
        growing={preview} growingMinutes={minutes} arrivalId={arrivalId} focusTile={focusTile} />
      {preview && (
        <p className="garden-meta garden-window-caption">
          The glowing tile is where this {(speciesById(preview.species)?.name ?? 'tree').toLowerCase()} will stand · <EmojiText text={bed} /> bed
        </p>
      )}
    </>
  )
}

export const GardenWindow = memo(function GardenWindow({ growing, areaId, phone }: WindowProps) {
  const { season, trees, areas, pending, error, retry } = useGardenSeason()
  return (
    <section className="garden-window">
      <header className="garden-window-heading">
        <h2>Your {season.season} garden</h2>
        <div className="garden-meta">
          {!pending && !error && <>{trees.length} {trees.length === 1 ? 'tree' : 'trees'} · </>}
          <Link to="/garden">Open garden →</Link>
        </div>
      </header>
      {error ? <ErrorCard message="Couldn’t read the garden." onRetry={retry} /> : pending ? <Skeleton variant="card" /> : (
        <WindowPlot key={season.key} trees={trees} areas={areas} season={season} growing={growing} areaId={areaId} phone={phone} />
      )}
    </section>
  )
}, (before, after) => before.areaId === after.areaId && before.phone === after.phone
  && before.growing?.species === after.growing?.species && before.growing?.stage === after.growing?.stage)

function NightPlot({ trees, areas, season }: Pick<SeasonData, 'trees' | 'areas' | 'season'>) {
  const plan = useMemo(() => planPlot({ trees, areas, seasonKey: season.key }), [trees, areas, season.key])
  const [arrivalId] = useState(() => plan.trees.at(-1)?.id)
  return <GardenPlot mode="night" W={86} plan={plan} season={season} arrivalId={arrivalId} />
}

export const GardenNight = memo(function GardenNight() {
  const { season, trees, areas, pending, error, retry } = useGardenSeason()
  if (error) return <ErrorCard message="Couldn’t read the garden." onRetry={retry} />
  if (pending) return <Skeleton variant="card" />
  return <NightPlot key={season.key} trees={trees} areas={areas} season={season} />
})
