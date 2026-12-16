import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import {
  AlertCircle,
  Brush,
  ChevronLeft,
  ChevronRight,
  Loader2,
  RotateCcw,
  ShieldCheck,
  Square,
  Undo2,
  Upload,
  X,
} from 'lucide-react'
import { getErrorMessage } from '../api/client'

export interface RedactionCanvasProps {
  files: File[]
  defaultRedactedOnly: boolean
  onCancel: () => void
  onConfirmUpload: (preparedFiles: File[], isRedacted: boolean) => Promise<void>
}

type RedactionTool = 'rect' | 'brush'

interface Point {
  x: number
  y: number
}

interface RectShape {
  x: number
  y: number
  width: number
  height: number
}

type RedactionAction =
  | ({ type: 'rect' } & RectShape)
  | { type: 'brush'; points: Point[]; lineWidthRatio: number }

const MAX_CANVAS_EDGE = 3072
const MAX_CANVAS_AREA = 12_000_000

const BRUSH_SIZES: Array<{ label: string; value: number }> = [
  { label: '细', value: 18 },
  { label: '中', value: 32 },
  { label: '粗', value: 54 },
]

function computeTargetDimensions(
  naturalWidth: number,
  naturalHeight: number,
): { width: number; height: number } {
  if (naturalWidth <= 0 || naturalHeight <= 0) {
    return { width: 0, height: 0 }
  }
  const maxEdge = Math.max(naturalWidth, naturalHeight)
  const edgeScale = maxEdge > MAX_CANVAS_EDGE ? MAX_CANVAS_EDGE / maxEdge : 1
  const area = naturalWidth * naturalHeight
  const areaScale = area > MAX_CANVAS_AREA ? Math.sqrt(MAX_CANVAS_AREA / area) : 1
  const scale = Math.min(1, edgeScale, areaScale)
  return {
    width: Math.max(1, Math.floor(naturalWidth * scale)),
    height: Math.max(1, Math.floor(naturalHeight * scale)),
  }
}

function drawRedactionActions(
  ctx: CanvasRenderingContext2D,
  actions: RedactionAction[],
  canvasWidth: number,
  canvasHeight: number,
): void {
  const maxEdge = Math.max(canvasWidth, canvasHeight)
  ctx.save()
  ctx.fillStyle = '#000000'
  ctx.strokeStyle = '#000000'
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  for (const action of actions) {
    if (action.type === 'rect') {
      ctx.fillRect(
        action.x * canvasWidth,
        action.y * canvasHeight,
        action.width * canvasWidth,
        action.height * canvasHeight,
      )
      continue
    }

    if (action.points.length === 0) {
      continue
    }

    const lineWidth = Math.max(1, action.lineWidthRatio * maxEdge)

    if (action.points.length === 1) {
      ctx.beginPath()
      ctx.arc(
        action.points[0].x * canvasWidth,
        action.points[0].y * canvasHeight,
        lineWidth / 2,
        0,
        Math.PI * 2,
      )
      ctx.fill()
      continue
    }

    ctx.lineWidth = lineWidth
    ctx.beginPath()
    ctx.moveTo(action.points[0].x * canvasWidth, action.points[0].y * canvasHeight)
    for (let i = 1; i < action.points.length; i += 1) {
      ctx.lineTo(action.points[i].x * canvasWidth, action.points[i].y * canvasHeight)
    }
    ctx.stroke()
  }

  ctx.restore()
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(objectUrl)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl)
      reject(new Error(`无法读取图片：${file.name}`))
    }
    img.src = objectUrl
  })
}

async function renderFileBlob(
  file: File,
  actions: RedactionAction[],
  saveRedactedOnly: boolean,
): Promise<File> {
  if (actions.length === 0 && !saveRedactedOnly) {
    return file
  }

  const img = await loadImageFromFile(file)
  const naturalWidth = img.naturalWidth || img.width
  const naturalHeight = img.naturalHeight || img.height
  const { width, height } = computeTargetDimensions(naturalWidth, naturalHeight)
  if (width <= 0 || height <= 0) {
    throw new Error(`图片尺寸无效：${file.name}`)
  }

  const offscreen = document.createElement('canvas')
  offscreen.width = width
  offscreen.height = height
  const ctx = offscreen.getContext('2d')
  if (!ctx) {
    offscreen.width = 0
    offscreen.height = 0
    throw new Error('浏览器不支持 Canvas 绘图，无法完成脱敏处理')
  }

  let blob: Blob
  try {
    // Fill white base so transparent PNGs do not turn black on JPEG export
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(img, 0, 0, width, height)
    drawRedactionActions(ctx, actions, width, height)

    blob = await new Promise<Blob>((resolve, reject) => {
      offscreen.toBlob(
        (result) => {
          if (result) {
            resolve(result)
          } else {
            reject(new Error(`导出脱敏图片失败：${file.name}`))
          }
        },
        'image/jpeg',
        0.9,
      )
    })
  } finally {
    offscreen.width = 0
    offscreen.height = 0
  }

  const dotIdx = file.name.lastIndexOf('.')
  const baseName = dotIdx > 0 ? file.name.slice(0, dotIdx) : file.name || 'image'
  return new File([blob], `${baseName}_redacted.jpg`, { type: 'image/jpeg' })
}

export function RedactionCanvas({
  files,
  defaultRedactedOnly,
  onCancel,
  onConfirmUpload,
}: RedactionCanvasProps) {
  const [currentIndex, setCurrentIndex] = useState(0)
  const [tool, setTool] = useState<RedactionTool>('rect')
  const [brushPreset, setBrushPreset] = useState<number>(32)
  const [actionsByIdx, setActionsByIdx] = useState<Record<number, RedactionAction[]>>({})
  const [saveRedactedOnly, setSaveRedactedOnly] = useState(defaultRedactedOnly)
  const [imageLoading, setImageLoading] = useState(false)
  const [imageLoadError, setImageLoadError] = useState('')
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState('')

  const mountedRef = useRef(true)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const loadedImgRef = useRef<HTMLImageElement | null>(null)
  const activePointerIdRef = useRef<number | null>(null)
  const dragStartRef = useRef<Point | null>(null)
  const previewRectRef = useRef<RectShape | null>(null)
  const activeStrokeRef = useRef<{ points: Point[]; lineWidthRatio: number } | null>(null)

  const safeIndex = files.length > 0 ? Math.min(currentIndex, files.length - 1) : 0
  const activeFile = files[safeIndex] ?? null
  const currentActions = actionsByIdx[safeIndex] ?? []

  const actionsByIdxRef = useRef(actionsByIdx)
  actionsByIdxRef.current = actionsByIdx
  const safeIndexRef = useRef(safeIndex)
  safeIndexRef.current = safeIndex

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const resetActiveGesture = useCallback(() => {
    activePointerIdRef.current = null
    dragStartRef.current = null
    previewRectRef.current = null
    activeStrokeRef.current = null
  }, [])

  useEffect(() => {
    setCurrentIndex(0)
    setActionsByIdx({})
    setSaveRedactedOnly(defaultRedactedOnly)
    setError('')
    resetActiveGesture()
  }, [files, defaultRedactedOnly, resetActiveGesture])

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !uploading) {
        onCancel()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [uploading, onCancel])

  const redrawCanvas = useCallback((overrideActions?: RedactionAction[]) => {
    const canvas = canvasRef.current
    const img = loadedImgRef.current
    if (!canvas || !img) {
      return
    }

    const naturalWidth = img.naturalWidth || img.width
    const naturalHeight = img.naturalHeight || img.height
    const { width, height } = computeTargetDimensions(naturalWidth, naturalHeight)
    if (width <= 0 || height <= 0) {
      return
    }

    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }

    const ctx = canvas.getContext('2d')
    if (!ctx) {
      return
    }

    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height)

    const actions =
      overrideActions ?? actionsByIdxRef.current[safeIndexRef.current] ?? []
    drawRedactionActions(ctx, actions, canvas.width, canvas.height)

    if (activeStrokeRef.current) {
      drawRedactionActions(
        ctx,
        [
          {
            type: 'brush',
            points: activeStrokeRef.current.points,
            lineWidthRatio: activeStrokeRef.current.lineWidthRatio,
          },
        ],
        canvas.width,
        canvas.height,
      )
    }

    if (previewRectRef.current) {
      const rect = previewRectRef.current
      const rx = rect.x * canvas.width
      const ry = rect.y * canvas.height
      const rw = rect.width * canvas.width
      const rh = rect.height * canvas.height
      ctx.save()
      ctx.fillStyle = '#000000'
      ctx.fillRect(rx, ry, rw, rh)
      ctx.strokeStyle = '#14b8a6'
      ctx.lineWidth = Math.max(2, Math.round(Math.max(canvas.width, canvas.height) / 400))
      ctx.setLineDash([8, 6])
      ctx.strokeRect(rx, ry, rw, rh)
      ctx.restore()
    }
  }, [])

  const redrawRef = useRef(redrawCanvas)
  redrawRef.current = redrawCanvas

  useEffect(() => {
    resetActiveGesture()

    if (!activeFile) {
      loadedImgRef.current = null
      setImageLoading(false)
      setImageLoadError('')
      return
    }

    let cancelled = false
    let revoked = false
    const objectUrl = URL.createObjectURL(activeFile)
    const revokePreviewUrl = () => {
      if (!revoked) {
        revoked = true
        URL.revokeObjectURL(objectUrl)
      }
    }

    const img = new Image()
    loadedImgRef.current = null
    setImageLoading(true)
    setImageLoadError('')

    img.onload = () => {
      revokePreviewUrl()
      if (cancelled || !mountedRef.current) {
        return
      }
      loadedImgRef.current = img
      setImageLoading(false)
      redrawRef.current()
    }

    img.onerror = () => {
      revokePreviewUrl()
      if (cancelled || !mountedRef.current) {
        return
      }
      loadedImgRef.current = null
      setImageLoading(false)
      setImageLoadError('无法加载图片预览，请检查文件是否损坏')
    }

    img.src = objectUrl

    return () => {
      cancelled = true
      revokePreviewUrl()
    }
  }, [activeFile, resetActiveGesture])

  useEffect(() => {
    if (loadedImgRef.current) {
      redrawCanvas()
    }
  }, [actionsByIdx, safeIndex, redrawCanvas])

  const getCanvasPoint = (event: ReactPointerEvent<HTMLCanvasElement>): Point | null => {
    const canvas = canvasRef.current
    if (!canvas) {
      return null
    }
    const rect = canvas.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) {
      return null
    }
    const normX = (event.clientX - rect.left) / rect.width
    const normY = (event.clientY - rect.top) / rect.height
    return {
      x: Math.max(0, Math.min(1, normX)),
      y: Math.max(0, Math.min(1, normY)),
    }
  }

  const handlePointerDown = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (uploading || imageLoading || imageLoadError || !loadedImgRef.current) {
      return
    }
    if (activePointerIdRef.current !== null) {
      return
    }
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return
    }
    const point = getCanvasPoint(event)
    const canvas = canvasRef.current
    if (!point || !canvas) {
      return
    }

    event.preventDefault()
    activePointerIdRef.current = event.pointerId
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // Ignore environments where pointer capture is unavailable
    }

    if (tool === 'rect') {
      dragStartRef.current = point
      previewRectRef.current = { x: point.x, y: point.y, width: 0, height: 0 }
      activeStrokeRef.current = null
    } else {
      const maxEdge = Math.max(canvas.width, canvas.height)
      const lineWidthRatio = maxEdge > 0 ? Math.max(6 / maxEdge, brushPreset / 1000) : brushPreset / 1000
      dragStartRef.current = null
      previewRectRef.current = null
      activeStrokeRef.current = {
        points: [point],
        lineWidthRatio,
      }
      redrawCanvas()
    }
  }

  const handlePointerMove = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (uploading || event.pointerId !== activePointerIdRef.current) {
      return
    }
    const point = getCanvasPoint(event)
    const canvas = canvasRef.current
    if (!point || !canvas) {
      return
    }

    if (tool === 'rect' && dragStartRef.current) {
      const start = dragStartRef.current
      previewRectRef.current = {
        x: Math.min(start.x, point.x),
        y: Math.min(start.y, point.y),
        width: Math.abs(point.x - start.x),
        height: Math.abs(point.y - start.y),
      }
      redrawCanvas()
    } else if (tool === 'brush' && activeStrokeRef.current) {
      const points = activeStrokeRef.current.points
      const last = points[points.length - 1]
      if (
        !last ||
        Math.hypot((point.x - last.x) * canvas.width, (point.y - last.y) * canvas.height) >= 1
      ) {
        points.push(point)
        redrawCanvas()
      }
    }
  }

  const releaseCaptureIfNeeded = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
    } catch {
      // Ignore pointer release errors
    }
  }

  const handlePointerUp = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.pointerId !== activePointerIdRef.current) {
      return
    }

    let committedAction: RedactionAction | null = null
    const canvas = canvasRef.current

    if (tool === 'rect' && dragStartRef.current) {
      const endPoint = getCanvasPoint(event)
      const start = dragStartRef.current
      const finalRect = endPoint
        ? {
            x: Math.min(start.x, endPoint.x),
            y: Math.min(start.y, endPoint.y),
            width: Math.abs(endPoint.x - start.x),
            height: Math.abs(endPoint.y - start.y),
          }
        : previewRectRef.current

      if (
        finalRect &&
        canvas &&
        finalRect.width * canvas.width >= 2 &&
        finalRect.height * canvas.height >= 2
      ) {
        committedAction = { type: 'rect', ...finalRect }
      }
    } else if (tool === 'brush' && activeStrokeRef.current) {
      if (activeStrokeRef.current.points.length > 0) {
        committedAction = {
          type: 'brush',
          points: [...activeStrokeRef.current.points],
          lineWidthRatio: activeStrokeRef.current.lineWidthRatio,
        }
      }
    }

    resetActiveGesture()
    releaseCaptureIfNeeded(event)

    if (committedAction) {
      const nextActions = [...currentActions, committedAction]
      setActionsByIdx((prev) => ({
        ...prev,
        [safeIndex]: nextActions,
      }))
      redrawCanvas(nextActions)
    } else {
      redrawCanvas()
    }
  }

  const handlePointerCancel = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (event.pointerId !== activePointerIdRef.current) {
      return
    }
    resetActiveGesture()
    releaseCaptureIfNeeded(event)
    redrawCanvas()
  }

  const handleUndo = () => {
    if (uploading || currentActions.length === 0) {
      return
    }
    resetActiveGesture()
    const nextActions = currentActions.slice(0, -1)
    setActionsByIdx((prev) => ({
      ...prev,
      [safeIndex]: nextActions,
    }))
    redrawCanvas(nextActions)
  }

  const handleReset = () => {
    if (uploading || currentActions.length === 0) {
      return
    }
    resetActiveGesture()
    setActionsByIdx((prev) => ({
      ...prev,
      [safeIndex]: [],
    }))
    redrawCanvas([])
  }

  const handleSwitchIndex = (nextIndex: number) => {
    if (uploading || nextIndex < 0 || nextIndex >= files.length || nextIndex === safeIndex) {
      return
    }
    resetActiveGesture()
    setCurrentIndex(nextIndex)
  }

  const handleConfirm = async () => {
    if (uploading || files.length === 0) {
      return
    }

    setUploading(true)
    setError('')

    try {
      const preparedFiles: File[] = []
      for (let i = 0; i < files.length; i += 1) {
        const actions = actionsByIdx[i] ?? []
        const prepared = await renderFileBlob(files[i], actions, saveRedactedOnly)
        if (!mountedRef.current) {
          return
        }
        preparedFiles.push(prepared)
      }

      const hasAnyRedaction = Object.values(actionsByIdx).some((list) => list.length > 0)
      const isRedacted = hasAnyRedaction || saveRedactedOnly

      await onConfirmUpload(preparedFiles, isRedacted)
    } catch (err) {
      if (!mountedRef.current) {
        return
      }
      setError(getErrorMessage(err, '脱敏上传失败，请重试'))
    } finally {
      if (mountedRef.current) {
        setUploading(false)
      }
    }
  }

  if (files.length === 0) {
    return null
  }

  return (
    <div
      className="fixed inset-0 z-50 flex flex-col bg-slate-950/92 text-slate-100 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="redaction-canvas-title"
    >
      {/* Top Bar */}
      <header className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-800 bg-slate-900/95 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-teal-600/20 text-teal-400">
            <ShieldCheck className="h-4.5 w-4.5" />
          </div>
          <div className="min-w-0">
            <h2 id="redaction-canvas-title" className="text-sm font-semibold text-white">
              隐私脱敏涂黑
            </h2>
            <p className="truncate text-xs text-slate-400">
              第 {safeIndex + 1} / {files.length} 张 · {activeFile?.name}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {files.length > 1 && (
            <div className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 p-0.5">
              <button
                type="button"
                onClick={() => handleSwitchIndex(safeIndex - 1)}
                disabled={uploading || safeIndex === 0}
                className="inline-flex items-center gap-0.5 rounded-md px-2 py-1 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
                aria-label="上一张"
              >
                <ChevronLeft className="h-4 w-4" />
                <span className="hidden sm:inline">上一张</span>
              </button>
              <span className="px-1.5 text-xs tabular-nums text-slate-300">
                {safeIndex + 1}/{files.length}
              </span>
              <button
                type="button"
                onClick={() => handleSwitchIndex(safeIndex + 1)}
                disabled={uploading || safeIndex >= files.length - 1}
                className="inline-flex items-center gap-0.5 rounded-md px-2 py-1 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
                aria-label="下一张"
              >
                <span className="hidden sm:inline">下一张</span>
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onCancel}
            disabled={uploading}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-50"
            aria-label="取消脱敏"
          >
            <X className="h-4 w-4" />
            <span>取消</span>
          </button>
        </div>
      </header>

      {/* Canvas Workspace */}
      <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-3 sm:p-6">
        {imageLoading && (
          <div className="flex flex-col items-center gap-2 text-slate-300">
            <Loader2 className="h-7 w-7 animate-spin text-teal-400" />
            <span className="text-xs">正在加载图片...</span>
          </div>
        )}

        {imageLoadError && !imageLoading && (
          <div className="flex max-w-sm flex-col items-center gap-2 rounded-xl border border-rose-500/40 bg-rose-950/60 p-4 text-center text-xs text-rose-200">
            <AlertCircle className="h-5 w-5 text-rose-400" />
            <p>{imageLoadError}</p>
          </div>
        )}

        <canvas
          ref={canvasRef}
          aria-label="隐私涂黑画板"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          onLostPointerCapture={handlePointerCancel}
          className={`max-h-full max-w-full touch-none select-none rounded-lg bg-slate-900 shadow-2xl ${
            imageLoading || imageLoadError ? 'hidden' : 'block'
          } ${uploading ? 'cursor-wait opacity-80' : 'cursor-crosshair'}`}
        />

        {!imageLoading && !imageLoadError && (
          <div className="pointer-events-none absolute top-4 left-1/2 -translate-x-1/2 rounded-full bg-slate-900/80 px-3 py-1 text-[11px] text-slate-200 ring-1 ring-slate-700/80">
            {currentActions.length > 0
              ? `当前已涂黑 ${currentActions.length} 处（不可逆纯黑遮盖）`
              : '请涂黑患者姓名、住院号、身份证号等敏感隐私区域'}
          </div>
        )}
      </div>

      {/* Bottom Controls */}
      <footer className="shrink-0 border-t border-slate-800 bg-slate-900/95 px-4 py-3">
        {error && (
          <div
            role="alert"
            className="mb-3 flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/70 px-3 py-2 text-xs text-rose-200"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <span>{error}</span>
          </div>
        )}

        <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-3">
          {/* Drawing Tools */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-xl border border-slate-700 bg-slate-800 p-1">
              <button
                type="button"
                disabled={uploading}
                onClick={() => setTool('rect')}
                aria-pressed={tool === 'rect'}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  tool === 'rect'
                    ? 'bg-teal-600 text-white shadow-xs'
                    : 'text-slate-300 hover:text-white'
                } disabled:cursor-not-allowed disabled:opacity-50`}
              >
                <Square className="h-3.5 w-3.5" />
                <span>框选涂黑</span>
              </button>
              <button
                type="button"
                disabled={uploading}
                onClick={() => setTool('brush')}
                aria-pressed={tool === 'brush'}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition ${
                  tool === 'brush'
                    ? 'bg-teal-600 text-white shadow-xs'
                    : 'text-slate-300 hover:text-white'
                } disabled:cursor-not-allowed disabled:opacity-50`}
              >
                <Brush className="h-3.5 w-3.5" />
                <span>画笔涂抹</span>
              </button>
            </div>

            {tool === 'brush' && (
              <div className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 p-1">
                {BRUSH_SIZES.map((item) => (
                  <button
                    key={item.value}
                    type="button"
                    disabled={uploading}
                    onClick={() => setBrushPreset(item.value)}
                    aria-pressed={brushPreset === item.value}
                    className={`rounded-lg px-2 py-1 text-xs font-medium transition ${
                      brushPreset === item.value
                        ? 'bg-slate-600 text-white'
                        : 'text-slate-400 hover:text-slate-200'
                    } disabled:cursor-not-allowed disabled:opacity-50`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleUndo}
                disabled={uploading || currentActions.length === 0}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <Undo2 className="h-3.5 w-3.5" />
                <span>撤销</span>
              </button>
              <button
                type="button"
                onClick={handleReset}
                disabled={uploading || currentActions.length === 0}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>重置</span>
              </button>
            </div>
          </div>

          {/* Redacted-only Toggle & Confirm */}
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-200 select-none">
              <input
                type="checkbox"
                checked={saveRedactedOnly}
                disabled={uploading}
                onChange={(e) => setSaveRedactedOnly(e.target.checked)}
                className="h-4 w-4 rounded border-slate-600 bg-slate-800 text-teal-600 focus:ring-teal-500 disabled:cursor-not-allowed"
              />
              <span>仅保留脱敏图（不上传原图）</span>
            </label>

            <button
              type="button"
              onClick={() => void handleConfirm()}
              disabled={uploading || imageLoading || Boolean(imageLoadError)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-teal-500 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {uploading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>正在脱敏上传...</span>
                </>
              ) : (
                <>
                  <Upload className="h-4 w-4" />
                  <span>确认上传（{files.length} 张）</span>
                </>
              )}
            </button>
          </div>
        </div>
      </footer>
    </div>
  )
}
