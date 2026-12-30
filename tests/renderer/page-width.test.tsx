import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, render, screen } from '@testing-library/react'
import { compile } from '@tailwindcss/node'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AppShell } from '@/components/AppShell'
import { GameProvider } from '@/lib/game'
import { PageAreaContext, usePageWide } from '@/lib/usePageWide'
import { createMockApi, renderWithProviders } from './mockApi'

/** The width every box measures, and a fake ResizeObserver that reports when it changes. */
let area = 0
const observers = new Set<() => void>()
const resizeTo = (width: number): void =>
  act(() => {
    area = width
    observers.forEach((cb) => cb())
  })

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      private cb: () => void
      constructor(cb: () => void) {
        this.cb = cb
      }
      observe = (): void => void observers.add(this.cb)
      unobserve = (): void => undefined
      disconnect = (): void => void observers.delete(this.cb)
    }
  )
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    () => ({ width: area, height: 0, top: 0, left: 0, right: area, bottom: 0 }) as DOMRect
  )
})
afterEach(() => {
  observers.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function Probe({ asked }: { asked: number }): React.JSX.Element {
  return <p data-testid="probe">{usePageWide(asked) ? 'wide' : 'narrow'}</p>
}
const isWide = (): boolean => screen.getByTestId('probe').textContent === 'wide'

function wideAt({ area: width, asked }: { area: number; asked: number }): boolean {
  area = width
  const { unmount } = render(
    <PageAreaContext.Provider value={document.createElement('div')}>
      <Probe asked={asked} />
    </PageAreaContext.Provider>
  )
  const wide = isWide()
  unmount()
  return wide
}

describe('usePageWide', () => {
  it('is wide from the window width less the sidebar', () => {
    expect(wideAt({ area: 824, asked: 1024 })).toBe(true)
    expect(wideAt({ area: 823, asked: 1024 })).toBe(false)
  })

  it('an open Duo (667 px page) shows two binder pages but filters in a sheet', () => {
    expect(wideAt({ area: 667, asked: 768 })).toBe(true)
    expect(wideAt({ area: 667, asked: 1024 })).toBe(false)
  })

  it('follows the page area as it is resized, and stops watching when it goes', () => {
    area = 500
    const { unmount } = render(
      <PageAreaContext.Provider value={document.createElement('div')}>
        <Probe asked={768} />
      </PageAreaContext.Provider>
    )
    expect(isWide()).toBe(false)
    resizeTo(568)
    expect(isWide()).toBe(true)
    resizeTo(567)
    expect(isWide()).toBe(false)
    unmount()
    expect(observers.size).toBe(0)
  })

  it('asks the window when there is no page area', () => {
    const asked = vi
      .spyOn(window, 'matchMedia')
      .mockImplementation((q) => ({ matches: q === '(min-width: 1024px)' }) as MediaQueryList)
    const { rerender } = render(<Probe asked={1024} />)
    expect(isWide()).toBe(true)
    rerender(<Probe asked={768} />)
    expect(isWide()).toBe(false)
    expect(asked).toHaveBeenCalledWith('(min-width: 768px)')
  })
})

describe('the page area', () => {
  it('is the box around main in the desktop shell, not main itself', async () => {
    area = 824
    // The window alone would say narrow.
    renderWithProviders(
      <GameProvider>
        <AppShell page="collection" onNavigate={() => {}} onAddCard={() => {}}>
          <Probe asked={1024} />
        </AppShell>
      </GameProvider>,
      { api: createMockApi() }
    )
    expect(await screen.findByTestId('probe')).toHaveTextContent('wide')
    const main = screen.getByRole('main')
    expect(main.parentElement).toHaveClass('@container/page')
    expect(main).not.toHaveClass('@container/page')
    resizeTo(823)
    expect(isWide()).toBe(false)
  })
})

describe('the page variants', () => {
  const root = join(__dirname, '../../src/renderer/src')
  const build = async (classes: string[]): Promise<string> => {
    const css = readFileSync(join(root, 'index.css'), 'utf8')
    const tw = await compile(css, { base: root, onDependency: () => {} })
    return tw.build(classes).replace(/\s+/g, ' ')
  }

  it('ask the page container at the sidebar-less widths', async () => {
    const queries = {
      'page-sm': 'page (width < 568px)',
      'page-lg': 'page (width >= 824px)',
      'page-xl': 'page (width >= 1080px)',
      'not-page-sm': 'page not (width < 568px)',
      'not-page-lg': 'page not (width >= 824px)',
      '@min-[900px]/page': 'page (width >= 900px)'
    }
    for (const [variant, query] of Object.entries(queries))
      expect(await build([`${variant}:block`])).toContain(`@container ${query} { .`)
  })

  it('come after the plain classes, with page-xl over page-lg', async () => {
    const css = await build(['page-xl:p-6', 'page-lg:p-5', 'page-sm:p-4', 'p-8'])
    const at = ['.p-8 ', 'page-sm', 'page-lg', 'page-xl'].map((c) => css.indexOf(c))
    expect(at).not.toContain(-1)
    expect(at).toEqual([...at].sort((a, b) => a - b))
  })
})
