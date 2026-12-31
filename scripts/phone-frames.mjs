/**
 * Screenshots of the phone app's pages in each navigation frame, with checks on where fingers go.
 *
 *   node scripts/phone-frames.mjs [folder]        # a temp folder if none is given
 *
 * It starts the dev server itself, opens /scan/?demo in the repo's own Electron, off screen, at
 * each size below with that size's safe-area insets, and saves a PNG per page. It exits with 1,
 * naming the page, size and element, when
 *   - something tappable is in the strip on the right above y = 178, where iOS keeps the taps;
 *   - a page scrolls sideways;
 *   - a tap target is too small, or two overlap. The area counts, `touch-target` and all, not only
 *     the box that's drawn. What was already small on that page before the redesign is in OLDER:
 *     it's counted, and only fails if it gets smaller still. OVERLAPS does the same for two that
 *     already met;
 *   - in the sidebar frame, an open card isn't whole, is under the panel beside it, or (in a window
 *     taller than wide) leaves less than a quarter of the height for the details below it;
 *   - its flip button is hard to hit, or doesn't turn it over;
 *   - a card floating beside its details moves when the keyboard opens, closes when it's tapped,
 *     doesn't close when the page beside it is, or takes touches while a menu is open.
 *
 * To look at something else:
 *   --size=500x1000:0,84,34,0   this size (insets: top, right, bottom, left) in place of the
 *                               usual ones; can be given more than once
 *   --pages=collection,set      only these pages
 *   --text=130                  with text this size, in percent
 *   --root=../other-checkout    another checkout's app, such as one from before a change
 *   --verbose                   list what OLDER lets through, and how big the open card is
 */
/* eslint-disable @typescript-eslint/explicit-function-return-type -- plain JavaScript */
import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SELF = fileURLToPath(import.meta.url)
/** Where iOS starts passing the right strip's taps on, in px. */
const STRIP_END = 178

/** The windows to look at: insets are top, right, bottom, left. */
const SIZES = [
  { name: '951x669', insets: [0, 84, 34, 0], frame: 'sidebar' }, // Duo open
  { name: '669x951', insets: [0, 0, 34, 0], frame: 'sidebar' }, // Duo open, turned; not measured yet
  { name: '466x678', insets: [0, 84, 34, 0], frame: 'rail' }, // Duo folded
  { name: '393x852', insets: [59, 0, 34, 0], frame: 'tabs' }, // a regular iPhone
  { name: '320x568', insets: [0, 0, 0, 0], frame: 'tabs' }, // the smallest phone
  { name: '800x1280', insets: [24, 0, 24, 0], frame: 'sidebar' }, // an Android tablet
  // The same on its side, for the card alone: Filters and a deck's Add cards sit beside the page
  // there, with small controls that aren't in OLDER.
  { name: '1280x800', insets: [24, 0, 24, 0], frame: 'sidebar', pages: ['card', 'flip-card'] }
]

/**
 * Controls smaller than the rules, by page and name, with their size (width, height) in the app
 * before the redesign (7f6faf4f). Fixing them is a job of its own; the check is that nothing joins
 * them.
 */
const OLDER = JSON.parse(readFileSync(new URL('phone-frames-older.json', import.meta.url), 'utf8'))

/** Controls that already overlapped before the redesign, by page, and by how far, in px. */
const OVERLAPS = {
  // Only on the smallest phone: the scanner's top row is full.
  scanner: { 'Past scans + Sound when a card is found': 16 }
}

const PAGES = [
  'dashboard',
  'collection',
  'filters',
  'card',
  'flip-card',
  'graded',
  'binders',
  'binder',
  'decks',
  'deck',
  'wishlist',
  'sets',
  'set',
  'bulk-add',
  'browse',
  'friends',
  'sessions',
  'settings',
  'add-card',
  'add-card-printing',
  'scanner',
  // Last: it switches to Pokémon, which has the Pokédex.
  'pokedex'
]

/** The pages with a card open. */
const CARDS = new Set(['card', 'flip-card'])

const args = process.argv.slice(2)
const flag = (name) =>
  args.filter((a) => a.startsWith(`--${name}=`)).map((a) => a.slice(name.length + 3))

// Not awaited: Electron is only ready once this module has loaded.
if (process.versions.electron) void inElectron()
else await inNode()

// ---- In Node: the dev server, and Electron on it ----

async function inNode() {
  const unknown = args.filter(
    (a) => a.startsWith('--') && !/^--(size|pages|text|root)=|^--verbose$/.test(a)
  )
  if (unknown.length) throw new Error(`Unknown: ${unknown.join(' ')}`)
  const out = resolve(
    args.find((a) => !a.startsWith('--')) ?? mkdtempSync(join(tmpdir(), 'phone-frames-'))
  )
  mkdirSync(out, { recursive: true })
  const root = resolve(flag('root')[0] ?? join(SELF, '../..'))
  // vite.phone.config.ts finds its files from here.
  process.chdir(root)
  const require = createRequire(join(root, 'package.json'))
  const { createServer } = await import(
    pathToFileURL(join(root, 'node_modules/vite/dist/node/index.js')).href
  )
  const server = await createServer({
    configFile: join(root, 'vite.phone.config.ts'),
    logLevel: 'error',
    // The scanner's recognition files aren't built here, and its errors would fill the output.
    server: { port: 0, host: '127.0.0.1', hmr: false, watch: null, forwardConsole: false },
    plugins: [sampleCards(), allSynced(), cardPictures()]
  })
  await server.listen()
  const profile = mkdtempSync(join(tmpdir(), 'phone-frames-profile-'))
  const env = {
    ...process.env,
    PHONE_FRAMES_URL: `http://127.0.0.1:${server.httpServer.address().port}/scan/?demo`,
    PHONE_FRAMES_OUT: out,
    PHONE_FRAMES_PROFILE: profile
  }
  delete env.ELECTRON_RUN_AS_NODE
  // Only the app's own pages load, so it does without the sandbox, which needs root to set up.
  const linux = process.platform === 'linux' ? ['--no-sandbox', '--ozone-platform=headless'] : []
  const child = spawn(require('electron'), [...linux, SELF, ...args], {
    env,
    stdio: ['ignore', 'inherit', 'ignore']
  })
  const code = await new Promise((done) => child.on('exit', (c) => done(c ?? 1)))
  await server.close()
  rmSync(profile, { recursive: true, force: true })
  process.exit(code)
}

/** The demo's three cards become 280, in sets big enough to scroll. */
function sampleCards() {
  const sets = [
    ['Legend of Blue Eyes White Dragon', 'LOB'],
    ['Metal Raiders', 'MRD'],
    ['Starter Deck: Yugi', 'SDY'],
    ["Pharaoh's Servant", 'PSV'],
    ['Spell Ruler', 'SRL']
  ]
  const rarities = [
    ['Common', '(C)'],
    ['Rare', '(R)'],
    ['Super Rare', '(SR)'],
    ['Ultra Rare', '(UR)'],
    ['Secret Rare', '(ScR)']
  ]
  const kinds = [
    ['Normal Monster', 'normal'],
    ['Effect Monster', 'effect'],
    ['Spell Card', 'spell'],
    ['Trap Card', 'trap'],
    ['Fusion Monster', 'fusion']
  ]
  const first = ['Dark', 'Blue-Eyes', 'Ancient', 'Mystic', 'Crimson', 'Silent']
  const last = ['Magician', 'Dragon of the Far Eastern Mountains', 'Warrior', 'Elf', 'Sorcerer']
  const card = (n) => {
    const [type, frameType] = kinds[n % 5]
    const monster = type.includes('Monster')
    const [rarity, code] = rarities[(n * 7) % 5]
    return {
      id: 10000 + n,
      name: `${first[n % 6]} ${last[n % 5]} ${n}`,
      type,
      frameType,
      desc: 'A sample card for looking at pages. '.repeat(1 + (n % 4)),
      race: ['Dragon', 'Spellcaster', 'Warrior'][n % 3],
      ...(monster && { atk: 100 * (n % 30), def: 90 * (n % 30), level: 1 + (n % 8) }),
      ...(monster && { attribute: ['DARK', 'LIGHT', 'FIRE'][n % 3] }),
      card_sets: [sets[n % 5], sets[(n * 3 + 1) % 5]].map(([set_name, prefix], i) => ({
        set_name,
        set_code: `${prefix}-EN${String(n + i).padStart(3, '0')}`,
        set_rarity: rarity,
        set_rarity_code: code,
        set_price: String(((n * 37) % 900) / 10)
      })),
      card_images: [{ id: 10000 + n }],
      card_prices: [{ tcgplayer_price: String(((n * 13) % 500) / 10) }]
    }
  }
  return {
    name: 'phone-frames-cards',
    enforce: 'pre',
    load: (id) =>
      id.split('?')[0].endsWith('fixtures/cardinfo.sample.json')
        ? JSON.stringify({ data: Array.from({ length: 280 }, (_, n) => card(n)) })
        : null
  }
}

/** With no server the demo's cards wait to sync for ever, and a line at the bottom says so. */
function allSynced() {
  const line = '  exposeStore(store, port2)'
  return {
    name: 'phone-frames-synced',
    enforce: 'pre',
    transform(code, id) {
      if (!id.split('?')[0].endsWith('src/phone/demo.ts')) return null
      if (!code.includes(line)) throw new Error("demo.ts has changed: can't find exposeStore")
      return code.replace(
        line,
        `  const { syncState } = store
  store.syncState = async () => ({ ...(await syncState()), waiting: 0 })
${line}`
      )
    }
  }
}

/** A plain colour for every picture the app asks the portal for. */
function cardPictures() {
  return {
    name: 'phone-frames-pictures',
    configureServer: (server) =>
      void server.middlewares.use('/img', (req, res) => {
        const hue = [...req.url].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0)
        res.setHeader('content-type', 'image/svg+xml')
        res.end(
          `<svg xmlns="http://www.w3.org/2000/svg" width="236" height="344"><rect width="236" height="344" fill="hsl(${hue} 60% 45%)"/></svg>`
        )
      })
  }
}

// ---- In Electron: a window for each size, all at once ----

async function inElectron() {
  const { app, BrowserWindow } = await import('electron')
  app.setPath('userData', process.env.PHONE_FRAMES_PROFILE)
  app.on('window-all-closed', () => {})
  await app.whenReady()
  const sizes = flag('size').length
    ? flag('size').map((s) => {
        const [name, insets = '0,0,0,0'] = s.split(':')
        return { name, insets: insets.split(',').map(Number) }
      })
    : SIZES
  const pages = flag('pages')[0]?.split(',') ?? PAGES
  const faults = []
  let older = 0
  const run = async (size, mine) => {
    const phone = await openPhone(BrowserWindow, size)
    for (const page of mine) {
      const where = `${page} at ${size.name}`
      try {
        await phone.go(page)
      } catch (e) {
        faults.push(`${where}: couldn't be opened: ${e.message}`)
        await phone.save(`${page}-FAILED`)
        await phone.reset()
        continue
      }
      await phone.save(page)
      const found = await phone.check(page)
      // The scanner is full screen in every frame.
      if (page !== 'scanner' && size.frame && found.frame !== size.frame)
        faults.push(`${where}: the frame is ${found.frame}, not ${size.frame}`)
      faults.push(...found.faults.map((f) => `${where}: ${f}`))
      if (CARDS.has(page) && found.frame === 'sidebar') {
        const card = await phone.checkCard()
        faults.push(...card.faults.map((f) => `${where}: ${f}`))
        if (args.includes('--verbose')) console.log(`card   ${where}: ${card.size}`)
        faults.push(...(await phone.touchCard(page)).map((f) => `${where}: ${f}`))
      }
      older += found.older.length
      if (args.includes('--verbose'))
        for (const o of found.older) console.log(`older  ${where}: ${o}`)
      await phone.reset()
    }
  }
  // The first alone, as the dev server may still be finding its packages.
  let failed = null
  try {
    await openPhone(BrowserWindow, sizes[0]).then((p) => p.close())
    // Two windows to a size, each with half the pages.
    const halves = [0, 1].map((half) => pages.filter((_, i) => i % 2 === half))
    await Promise.all(
      sizes.flatMap((size) =>
        halves
          .map((half) => half.filter((page) => !size.pages || size.pages.includes(page)))
          .map((mine) => mine.length && run(size, mine))
      )
    )
  } catch (e) {
    failed = e
  }
  if (failed) console.log(failed.stack)
  for (const f of faults) console.log(`FAULT  ${f}`)
  console.log(
    `${sizes.length} sizes, ${pages.length} pages, ${faults.length} faults, ${older} targets small since before the redesign. Images in ${process.env.PHONE_FRAMES_OUT}`
  )
  app.exit(failed || faults.length ? 1 : 0)
}

/** A phone of one size with the demo open, and what can be done with it. */
async function openPhone(BrowserWindow, { name, insets }) {
  const [width, height] = name.split('x').map(Number)
  const [top, right, bottom, left] = insets
  const win = new BrowserWindow({
    width,
    height,
    useContentSize: true,
    show: false,
    webPreferences: {
      offscreen: true,
      backgroundThrottling: false
    }
  })
  const { webContents } = win
  const cdp = (method, params) => webContents.debugger.sendCommand(method, params)
  // The debugger answers only once there's a page.
  await win.loadURL('about:blank')
  webContents.debugger.attach('1.3')
  await cdp('Page.enable')
  await cdp('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    // Drawn in software, so sharper takes far longer. The images are twice this.
    deviceScaleFactor: 1,
    mobile: true
  })
  await cdp('Emulation.setTouchEmulationEnabled', { enabled: true })
  // iOS draws its scrollbar over the page, so it takes no width.
  await cdp('Emulation.setScrollbarsHidden', { hidden: true })
  await cdp('Emulation.setSafeAreaInsetsOverride', { insets: { top, right, bottom, left } })
  await cdp('Emulation.setEmulatedMedia', {
    features: [{ name: 'prefers-reduced-motion', value: 'reduce' }]
  })
  await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `(${beforeApp})()` })

  /** Runs one of the functions below in the page. */
  const inPage = async (fn, ...params) => {
    const { result, exceptionDetails: bad } = await cdp('Runtime.evaluate', {
      expression: `(${fn})(...${JSON.stringify(params)})`,
      awaitPromise: true,
      returnByValue: true
    })
    if (bad) throw new Error((bad.exception?.description ?? bad.text).split('\n')[0])
    return result.value
  }
  /** Waits for the page to stop changing. */
  const settle = () => inPage(settled)
  /** Taps with a finger what has this name, inside `within`. */
  const tap = async (within, label) => {
    const at = await inPage(find, within, label)
    await cdp('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] })
    await cdp('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await settle()
  }

  await win.loadURL(process.env.PHONE_FRAMES_URL)
  await inPage(waitFor, 'main h1')
  await inPage(fill)
  if (flag('text')[0]) await inPage(textSize, flag('text')[0])
  await settle()

  /** A page by its name in the navigation, whatever the frame. */
  const navigate = async (label) => {
    const frame = await inPage(frameOf)
    if (label === 'Sessions' && frame !== 'sidebar') {
      await navigate('Dashboard')
      return tap('main', 'Scan sessions')
    }
    if (frame === 'sidebar') return tap('aside', label)
    if (frame === 'rail') {
      const from = { Graded: 'Collection', Pokédex: 'Sets' }[label]
      await tap('nav[aria-label=Main]', from ?? label)
      return from && tap('main [data-page-toggle]', label)
    }
    if (label === 'Settings') {
      await navigate('Dashboard')
      return tap('main', 'Account and settings')
    }
    const group = /Collection|Graded|Binders|Decks|Wishlist/.test(label)
      ? 'My cards'
      : /Sets|Browse|Pokédex/.test(label) && 'Catalog'
    await tap('nav[aria-label=Tabs]', group || label)
    return group && tap(`main nav[aria-label="${group}"]`, label)
  }
  /** Taps a point with a finger, or drags from it `by` px sideways. */
  const touch = async ({ x, y }, by = 0) => {
    const at = (type, dx) =>
      cdp('Input.dispatchTouchEvent', {
        type,
        touchPoints: type === 'touchEnd' ? [] : [{ x: x + dx, y }]
      })
    await at('touchStart', 0)
    for (let i = 1; by && i <= 8; i++) await at('touchMove', (by * i) / 8)
    await at('touchEnd', by)
    await settle()
  }
  const resize = async (h) => {
    await cdp('Emulation.setDeviceMetricsOverride', {
      width,
      height: h,
      deviceScaleFactor: 1,
      mobile: true
    })
    await settle()
  }
  /** Puts a finger on the open card, and beside it. Closes it. */
  const touchCard = async (page) => {
    const faults = []
    let card = await inPage(openCard)
    if (page === 'flip-card') {
      if (!card.flip) return ['no flip button']
      // The corners of a finger-sized square around it.
      for (const [dx, dy] of [
        [-21, -21],
        [21, -21],
        [-21, 21],
        [21, 21]
      ])
        if (!(await inPage(isFlip, card.flip.x + dx, card.flip.y + dy)))
          faults.push(`the flip button doesn't take a tap ${dx},${dy} from its middle`)
      await touch(card.flip)
      const flipped = await inPage(openCard)
      if (!flipped) return [...faults, 'a tap on the flip button closes the card']
      if (flipped.flip?.label !== 'Show front face')
        faults.push("a tap on the flip button doesn't flip")
    }
    if (!card.beside) return faults
    // The keyboard, for the notes.
    await inPage(typeNotes)
    await resize(height - 280)
    const small = await inPage(openCard)
    if (small.box !== card.box)
      faults.push(`the keyboard moves the card: ${card.box}, ${small.box}`)
    await resize(height)
    await touch(card.middle)
    card = await inPage(openCard)
    if (!card) return [...faults, 'a tap on the card closes it']
    // With a menu open, a touch on the card can only close the menu.
    for (const [what, at, by] of [
      ['a swipe on the card', card.middle, -200],
      ['a tap on the flip button', card.flip]
    ]) {
      if (!at) continue
      await tap('[role=dialog]', 'Add to deck')
      await inPage(waitFor, '[role=menu]')
      await touch(at, by)
      const now = await inPage(openCard)
      if (!now) return [...faults, `${what} closes it, with a menu open`]
      if (now.title !== card.title || now.flip?.label !== card.flip?.label)
        faults.push(`${what} works through an open menu`)
      if (await inPage(menuOpen)) await touch(card.beside)
    }
    // The first tap after a menu closes never closes the sheet, so that one is on the card.
    await touch(card.middle)
    await touch(card.beside)
    if (await inPage(openCard)) faults.push("a tap beside the card doesn't close it")
    return faults
  }
  const steps = {
    filters: async () => {
      await navigate('Collection')
      await tap('main', 'Filters')
    },
    card: async () => {
      await navigate('Collection')
      await tap('main ul', '')
    },
    'flip-card': async () => {
      await inPage(twoFaces, true)
      await steps.card()
    },
    binder: async () => {
      await navigate('Binders')
      await tap('main', 'Metal Raiders')
    },
    deck: async () => {
      await navigate('Decks')
      await tap('main', 'Dark Magician control')
    },
    set: async () => {
      await navigate('Sets')
      await tap('main', 'Metal Raiders')
    },
    'bulk-add': async () => {
      await steps.set()
      if ((await inPage(frameOf)) === 'sidebar') return tap('main', 'Bulk add')
      await tap('main', 'More tools')
      await tap('[role=menu]', 'Bulk add')
    },
    scanner: async () => {
      const bar = { sidebar: 'aside', rail: 'nav[aria-label=Main]', tabs: 'nav[aria-label=Tabs]' }
      await tap(bar[await inPage(frameOf)], 'Scan')
      await inPage(waitFor, '[aria-label="Close scanner"]')
      await settle()
    },
    'add-card': async () => {
      if ((await inPage(frameOf)) === 'sidebar') await tap('aside', 'Add card')
      else {
        // The other frames have no button for it: it opens from a card, on that card's printings.
        await navigate('Browse')
        await tap('main ul', '')
        await tap('[role=dialog]', 'More options')
        await tap('[role=dialog]', 'Back')
      }
      await tap('[role=dialog]', 'Search cards')
      await cdp('Input.insertText', { text: 'Magician' })
      await inPage(waitFor, '[role=dialog] [role=option]')
      await settle()
    },
    'add-card-printing': async () => {
      await steps['add-card']()
      await tap('[role=dialog] [cmdk-list]', '')
    },
    pokedex: async () => {
      await navigate('Sets')
      await inPage(switchGame, 'pkm')
      await settle()
      await navigate('Pokédex')
    }
  }
  const label = (page) => page[0].toUpperCase() + page.slice(1)
  return {
    go: (page) => (steps[page] ? steps[page]() : navigate(label(page))),
    check: (page) =>
      inPage(check, STRIP_END, right, OLDER[page.replace('flip-', '')] ?? {}, OVERLAPS[page] ?? {}),
    checkCard: () => inPage(checkCard, insets),
    touchCard,
    /** Closes what a page left open. */
    reset: async () => {
      await inPage(closeAll)
      await inPage(twoFaces, false)
      await settle()
    },
    save: async (page) => {
      const { data } = await cdp('Page.captureScreenshot', {
        format: 'png',
        // One thread packs every image, and packing them tighter took most of the run.
        optimizeForSpeed: true,
        clip: { x: 0, y: 0, width, height, scale: 2 }
      })
      const text = flag('text')[0] ? `-text${flag('text')[0]}` : ''
      writeFileSync(
        join(process.env.PHONE_FRAMES_OUT, `${name}-${page}${text}.png`),
        Buffer.from(data, 'base64')
      )
    },
    close: () => win.destroy()
  }
}

// ---- In the page. Each is sent over as text, so none uses anything outside itself ----

/** Before the app starts: friends to show, as the demo has no server, and a way to say it changed. */
function beforeApp() {
  const user = (id, username, displayName) => ({ id, username, displayName, avatarUrl: null })
  const day = '2026-12-01T12:00:00.000Z'
  const people = {
    friends: [
      { ...user(1, 'river_duels', 'River'), cardCount: 260, updatedAt: day },
      {
        ...user(2, 'a.rather.long.username', 'A friend with a long name'),
        cardCount: 90,
        updatedAt: day
      },
      { ...user(3, 'mika', null), cardCount: 1, updatedAt: null }
    ],
    incoming: Array.from({ length: 12 }, (_, i) => ({
      ...user(20 + i, `asker_${i}`, `Asker ${i}`),
      sentAt: day
    })),
    outgoing: [{ ...user(40, 'sent_to', 'Sent To'), sentAt: day }],
    blocked: [user(50, 'spam_trader', null)]
  }
  let api
  Object.defineProperty(window, 'api', {
    get: () => api,
    set: (value) => {
      api = value
      api.friends.overview = async () => people
      const listen = api.app.onDataChanged
      api.app.onDataChanged = (cb) => {
        window.dataChanged = cb
        return listen(cb)
      }
    }
  })
}

/** Cards in the collection, and something on each of the other pages. */
async function fill() {
  const { api } = window
  const { cards } = await api.sets.checklist('Metal Raiders', 'en')
  const printings = cards.flatMap(({ cardId, name, imageId, rarities }) =>
    rarities.map((r) => ({ cardId, name, imageId, printingId: r.defaultPrintingId }))
  )
  for (const [i, p] of printings.slice(0, 60).entries())
    await api.collection.add({
      printingId: p.printingId,
      imageId: p.imageId,
      quantity: 1 + (i % 3)
    })
  for (const [i, p] of printings.slice(50, 64).entries())
    await api.wishlist.set(p.printingId, i % 3 ? null : 2)
  for (const [i, company] of ['PSA', 'BGS', 'CGC', 'TAG'].entries())
    await api.graded.save({
      printingId: printings[i].printingId,
      company,
      grade: '9',
      label: '',
      cert: String(1234567 + i),
      subgrades: '',
      value: 40 + i,
      paid: 15,
      notes: ''
    })
  for (const [name, set] of [
    ['Metal Raiders', 'Metal Raiders'],
    ['A binder with a rather long name', 'Spell Ruler']
  ])
    await api.binders.save({
      name,
      rules: { version: 1, rules: [{ field: 'set', values: [set] }] },
      goal: 'card',
      languages: ['en'],
      friendsVisible: true
    })
  const deck = (name, from) =>
    api.decks.save({
      format: 'advanced',
      name,
      notes: '',
      cover: 10000 + from,
      private: false,
      cards: Array.from({ length: 24 }, (_, i) => ({
        section: (from + i) % 5 === 4 ? 'extra' : i % 9 === 8 ? 'side' : 'main',
        card: 10000 + from + i,
        qty: 1 + (i % 3)
      }))
    })
  await deck('Dark Magician control', 0)
  await deck('A test deck with quite a long name', 30)
  for (let n = 0; n < 3; n++)
    await api.sessions.record({
      uid: `00000000-0000-4000-8000-00000000000${n}`,
      game: 'ygo',
      cards: printings.slice(n * 5, n * 5 + 8).map((p, i) => ({
        ...p,
        photoId: null,
        setCode: null,
        rarity: null,
        quantity: 1,
        price: 1,
        guess: false,
        addedAt: 1000 * i
      }))
    })
  window.dataChanged()
}

function textSize(percent) {
  document.documentElement.style.fontSize = `${percent}%`
}

function frameOf() {
  if (document.querySelector('nav[aria-label=Tabs]')) return 'tabs'
  return document.querySelector('aside') ? 'sidebar' : 'rail'
}

async function waitFor(selector) {
  const start = Date.now()
  while (!document.querySelector(selector)) {
    if (Date.now() - start > 60000) throw new Error(`No ${selector} after a minute`)
    await new Promise((r) => setTimeout(r, 50))
  }
}

/** Until the page has looked the same for a while, or three seconds at most. */
async function settled() {
  let last = ''
  let same = 0
  for (let i = 0; i < 60 && same < 5; i++) {
    await new Promise((r) => setTimeout(r, 50))
    const boxes = [...document.querySelectorAll('button, h1, [role=dialog], li')].slice(0, 80)
    const now =
      document.body.innerHTML.length +
      boxes.map((e) => Object.values(e.getBoundingClientRect().toJSON()).join()).join()
    same = now === last ? same + 1 : 0
    last = now
  }
}

/** The middle of the control inside `within` with `label` for its name, or in it, scrolled into view. */
function find(within, label) {
  const all = [...document.querySelectorAll(within)].flatMap((box) => [
    ...box.querySelectorAll('button, a[href], input, [role=option], [role=radio], [role=menuitem]')
  ])
  const shown = all.filter((e) => e.checkVisibility() && e.getBoundingClientRect().width)
  const name = (e) => (e.ariaLabel || e.innerText || e.placeholder || '').trim()
  const el =
    shown.find((e) => name(e) === label) ??
    shown.find((e) => name(e).startsWith(label)) ??
    shown.find((e) => name(e).includes(label))
  if (!el) throw new Error(`No "${label}" in ${within}`)
  el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  const r = el.getBoundingClientRect()
  return { x: r.x + r.width / 2, y: r.y + r.height / 2 }
}

/** Gives every card a back to turn to, as some Magic cards have, or takes it away. */
async function twoFaces(on) {
  const { cards } = window.api
  window.oneFace ??= cards.get
  cards.get = on
    ? async (id) => {
        const detail = await window.oneFace(id)
        const images = detail.images.map((i) => ({ ...i, backImageId: 10007 }))
        return { ...detail, images }
      }
    : window.oneFace
}

/** The open card: where it is, where to touch it, and a point beside it if it floats. */
function openCard() {
  const sheet = document.querySelector('[role=dialog][data-layout]')
  if (!sheet) return null
  const floating = document.querySelector('[data-testid=card-float] [class*="[perspective:"]')
  const card = floating ?? sheet.querySelector('.card-drawer-art [class*="[perspective:"]')
  const r = card.getBoundingClientRect()
  const flip = [...card.querySelectorAll('button')].find((b) => /face$/.test(b.ariaLabel))
  const f = flip?.getBoundingClientRect()
  return {
    title: sheet.querySelector('h2')?.innerText,
    box: [r.x, r.y, r.width, r.height].map(Math.round).join(),
    middle: { x: r.x + r.width / 2, y: r.y + r.height / 2 },
    flip: f && { x: f.x + f.width / 2, y: f.y + f.height / 2, label: flip.ariaLabel },
    beside: floating && { x: r.x / 2, y: r.y + r.height / 2 }
  }
}

const isFlip = (x, y) =>
  /face$/.test(document.elementFromPoint(x, y)?.closest('button')?.ariaLabel ?? '')

const menuOpen = () => document.querySelector('[role=menu][data-state=open]') !== null

function typeNotes() {
  const notes = document.querySelector('#entry-notes')
  notes.scrollIntoView({ block: 'center' })
  notes.focus()
}

async function switchGame(game) {
  await window.api.games.setActive(game)
  window.dataChanged()
}

/** Escape until nothing is open, and out of the scanner. */
async function closeAll() {
  document.querySelector('[aria-label="Close scanner"]')?.click()
  for (let i = 0; i < 4 && document.querySelector('[role=dialog]'); i++) {
    const back = [...document.querySelectorAll('[role=dialog] button')].find((b) =>
      /^(Back|Close)$/.test(b.ariaLabel || b.innerText)
    )
    if (back) back.click()
    else
      document.activeElement.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
      )
    await new Promise((r) => setTimeout(r, 300))
  }
}

/** The open card in the sidebar frame: `{ size, faults }`. */
function checkCard([top, , bottom, left]) {
  const faults = []
  const sheet = document.querySelector('[role=dialog][data-layout]')
  const tall = innerHeight > innerWidth
  const want = tall ? 'full-screen' : 'side-panel'
  if (sheet?.dataset.layout !== want)
    faults.push(`the card is ${sheet?.dataset.layout}, not ${want}`)
  // The part that holds the card and doesn't tilt.
  const card = document
    .querySelector(tall ? '.card-drawer-art' : '[data-testid=card-float]')
    ?.querySelector('[class*="[perspective:"]')
  if (!card) return { size: 'none', faults: [...faults, 'no large card'] }
  const r = card.getBoundingClientRect()
  const size = `${Math.round(r.width)} x ${Math.round(r.height)} at ${Math.round(r.left)},${Math.round(r.top)}`
  const edge = tall ? innerWidth : sheet.getBoundingClientRect().left
  if (r.left < left || r.top < top || r.bottom > innerHeight - bottom || r.width < 200)
    faults.push(`the card isn't whole: ${size}`)
  if (r.right > edge) faults.push(`the card goes ${Math.round(r.right - edge)} px under the panel`)
  if (tall) {
    const drawer = document.querySelector('[data-testid=card-drawer]').getBoundingClientRect().top
    if (innerHeight - drawer < innerHeight / 4)
      faults.push(`only ${Math.round(innerHeight - drawer)} px of the details show under the card`)
  }
  return { size, faults }
}

/** Looks for faults on the page as it stands: `{ frame, faults, older }`. */
function check(stripEnd, rightInset, known, overlaps) {
  const TAPPABLE =
    'button, a[href], input, textarea, select, summary, [role=button], [role=option], [role=combobox], [role=radio], [role=tab], [role=menuitem], [role=switch], [role=checkbox], [role=slider]'
  const faults = []
  const older = []
  const main = document.querySelector('main')
  const frame = document.querySelector('nav[aria-label=Tabs]')
    ? 'tabs'
    : document.querySelector('aside')
      ? 'sidebar'
      : 'rail'
  const n = (v) => Math.round(v * 10) / 10
  const box = (r) => `${n(r.left)},${n(r.top)} to ${n(r.right)},${n(r.bottom)}`
  const called = (e) =>
    (e.ariaLabel || e.innerText || e.placeholder || e.labels?.[0]?.innerText || e.tagName)
      .trim()
      .replace(/\s+/g, ' ')
  const name = (e) => `"${called(e).slice(0, 40)}"`
  // The same for every card: the sample cards' names are `*`, and any number `#`.
  const kind = (e) =>
    called(e)
      .replace(
        /(Dark|Blue-Eyes|Ancient|Mystic|Crimson|Silent) (Magician|Dragon of the Far Eastern Mountains|Warrior|Elf|Sorcerer) \d+/g,
        '*'
      )
      .replace(/[A-Z]{3}-EN\d+/g, 'code')
      .replace(/\b(Common|(Super |Ultra |Secret )?Rare)\b/g, 'rarity')
      .replace(/[\d,.]*\d/g, '#')

  // The whole of what takes a control's taps: its box, a pseudo-element past it, and its label.
  const area = (e) => {
    // A label only a screen reader sees is a pixel or so, or cut down to nothing.
    const labels = [...(e.labels ?? [])].filter(
      (l) => l.clientWidth > 2 && getComputedStyle(l).clip === 'auto'
    )
    const rects = [e, ...labels].map((x) => x.getBoundingClientRect())
    const r = e.getBoundingClientRect()
    for (const pseudo of ['::before', '::after']) {
      const s = getComputedStyle(e, pseudo)
      if (s.content === 'none' || s.position !== 'absolute' || s.pointerEvents === 'none') continue
      const own = getComputedStyle(e)
      const move = s.transform === 'none' ? { e: 0, f: 0 } : new DOMMatrix(s.transform)
      const x = r.left + parseFloat(own.borderLeftWidth) + parseFloat(s.left) + move.e
      const y = r.top + parseFloat(own.borderTopWidth) + parseFloat(s.top) + move.f
      rects.push(new DOMRect(x, y, parseFloat(s.width), parseFloat(s.height)))
    }
    return {
      left: Math.min(...rects.map((q) => q.left)),
      top: Math.min(...rects.map((q) => q.top)),
      right: Math.max(...rects.map((q) => q.right)),
      bottom: Math.max(...rects.map((q) => q.bottom))
    }
  }
  const meet = (a, b) => ({
    left: Math.max(a.left, b.left),
    top: Math.max(a.top, b.top),
    right: Math.min(a.right, b.right),
    bottom: Math.min(a.bottom, b.bottom)
  })
  const some = (r) => r.right - r.left > 1 && r.bottom - r.top > 1
  // The box an element scrolls up and down in: the page, or a panel's own.
  const scrolls = (p) =>
    p === main ||
    (p.scrollHeight > p.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(p).overflowY))
  const scrollerOf = (e) => {
    let p = e.parentElement
    while (p && !scrolls(p)) p = p.parentElement
    return p
  }
  // What's left of an area inside the boxes that cut it off. What's scrolled out of view above or
  // below counts all the same, unless `now`.
  const cut = (e, r, now = false) => {
    let out = r
    let fixed = false
    // Past a box that scrolls, whatever holds that box doesn't cut what can scroll into view.
    let free = false
    for (let p = e; p && p !== document.body && !fixed; p = p.parentElement) {
      const s = getComputedStyle(p)
      if (p !== e && s.overflow !== 'visible') {
        const { left, right, top, bottom } = p.getBoundingClientRect()
        free ||= !now && scrolls(p)
        const tall = free ? { top: -Infinity, bottom: Infinity } : { top, bottom }
        out = meet(out, { left, right, ...tall })
      }
      fixed = s.position === 'fixed'
    }
    return out
  }

  const targets = [...document.querySelectorAll(TAPPABLE)]
    .filter(
      (e) =>
        !e.disabled &&
        e.type !== 'hidden' &&
        // Only for screen readers.
        !(getComputedStyle(e).clipPath === 'inset(50%)' && e.matches('.sr-only')) &&
        // Tiles far down a long list aren't laid out until they're near, so have no true size.
        e.checkVisibility({ visibilityProperty: true, contentVisibilityAuto: true }) &&
        getComputedStyle(e).pointerEvents !== 'none' &&
        !e.closest('[inert], [aria-hidden=true]')
    )
    .map((e) => ({ e, full: area(e) }))
    .map((t) => ({ ...t, seen: cut(t.e, t.full), now: cut(t.e, t.full, true) }))
    .filter((t) => some(t.seen))

  // 1. Nothing to tap in the strip above where its taps start. What scrolls gets there in time.
  if (rightInset > 0) {
    const strip = innerWidth - rightInset
    for (const { e, seen } of targets) {
      const inner = scrollerOf(e)
      const top = inner
        ? Math.max(
            inner.getBoundingClientRect().top,
            seen.top - inner.scrollHeight + inner.clientHeight
          )
        : seen.top
      if (seen.right > strip + 0.5 && top < stripEnd - 0.5 && seen.bottom > 0)
        faults.push(`${name(e)} is in the right strip above y = ${stripEnd}: ${box(seen)}`)
    }
  }

  // 2. Nothing scrolls sideways that isn't a row made to.
  const scrollers = [document.documentElement, main]
  for (const dialog of document.querySelectorAll('[role=dialog]'))
    scrollers.push(
      dialog,
      ...[...dialog.querySelectorAll('*')].filter(
        (e) =>
          e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY)
      )
    )
  // Not cut off by a box of its own on the way up to `s`.
  const reaches = (e, s) => {
    let p = e.parentElement
    while (p && p !== s && getComputedStyle(p).overflowX === 'visible') p = p.parentElement
    return p === s
  }
  for (const s of scrollers) {
    if (s.scrollWidth <= s.clientWidth + 1) continue
    const edge = s.getBoundingClientRect().left + s.clientWidth
    const past = [...s.querySelectorAll('*')]
      .map((e) => ({ e, r: e.getBoundingClientRect() }))
      .filter(({ e, r }) => e.checkVisibility() && r.right > edge + 1 && reaches(e, s))
      .sort((a, b) => b.r.right - a.r.right)[0]
    faults.push(
      `${s === main ? 'the page' : s.role === 'dialog' ? 'the dialog' : `<${s.localName}>`} scrolls sideways, ${s.scrollWidth} wide in ${s.clientWidth}${past ? `: ${name(past.e)} <${past.e.localName}> reaches ${n(past.r.right)}` : ''}`
    )
  }

  // 3. Big enough for a finger.
  for (const { e, full } of targets) {
    const w = full.right - full.left
    const h = full.bottom - full.top
    const need = e.closest('aside') ? 34 : e.closest('nav[aria-label=Main]') ? 40 : 44
    if (w >= need - 0.5 && h >= need - 0.5) continue
    const text = `${name(e)} is too small to tap: ${n(w)} x ${n(h)}, not ${need}`
    // What was made to fit a finger, and the navigation, keep to the rules.
    const built = e.matches(
      '.touch-target, aside *, :is([aria-label=Main], [aria-label=Tabs], [aria-label="My cards"], [aria-label=Catalog]) *'
    )
    const was = !built && known[kind(e)]
    if (was && w >= Math.min(was[0], need) - 1 && h >= Math.min(was[1], need) - 1) older.push(text)
    else faults.push(was ? `${text}, and it was ${was.join(' x ')}` : text)
  }

  // 4. No two share any taps. One drawn whole inside another is a button on a card.
  const holds = (a, b) =>
    a.left <= b.left + 1 && a.top <= b.top + 1 && a.right >= b.right - 1 && a.bottom >= b.bottom - 1
  // What floats over the page covers some of it on purpose. A page's header only floats once held.
  const floats = (e) =>
    /fixed|sticky/.test(getComputedStyle(e).position) &&
    !(e.matches('[data-page-header]') && !e.dataset.pinned)
  const layer = (e) => {
    let p = e
    while (p && !floats(p)) p = p.parentElement
    return p
  }
  for (let i = 0; i < targets.length; i++)
    for (let j = i + 1; j < targets.length; j++) {
      const [a, b] = [targets[i], targets[j]]
      if (a.e.contains(b.e) || b.e.contains(a.e) || layer(a.e) !== layer(b.e)) continue
      const together = scrollerOf(a.e) === scrollerOf(b.e)
      const shared = together ? meet(a.seen, b.seen) : meet(a.now, b.now)
      if (!some(shared)) continue
      const [ar, br] = [a.e.getBoundingClientRect(), b.e.getBoundingClientRect()]
      if (holds(ar, br) || holds(br, ar)) continue
      const text = `${name(a.e)} and ${name(b.e)} overlap: ${box(shared)}`
      const by = Math.min(shared.right - shared.left, shared.bottom - shared.top)
      const was = overlaps[`${kind(a.e)} + ${kind(b.e)}`]
      if (was && by <= was + 0.5) older.push(text)
      else faults.push(was ? `${text}, and it was by ${was}` : text)
    }
  return { frame, faults: [...new Set(faults)], older }
}
