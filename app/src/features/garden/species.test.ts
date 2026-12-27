import { describe, expect, it } from 'vitest'
import { DEFAULT_SPECIES, growthPoints, isUnlocked, plantSrc, SKIP_BUDDING, SPECIES, stageFor, unlockAt, unlockedCount, WITHERED_SRC } from './species'

describe('garden species', () => {
  it('switches at the seven stage thresholds', () => {
    expect([0, 0.049, 0.05, 0.199, 0.2, 0.399, 0.4, 0.599, 0.6, 0.799, 0.8, 0.999, 1, 1.1].map((fraction) => stageFor(fraction, 'olive')))
      .toEqual(['seed', 'seed', 'sprout', 'sprout', 'sapling', 'sapling', 'young', 'young', 'mature', 'mature', 'budding', 'budding', 'grown', 'grown'])
  })

  it('holds mature art until full growth for the ten species that skip budding', () => {
    expect([...SKIP_BUDDING]).toEqual(['bougainvillea', 'lotus', 'prickly_pear', 'mint', 'papyrus', 'carob', 'lavender', 'grapevine', 'pomegranate', 'fig'])
    for (const id of SKIP_BUDDING) {
      expect(stageFor(0.8, id)).toBe('mature')
      expect(stageFor(0.999, id)).toBe('mature')
      expect(stageFor(1, id)).toBe('grown')
    }
    expect(plantSrc('olive', 'seed')).toBe('/ds/assets/garden/seed.png')
    expect(plantSrc('olive', 'sapling')).toBe('/ds/assets/garden/olive/sapling.png')
    expect(WITHERED_SRC).toBe('/ds/assets/garden/withered.png')
  })

  it('opens three species for free and then one every 180 points', () => {
    expect(SPECIES).toHaveLength(27)
    expect(SPECIES.slice(0, 3).map((s) => s.id)).toEqual(['mint', 'jasmine', DEFAULT_SPECIES])
    expect(unlockedCount(-1)).toBe(3)
    expect(unlockedCount(179)).toBe(3)
    expect(unlockedCount(180)).toBe(4)
    expect(unlockedCount(10_000)).toBe(27)
    expect(unlockAt(2)).toBe(0)
    expect(unlockAt(26)).toBe(4320)
    expect(isUnlocked('lavender', 179)).toBe(false)
    expect(isUnlocked('lavender', 180)).toBe(true)
    expect(isUnlocked('unknown', 10_000)).toBe(false)
    expect(growthPoints({ grownMinutes: 25, tasksDone: 3, routineChecks: 2, journalEntries: 1 })).toBe(85)
  })
})
