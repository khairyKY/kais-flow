import { memo, useState } from 'react'
import { useMotionEnabled } from '../../lib/motion'
import { DEFAULT_SPECIES, plantSrc, speciesById, WITHERED_SRC, type Stage } from './species'
import './garden.css'

export const GrowingTree = memo(function GrowingTree({ species, stage, size, glow, className }: {
  species: string
  stage: Stage | 'withered'
  size: number
  glow?: boolean
  className?: string
}) {
  const motion = useMotionEnabled()
  const src = stage === 'withered' ? WITHERED_SRC : plantSrc(speciesById(species)?.id ?? DEFAULT_SPECIES, stage)
  const [picture, setPicture] = useState({ src, previous: '', change: 0 })
  if (picture.src !== src) {
    setPicture({ src, previous: motion ? picture.src : '', change: picture.change + 1 })
  } else if (!motion && picture.previous) {
    setPicture({ ...picture, previous: '' })
  }
  const fading = motion && !!picture.previous
  return (
    <span aria-hidden className={`garden-growing-tree${glow ? ' garden-growing-tree--lit' : ''}${className ? ` ${className}` : ''}`} style={{ width: size, height: size }}>
      <img key={picture.change} className={fading ? 'garden-picture-in' : undefined} src={src} alt="" aria-hidden draggable={false} />
      {fading && (
        <img key={picture.change - 1} className="garden-picture-out" src={picture.previous} alt="" aria-hidden draggable={false}
          onAnimationEnd={() => setPicture((current) => current.change === picture.change ? { ...current, previous: '' } : current)} />
      )}
    </span>
  )
})
