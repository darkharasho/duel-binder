import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { loadReplayArt, loadReplayLogo } from './art'
import { loadReplayFonts } from './draw'
import {
  canEncodeFrames,
  encodeGif,
  encodeVideoFrames,
  pickVideoType,
  recordVideo,
  type ReplayFormat
} from './encode'
import type { ReplaySource } from './pulls'
import { replayFileName, saveReplay, type SaveResult } from './save'
import { makeHighlights, type Still } from './still'
import { replayTimeline } from './timeline'

type Make = (
  source: ReplaySource,
  format: ReplayFormat,
  opts: { signal: AbortSignal; onProgress: (p: number) => void }
) => Promise<SaveResult>

/** The whole replay: load their art, draw and encode, then save it. */
const makeReplay: Make = async (source, format, opts) => {
  const [loaded, logo] = await Promise.all([
    loadReplayArt(source.pulls),
    loadReplayLogo(),
    loadReplayFonts()
  ])
  if (loaded.pulls.length === 0) throw new Error("Couldn't load the card art")
  const scene = {
    ...loaded,
    logo,
    header: source.header,
    timeline: replayTimeline(loaded.pulls.length)
  }
  if (format === 'gif') return saveReplay(await encodeGif(scene, opts), replayFileName('gif'))
  // Frame by frame where the device can: sharper, and faster than playing it through.
  if (await canEncodeFrames())
    return saveReplay(await encodeVideoFrames(scene, opts), replayFileName('mp4'))
  const video = pickVideoType()
  if (!video) return saveReplay(await encodeGif(scene, opts), replayFileName('gif'))
  return saveReplay(await recordVideo(scene, video, opts), replayFileName(video.ext))
}

const isAbort = (e: unknown): boolean => e instanceof DOMException && e.name === 'AbortError'

/** The phone Stream's round control, as its other end-of-stream buttons. */
const PHONE_CONTROL =
  'h-11 rounded-full border border-white/[0.13] bg-black/55 px-5 text-[15px] font-semibold text-white backdrop-blur-xl active:bg-black/70 disabled:opacity-50'

/**
 * Make replay: a short video of the session's best pulls, saved to the device. Beside it, the format
 * (MP4 or GIF) where this device can record video at all, and Save image: one PNG of the same pulls.
 */
export function MakeReplay({
  source,
  variant,
  make = makeReplay,
  still = makeHighlights
}: {
  source: ReplaySource
  variant: 'phone' | 'desktop'
  make?: Make
  still?: Still
}): React.JSX.Element {
  const [format, setFormat] = useState<ReplayFormat>('video')
  const [progress, setProgress] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const controller = useRef<AbortController | null>(null)
  useEffect(() => () => controller.current?.abort(), [])

  const video = pickVideoType()
  const canVideo = video !== null
  const videoLabel = video?.ext.toUpperCase() ?? 'MP4'
  const chosen: ReplayFormat = canVideo ? format : 'gif'
  const empty = source.pulls.length === 0

  const start = async (): Promise<void> => {
    const ac = new AbortController()
    controller.current = ac
    setProgress(0)
    try {
      const result = await make(source, chosen, { signal: ac.signal, onProgress: setProgress })
      if (result.saved)
        toast.success('Replay saved', result.where ? { description: result.where } : undefined)
    } catch (e) {
      if (!isAbort(e) && !ac.signal.aborted)
        toast.error(e instanceof Error ? e.message : "Couldn't make the replay")
    } finally {
      // A cancel has already put the button back; anything else ends here.
      if (controller.current === ac) {
        controller.current = null
        setProgress(null)
      }
    }
  }

  const saveImage = async (): Promise<void> => {
    setSaving(true)
    try {
      const result = await still(source)
      if (result.saved)
        toast.success('Image saved', result.where ? { description: result.where } : undefined)
    } catch (e) {
      if (!isAbort(e)) toast.error(e instanceof Error ? e.message : "Couldn't save the image")
    } finally {
      setSaving(false)
    }
  }

  const cancel = (): void => {
    controller.current?.abort()
    controller.current = null
    setProgress(null)
  }

  if (progress !== null)
    return (
      <span className="flex items-center gap-3 text-sm">
        <span role="status" className={cn(variant === 'phone' && 'font-semibold text-white')}>
          Making replay… {Math.round(progress * 100)}%
        </span>
        <button type="button" className="underline underline-offset-2" onClick={cancel}>
          Cancel
        </button>
      </span>
    )

  const formatToggle = canVideo && (
    <button
      type="button"
      aria-label={`Replay format: ${format === 'video' ? videoLabel : 'GIF'}`}
      className={
        variant === 'phone'
          ? PHONE_CONTROL
          : 'h-8 rounded-md border px-2 text-xs font-medium hover:bg-accent'
      }
      disabled={saving}
      onClick={() => setFormat((f) => (f === 'video' ? 'gif' : 'video'))}
    >
      {format === 'video' ? videoLabel : 'GIF'}
    </button>
  )

  return (
    <span className="flex flex-wrap items-center justify-end gap-2">
      {variant === 'phone' ? (
        <button type="button" className={PHONE_CONTROL} disabled={empty || saving} onClick={start}>
          Make replay
        </button>
      ) : (
        <Button
          variant="outline"
          size="sm"
          disabled={empty || saving}
          title={empty ? 'No pulls to replay yet' : undefined}
          onClick={start}
        >
          Make replay
        </Button>
      )}
      {!empty && formatToggle}
      {variant === 'phone' ? (
        <button
          type="button"
          className={PHONE_CONTROL}
          disabled={empty || saving}
          onClick={saveImage}
        >
          {saving ? 'Saving…' : 'Save image'}
        </button>
      ) : (
        <Button variant="outline" size="sm" disabled={empty || saving} onClick={saveImage}>
          {saving ? 'Saving…' : 'Save image'}
        </Button>
      )}
      {empty && variant === 'phone' && (
        <span
          className={cn('text-xs', variant === 'phone' ? 'text-white/60' : 'text-muted-foreground')}
        >
          No pulls to replay
        </span>
      )}
    </span>
  )
}
