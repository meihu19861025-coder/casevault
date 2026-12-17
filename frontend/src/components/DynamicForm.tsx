import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Save,
  Sparkles,
} from 'lucide-react'
import { getErrorMessage } from '../api/client'
import type { CrfField, FieldValueRecord, VisitImage } from '../api/types'

export interface DynamicFormProps {
  fields: CrfField[]
  valuesMap: Record<string, FieldValueRecord>
  images: VisitImage[]
  onJumpToImage: (imageId: number) => void
  onSaveValues: (
    updates: Array<{ field_id: number; value: string | string[] }>,
  ) => Promise<void>
  onResolveConflict: (
    fieldId: number,
    action: 'accept_conflict' | 'keep_current',
  ) => Promise<void>
}

const NUMBER_INPUT_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/

function parseMultiselect(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    return raw
      .map((item) => String(item).trim())
      .filter((item) => item.length > 0)
  }
  if (typeof raw !== 'string') {
    return []
  }
  const trimmed = raw.trim()
  if (!trimmed) {
    return []
  }
  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (Array.isArray(parsed)) {
      return parsed
        .map((item) => String(item).trim())
        .filter((item) => item.length > 0)
    }
  } catch {
    // Fallback for comma-separated values
  }
  return trimmed
    .split(/[，,;；、|\n/]+/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0)
}

function normalizeForCompare(fieldType: CrfField['field_type'], raw: string): string {
  if (fieldType === 'multiselect') {
    const items = parseMultiselect(raw)
    return items.length > 0 ? JSON.stringify(items) : ''
  }
  return raw
}

function formatDisplayValue(field: CrfField, raw: string): string {
  if (field.field_type === 'multiselect') {
    const items = parseMultiselect(raw)
    return items.length > 0 ? items.join('、') : '（空）'
  }
  if (!raw.trim()) {
    return '（空）'
  }
  return field.unit ? `${raw} ${field.unit}` : raw
}

function buildServerValueMap(
  fields: CrfField[],
  valuesMap: Record<string, FieldValueRecord>,
): Record<number, string> {
  const next: Record<number, string> = {}
  for (const field of fields) {
    const raw = valuesMap[String(field.id)]?.value ?? ''
    next[field.id] = normalizeForCompare(field.field_type, raw)
  }
  return next
}

export function DynamicForm({
  fields,
  valuesMap,
  images,
  onJumpToImage,
  onSaveValues,
  onResolveConflict,
}: DynamicFormProps) {
  const activeFields = useMemo(
    () => fields.filter((field) => field.is_active !== false),
    [fields],
  )

  const serverValues = useMemo(
    () => buildServerValueMap(activeFields, valuesMap),
    [activeFields, valuesMap],
  )

  const [draft, setDraft] = useState<Record<number, string>>(() => serverValues)
  const prevServerValuesRef = useRef<Record<number, string>>(serverValues)
  const acceptedConflictFieldRef = useRef<number | null>(null)
  const savedFieldIdsRef = useRef<Set<number>>(new Set())
  const mountedRef = useRef(true)
  const savedTimerRef = useRef<number | null>(null)

  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [savedNotice, setSavedNotice] = useState('')
  const [resolvingFieldId, setResolvingFieldId] = useState<number | null>(null)
  const [resolvingAction, setResolvingAction] = useState<
    'accept_conflict' | 'keep_current' | null
  >(null)
  const [conflictErrors, setConflictErrors] = useState<Record<number, string>>({})

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      if (savedTimerRef.current !== null) {
        window.clearTimeout(savedTimerRef.current)
        savedTimerRef.current = null
      }
    }
  }, [])

  // Sync incoming server values into draft without clobbering unrelated unsaved edits
  useEffect(() => {
    const prevServer = prevServerValuesRef.current
    const acceptedFieldId = acceptedConflictFieldRef.current
    acceptedConflictFieldRef.current = null
    const savedFieldIds = savedFieldIdsRef.current
    if (savedFieldIds.size > 0) {
      savedFieldIdsRef.current = new Set()
    }

    setDraft((prevDraft) => {
      const nextDraft: Record<number, string> = {}
      let changed = Object.keys(prevDraft).length !== Object.keys(serverValues).length

      for (const field of activeFields) {
        const fid = field.id
        const nextVal = serverValues[fid] ?? ''
        const hadPrev = Object.prototype.hasOwnProperty.call(prevDraft, fid)
        const currentDraftVal = hadPrev ? prevDraft[fid] : nextVal
        const prevSrvVal = Object.prototype.hasOwnProperty.call(prevServer, fid)
          ? prevServer[fid]
          : nextVal

        const isFieldDirtyLocally = hadPrev && currentDraftVal !== prevSrvVal

        if (fid === acceptedFieldId || savedFieldIds.has(fid)) {
          nextDraft[fid] = nextVal
          if (currentDraftVal !== nextVal) {
            changed = true
          }
        } else if (!hadPrev || !isFieldDirtyLocally) {
          nextDraft[fid] = nextVal
          if (!hadPrev || currentDraftVal !== nextVal) {
            changed = true
          }
        } else {
          nextDraft[fid] = currentDraftVal
        }
      }

      return changed ? nextDraft : prevDraft
    })

    prevServerValuesRef.current = serverValues
  }, [activeFields, serverValues])

  const imageIndexMap = useMemo(() => {
    const map = new Map<number, number>()
    images.forEach((img, idx) => {
      map.set(img.id, idx + 1)
    })
    return map
  }, [images])

  const groupedSections = useMemo(() => {
    const groups = new Map<string, CrfField[]>()
    for (const field of activeFields) {
      const sectionName = field.section.trim() || '基本信息'
      const list = groups.get(sectionName)
      if (list) {
        list.push(field)
      } else {
        groups.set(sectionName, [field])
      }
    }
    return Array.from(groups.entries())
  }, [activeFields])

  const dirtyFields = useMemo(() => {
    return activeFields.filter((field) => {
      const draftVal = normalizeForCompare(
        field.field_type,
        draft[field.id] ?? '',
      )
      const srvVal = serverValues[field.id] ?? ''
      return draftVal !== srvVal
    })
  }, [activeFields, draft, serverValues])

  const dirty = dirtyFields.length > 0

  const handleFieldChange = (fieldId: number, value: string) => {
    setSaveError('')
    setDraft((prev) => ({
      ...prev,
      [fieldId]: value,
    }))
  }

  const handleToggleMultiselect = (fieldId: number, option: string) => {
    setSaveError('')
    setDraft((prev) => {
      const current = parseMultiselect(prev[fieldId] ?? '')
      const exists = current.includes(option)
      const next = exists
        ? current.filter((item) => item !== option)
        : [...current, option]
      return {
        ...prev,
        [fieldId]: next.length > 0 ? JSON.stringify(next) : '',
      }
    })
  }

  const handleSave = async (event?: FormEvent<HTMLFormElement>) => {
    event?.preventDefault()
    if (!dirty || saving || resolvingFieldId !== null) {
      return
    }
    setSaveError('')

    const updates: Array<{ field_id: number; value: string | string[] }> = []
    for (const field of dirtyFields) {
      const raw = draft[field.id] ?? ''
      if (field.field_type === 'multiselect') {
        updates.push({
          field_id: field.id,
          value: parseMultiselect(raw),
        })
        continue
      }
      if (field.field_type === 'number') {
        const trimmed = raw.trim()
        if (
          trimmed &&
          (!NUMBER_INPUT_RE.test(trimmed) || !Number.isFinite(Number(trimmed)))
        ) {
          setSaveError(`字段「${field.label}」请输入有效的数值`)
          return
        }
        updates.push({
          field_id: field.id,
          value: trimmed,
        })
        continue
      }
      if (field.field_type === 'text' || field.field_type === 'textarea') {
        updates.push({
          field_id: field.id,
          value: raw.trim(),
        })
        continue
      }
      updates.push({
        field_id: field.id,
        value: raw,
      })
    }

    setSaving(true)
    savedFieldIdsRef.current = new Set(updates.map((item) => item.field_id))

    try {
      await onSaveValues(updates)
      if (!mountedRef.current) {
        return
      }
      const timeLabel = new Date().toLocaleTimeString('zh-CN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
      setSavedNotice(`已保存（${timeLabel}）`)
      if (savedTimerRef.current !== null) {
        window.clearTimeout(savedTimerRef.current)
      }
      savedTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) {
          setSavedNotice('')
        }
        savedTimerRef.current = null
      }, 4000)
    } catch (err) {
      savedFieldIdsRef.current = new Set()
      if (mountedRef.current) {
        setSaveError(getErrorMessage(err, '保存修改失败，请重试'))
      }
    } finally {
      if (mountedRef.current) {
        setSaving(false)
      }
    }
  }

  const handleResolve = async (
    fieldId: number,
    action: 'accept_conflict' | 'keep_current',
  ) => {
    if (resolvingFieldId !== null || saving) {
      return
    }
    setResolvingFieldId(fieldId)
    setResolvingAction(action)
    setConflictErrors((prev) => {
      if (!prev[fieldId]) {
        return prev
      }
      const next = { ...prev }
      delete next[fieldId]
      return next
    })

    if (action === 'accept_conflict') {
      acceptedConflictFieldRef.current = fieldId
    }

    try {
      await onResolveConflict(fieldId, action)
    } catch (err) {
      if (action === 'accept_conflict') {
        acceptedConflictFieldRef.current = null
      }
      if (mountedRef.current) {
        setConflictErrors((prev) => ({
          ...prev,
          [fieldId]: getErrorMessage(err, '冲突处理失败，请重试'),
        }))
      }
    } finally {
      if (mountedRef.current) {
        setResolvingFieldId(null)
        setResolvingAction(null)
      }
    }
  }

  if (activeFields.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
        <p className="text-sm font-medium text-slate-700">当前课题尚未配置激活的 CRF 字段</p>
        <p className="mt-1 text-xs text-slate-500">
          请先前往课题的「CRF 字段设计」页面添加或启用采集字段。
        </p>
      </div>
    )
  }

  return (
    <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
      {/* Sticky Save Bar */}
      <div className="sticky top-14 z-20 rounded-2xl border border-slate-200 bg-white/95 px-4 py-3 shadow-xs backdrop-blur-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2 text-xs">
            {dirty ? (
              <span className="inline-flex items-center gap-1.5 font-medium text-amber-700">
                <span className="h-2 w-2 rounded-full bg-amber-500" />
                有 {dirtyFields.length} 项未保存修改
              </span>
            ) : savedNotice ? (
              <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                {savedNotice}
              </span>
            ) : (
              <span className="text-slate-500">表单内容已与服务器同步</span>
            )}
          </div>

          <button
            type="submit"
            disabled={!dirty || saving || resolvingFieldId !== null}
            className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-3.5 py-2 text-xs font-medium text-white shadow-xs transition hover:bg-teal-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400"
          >
            {saving ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                保存中...
              </>
            ) : (
              <>
                <Save className="h-3.5 w-3.5" />
                保存修改
              </>
            )}
          </button>
        </div>

        {saveError && (
          <div
            role="alert"
            className="mt-2.5 flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"
          >
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span>{saveError}</span>
          </div>
        )}
      </div>

      {/* Sectioned Field Cards */}
      {groupedSections.map(([sectionName, sectionFields]) => (
        <section
          key={sectionName}
          className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs sm:p-5"
        >
          <div className="mb-3.5 flex items-center justify-between border-b border-slate-100 pb-2.5">
            <h2 className="text-sm font-semibold text-slate-900">{sectionName}</h2>
            <span className="text-xs text-slate-400">{sectionFields.length} 项</span>
          </div>

          <div className="space-y-3.5">
            {sectionFields.map((field) => {
              const record = valuesMap[String(field.id)]
              const currentValue = draft[field.id] ?? ''
              const hasAiValue =
                record?.source === 'ai' && Boolean(record?.value)
              const hasConflict =
                record?.conflict_value !== null &&
                record?.conflict_value !== undefined
              const sourceImageIndex =
                record?.source_image_id !== null &&
                record?.source_image_id !== undefined
                  ? imageIndexMap.get(record.source_image_id)
                  : undefined
              const conflictImageIndex =
                record?.conflict_image_id !== null &&
                record?.conflict_image_id !== undefined
                  ? imageIndexMap.get(record.conflict_image_id)
                  : undefined
              const isFieldDirty =
                normalizeForCompare(field.field_type, currentValue) !==
                (serverValues[field.id] ?? '')
              const conflictError = conflictErrors[field.id]
              const isResolvingThis = resolvingFieldId === field.id

              const cardClass = hasConflict
                ? 'border-amber-300 bg-amber-50/70'
                : hasAiValue
                  ? 'border-sky-200 bg-sky-50/60'
                  : 'border-slate-200 bg-slate-50/40'

              const inputBaseClass =
                'w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500'

              const fieldInputId = `crf-field-${field.id}`

              return (
                <div
                  key={field.id}
                  className={`rounded-xl border p-3.5 transition ${cardClass}`}
                >
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor={
                        field.field_type === 'multiselect' ? undefined : fieldInputId
                      }
                      className="flex flex-wrap items-center gap-1.5 text-xs font-medium text-slate-800"
                    >
                      <span>{field.label}</span>
                      {field.unit && field.field_type !== 'number' && (
                        <span className="rounded bg-slate-200/70 px-1.5 py-0.5 text-[10px] font-normal text-slate-600">
                          {field.unit}
                        </span>
                      )}
                      {isFieldDirty && (
                        <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-medium text-amber-800">
                          已修改
                        </span>
                      )}
                    </label>

                    {hasAiValue && (
                      record.source_image_id !== null ? (
                        <button
                          type="button"
                          onClick={() => onJumpToImage(record.source_image_id!)}
                          className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-white px-2 py-0.5 text-[11px] font-medium text-sky-700 transition hover:border-sky-300 hover:bg-sky-100"
                          title="点击跳转到来源病历图片"
                        >
                          <Sparkles className="h-3 w-3" />
                          AI · 图{sourceImageIndex ?? '?'}
                          <ExternalLink className="h-2.5 w-2.5" />
                        </button>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded-full border border-sky-200 bg-white px-2 py-0.5 text-[11px] font-medium text-sky-700">
                          <Sparkles className="h-3 w-3" />
                          AI 提取
                        </span>
                      )
                    )}
                  </div>

                  {/* Field Input Control */}
                  {field.field_type === 'textarea' && (
                    <textarea
                      id={fieldInputId}
                      rows={3}
                      disabled={saving}
                      value={currentValue}
                      onChange={(e) => handleFieldChange(field.id, e.target.value)}
                      placeholder={field.ai_hint || `请输入${field.label}`}
                      className={inputBaseClass}
                    />
                  )}

                  {field.field_type === 'select' && (
                    <select
                      id={fieldInputId}
                      disabled={saving}
                      value={currentValue}
                      onChange={(e) => handleFieldChange(field.id, e.target.value)}
                      className={inputBaseClass}
                    >
                      <option value="">请选择...</option>
                      {field.options.map((opt, idx) => (
                        <option key={`${opt}-${idx}`} value={opt}>
                          {opt}
                        </option>
                      ))}
                      {currentValue && !field.options.includes(currentValue) && (
                        <option value={currentValue}>
                          {currentValue} (AI提取)
                        </option>
                      )}
                    </select>
                  )}

                  {field.field_type === 'multiselect' && (() => {
                    const selected = parseMultiselect(currentValue)
                    const extraSelected = selected.filter(
                      (item) => !field.options.includes(item),
                    )
                    const allPills = [
                      ...field.options.map((opt) => ({ value: opt, isExtra: false })),
                      ...extraSelected.map((opt) => ({ value: opt, isExtra: true })),
                    ]
                    if (allPills.length === 0) {
                      return (
                        <p className="text-xs text-slate-400">
                          暂无可选项，请在 CRF 字段设计中添加选项。
                        </p>
                      )
                    }
                    return (
                      <div className="flex flex-wrap gap-2">
                        {allPills.map(({ value: opt, isExtra }, idx) => {
                          const isSelected = selected.includes(opt)
                          return (
                            <button
                              key={`${opt}-${idx}`}
                              type="button"
                              disabled={saving}
                              onClick={() => handleToggleMultiselect(field.id, opt)}
                              aria-pressed={isSelected}
                              className={`inline-flex items-center gap-1 rounded-xl border px-3 py-1.5 text-xs font-medium transition disabled:cursor-not-allowed disabled:opacity-60 ${
                                isSelected
                                  ? 'border-teal-600 bg-teal-600 text-white shadow-2xs'
                                  : 'border-slate-200 bg-white text-slate-700 hover:border-teal-300 hover:bg-teal-50/60'
                              }`}
                            >
                              {isSelected && <Check className="h-3 w-3" />}
                              <span>{isExtra ? `${opt} (AI提取)` : opt}</span>
                            </button>
                          )
                        })}
                      </div>
                    )
                  })()}

                  {field.field_type === 'date' && (
                    <input
                      id={fieldInputId}
                      type="date"
                      disabled={saving}
                      value={currentValue}
                      onChange={(e) => handleFieldChange(field.id, e.target.value)}
                      className={inputBaseClass}
                    />
                  )}

                  {field.field_type === 'number' && (
                    <div className="flex items-center gap-2">
                      <input
                        id={fieldInputId}
                        type="text"
                        inputMode="decimal"
                        disabled={saving}
                        value={currentValue}
                        onChange={(e) => handleFieldChange(field.id, e.target.value)}
                        placeholder={field.ai_hint || '请输入数值'}
                        className={inputBaseClass}
                      />
                      {field.unit && (
                        <span className="shrink-0 rounded-xl border border-slate-200 bg-slate-100 px-2.5 py-2 text-xs font-medium text-slate-600">
                          {field.unit}
                        </span>
                      )}
                    </div>
                  )}

                  {field.field_type === 'text' && (
                    <input
                      id={fieldInputId}
                      type="text"
                      disabled={saving}
                      value={currentValue}
                      onChange={(e) => handleFieldChange(field.id, e.target.value)}
                      placeholder={field.ai_hint || `请输入${field.label}`}
                      className={inputBaseClass}
                    />
                  )}

                  {/* AI Evidence */}
                  {hasAiValue && record.evidence && (
                    <p className="mt-2 rounded-lg bg-white/80 px-2.5 py-1.5 text-xs text-slate-600">
                      <span className="font-medium text-slate-700">原文依据：</span>
                      {record.evidence}
                    </p>
                  )}

                  {/* Conflict Resolution Box */}
                  {hasConflict && (
                    <div className="mt-2.5 rounded-xl border border-amber-300 bg-white p-3 text-xs">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="flex items-start gap-1.5 text-amber-900">
                          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                          <div>
                            <p className="font-semibold">
                              检测到冲突新值
                              {record.conflict_image_id !== null ? (
                                <>
                                  （
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onJumpToImage(record.conflict_image_id!)
                                    }
                                    className="underline decoration-amber-400 underline-offset-2 hover:text-amber-700"
                                  >
                                    图{conflictImageIndex ?? '?'}
                                  </button>
                                  ）
                                </>
                              ) : null}
                              ：{formatDisplayValue(field, record.conflict_value ?? '')}
                            </p>
                            {record.conflict_evidence && (
                              <p className="mt-1 text-slate-600">
                                <span className="font-medium text-slate-700">
                                  新图依据：
                                </span>
                                {record.conflict_evidence}
                              </p>
                            )}
                          </div>
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <button
                            type="button"
                            disabled={resolvingFieldId !== null || saving}
                            onClick={() =>
                              void handleResolve(field.id, 'accept_conflict')
                            }
                            className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1.5 text-xs font-medium text-white transition hover:bg-amber-700 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            {isResolvingThis &&
                              resolvingAction === 'accept_conflict' && (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              )}
                            采纳新值
                          </button>
                          <button
                            type="button"
                            disabled={resolvingFieldId !== null || saving}
                            onClick={() =>
                              void handleResolve(field.id, 'keep_current')
                            }
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
                          >
                            {isResolvingThis &&
                              resolvingAction === 'keep_current' && (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              )}
                            保留当前
                          </button>
                        </div>
                      </div>

                      {conflictError && (
                        <p
                          role="alert"
                          className="mt-2 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-rose-700"
                        >
                          {conflictError}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        </section>
      ))}
    </form>
  )
}
