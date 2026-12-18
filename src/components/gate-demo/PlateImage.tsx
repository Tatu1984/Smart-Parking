'use client'

import type { PlateBox } from '@/lib/alpr/client'

/** The image that was read, with the detected plate outlined. Box coords are in the image's own pixels. */
export function PlateImage({ url, width, height, box }: { url: string; width: number; height: number; box?: PlateBox | null }) {
  return (
    <div className="relative w-full overflow-hidden rounded-lg bg-slate-900">
      {/* eslint-disable-next-line @next/next/no-img-element -- local object URL */}
      <img src={url} alt="Vehicle" className="block w-full h-auto" />
      {box && (
        <div
          className="absolute border-2 border-green-400 shadow-[0_0_0_9999px_rgba(0,0,0,0.25)] rounded-sm"
          style={{
            left: `${(box.x1 / width) * 100}%`,
            top: `${(box.y1 / height) * 100}%`,
            width: `${((box.x2 - box.x1) / width) * 100}%`,
            height: `${((box.y2 - box.y1) / height) * 100}%`,
          }}
        />
      )}
    </div>
  )
}
