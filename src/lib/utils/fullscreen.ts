'use client'

import { useEffect, useState, type RefObject } from 'react'

type FsDocument = Document & {
  webkitFullscreenElement?: Element | null
  webkitExitFullscreen?: () => Promise<void> | void
}
type FsElement = HTMLElement & { webkitRequestFullscreen?: () => Promise<void> | void }
type FsVideo = HTMLVideoElement & { webkitEnterFullscreen?: () => void }

function currentFullscreenElement(): Element | null {
  const doc = document as FsDocument
  return doc.fullscreenElement ?? doc.webkitFullscreenElement ?? null
}

/**
 * Toggle real browser fullscreen for `el`.
 *
 * Uses the Fullscreen API (with the WebKit prefix for older Safari). Where a
 * page cannot go fullscreen at all (iPhone Safari), falls back to the video
 * element's native fullscreen player.
 */
export async function toggleFullscreen(el: HTMLElement | null, video?: HTMLVideoElement | null): Promise<void> {
  const doc = document as FsDocument
  if (currentFullscreenElement()) {
    try {
      await (doc.exitFullscreen ? doc.exitFullscreen() : doc.webkitExitFullscreen?.())
    } catch {
      // already exited
    }
    return
  }

  const target = el as FsElement | null
  try {
    if (target?.requestFullscreen) {
      await target.requestFullscreen()
      return
    }
    if (target?.webkitRequestFullscreen) {
      await target.webkitRequestFullscreen()
      return
    }
  } catch {
    // fall through to the video's native fullscreen
  }
  ;(video as FsVideo | null | undefined)?.webkitEnterFullscreen?.()
}

/** True while the element behind `ref` is, or is inside, the document's fullscreen element. */
export function useIsFullscreen(ref: RefObject<HTMLElement | null>): boolean {
  const [isFullscreen, setIsFullscreen] = useState(false)
  useEffect(() => {
    const update = () => {
      const fs = currentFullscreenElement()
      setIsFullscreen(!!fs && !!ref.current && fs.contains(ref.current))
    }
    document.addEventListener('fullscreenchange', update)
    document.addEventListener('webkitfullscreenchange', update)
    return () => {
      document.removeEventListener('fullscreenchange', update)
      document.removeEventListener('webkitfullscreenchange', update)
    }
  }, [ref])
  return isFullscreen
}
