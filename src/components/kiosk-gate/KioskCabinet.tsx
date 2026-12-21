'use client'

import { useEffect, useState } from 'react'
import { ParkingSquare } from 'lucide-react'

// The cabinet is drawn at its design size (a 9:16 screen, 920 px tall) and scaled as a whole to fit the window,
// so the layouts inside the screen never change with the window size.
const SCREEN = { width: 518, height: 920 }
const BODY = { width: 692, height: 1266 }
const PHONE_WIDTH = 640

function useCabinetScale() {
  const [scale, setScale] = useState(0.6)
  useEffect(() => {
    const fit = () => setScale(Math.max(0.3, Math.min(1, (window.innerHeight - 32) / BODY.height)))
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])
  return scale
}

/** The kiosk as the driver meets it: a standing cabinet around the screen. On phones only the screen is shown. */
export function KioskCabinet({ children }: { children: React.ReactNode }) {
  const scale = useCabinetScale()
  const [phone, setPhone] = useState(false)
  useEffect(() => {
    const query = window.matchMedia(`(max-width: ${PHONE_WIDTH - 1}px)`)
    const update = () => setPhone(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])

  if (phone) return <div className="h-dvh w-full">{children}</div>

  return (
    <div className="shrink-0" style={{ width: BODY.width * scale, height: BODY.height * scale }}>
      <div
        className="flex flex-col items-center"
        style={{
          width: BODY.width,
          height: BODY.height,
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
          paddingTop: 78,
          borderRadius: 64,
          background: 'linear-gradient(180deg, #e9e6e8 0%, #e2dee1 100%)',
          boxShadow: 'inset 0 2px 0 rgba(255,255,255,0.7), inset 0 -3px 6px rgba(0,0,0,0.06), 0 30px 60px rgba(0,0,0,0.18)',
        }}
      >
        <div className="overflow-hidden rounded-md border-[11px] border-black" style={{ width: SCREEN.width, height: SCREEN.height }}>
          {children}
        </div>
        <div aria-hidden className="mt-16 flex items-stretch justify-between" style={{ width: SCREEN.width, height: 132 }}>
          <div className="flex w-[372px] items-center gap-4 rounded-md rounded-bl-[56px] bg-gradient-to-br from-blue-600 to-cyan-500 pl-14 text-white">
            <ParkingSquare className="h-14 w-14" />
            <span className="text-4xl font-bold tracking-tight">SParking</span>
          </div>
          {/* card reader */}
          <div className="flex w-[97px] flex-col items-center justify-between rounded-md bg-gradient-to-b from-white to-gray-100 py-5 shadow">
            <span className="h-1.5 w-14 rounded bg-gray-800" />
            <span className="h-2 w-2 rounded-full bg-gray-800" />
            <span className="h-1 w-14 rounded bg-blue-300" />
          </div>
        </div>
      </div>
    </div>
  )
}
