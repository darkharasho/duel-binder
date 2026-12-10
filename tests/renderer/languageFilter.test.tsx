import { act, renderHook } from '@testing-library/react'
import type { GameId } from '@shared/games'
import { useLanguageFilter, matchesLanguage, setLanguageMatcher } from '@/lib/languageFilter'

const shown = vi.hoisted(() => ({ game: 'ygo' as GameId }))
vi.mock('@/lib/game', () => ({ useGame: () => ({ game: shown.game }) }))

beforeEach(() => {
  localStorage.clear()
  shown.game = 'ygo'
})

describe('useLanguageFilter', () => {
  it('defaults to en', () => {
    const { result } = renderHook(() => useLanguageFilter())
    expect(result.current[0]).toBe('en')
  })

  it('persists a chosen language', () => {
    const { result } = renderHook(() => useLanguageFilter())
    act(() => result.current[1]('ja'))
    expect(result.current[0]).toBe('ja')
    expect(localStorage.getItem('language.filter')).toBe('ja')
    expect(renderHook(() => useLanguageFilter()).result.current[0]).toBe('ja')
  })

  it('reads an invalid stored value as en', () => {
    localStorage.setItem('language.filter', 'jp')
    const { result } = renderHook(() => useLanguageFilter())
    expect(result.current[0]).toBe('en')
  })

  it('starts Rush Duel on Japanese, its only language', () => {
    shown.game = 'rush'
    const { result } = renderHook(() => useLanguageFilter())
    expect(result.current[0]).toBe('ja')
    expect(result.current[2]).toBe('ja')
  })

  it("keeps Rush Duel's choice apart from the English-first games'", () => {
    const ygo = renderHook(() => useLanguageFilter())
    act(() => ygo.result.current[1]('en'))
    shown.game = 'rush'
    const rush = renderHook(() => useLanguageFilter())
    expect(rush.result.current[0]).toBe('ja')
    act(() => rush.result.current[1]('all'))
    expect(localStorage.getItem('language.filter.rush')).toBe('all')
    expect(localStorage.getItem('language.filter')).toBe('en')
  })

  it('shares one choice between the English-first games', () => {
    const ygo = renderHook(() => useLanguageFilter())
    act(() => ygo.result.current[1]('ja'))
    shown.game = 'pkm'
    expect(renderHook(() => useLanguageFilter()).result.current[0]).toBe('ja')
  })
})

describe('matchesLanguage', () => {
  it('all matches everything, a language only itself', () => {
    expect(matchesLanguage('all', 'ko')).toBe(true)
    expect(matchesLanguage('ja', 'ja')).toBe(true)
    expect(matchesLanguage('ja', 'en')).toBe(false)
  })
})

describe('setLanguageMatcher', () => {
  const sets = [
    { setName: 'Age of Overlord', language: 'en' as const },
    { setName: 'Age of Overlord', language: 'ae' as const },
    { setName: 'Essential Selection 01', language: 'ae' as const },
    { setName: 'Essential Selection 01', language: 'ja' as const }
  ]
  const listed = (f: Parameters<typeof setLanguageMatcher>[0]): string[] =>
    sets.filter(setLanguageMatcher(f, sets)).map((s) => `${s.setName}|${s.language}`)

  it('English also lists Asian-English sets with no English release', () => {
    expect(listed('en')).toEqual(['Age of Overlord|en', 'Essential Selection 01|ae'])
  })

  it('other filters list their own language only', () => {
    expect(listed('ae')).toEqual(['Age of Overlord|ae', 'Essential Selection 01|ae'])
    expect(listed('ja')).toEqual(['Essential Selection 01|ja'])
    expect(listed('all')).toHaveLength(4)
  })
})
