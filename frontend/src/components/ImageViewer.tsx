import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  ImageOff,
  Loader2,
  RotateCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { getErrorMessage } from '../api/client'
import type { OcrStatus, VisitImage } from '../api/types'

export interface ImageViewerProps {
  images: VisitImage[]
  selectedImageId: number | null
  onSelectImage: (id: number) => void
  onExtractSingle: (id: number) => Promise<void>
  onDeleteImage: (id: number) => Promise<void>
  extractingIds: number[]
  isAnyExtracting?: boolean
}

const MIN_ZOOM = 0.5
const MAX_ZOOM = 3
const ZOOM_STEP = 0.25
const WHEEL_ZOOM_STEP = 0.15

function clampZoom(value: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Number(value.toFixed(2))))
}

const OCR_STATUS_CONFIG: Record<
  OcrStatus,
  { label: string; badgeClass: string; dotClass: string }
> = {
  pending: {
    label: '待提取',
    badgeClass: 'border-slate-200 bg-slate-100 text-slate-700',
    dotClass: 'bg-slate-400',
  },
  processing: {
    label: '提取中',
    badgeClass: 'border-sky-200 bg-sky-50 text-sky-700',
    dotClass: 'bg-sky-500 animate-pulse',
  },
  done: {
    label: '已提取',
    badgeClass: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    dotClass: 'bg-emerald-500',
  },
  failed: {
    label: '失败',
    badgeClass: 'border-rose-200 bg-rose-50 text-rose-700',
    dotClass: 'bg-rose-500',
  },
}

export function ImageViewer({
  images,
  selectedImageId,
  onSelectImage,
  onExtractSingle,
  onDeleteImage,
  extractingIds,
  isAnyExtracting = false,
}: ImageViewerProps) {
  const [zoom, setZoom] = useState(1)
  const [rotation, setRotation] = useState(0)
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 })
  const [isInteracting, setIsInteracting] = useState(false)
  const [showRawResponse, setShowRawResponse] = useState(false)
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null)
  const [deletingId, setDeletingId] = useState<number | null>(null)
  const [actionError, setActionError] = useState('')

  const mountedRef = useRef(true)
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const zoomRef = useRef(zoom)
  zoomRef.current = zoom
  const activePointersRef = useRef<Map<number, { x: number; y: number }>>(new Map())
  const pinchStartRef = useRef<{ distance: number; zoom: number } | null>(null)
  const panStartRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    originX: number
    originY: number
  } | null>(null)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const matchedIndex = images.findIndex((img) => img.id === selectedImageId)
  const activeIndex = matchedIndex >= 0 ? matchedIndex : 0
  const active = images[activeIndex] ?? null
  const activeId = active?.id ?? null

  // Reset viewer state when switching images
  useEffect(() => {
    setZoom(1)
    zoomRef.current = 1
    setRotation(0)
    setPan({ x: 0, y: 0 })
    setIsInteracting(false)
    setShowRawResponse(false)
    setConfirmDeleteId(null)
    setActionError('')
    panStartRef.current = null
    pinchStartRef.current = null
    activePointersRef.current.clear()
  }, [activeId])

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) {
      return
    }
    const handleWheel = (event: WheelEvent) => {
      event.preventDefault()
      const delta = event.deltaY < 0 ? WHEEL_ZOOM_STEP : -WHEEL_ZOOM_STEP
      const next = clampZoom(zoomRef.current + delta)
      zoomRef.current = next
      setZoom(next)
      if (next <= 1) {
        setPan({ x: 0, y: 0 })
      }
    }
    viewport.addEventListener('wheel', handleWheel, { passive: false })
    return () => {
      viewport.removeEventListener('wheel', handleWheel)
    }
  }, [activeId])

  if (!active) {
    return (
      <div className="flex min-h-[340px] flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-slate-50/80 p-8 text-center">
        <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-slate-200/80 text-slate-500">
          <ImageOff className="h-6 w-6" />
        </div>
        <p className="mt-3 text-sm font-medium text-slate-700">暂无病例影像</p>
        <p className="mt-1 text-xs text-slate-500">
          上传化验单或病历照片后，可在此放大核对并进行 AI 提取。
        </p>
      </div>
    )
  }

  const statusMeta = OCR_STATUS_CONFIG[active.ocr_status] ?? OCR_STATUS_CONFIG.pending
  const isExtracting =
    extractingIds.includes(active.id) || active.ocr_status === 'processing'
  const isDeleting = deletingId === active.id
  const hasRawResponse = Boolean(active.raw_ai_response && active.raw_ai_response.trim())

  const applyZoom = (nextRaw: number) => {
    const next = clampZoom(nextRaw)
    zoomRef.current = next
    setZoom(next)
    if (next <= 1) {
      setPan({ x: 0, y: 0 })
    }
  }

  const handleZoomOut = () => {
    applyZoom(zoomRef.current - ZOOM_STEP)
  }

  const handleZoomIn = () => {
    applyZoom(zoomRef.current + ZOOM_STEP)
  }

  const handleZoomReset = () => {
    applyZoom(1)
    setPan({ x: 0, y: 0 })
  }

  const handleRotate = () => {
    setRotation((prev) => (prev + 90) % 360)
  }

  const handleExtractClick = async () => {
    if (isExtracting || isAnyExtracting || isDeleting) {
      return
    }
    setActionError('')
    try {
      await onExtractSingle(active.id)
    } catch (err) {
      if (!mountedRef.current) {
        return
      }
      setActionError(getErrorMessage(err, '单张提取失败，请重试'))
    }
  }

  const handleConfirmDelete = async () => {
    if (isDeleting || isExtracting) {
      return
    }
    const targetId = active.id
    setDeletingId(targetId)
    setActionError('')
    try {
      await onDeleteImage(targetId)
      if (!mountedRef.current) {
        return
      }
      setConfirmDeleteId(null)
    } catch (err) {
      if (!mountedRef.current) {
        return
      }
      setActionError(getErrorMessage(err, '删除图片失败，请重试'))
    } finally {
      if (mountedRef.current) {
        setDeletingId((prev) => (prev === targetId ? null : prev))
      }
    }
  }

  const handleViewportPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) {
      return
    }
    try {
      event.currentTarget.setPointerCapture(event.pointerId)
    } catch {
      // Ignore capture errors
    }

    activePointersRef.current.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
    })

    if (activePointersRef.current.size === 2) {
      panStartRef.current = null
      const [p1, p2] = Array.from(activePointersRef.current.values())
      const distance = Math.hypot(p2.x - p1.x, p2.y - p1.y)
      pinchStartRef.current = { distance, zoom: zoomRef.current }
      setIsInteracting(true)
      return
    }

    if (activePointersRef.current.size > 2 || zoomRef.current <= 1) {
      panStartRef.current = null
      setIsInteracting(false)
      return
    }

    setIsInteracting(true)
    panStartRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      originX: pan.x,
      originY: pan.y,
    }
  }

  const handleViewportPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (activePointersRef.current.has(event.pointerId)) {
      activePointersRef.current.set(event.pointerId, {
        x: event.clientX,
        y: event.clientY,
      })
    }

    if (activePointersRef.current.size === 2) {
      const [p1, p2] = Array.from(activePointersRef.current.values())
      const currentDist = Math.hypot(p2.x - p1.x, p2.y - p1.y)
      if (!pinchStartRef.current) {
        panStartRef.current = null
        pinchStartRef.current = { distance: currentDist, zoom: zoomRef.current }
        setIsInteracting(true)
        return
      }
      if (pinchStartRef.current.distance > 0) {
        applyZoom(pinchStartRef.current.zoom * (currentDist / pinchStartRef.current.distance))
      }
      return
    }

    const start = panStartRef.current
    if (!start || start.pointerId !== event.pointerId) {
      return
    }
    setPan({
      x: start.originX + (event.clientX - start.startX),
      y: start.originY + (event.clientY - start.startY),
    })
  }

  const handleViewportPointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    activePointersRef.current.delete(event.pointerId)
    if (activePointersRef.current.size < 2) {
      pinchStartRef.current = null
    }
    if (panStartRef.current?.pointerId === event.pointerId) {
      panStartRef.current = null
    }
    if (!pinchStartRef.current && !panStartRef.current) {
      setIsInteracting(false)
    }
    try {
      if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
    } catch {
      // Ignore release errors
    }
  }

  return (
    <div className="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-slate-50/90 px-3 py-2.5">
        {/* Left: Image index & status badges */}
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span
            className="text-sm font-semibold text-slate-900"
            title={active.original_filename}
          >
            图 {activeIndex + 1}
          </span>

          <span
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusMeta.badgeClass}`}
          >
            {active.ocr_status === 'processing' ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : active.ocr_status === 'done' ? (
              <CheckCircle2 className="h-3 w-3" />
            ) : active.ocr_status === 'failed' ? (
              <AlertCircle className="h-3 w-3" />
            ) : (
              <Clock className="h-3 w-3" />
            )}
            <span>{statusMeta.label}</span>
          </span>

          {active.is_redacted && (
            <span className="inline-flex items-center gap-1 rounded-full border border-teal-200 bg-teal-50 px-2 py-0.5 text-[11px] font-medium text-teal-700">
              <ShieldCheck className="h-3 w-3" />
              <span>已脱敏</span>
            </span>
          )}
        </div>

        {/* Right: Zoom, Rotate, Extract, Delete */}
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Zoom Controls */}
          <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-0.5">
            <button
              type="button"
              onClick={handleZoomOut}
              disabled={zoom <= MIN_ZOOM}
              className="rounded-md p-1 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40"
              aria-label="缩小"
              title="缩小"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handleZoomReset}
              className="min-w-[46px] rounded-md px-1.5 py-0.5 text-center text-xs font-medium tabular-nums text-slate-700 transition hover:bg-slate-100"
              aria-label="重置缩放为 100%"
              title="重置缩放为 100%"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={handleZoomIn}
              disabled={zoom >= MAX_ZOOM}
              className="rounded-md p-1 text-slate-600 transition hover:bg-slate-100 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40"
              aria-label="放大"
              title="放大"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Rotate 90° */}
          <button
            type="button"
            onClick={handleRotate}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 transition hover:bg-slate-100"
            title="顺时针旋转 90°"
          >
            <RotateCw className="h-3.5 w-3.5" />
            <span>旋转 90°</span>
          </button>

          {/* Single-image Extract / Retry */}
          <button
            type="button"
            onClick={() => void handleExtractClick()}
            disabled={isExtracting || isAnyExtracting || isDeleting}
            title={
              !isExtracting && isAnyExtracting
                ? '当前有其他影像正在提取中，请稍候'
                : undefined
            }
            className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-2.5 py-1 text-xs font-medium text-white shadow-2xs transition hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isExtracting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>提取中...</span>
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" />
                <span>{active.ocr_status === 'failed' ? '重试提取' : 'AI 提取'}</span>
              </>
            )}
          </button>

          {/* Delete with inline confirmation */}
          {confirmDeleteId === active.id ? (
            <div className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-1.5 py-0.5">
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                disabled={isDeleting || isExtracting}
                className="inline-flex items-center gap-1 rounded-md bg-rose-600 px-2 py-0.5 text-xs font-medium text-white hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isDeleting ? (
                  <>
                    <Loader2 className="h-3 w-3 animate-spin" />
                    <span>删除中...</span>
                  </>
                ) : (
                  <span>确认删除</span>
                )}
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteId(null)}
                disabled={isDeleting}
                className="rounded-md px-1.5 py-0.5 text-xs font-medium text-slate-600 hover:bg-white disabled:opacity-50"
              >
                取消
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDeleteId(active.id)}
              disabled={isDeleting || isExtracting}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-rose-600 transition hover:border-rose-200 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"
              aria-label="删除图片"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>删除</span>
            </button>
          )}
        </div>
      </div>

      {/* Inline Action Error */}
      {actionError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-2 border-b border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"
        >
          <div className="flex items-start gap-1.5">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError('')}
            className="shrink-0 font-medium text-rose-600 hover:underline"
          >
            关闭
          </button>
        </div>
      )}

      {/* OCR Failed Banner */}
      {active.ocr_status === 'failed' && (
        <div
          role="alert"
          className="border-b border-rose-200 bg-rose-50/90 px-3 py-2.5 text-xs text-rose-800"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="flex min-w-0 flex-1 items-start gap-2">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-600" />
              <div className="min-w-0">
                <p className="font-semibold text-rose-900">AI 提取失败</p>
                <p className="mt-0.5 break-words text-rose-700">
                  {active.ocr_error?.trim() || '提取失败，请点击重试'}
                </p>
              </div>
            </div>

            {hasRawResponse && (
              <button
                type="button"
                onClick={() => setShowRawResponse((prev) => !prev)}
                aria-expanded={showRawResponse}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-rose-200 bg-white px-2 py-1 text-[11px] font-medium text-rose-700 transition hover:bg-rose-100/60"
              >
                <span>{showRawResponse ? '收起原始响应' : '查看原始响应'}</span>
                {showRawResponse ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </button>
            )}
          </div>

          {hasRawResponse && showRawResponse && (
            <pre className="mt-2 max-h-40 overflow-auto rounded-lg border border-rose-200 bg-white p-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-all text-slate-700">
              {active.raw_ai_response}
            </pre>
          )}
        </div>
      )}

      {/* Main Image Viewport */}
      <div
        ref={viewportRef}
        onPointerDown={handleViewportPointerDown}
        onPointerMove={handleViewportPointerMove}
        onPointerUp={handleViewportPointerEnd}
        onPointerCancel={handleViewportPointerEnd}
        className={`relative flex h-[360px] touch-none items-center justify-center overflow-hidden bg-slate-900/95 p-3 sm:h-[460px] ${
          zoom > 1 ? 'cursor-grab active:cursor-grabbing' : ''
        }`}
      >
        <img
          src={active.url}
          alt={active.original_filename || `图 ${activeIndex + 1}`}
          draggable={false}
          className={`max-h-full max-w-full object-contain select-none ${
            isInteracting ? '' : 'transition-transform duration-150'
          }`}
          style={{
            transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom}) rotate(${rotation}deg)`,
          }}
        />
      </div>

      {/* Bottom Thumbnail Strip */}
      <div className="border-t border-slate-200 bg-slate-50 px-3 py-2.5">
        <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
          {images.map((img, idx) => {
            const isSelected = img.id === active.id
            const thumbStatus = OCR_STATUS_CONFIG[img.ocr_status] ?? OCR_STATUS_CONFIG.pending
            return (
              <button
                key={img.id}
                type="button"
                onClick={() => onSelectImage(img.id)}
                className={`group relative flex shrink-0 flex-col items-center rounded-xl border p-1 transition ${
                  isSelected
                    ? 'border-teal-600 bg-teal-50/70 ring-2 ring-teal-600/30'
                    : 'border-slate-200 bg-white hover:border-slate-300'
                }`}
                aria-current={isSelected ? 'true' : undefined}
                title={img.original_filename || `图${idx + 1}`}
              >
                <div className="relative h-14 w-14 overflow-hidden rounded-lg bg-slate-100">
                  <img
                    src={img.url}
                    alt={`图${idx + 1}`}
                    loading="lazy"
                    className="h-full w-full object-cover"
                  />
                  <span
                    className={`absolute top-1 right-1 h-2.5 w-2.5 rounded-full ring-2 ring-white ${thumbStatus.dotClass}`}
                    title={thumbStatus.label}
                  />
                </div>
                <span
                  className={`mt-1 text-[11px] font-medium ${
                    isSelected ? 'text-teal-800' : 'text-slate-600'
                  }`}
                >
                  图{idx + 1}
                </span>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
