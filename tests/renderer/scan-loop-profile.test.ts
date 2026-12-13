import { describe, expect, it } from 'vitest'
import { loopProfile } from '@/features/scan/useScanLoop'
import { SCAN_PROFILES } from '@shared/scan/profiles'

// A game's scan loop runs only once its scanner is on: Rush has a profile (for the nightly
// fingerprints) before it has a resolver, and must not fall into Yu-Gi-Oh!'s until then.
describe('loopProfile', () => {
  it('gives the profile of a game whose scanner is on', () => {
    expect(loopProfile('ygo')).toBe(SCAN_PROFILES.ygo)
    expect(loopProfile('op')).toBe(SCAN_PROFILES.op)
  })

  it('gives nothing for Rush while its scanner is off, though it has a profile', () => {
    expect(SCAN_PROFILES.rush).toBeDefined()
    expect(loopProfile('rush')).toBeUndefined()
  })
})
