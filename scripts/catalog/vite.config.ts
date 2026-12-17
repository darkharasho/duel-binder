import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

const root = fileURLToPath(new URL('../../', import.meta.url))

/**
 * Bundles the nightly catalog job (build.mjs), its parity check (parity.mjs) the Pokémon set art dry run (set-art.mjs), the printing photos' small copies (thumbs.mjs) and the deck rules pack (rules.mjs) into ESM files, run with `ELECTRON_RUN_AS_NODE=1 electron`
 * so it uses the repo's Electron-built better-sqlite3 (kept external with the other dependencies).
 */
export default defineConfig({
  root,
  // The output is ESM, which has no __dirname. The vendored OpenCV build reads it bare in its Node
  // branch (`scriptDirectory=__dirname+"/"`), so loading cv crashed the fingerprint stages.
  define: { __dirname: 'import.meta.dirname' },
  resolve: {
    alias: {
      '@shared': `${root}src/shared`,
      // The trimmed OpenCV.js build the apps ship (see electron.vite.config.ts).
      '@techstark/opencv-js': `${root}vendor/opencv/opencv.js`
    }
  },
  build: {
    ssr: true,
    outDir: `${root}out/catalog`,
    emptyOutDir: true,
    target: 'node22',
    minify: false,
    rollupOptions: {
      input: {
        build: `${root}scripts/catalog/build.ts`,
        parity: `${root}scripts/catalog/parity.ts`,
        'set-art': `${root}scripts/catalog/setArtDryRun.ts`,
        thumbs: `${root}scripts/catalog/thumbs.ts`,
        'art-mirror': `${root}scripts/catalog/artMirror.ts`,
        'zh-art': `${root}scripts/catalog/zhArt.ts`,
        snapshots: `${root}scripts/catalog/snapshots.ts`,
        rules: `${root}scripts/catalog/rules.ts`,
        'terms-harvest': `${root}scripts/terms/harvest.ts`,
        'terms-post': `${root}scripts/terms/post.ts`,
        'pull-training': `${root}scripts/scan/pull-training.ts`,
        'pull-trace': `${root}scripts/scan/pull-trace.ts`,
        'op-number-replay': `${root}scripts/scan/op-number-replay.ts`,
        'code-replay': `${root}scripts/scan/code-replay.ts`,
        'rip-picker-replay': `${root}scripts/scan/rip-picker-replay.ts`,
        'reverse-refs': `${root}scripts/scan/reverse-refs.ts`,
        'mtg-fingerprint-size': `${root}scripts/scan/mtg-fingerprint-size.ts`,
        'mtg-corpus-work': `${root}scripts/scan/mtg-corpus-work.ts`,
        'rush-corpus-work': `${root}scripts/scan/rush-corpus-work.ts`,
        'gem-patterns': `${root}scripts/scan/gem-patterns.ts`,
        'asc-patterns': `${root}scripts/scan/asc-patterns.ts`,
        'asc-refs': `${root}scripts/scan/asc-refs.ts`
      },
      output: { format: 'es', entryFileNames: '[name].mjs' }
    }
  }
})
