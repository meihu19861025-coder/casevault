import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from 'react'
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  FileText,
  ImagePlus,
  Images,
  Loader2,
  RefreshCw,
  Settings,
  Sparkles,
  Upload,
  X,
} from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import { api, getErrorMessage } from '../api/client'
import type {
  ExtractResponse,
  VisitDetailResponse,
  VisitStatus,
} from '../api/types'
import { DynamicForm } from '../components/DynamicForm'
import { ImageViewer } from '../components/ImageViewer'
import { RedactionCanvas } from '../components/RedactionCanvas'

const VISIT_STATUS_META: Record<
  VisitStatus,
  { label: string; badgeClass: string; dotClass: string }
> = {
  pending_extract: {
    label: '待提取',
    badgeClass: 'border-slate-200 bg-slate-100 text-slate-700',
    dotClass: 'bg-slate-400',
  },
  pending_review: {
    label: '待核对',
    badgeClass: 'border-amber-200 bg-amber-50 text-amber-800',
    dotClass: 'bg-amber-500',
  },
  verified: {
    label: '已核对',
    badgeClass: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    dotClass: 'bg-emerald-500',
  },
}

const IMAGE_EXT_RE = /\.(jpe?g|png|webp|bmp|gif|heic|heif|tiff?)$/i

function filterImageFiles(fileList: FileList | File[]): File[] {
  return Array.from(fileList).filter(
    (file) => file.type.startsWith('image/') || IMAGE_EXT_RE.test(file.name),
  )
}

function shouldShowSettingsLink(message: string): boolean {
  return /Base URL|API Key|模型|settings|密钥|Model Name/i.test(message)
}

interface ExtractNotice {
  tone: 'success' | 'warning' | 'error'
  summary: string
  detailError?: string
  showSettingsLink?: boolean
}

function buildExtractNotice(res: ExtractResponse): ExtractNotice {
  const firstError =
    res.results.find((item) => item.status === 'failed' && item.error)?.error ?? ''
  const parts = [
    `成功 ${res.succeeded} 张`,
    `新填 ${res.filled} 项`,
    `冲突 ${res.conflicts} 项`,
  ]
  if (res.failed > 0) {
    parts.push(`失败 ${res.failed} 张`)
  }
  if (res.skipped > 0) {
    parts.push(`跳过 ${res.skipped} 项`)
  }

  if (res.processed === 0) {
    return {
      tone: 'warning',
      summary: '没有待提取的影像（所有选中图片可能已在提取中或已提取）。',
    }
  }

  const tone: ExtractNotice['tone'] =
    res.failed > 0 ? (res.succeeded > 0 ? 'warning' : 'error') : 'success'

  return {
    tone,
    summary: `AI 提取完成：${parts.join('，')}。`,
    detailError: firstError || undefined,
    showSettingsLink: firstError ? shouldShowSettingsLink(firstError) : false,
  }
}

export function VisitWorkspacePage() {
  const { visitId } = useParams<{ visitId: string }>()
  const numericVisitId = Number(visitId)
  const isValidId = Number.isInteger(numericVisitId) && numericVisitId > 0

  const [detail, setDetail] = useState<VisitDetailResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [saveRedactedOnly, setSaveRedactedOnly] = useState(true)

  const [selectedImageId, setSelectedImageId] = useState<number | null>(null)
  const [mobileTab, setMobileTab] = useState<'images' | 'form'>('images')

  const [pendingFiles, setPendingFiles] = useState<File[]>([])
  const [isDragOver, setIsDragOver] = useState(false)
  const [extractingIds, setExtractingIds] = useState<number[]>([])
  const [updatingStatus, setUpdatingStatus] = useState(false)
  const [confirmVerifyOpen, setConfirmVerifyOpen] = useState(false)

  const [extractNotice, setExtractNotice] = useState<ExtractNotice | null>(null)
  const [actionError, setActionError] = useState('')

  const mountedRef = useRef(true)
  const routeVersionRef = useRef(0)
  const loadReqIdRef = useRef(0)
  const settingsReqIdRef = useRef(0)
  const cameraInputRef = useRef<HTMLInputElement | null>(null)
  const albumInputRef = useRef<HTMLInputElement | null>(null)
  const dragCounterRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      routeVersionRef.current += 1
      loadReqIdRef.current += 1
      settingsReqIdRef.current += 1
    }
  }, [])

  const loadDetail = useCallback(
    async (options?: {
      silent?: boolean
      preferredImageId?: number | null
      rethrow?: boolean
    }) => {
      if (!isValidId) {
        setLoading(false)
        setLoadError('无效的访视 ID')
        return
      }
      const reqId = ++loadReqIdRef.current
      const routeVer = routeVersionRef.current

      if (!options?.silent) {
        setLoading(true)
      }
      setLoadError('')

      try {
        const data = await api.getVisitDetail(numericVisitId)
        if (
          !mountedRef.current ||
          reqId !== loadReqIdRef.current ||
          routeVer !== routeVersionRef.current
        ) {
          return
        }
        setDetail(data)
        setSelectedImageId((prevSelected) => {
          if (
            options?.preferredImageId !== undefined &&
            options.preferredImageId !== null &&
            data.images.some((img) => img.id === options.preferredImageId)
          ) {
            return options.preferredImageId
          }
          if (
            prevSelected !== null &&
            data.images.some((img) => img.id === prevSelected)
          ) {
            return prevSelected
          }
          return data.images[0]?.id ?? null
        })
      } catch (err) {
        if (
          !mountedRef.current ||
          reqId !== loadReqIdRef.current ||
          routeVer !== routeVersionRef.current
        ) {
          if (options?.rethrow) {
            throw err
          }
          return
        }
        const msg = getErrorMessage(err, '加载访视详情失败')
        if (!options?.silent) {
          setLoadError(msg)
        } else {
          setActionError(msg)
        }
        if (options?.rethrow) {
          throw err
        }
      } finally {
        if (
          mountedRef.current &&
          reqId === loadReqIdRef.current &&
          routeVer === routeVersionRef.current &&
          !options?.silent
        ) {
          setLoading(false)
        }
      }
    },
    [isValidId, numericVisitId],
  )

  // Reset all visit-scoped state when visitId changes
  useEffect(() => {
    routeVersionRef.current += 1
    loadReqIdRef.current += 1
    settingsReqIdRef.current += 1
    dragCounterRef.current = 0

    setDetail(null)
    setLoadError('')
    setSelectedImageId(null)
    setMobileTab('images')
    setPendingFiles([])
    setIsDragOver(false)
    setExtractingIds([])
    setUpdatingStatus(false)
    setConfirmVerifyOpen(false)
    setExtractNotice(null)
    setActionError('')

    if (!isValidId) {
      setLoading(false)
      setLoadError('无效的访视 ID')
      return
    }

    void loadDetail()

    const settingsReqId = ++settingsReqIdRef.current
    const routeVer = routeVersionRef.current
    void api
      .getSettings()
      .then((settings) => {
        if (
          mountedRef.current &&
          settingsReqId === settingsReqIdRef.current &&
          routeVer === routeVersionRef.current
        ) {
          setSaveRedactedOnly(settings.save_redacted_only)
        }
      })
      .catch(() => {
        // Keep default true if settings preload fails
      })
  }, [isValidId, numericVisitId, loadDetail])

  // Escape key closes verify confirmation modal
  useEffect(() => {
    if (!confirmVerifyOpen) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !updatingStatus) {
        setConfirmVerifyOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [confirmVerifyOpen, updatingStatus])

  const pendingOrFailedIds = useMemo(() => {
    if (!detail) {
      return []
    }
    return detail.images
      .filter((img) => img.ocr_status === 'pending' || img.ocr_status === 'failed')
      .map((img) => img.id)
  }, [detail])

  const unresolvedConflictsCount = useMemo(() => {
    if (!detail) {
      return 0
    }
    return Object.values(detail.values).filter(
      (record) =>
        record.conflict_value !== null && record.conflict_value !== undefined,
    ).length
  }, [detail])

  const handleOpenFiles = (files: File[]) => {
    if (files.length === 0) {
      return
    }
    setActionError('')
    setPendingFiles(files)
  }

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = event.target.files ? Array.from(event.target.files) : []
    event.target.value = ''
    if (files.length === 0) {
      return
    }
    const picked = filterImageFiles(files)
    if (picked.length === 0) {
      setActionError('请选择图片文件（支持 JPG、PNG、WebP 等格式）')
      return
    }
    handleOpenFiles(picked)
  }

  const hasFilesData = (event: DragEvent<HTMLDivElement>): boolean =>
    Array.from(event.dataTransfer?.types ?? []).includes('Files')

  const handleDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (!hasFilesData(event)) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    dragCounterRef.current += 1
    setIsDragOver(true)
  }

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!hasFilesData(event)) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
  }

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!hasFilesData(event)) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    dragCounterRef.current = Math.max(0, dragCounterRef.current - 1)
    if (dragCounterRef.current === 0) {
      setIsDragOver(false)
    }
  }

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    event.stopPropagation()
    dragCounterRef.current = 0
    setIsDragOver(false)

    const dropped = filterImageFiles(event.dataTransfer.files)
    if (dropped.length === 0) {
      setActionError('请拖入图片文件（支持 JPG、PNG、WebP 等格式）')
      return
    }
    handleOpenFiles(dropped)
  }

  const handleConfirmUpload = async (
    preparedFiles: File[],
    isRedacted: boolean,
  ) => {
    const routeVer = routeVersionRef.current
    const uploaded = await api.uploadVisitImages(
      numericVisitId,
      preparedFiles,
      isRedacted,
    )
    if (!mountedRef.current || routeVer !== routeVersionRef.current) {
      return
    }
    setActionError('')
    await loadDetail({
      silent: true,
      preferredImageId: uploaded[0]?.id ?? null,
      rethrow: true,
    })
    if (!mountedRef.current || routeVer !== routeVersionRef.current) {
      return
    }
    setPendingFiles([])
  }

  const runExtraction = async (imageIds: number[]) => {
    if (imageIds.length === 0 || extractingIds.length > 0) {
      return
    }
    const routeVer = routeVersionRef.current
    setActionError('')
    setExtractNotice(null)
    setExtractingIds((prev) => Array.from(new Set([...prev, ...imageIds])))

    try {
      const res = await api.extractVisitImages(numericVisitId, imageIds)
      if (!mountedRef.current || routeVer !== routeVersionRef.current) {
        return
      }
      setExtractNotice(buildExtractNotice(res))
      await loadDetail({ silent: true })
    } catch (err) {
      if (!mountedRef.current || routeVer !== routeVersionRef.current) {
        return
      }
      const msg = getErrorMessage(err, 'AI 提取失败，请检查模型配置或网络')
      setExtractNotice({
        tone: 'error',
        summary: 'AI 提取未能完成',
        detailError: msg,
        showSettingsLink: shouldShowSettingsLink(msg),
      })
    } finally {
      if (mountedRef.current && routeVer === routeVersionRef.current) {
        setExtractingIds((prev) =>
          prev.filter((id) => !imageIds.includes(id)),
        )
      }
    }
  }

  const handleDeleteImage = async (imageId: number) => {
    const routeVer = routeVersionRef.current
    setActionError('')
    const remaining =
      detail?.images.filter((img) => img.id !== imageId) ?? []
    const nextPreferred =
      selectedImageId === imageId ? (remaining[0]?.id ?? null) : selectedImageId

    await api.deleteImage(imageId)
    if (!mountedRef.current || routeVer !== routeVersionRef.current) {
      return
    }
    await loadDetail({
      silent: true,
      preferredImageId: nextPreferred,
      rethrow: true,
    })
  }

  const handleSaveValues = async (
    updates: Array<{ field_id: number; value: string | string[] }>,
  ) => {
    const routeVer = routeVersionRef.current
    await api.updateVisitValues(numericVisitId, updates)
    if (!mountedRef.current || routeVer !== routeVersionRef.current) {
      return
    }
    await loadDetail({ silent: true, rethrow: true })
  }

  const handleResolveConflict = async (
    fieldId: number,
    action: 'accept_conflict' | 'keep_current',
  ) => {
    const routeVer = routeVersionRef.current
    await api.resolveFieldConflict(numericVisitId, fieldId, action)
    if (!mountedRef.current || routeVer !== routeVersionRef.current) {
      return
    }
    await loadDetail({ silent: true, rethrow: true })
  }

  const applyVisitStatus = async (nextStatus: VisitStatus) => {
    if (updatingStatus) {
      return
    }
    const routeVer = routeVersionRef.current
    setUpdatingStatus(true)
    setActionError('')
    try {
      const updatedVisit = await api.updateVisit(numericVisitId, {
        status: nextStatus,
      })
      if (!mountedRef.current || routeVer !== routeVersionRef.current) {
        return
      }
      setConfirmVerifyOpen(false)
      setDetail((prev) =>
        prev ? { ...prev, visit: updatedVisit } : prev,
      )
    } catch (err) {
      if (mountedRef.current && routeVer === routeVersionRef.current) {
        setActionError(getErrorMessage(err, '更新访视状态失败，请重试'))
      }
    } finally {
      if (mountedRef.current && routeVer === routeVersionRef.current) {
        setUpdatingStatus(false)
      }
    }
  }

  const handleToggleVerify = () => {
    if (!detail || updatingStatus) {
      return
    }
    if (detail.visit.status === 'verified') {
      void applyVisitStatus('pending_review')
      return
    }
    if (unresolvedConflictsCount > 0) {
      setConfirmVerifyOpen(true)
      return
    }
    void applyVisitStatus('verified')
  }

  const handleJumpToImage = (imageId: number) => {
    setSelectedImageId(imageId)
    setMobileTab('images')
  }

  if (loading) {
    return (
      <div className="flex min-h-[50vh] flex-col items-center justify-center text-slate-500">
        <Loader2 className="h-7 w-7 animate-spin text-teal-600" />
        <p className="mt-3 text-sm">正在加载访视采集工作台...</p>
      </div>
    )
  }

  if (loadError || !detail) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-xs">
        <AlertCircle className="mx-auto h-8 w-8 text-rose-500" />
        <h1 className="mt-3 text-base font-semibold text-slate-900">
          无法加载访视工作台
        </h1>
        <p className="mt-1 text-sm text-rose-700">{loadError || '访视记录不存在'}</p>
        <div className="mt-5 flex items-center justify-center gap-3">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-4 w-4" />
            返回课题列表
          </Link>
          {isValidId && (
            <button
              type="button"
              onClick={() => void loadDetail()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2 text-sm font-medium text-white hover:bg-teal-700"
            >
              <RefreshCw className="h-4 w-4" />
              重试
            </button>
          )}
        </div>
      </div>
    )
  }

  const statusMeta = VISIT_STATUS_META[detail.visit.status]
  const isExtracting = extractingIds.length > 0
  const allExtracted =
    detail.images.length > 0 && pendingOrFailedIds.length === 0

  return (
    <div className="space-y-4">
      {/* Top Bar */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 items-start gap-3">
            <Link
              to={`/studies/${detail.patient.study_id}/patients`}
              className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              <span>病例列表</span>
            </Link>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="truncate text-base font-bold text-slate-900 sm:text-lg">
                  {detail.patient.case_code}
                </h1>
                <span className="rounded-lg bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-700">
                  {detail.visit.visit_name}
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${statusMeta.badgeClass}`}
                >
                  <span className={`h-1.5 w-1.5 rounded-full ${statusMeta.dotClass}`} />
                  {statusMeta.label}
                </span>
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                <span>课题：{detail.patient.study_name}</span>
                <span>影像：{detail.images.length} 张</span>
                {detail.visit.visit_date && (
                  <span>访视日期：{detail.visit.visit_date}</span>
                )}
                {unresolvedConflictsCount > 0 && (
                  <span className="font-medium text-amber-700">
                    {unresolvedConflictsCount} 项冲突待确认
                  </span>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isExtracting || pendingOrFailedIds.length === 0}
              onClick={() => void runExtraction(pendingOrFailedIds)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-3.5 py-2 text-xs font-medium text-white shadow-xs transition hover:bg-teal-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
            >
              {isExtracting ? (
                <>
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  AI 提取中...
                </>
              ) : allExtracted ? (
                <>
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  全部已提取
                </>
              ) : (
                <>
                  <Sparkles className="h-3.5 w-3.5" />
                  一键提取 ({pendingOrFailedIds.length})
                </>
              )}
            </button>

            <button
              type="button"
              disabled={updatingStatus}
              onClick={handleToggleVerify}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-60 ${
                detail.visit.status === 'verified'
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
                  : 'border-slate-200 bg-white text-slate-700 hover:border-teal-300 hover:bg-teal-50/60 hover:text-teal-800'
              }`}
            >
              {updatingStatus ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5" />
              )}
              <span>
                {detail.visit.status === 'verified'
                  ? '已核对（点击重开）'
                  : '标记已核对'}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Extraction Notice Banner */}
      {extractNotice && (
        <div
          role="status"
          className={`flex items-start justify-between gap-3 rounded-2xl border px-4 py-3 text-xs ${
            extractNotice.tone === 'error'
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : extractNotice.tone === 'warning'
                ? 'border-amber-200 bg-amber-50 text-amber-900'
                : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          <div className="space-y-1">
            <p className="font-medium">{extractNotice.summary}</p>
            {extractNotice.detailError && (
              <p className="opacity-90">{extractNotice.detailError}</p>
            )}
            {extractNotice.showSettingsLink && (
              <Link
                to="/settings"
                className="inline-flex items-center gap-1 font-medium underline underline-offset-2 hover:opacity-80"
              >
                <Settings className="h-3.5 w-3.5" />
                前往「系统设置」检查模型配置
              </Link>
            )}
          </div>
          <button
            type="button"
            onClick={() => setExtractNotice(null)}
            className="rounded-lg p-1 opacity-70 transition hover:bg-black/5 hover:opacity-100"
            aria-label="关闭提示"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* General Action Error Banner */}
      {actionError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="space-y-1">
              <p>{actionError}</p>
              {shouldShowSettingsLink(actionError) && (
                <Link
                  to="/settings"
                  className="inline-flex items-center gap-1 font-medium underline underline-offset-2"
                >
                  <Settings className="h-3.5 w-3.5" />
                  前往系统设置
                </Link>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setActionError('')}
            className="rounded-lg p-1 text-rose-500 hover:bg-rose-100"
            aria-label="关闭错误提示"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Mobile Tab Switcher (< lg) */}
      <div className="grid grid-cols-2 gap-2 rounded-2xl border border-slate-200 bg-white p-1.5 shadow-2xs lg:hidden">
        <button
          type="button"
          onClick={() => setMobileTab('images')}
          className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium transition ${
            mobileTab === 'images'
              ? 'bg-teal-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Images className="h-4 w-4" />
          <span>拍照与图片 ({detail.images.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setMobileTab('form')}
          className={`inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium transition ${
            mobileTab === 'form'
              ? 'bg-teal-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <FileText className="h-4 w-4" />
          <span>
            表单核对 ({detail.fields.length}
            {unresolvedConflictsCount > 0 ? ` · ${unresolvedConflictsCount}冲突` : ''})
          </span>
        </button>
      </div>

      {/* Main Split-Screen Workspace */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2 lg:items-start">
        {/* Left Panel: Capture & ImageViewer */}
        <div
          onDragEnter={handleDragEnter}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={`space-y-4 lg:sticky lg:top-18 ${
            mobileTab === 'images' ? 'block' : 'hidden lg:block'
          }`}
        >
          {/* Capture / Upload Controls */}
          <div
            className={`rounded-2xl border-2 border-dashed p-4 transition ${
              isDragOver
                ? 'border-teal-500 bg-teal-50/70'
                : 'border-slate-200 bg-white'
            }`}
          >
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              multiple
              className="hidden"
              onChange={handleFileInputChange}
            />
            <input
              ref={albumInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={handleFileInputChange}
            />

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => cameraInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2 text-xs font-medium text-white shadow-xs transition hover:bg-teal-700"
                >
                  <Camera className="h-4 w-4" />
                  拍照采集
                </button>
                <button
                  type="button"
                  onClick={() => albumInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition hover:border-teal-300 hover:bg-teal-50/60 hover:text-teal-800"
                >
                  <ImagePlus className="h-4 w-4 text-teal-600" />
                  相册 / 拖入图片
                </button>
              </div>

              <div className="flex items-center gap-1.5 text-xs text-slate-500">
                <Upload className="h-3.5 w-3.5 text-slate-400" />
                <span>上传前将打开隐私遮挡画布进行本地涂黑脱敏</span>
              </div>
            </div>
          </div>

          <ImageViewer
            images={detail.images}
            selectedImageId={selectedImageId}
            onSelectImage={setSelectedImageId}
            onExtractSingle={async (imageId) => {
              await runExtraction([imageId])
            }}
            onDeleteImage={handleDeleteImage}
            extractingIds={extractingIds}
            isAnyExtracting={isExtracting}
          />
        </div>

        {/* Right Panel: Dynamic CRF Form */}
        <div className={mobileTab === 'form' ? 'block' : 'hidden lg:block'}>
          <DynamicForm
            key={detail.visit.id}
            fields={detail.fields}
            valuesMap={detail.values}
            images={detail.images}
            onJumpToImage={handleJumpToImage}
            onSaveValues={handleSaveValues}
            onResolveConflict={handleResolveConflict}
          />
        </div>
      </div>

      {/* Redaction Canvas Modal */}
      {pendingFiles.length > 0 && (
        <RedactionCanvas
          files={pendingFiles}
          defaultRedactedOnly={saveRedactedOnly}
          onCancel={() => setPendingFiles([])}
          onConfirmUpload={handleConfirmUpload}
        />
      )}

      {/* Confirm Verify Modal when Unresolved Conflicts Exist */}
      {confirmVerifyOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-verify-title"
          onClick={() => {
            if (!updatingStatus) {
              setConfirmVerifyOpen(false)
            }
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                <AlertTriangle className="h-5 w-5" />
              </div>
              <div>
                <h2
                  id="confirm-verify-title"
                  className="text-base font-semibold text-slate-900"
                >
                  仍有未解决的字段冲突
                </h2>
                <p className="mt-1.5 text-sm text-slate-600">
                  当前访视仍有{' '}
                  <span className="font-semibold text-amber-700">
                    {unresolvedConflictsCount}
                  </span>{' '}
                  个字段存在 AI 多图识别冲突尚未处理。建议先在右侧表单中点击「采纳新值」或「保留当前」，再标记为已核对。
                </p>
              </div>
            </div>

            <div className="mt-6 flex items-center justify-end gap-2">
              <button
                type="button"
                autoFocus
                disabled={updatingStatus}
                onClick={() => setConfirmVerifyOpen(false)}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
              >
                返回处理冲突
              </button>
              <button
                type="button"
                disabled={updatingStatus}
                onClick={() => void applyVisitStatus('verified')}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-60"
              >
                {updatingStatus && (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                )}
                仍标记为已核对
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
