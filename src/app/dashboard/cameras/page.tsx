'use client'

import { logger } from '@/lib/logger'
import { useState, useEffect } from 'react'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import {
  Camera,
  Plus,
  Search,
  MoreHorizontal,
  Eye,
  Trash2,
  RefreshCw,
  Video,
  VideoOff,
  Settings,
  Wifi,
  WifiOff,
  Zap,
  AlertTriangle,
  CheckCircle,
  Play,
  X,
  Maximize2,
  Signal,
  Radio,
  Copy,
  Check,
  KeyRound,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { toast } from 'sonner'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { CameraStream } from '@/components/camera'

interface CameraData {
  id: string
  name: string
  rtspUrl: string
  onvifUrl: string | null
  status: 'ONLINE' | 'OFFLINE' | 'MAINTENANCE' | 'ERROR'
  resolution: string | null
  frameRate: number | null
  positionDescription: string | null
  coverageSlots: number
  hasIR: boolean
  hasPTZ: boolean
  isActive: boolean
  sourceMode?: string
  lastSeenAt: string | null
  username?: string
  password?: string
  parkingLot: {
    id: string
    name: string
  }
  zone: {
    id: string
    name: string
    code: string
  } | null
  _count: {
    slots: number
  }
}

const statusConfig: Record<string, { color: string; icon: typeof CheckCircle; label: string }> = {
  ONLINE: { color: 'bg-green-500', icon: CheckCircle, label: 'Online' },
  OFFLINE: { color: 'bg-red-500', icon: WifiOff, label: 'Offline' },
  MAINTENANCE: { color: 'bg-yellow-500', icon: AlertTriangle, label: 'Maintenance' },
  ERROR: { color: 'bg-red-500', icon: AlertTriangle, label: 'Error' },
}

// Edge Agent (on-site push) streaming is hidden for now; cameras are pulled
// directly over RTSP by MediaMTX. Set NEXT_PUBLIC_EDGE_STREAMING=true to show it.
const EDGE_STREAMING_ENABLED = process.env.NEXT_PUBLIC_EDGE_STREAMING === 'true'

export default function CamerasPage() {
  const [cameras, setCameras] = useState<CameraData[]>([])
  const [loading, setLoading] = useState(true)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [isCreateOpen, setIsCreateOpen] = useState(false)
  const [creating, setCreating] = useState(false)
  const [selectedCamera, setSelectedCamera] = useState<CameraData | null>(null)
  const [editingCamera, setEditingCamera] = useState<CameraData | null>(null)
  const [streamingCamera, setStreamingCamera] = useState<CameraData | null>(null)
  const [deleteId, setDeleteId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [updating, setUpdating] = useState(false)
  // Edge-push ingest token dialog
  const [edgeCamera, setEdgeCamera] = useState<CameraData | null>(null)
  const [edgeToken, setEdgeToken] = useState<{ token: string; streamKey: string; ingestUrl: string } | null>(null)
  const [edgeLoading, setEdgeLoading] = useState(false)
  const [copied, setCopied] = useState<string | null>(null)
  const [parkingLots, setParkingLots] = useState<{ id: string; name: string }[]>([])
  const [zones, setZones] = useState<{ id: string; name: string; code: string }[]>([])
  const [selectedParkingLotId, setSelectedParkingLotId] = useState<string>('')
  const [selectedZoneId, setSelectedZoneId] = useState<string>('')
  // Controlled state for Switch components (FormData unreliable with Radix switches)
  const [createHasIR, setCreateHasIR] = useState(false)
  const [createHasPTZ, setCreateHasPTZ] = useState(false)
  const [editHasIR, setEditHasIR] = useState(false)
  const [editHasPTZ, setEditHasPTZ] = useState(false)

  const fetchCameras = async () => {
    setLoading(true)
    try {
      const params = new URLSearchParams({
        ...(search && { search }),
        ...(statusFilter !== 'all' && { status: statusFilter }),
      })
      const res = await fetch(`/api/cameras?${params}`)
      const data = await res.json()
      if (data.success) {
        setCameras(data.data || [])
      }
    } catch (error) {
      logger.error('Failed to fetch cameras:', error instanceof Error ? error : undefined)
      toast.error('Failed to load cameras')
    } finally {
      setLoading(false)
    }
  }

  // Fetch parking lots for the create form
  const fetchParkingLots = async () => {
    try {
      const res = await fetch('/api/parking-lots')
      const data = await res.json()
      if (data.success && data.data) {
        setParkingLots(data.data.map((p: { id: string; name: string }) => ({ id: p.id, name: p.name })))
        if (data.data.length === 1) {
          setSelectedParkingLotId(data.data[0].id)
        }
      }
    } catch { /* ignore */ }
  }

  // Fetch zones for selected parking lot
  const fetchZones = async (parkingLotId: string) => {
    try {
      const res = await fetch(`/api/zones?parkingLotId=${parkingLotId}`)
      const data = await res.json()
      if (data.success && data.data) {
        setZones(data.data.map((z: { id: string; name: string; code: string }) => ({ id: z.id, name: z.name, code: z.code })))
      }
    } catch { /* ignore */ }
  }

  useEffect(() => {
    fetchParkingLots()
  }, [])

  useEffect(() => {
    if (selectedParkingLotId) {
      fetchZones(selectedParkingLotId)
    } else {
      setZones([])
    }
  }, [selectedParkingLotId])

  useEffect(() => {
    fetchCameras()
  }, [statusFilter])

  useEffect(() => {
    const timer = setTimeout(() => {
      fetchCameras()
    }, 300)
    return () => clearTimeout(timer)
  }, [search])

  const handleCreateCamera = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!selectedParkingLotId) {
      toast.error('Please select a parking lot')
      return
    }
    setCreating(true)
    const formData = new FormData(e.currentTarget)

    try {
      const res = await fetch('/api/cameras', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parkingLotId: selectedParkingLotId,
          zoneId: selectedZoneId && selectedZoneId.length > 0 ? selectedZoneId : undefined,
          name: formData.get('name'),
          rtspUrl: formData.get('rtspUrl'),
          onvifUrl: formData.get('onvifUrl') || undefined,
          username: formData.get('username') || undefined,
          password: formData.get('password') || undefined,
          positionDescription: formData.get('positionDescription') || undefined,
          coverageSlots: parseInt(formData.get('coverageSlots') as string) || 10,
          hasIR: createHasIR,
          hasPTZ: createHasPTZ,
        }),
      })
      const data = await res.json()
      if (data.success) {
        toast.success('Camera added successfully')
        setIsCreateOpen(false)
        setSelectedZoneId('')
        setCreateHasIR(false)
        setCreateHasPTZ(false)
        fetchCameras()
      } else {
        console.error('Camera create error:', data)
        toast.error(data.error || 'Failed to add camera')
      }
    } catch (error) {
      console.error('Camera create exception:', error)
      toast.error('Failed to add camera')
    } finally {
      setCreating(false)
    }
  }

  const handleUpdateCamera = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault()
    if (!editingCamera) return

    setUpdating(true)
    const formData = new FormData(e.currentTarget)

    try {
      const res = await fetch(`/api/cameras/${editingCamera.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: formData.get('name'),
          rtspUrl: formData.get('rtspUrl'),
          onvifUrl: formData.get('onvifUrl') || undefined,
          username: formData.get('username') || undefined,
          password: formData.get('password') || undefined,
          positionDescription: formData.get('positionDescription') || undefined,
          coverageSlots: parseInt(formData.get('coverageSlots') as string) || 10,
          hasIR: editHasIR,
          hasPTZ: editHasPTZ,
        }),
      })
      const data = await res.json()
      if (data.success) {
        toast.success('Camera updated successfully')
        setEditingCamera(null)
        fetchCameras()
      } else {
        toast.error(data.error || 'Failed to update camera')
      }
    } catch (error) {
      toast.error('Failed to update camera')
    } finally {
      setUpdating(false)
    }
  }

  const handleProbeCamera = async (cameraId: string) => {
    toast.info('Testing connection...')
    try {
      const res = await fetch(`/api/cameras/${cameraId}/probe`, { method: 'POST' })
      const data = await res.json()
      if (data.success) {
        const info = data.data
        if (info.status === 'ONLINE') {
          toast.success(`Camera is ONLINE${info.resolution ? ` (${info.resolution}, ${info.fps}fps, ${info.codec})` : ''}`)
        } else {
          toast.error(`Camera is OFFLINE: ${info.message}`)
        }
        fetchCameras()
      } else {
        toast.error(data.error || 'Probe failed')
      }
    } catch {
      toast.error('Failed to test connection')
    }
  }

  // Open the edge-streaming dialog for a camera (does not issue a token yet).
  const openEdgeDialog = (camera: CameraData) => {
    setEdgeCamera(camera)
    setEdgeToken(null)
    setCopied(null)
  }

  // Issue (or rotate) the ingest token — the plaintext is returned once.
  const handleGenerateToken = async () => {
    if (!edgeCamera) return
    setEdgeLoading(true)
    try {
      const res = await fetch(`/api/cameras/${edgeCamera.id}/ingest-token`, { method: 'POST' })
      const data = await res.json()
      if (data.success) {
        setEdgeToken({
          token: data.data.token,
          streamKey: data.data.streamKey,
          ingestUrl: data.data.ingestUrl,
        })
        toast.success('Ingest token generated — copy it now, it won’t be shown again')
        fetchCameras()
      } else {
        toast.error(data.error || 'Failed to generate token')
      }
    } catch {
      toast.error('Failed to generate token')
    } finally {
      setEdgeLoading(false)
    }
  }

  const copyToClipboard = async (value: string, field: string) => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(field)
      setTimeout(() => setCopied((c) => (c === field ? null : c)), 1500)
    } catch {
      toast.error('Could not copy to clipboard')
    }
  }

  // The browser-facing base for the ingest URL (portal origin the agent PUTs to).
  const portalBase = typeof window !== 'undefined' ? window.location.origin : ''

  const handleToggleActive = async (cameraId: string, isActive: boolean) => {
    try {
      const res = await fetch(`/api/cameras/${cameraId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isActive }),
      })
      const data = await res.json()
      if (data.success) {
        toast.success(`Camera ${isActive ? 'activated' : 'deactivated'}`)
        fetchCameras()
      } else {
        toast.error(data.error || 'Failed to update camera')
      }
    } catch (error) {
      toast.error('Failed to update camera')
    }
  }

  const handleDelete = async () => {
    if (!deleteId) return
    setDeleting(true)

    try {
      const res = await fetch(`/api/cameras/${deleteId}`, {
        method: 'DELETE',
      })
      const data = await res.json()
      if (data.success) {
        toast.success('Camera deleted')
        setSelectedCamera(null)
        setDeleteId(null)
        fetchCameras()
      } else {
        toast.error(data.error || 'Failed to delete camera')
      }
    } catch (error) {
      toast.error('Failed to delete camera')
    } finally {
      setDeleting(false)
    }
  }

  const stats = {
    total: cameras.length,
    online: cameras.filter(c => c.status === 'ONLINE').length,
    offline: cameras.filter(c => c.status === 'OFFLINE').length,
    active: cameras.filter(c => c.isActive).length,
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Camera Management</h1>
          <p className="text-muted-foreground">
            Configure and monitor parking cameras
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" onClick={fetchCameras} disabled={loading}>
            <RefreshCw className={cn("h-4 w-4 mr-2", loading && "animate-spin")} />
            Refresh
          </Button>
          <Dialog open={isCreateOpen} onOpenChange={setIsCreateOpen}>
            <DialogTrigger asChild>
              <Button className="gap-2">
                <Plus className="h-4 w-4" />
                Add Camera
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-lg">
              <DialogHeader>
                <DialogTitle>Add New Camera</DialogTitle>
                <DialogDescription>
                  Configure a new IP camera for the parking system
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleCreateCamera}>
                <div className="grid gap-4 py-4 max-h-[60vh] overflow-y-auto">
                  <div className="grid gap-2">
                    <Label>Parking Lot *</Label>
                    <Select value={selectedParkingLotId} onValueChange={setSelectedParkingLotId} required>
                      <SelectTrigger>
                        <SelectValue placeholder="Select parking lot" />
                      </SelectTrigger>
                      <SelectContent>
                        {parkingLots.map((lot) => (
                          <SelectItem key={lot.id} value={lot.id}>{lot.name}</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-2">
                    <Label>Zone (Optional)</Label>
                    <Select value={selectedZoneId} onValueChange={setSelectedZoneId}>
                      <SelectTrigger>
                        <SelectValue placeholder="Select zone" />
                      </SelectTrigger>
                      <SelectContent>
                        {zones.map((zone) => (
                          <SelectItem key={zone.id} value={zone.id}>{zone.name} ({zone.code})</SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="name">Camera Name *</Label>
                    <Input id="name" name="name" placeholder="e.g., Entry Gate Camera 1" required />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="rtspUrl">RTSP URL *</Label>
                    <Input id="rtspUrl" name="rtspUrl" placeholder="rtsp://camera-ip:554/stream" required />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="onvifUrl">ONVIF URL (Optional)</Label>
                    <Input id="onvifUrl" name="onvifUrl" placeholder="http://camera-ip:80/onvif" />
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <div className="grid gap-2">
                      <Label htmlFor="username">Username</Label>
                      <Input id="username" name="username" placeholder="admin" />
                    </div>
                    <div className="grid gap-2">
                      <Label htmlFor="password">Password</Label>
                      <Input id="password" name="password" type="password" placeholder="••••••" />
                    </div>
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="positionDescription">Position Description</Label>
                    <Input id="positionDescription" name="positionDescription" placeholder="e.g., Main entrance, facing north" />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="coverageSlots">Coverage (slots)</Label>
                    <Input id="coverageSlots" name="coverageSlots" type="number" defaultValue={10} min={1} />
                  </div>
                  <div className="flex items-center justify-between">
                    <Label htmlFor="hasIR">Infrared (Night Vision)</Label>
                    <Switch id="hasIR" checked={createHasIR} onCheckedChange={setCreateHasIR} />
                  </div>
                  <div className="flex items-center justify-between">
                    <Label htmlFor="hasPTZ">Pan-Tilt-Zoom (PTZ)</Label>
                    <Switch id="hasPTZ" checked={createHasPTZ} onCheckedChange={setCreateHasPTZ} />
                  </div>
                </div>
                <DialogFooter>
                  <Button type="submit" disabled={creating}>
                    {creating ? 'Adding...' : 'Add Camera'}
                  </Button>
                </DialogFooter>
              </form>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      {/* Stats */}
      <div className="grid gap-4 md:grid-cols-4">
        <Card>
          <CardContent className="flex items-center gap-4 p-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-blue-500/10">
              <Camera className="h-6 w-6 text-blue-500" />
            </div>
            <div>
              <p className="text-2xl font-bold">{stats.total}</p>
              <p className="text-sm text-muted-foreground">Total Cameras</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-4 p-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-green-500/10">
              <Wifi className="h-6 w-6 text-green-500" />
            </div>
            <div>
              <p className="text-2xl font-bold">{stats.online}</p>
              <p className="text-sm text-muted-foreground">Online</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-4 p-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-red-500/10">
              <WifiOff className="h-6 w-6 text-red-500" />
            </div>
            <div>
              <p className="text-2xl font-bold">{stats.offline}</p>
              <p className="text-sm text-muted-foreground">Offline</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex items-center gap-4 p-4">
            <div className="flex h-12 w-12 items-center justify-center rounded-full bg-purple-500/10">
              <Zap className="h-6 w-6 text-purple-500" />
            </div>
            <div>
              <p className="text-2xl font-bold">{stats.active}</p>
              <p className="text-sm text-muted-foreground">Active</p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filters */}
      <div className="flex flex-col gap-4 md:flex-row md:items-center">
        <div className="relative flex-1 md:max-w-sm">
          <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search cameras..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-8"
          />
        </div>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="w-[150px]">
            <SelectValue placeholder="Status" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Status</SelectItem>
            <SelectItem value="ONLINE">Online</SelectItem>
            <SelectItem value="OFFLINE">Offline</SelectItem>
            <SelectItem value="MAINTENANCE">Maintenance</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* Camera Grid */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {loading ? (
          Array.from({ length: 6 }).map((_, i) => (
            <Card key={i} className="animate-pulse">
              <div className="aspect-video bg-muted" />
              <CardContent className="p-4">
                <div className="h-5 bg-muted rounded w-1/2 mb-2" />
                <div className="h-4 bg-muted rounded w-3/4" />
              </CardContent>
            </Card>
          ))
        ) : cameras.length === 0 ? (
          <Card className="col-span-full">
            <CardContent className="flex flex-col items-center justify-center py-12">
              <Camera className="h-12 w-12 text-muted-foreground mb-4" />
              <p className="text-lg font-medium">No cameras found</p>
              <p className="text-muted-foreground">Add your first camera to get started</p>
            </CardContent>
          </Card>
        ) : (
          cameras.map((camera) => {
            const config = statusConfig[camera.status] || statusConfig.OFFLINE

            return (
              <Card key={camera.id} className="overflow-hidden">
                {/* Camera Preview Placeholder */}
                <div className="aspect-video bg-slate-900 relative flex items-center justify-center group">
                  {camera.status === 'ONLINE' && camera.isActive ? (
                    <>
                      <div className="text-center text-white">
                        <Video className="h-8 w-8 mx-auto mb-2 opacity-50" />
                        <p className="text-sm opacity-50">Live Feed Available</p>
                      </div>
                      {/* Play Button Overlay */}
                      <div className="absolute inset-0 flex items-center justify-center bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity">
                        <Button
                          size="lg"
                          className="gap-2"
                          onClick={() => setStreamingCamera(camera)}
                        >
                          <Play className="h-5 w-5" />
                          View Stream
                        </Button>
                      </div>
                    </>
                  ) : (
                    <div className="text-center text-white">
                      <VideoOff className="h-8 w-8 mx-auto mb-2 opacity-30" />
                      <p className="text-sm opacity-30">No Feed</p>
                    </div>
                  )}
                  {/* Status Indicator */}
                  <div className="absolute top-2 right-2 flex items-center gap-1.5 bg-black/50 rounded-full px-2 py-1">
                    <div className={cn('h-2 w-2 rounded-full', config.color)} />
                    <span className="text-xs text-white">{config.label}</span>
                  </div>
                  {/* Features */}
                  <div className="absolute bottom-2 left-2 flex gap-1">
                    {camera.sourceMode === 'EDGE_PUSH' && (
                      <Badge className="bg-blue-600 text-xs">
                        <Radio className="mr-1 h-3 w-3" />
                        Edge
                      </Badge>
                    )}
                    {camera.hasIR && (
                      <Badge variant="secondary" className="text-xs">IR</Badge>
                    )}
                    {camera.hasPTZ && (
                      <Badge variant="secondary" className="text-xs">PTZ</Badge>
                    )}
                  </div>
                </div>
                <CardContent className="p-4">
                  <div className="flex items-start justify-between">
                    <div>
                      <h3 className="font-semibold">{camera.name}</h3>
                      <p className="text-sm text-muted-foreground">
                        {camera.zone?.code || camera.parkingLot.name}
                        {camera._count.slots > 0 && ` • ${camera._count.slots} slots`}
                      </p>
                    </div>
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="h-8 w-8">
                          <MoreHorizontal className="h-4 w-4" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuLabel>Actions</DropdownMenuLabel>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem onClick={() => handleProbeCamera(camera.id)}>
                          <Signal className="mr-2 h-4 w-4" />
                          Test Connection
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => setStreamingCamera(camera)}>
                          <Play className="mr-2 h-4 w-4" />
                          View Live Stream
                        </DropdownMenuItem>
                        {EDGE_STREAMING_ENABLED && (
                          <DropdownMenuItem onClick={() => openEdgeDialog(camera)}>
                            <Radio className="mr-2 h-4 w-4" />
                            Edge Streaming
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuItem onClick={() => setSelectedCamera(camera)}>
                          <Eye className="mr-2 h-4 w-4" />
                          View Details
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => {
                          setEditingCamera(camera)
                          setEditHasIR(camera.hasIR)
                          setEditHasPTZ(camera.hasPTZ)
                        }}>
                          <Settings className="mr-2 h-4 w-4" />
                          Configure
                        </DropdownMenuItem>
                        <DropdownMenuItem onClick={() => handleToggleActive(camera.id, !camera.isActive)}>
                          {camera.isActive ? (
                            <>
                              <VideoOff className="mr-2 h-4 w-4" />
                              Deactivate
                            </>
                          ) : (
                            <>
                              <Video className="mr-2 h-4 w-4" />
                              Activate
                            </>
                          )}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          className="text-destructive"
                          onClick={() => setDeleteId(camera.id)}
                        >
                          <Trash2 className="mr-2 h-4 w-4" />
                          Delete
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>
                  <div className="mt-3 flex items-center justify-between">
                    <span className="text-xs text-muted-foreground">
                      {camera.lastSeenAt
                        ? `Last seen: ${new Date(camera.lastSeenAt).toLocaleString()}`
                        : 'Never connected'}
                    </span>
                    <Switch
                      checked={camera.isActive}
                      onCheckedChange={(v) => handleToggleActive(camera.id, v)}
                    />
                  </div>
                </CardContent>
              </Card>
            )
          })
        )}
      </div>

      {/* Edge Streaming Dialog */}
      <Dialog open={!!edgeCamera} onOpenChange={() => setEdgeCamera(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Radio className="h-5 w-5" />
              Edge Streaming — {edgeCamera?.name}
            </DialogTitle>
            <DialogDescription>
              For cameras on a remote network (behind NAT/CGNAT) that this server can’t reach.
              An on-site Edge Agent pushes the video to SParking. Generate a token, then set up
              the agent with the details below.
            </DialogDescription>
          </DialogHeader>

          {!edgeToken ? (
            <div className="space-y-4">
              {edgeCamera?.sourceMode === 'EDGE_PUSH' && (
                <p className="text-sm text-muted-foreground">
                  This camera is already set to Edge push. Generating a new token
                  <span className="font-medium"> revokes the old one</span> — the agent will
                  need the new token to keep streaming.
                </p>
              )}
              <Button onClick={handleGenerateToken} disabled={edgeLoading} className="w-full">
                <KeyRound className="mr-2 h-4 w-4" />
                {edgeLoading ? 'Generating…' : edgeCamera?.sourceMode === 'EDGE_PUSH' ? 'Regenerate ingest token' : 'Enable edge push & generate token'}
              </Button>
            </div>
          ) : (
            <div className="space-y-4">
              <div className="rounded-md border border-yellow-500/40 bg-yellow-500/10 p-3 text-sm">
                Copy the token now — it is shown <span className="font-semibold">only once</span>.
              </div>

              {/* Copyable fields the operator hands to the on-site agent */}
              {[
                { label: 'Ingest token', value: edgeToken.token, field: 'token' },
                { label: 'Portal ingest URL', value: `${portalBase}${edgeToken.ingestUrl}`, field: 'url' },
                { label: 'Stream key', value: edgeToken.streamKey, field: 'key' },
              ].map(({ label, value, field }) => (
                <div key={field} className="space-y-1">
                  <Label className="text-xs text-muted-foreground">{label}</Label>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 overflow-x-auto rounded bg-muted px-2 py-1.5 text-xs break-all">
                      {value}
                    </code>
                    <Button size="icon" variant="outline" onClick={() => copyToClipboard(value, field)}>
                      {copied === field ? <Check className="h-4 w-4 text-green-600" /> : <Copy className="h-4 w-4" />}
                    </Button>
                  </div>
                </div>
              ))}

              <p className="text-xs text-muted-foreground">
                In the Edge Agent app: paste the Portal ingest URL and Ingest token, add the
                camera’s local RTSP URL, then Save and Start.
              </p>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setEdgeCamera(null)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Live Stream Dialog */}
      <Dialog open={!!streamingCamera} onOpenChange={() => setStreamingCamera(null)}>
        <DialogContent className="max-w-4xl p-0">
          <DialogHeader className="sr-only">
            <DialogTitle>{streamingCamera?.name || 'Camera'} - Live Stream</DialogTitle>
          </DialogHeader>
          <div className="relative">
            <Button
              variant="ghost"
              size="icon"
              className="absolute top-2 right-2 z-10 bg-black/50 hover:bg-black/70 text-white"
              onClick={() => setStreamingCamera(null)}
            >
              <X className="h-4 w-4" />
            </Button>
            {streamingCamera && (
              <CameraStream
                cameraId={streamingCamera.id}
                cameraName={streamingCamera.name}
                status={streamingCamera.status}
                showControls={true}
                autoPlay={true}
              />
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Camera Details Dialog */}
      <Dialog open={!!selectedCamera} onOpenChange={() => setSelectedCamera(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{selectedCamera?.name}</DialogTitle>
            <DialogDescription>Camera details and configuration</DialogDescription>
          </DialogHeader>
          {selectedCamera && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label className="text-muted-foreground">Status</Label>
                  <div className="flex items-center gap-2 mt-1">
                    <div className={cn('h-2 w-2 rounded-full', statusConfig[selectedCamera.status]?.color)} />
                    <span className="font-medium">{statusConfig[selectedCamera.status]?.label || selectedCamera.status}</span>
                  </div>
                </div>
                <div>
                  <Label className="text-muted-foreground">Active</Label>
                  <p className="font-medium">{selectedCamera.isActive ? 'Yes' : 'No'}</p>
                </div>
                <div>
                  <Label className="text-muted-foreground">Zone</Label>
                  <p className="font-medium">{selectedCamera.zone?.name || 'Not assigned'}</p>
                </div>
                <div>
                  <Label className="text-muted-foreground">Parking Lot</Label>
                  <p className="font-medium">{selectedCamera.parkingLot.name}</p>
                </div>
                <div>
                  <Label className="text-muted-foreground">Coverage</Label>
                  <p className="font-medium">{selectedCamera.coverageSlots} slots</p>
                </div>
                <div>
                  <Label className="text-muted-foreground">Mapped Slots</Label>
                  <p className="font-medium">{selectedCamera._count.slots}</p>
                </div>
              </div>
              <div>
                <Label className="text-muted-foreground">RTSP URL</Label>
                <p className="font-mono text-sm bg-muted p-2 rounded mt-1 break-all">
                  {selectedCamera.rtspUrl}
                </p>
              </div>
              {selectedCamera.positionDescription && (
                <div>
                  <Label className="text-muted-foreground">Position</Label>
                  <p className="font-medium">{selectedCamera.positionDescription}</p>
                </div>
              )}
              <div className="flex gap-2">
                {selectedCamera.hasIR && <Badge>Infrared</Badge>}
                {selectedCamera.hasPTZ && <Badge>PTZ</Badge>}
                {selectedCamera.resolution && <Badge variant="outline">{selectedCamera.resolution}</Badge>}
                {selectedCamera.frameRate && <Badge variant="outline">{selectedCamera.frameRate} fps</Badge>}
              </div>
              <DialogFooter>
                {selectedCamera.status === 'ONLINE' && (
                  <Button onClick={() => {
                    setStreamingCamera(selectedCamera)
                    setSelectedCamera(null)
                  }}>
                    <Play className="h-4 w-4 mr-2" />
                    View Live Stream
                  </Button>
                )}
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Edit Camera Dialog */}
      <Dialog open={!!editingCamera} onOpenChange={() => setEditingCamera(null)}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Edit Camera</DialogTitle>
            <DialogDescription>
              Update camera configuration
            </DialogDescription>
          </DialogHeader>
          {editingCamera && (
            <form onSubmit={handleUpdateCamera}>
              <div className="grid gap-4 py-4 max-h-[60vh] overflow-y-auto">
                <div className="grid gap-2">
                  <Label htmlFor="edit-name">Camera Name *</Label>
                  <Input
                    id="edit-name"
                    name="name"
                    defaultValue={editingCamera.name}
                    required
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="edit-rtspUrl">RTSP URL *</Label>
                  <Input
                    id="edit-rtspUrl"
                    name="rtspUrl"
                    defaultValue={editingCamera.rtspUrl}
                    required
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="edit-onvifUrl">ONVIF URL (Optional)</Label>
                  <Input
                    id="edit-onvifUrl"
                    name="onvifUrl"
                    defaultValue={editingCamera.onvifUrl || ''}
                  />
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div className="grid gap-2">
                    <Label htmlFor="edit-username">Username</Label>
                    <Input
                      id="edit-username"
                      name="username"
                      defaultValue={editingCamera.username || ''}
                    />
                  </div>
                  <div className="grid gap-2">
                    <Label htmlFor="edit-password">Password</Label>
                    <Input
                      id="edit-password"
                      name="password"
                      type="password"
                      placeholder="Leave blank to keep current"
                    />
                  </div>
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="edit-positionDescription">Position Description</Label>
                  <Input
                    id="edit-positionDescription"
                    name="positionDescription"
                    defaultValue={editingCamera.positionDescription || ''}
                  />
                </div>
                <div className="grid gap-2">
                  <Label htmlFor="edit-coverageSlots">Coverage (slots)</Label>
                  <Input
                    id="edit-coverageSlots"
                    name="coverageSlots"
                    type="number"
                    defaultValue={editingCamera.coverageSlots}
                    min={1}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <Label htmlFor="edit-hasIR">Infrared (Night Vision)</Label>
                  <Switch
                    id="edit-hasIR"
                    checked={editHasIR}
                    onCheckedChange={setEditHasIR}
                  />
                </div>
                <div className="flex items-center justify-between">
                  <Label htmlFor="edit-hasPTZ">Pan-Tilt-Zoom (PTZ)</Label>
                  <Switch
                    id="edit-hasPTZ"
                    checked={editHasPTZ}
                    onCheckedChange={setEditHasPTZ}
                  />
                </div>
              </div>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setEditingCamera(null)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={updating}>
                  {updating ? 'Saving...' : 'Save Changes'}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <ConfirmDialog
        open={!!deleteId}
        onOpenChange={(open) => !open && setDeleteId(null)}
        title="Delete Camera"
        description="Are you sure you want to delete this camera? This action cannot be undone."
        confirmText="Delete"
        variant="destructive"
        onConfirm={handleDelete}
        loading={deleting}
      />
    </div>
  )
}
