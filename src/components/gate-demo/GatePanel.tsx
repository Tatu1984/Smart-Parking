'use client'

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Camera, ImageIcon, Loader2, ScanLine, Upload, AlertTriangle } from 'lucide-react'
import { HlsPlayer } from '@/components/camera/HlsPlayer'
import { PlateImage } from './PlateImage'
import { SAMPLE_PLATES } from '@/lib/gate-demo/samples'
import { prepareImage, captureVideoFrame, type PreparedImage } from '@/lib/gate-demo/image'
import type { PlateReading } from '@/lib/alpr/client'

export interface GateCamera {
  id: string
  name: string
}

interface GatePanelProps {
  title: string
  description: string
  cameras: GateCamera[]
  plate: string
  onPlateChange: (plate: string) => void
  /** Clears the result area when a new image is chosen. */
  onNewImage?: () => void
  children: ReactNode
}

type ReadState =
  | { kind: 'idle' }
  | { kind: 'reading' }
  | { kind: 'found'; reading: PlateReading }
  | { kind: 'none' }
  | { kind: 'error'; message: string }

/** Pick an image (sample, upload or camera snapshot), read its plate, and let the operator correct it. */
export function GatePanel({ title, description, cameras, plate, onPlateChange, onNewImage, children }: GatePanelProps) {
  const [image, setImage] = useState<PreparedImage | null>(null)
  const [read, setRead] = useState<ReadState>({ kind: 'idle' })
  const [snapCameraId, setSnapCameraId] = useState<string>('')
  const [snapSource, setSnapSource] = useState<{ cameraId: string; url: string } | null>(null)
  const snapUrl = snapSource && snapSource.cameraId === snapCameraId ? snapSource.url : ''
  const fileRef = useRef<HTMLInputElement>(null)
  const videoRef = useRef<HTMLVideoElement>(null)

  useEffect(() => () => { if (image) URL.revokeObjectURL(image.url) }, [image])

  useEffect(() => {
    if (!snapCameraId) return
    let cancelled = false
    fetch(`/api/cameras/${snapCameraId}/playback`)
      .then((r) => r.json())
      .then((j) => { if (!cancelled) setSnapSource({ cameraId: snapCameraId, url: j.data?.hlsUrl ?? '' }) })
      .catch(() => { if (!cancelled) setSnapSource(null) })
    return () => { cancelled = true }
  }, [snapCameraId])

  async function readImage(prepared: PreparedImage) {
    setImage(prepared)
    onNewImage?.()
    onPlateChange('')
    setRead({ kind: 'reading' })
    try {
      const form = new FormData()
      form.append('image', prepared.blob, 'plate.jpg')
      const res = await fetch('/api/gate-demo/read', { method: 'POST', body: form })
      const json = await res.json()
      if (!res.ok) {
        setRead({ kind: 'error', message: res.status === 503 ? 'Plate reader offline — type the plate' : json.error || 'Could not read the image' })
        return
      }
      const best: PlateReading | undefined = json.data.plates[0]
      if (!best) { setRead({ kind: 'none' }); return }
      setRead({ kind: 'found', reading: best })
      onPlateChange(best.text)
    } catch {
      setRead({ kind: 'error', message: 'Plate reader offline — type the plate' })
    }
  }

  async function run(source: () => Promise<PreparedImage>) {
    try {
      await readImage(await source())
    } catch (e) {
      setRead({ kind: 'error', message: e instanceof Error ? e.message : 'Could not use that image' })
    }
  }

  return (
    <Card className="flex flex-col">
      <CardHeader>
        <CardTitle>{title}</CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-wrap gap-2">
          <Select onValueChange={(src) => run(() => prepareImage(src))}>
            <SelectTrigger className="w-[230px]" aria-label="Sample plate">
              <ImageIcon className="h-4 w-4" />
              <SelectValue placeholder="Sample plate photo" />
            </SelectTrigger>
            <SelectContent>
              {SAMPLE_PLATES.map((s) => (
                <SelectItem key={s.src} value={s.src}>{s.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="outline" onClick={() => fileRef.current?.click()}>
            <Upload className="h-4 w-4" /> Upload
          </Button>
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) run(() => prepareImage(f))
              e.target.value = ''
            }}
          />
          {cameras.length > 0 && (
            <Select value={snapCameraId} onValueChange={setSnapCameraId}>
              <SelectTrigger className="w-[190px]" aria-label="Camera for snapshot">
                <Camera className="h-4 w-4" />
                <SelectValue placeholder="Snap from camera" />
              </SelectTrigger>
              <SelectContent>
                {cameras.map((c) => (
                  <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </div>

        {snapUrl && (
          <div className="flex items-end gap-2">
            <div className="w-48 overflow-hidden rounded-md bg-black aspect-video">
              <HlsPlayer src={snapUrl} videoRef={videoRef} autoPlay muted className="h-full w-full object-contain" />
            </div>
            <Button variant="secondary" onClick={() => videoRef.current && run(() => captureVideoFrame(videoRef.current!))}>
              <Camera className="h-4 w-4" /> Snap
            </Button>
          </div>
        )}

        {image ? (
          <PlateImage url={image.url} width={image.width} height={image.height} box={read.kind === 'found' ? read.reading.box : null} />
        ) : (
          <div className="flex aspect-video items-center justify-center rounded-lg border border-dashed text-sm text-muted-foreground">
            Pick a sample, upload a photo or snap a camera
          </div>
        )}

        <div className="space-y-1.5">
          <Label htmlFor={`${title}-plate`}>Number plate</Label>
          <div className="flex items-center gap-2">
            <Input
              id={`${title}-plate`}
              value={plate}
              onChange={(e) => onPlateChange(e.target.value.toUpperCase())}
              placeholder="e.g. KA01AB1234"
              className="font-mono text-lg tracking-wider"
            />
            {read.kind === 'reading' && <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />}
            {read.kind === 'found' && (
              <span className="flex items-center gap-1 whitespace-nowrap text-sm text-green-600">
                <ScanLine className="h-4 w-4" /> {Math.round(read.reading.confidence * 100)}%
              </span>
            )}
          </div>
          {read.kind === 'none' && <p className="text-sm text-amber-600">No plate found — type it in.</p>}
          {read.kind === 'error' && (
            <p className="flex items-center gap-1 text-sm text-amber-600"><AlertTriangle className="h-4 w-4" /> {read.message}</p>
          )}
        </div>

        {children}
      </CardContent>
    </Card>
  )
}
