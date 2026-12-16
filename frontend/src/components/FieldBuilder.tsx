import { useEffect, useMemo, useState, type FormEvent } from 'react'
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ChevronDown,
  ChevronRight,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react'
import { ApiError } from '../api/client'
import type {
  CrfField,
  FieldCreatePayload,
  FieldType,
  FieldUpdatePayload,
} from '../api/types'

interface FieldBuilderProps {
  fields: CrfField[]
  onCreate: (payload: FieldCreatePayload) => Promise<void>
  onUpdate: (fieldId: number, payload: FieldUpdatePayload) => Promise<void>
  onReorder: (fieldIds: number[]) => Promise<void>
}

interface FieldFormState {
  section: string
  label: string
  field_key: string
  field_type: FieldType
  unit: string
  optionsText: string
  ai_hint: string
}

const FIELD_TYPE_OPTIONS: Array<{ value: FieldType; label: string }> = [
  { value: 'text', label: '单行文本 (text)' },
  { value: 'number', label: '数值 (number)' },
  { value: 'date', label: '日期 (date)' },
  { value: 'select', label: '单选 (select)' },
  { value: 'multiselect', label: '多选 (multiselect)' },
  { value: 'textarea', label: '多行文本 (textarea)' },
]

const FIELD_TYPE_BADGE: Record<FieldType, string> = {
  text: '文本',
  number: '数值',
  date: '日期',
  select: '单选',
  multiselect: '多选',
  textarea: '长文本',
}

const DEFAULT_SECTIONS = [
  '基本信息',
  '病史与体征',
  '实验室检查',
  '影像与辅助检查',
  '治疗与随访',
]

const EMPTY_FORM: FieldFormState = {
  section: '基本信息',
  label: '',
  field_key: '',
  field_type: 'text',
  unit: '',
  optionsText: '',
  ai_hint: '',
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof ApiError) {
    return err.detail
  }
  if (err instanceof Error && err.message) {
    return err.message
  }
  return fallback
}

function parseOptionsText(raw: string): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const part of raw.split(/[\n,，]+/)) {
    const trimmed = part.trim()
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed)
      result.push(trimmed)
    }
  }
  return result
}

function suggestFieldKey(label: string, existingKeys: Set<string>): string {
  const trimmed = label.trim()
  if (!trimmed) {
    return ''
  }

  const asciiWords = trimmed.match(/[a-zA-Z0-9]+/g)
  const baseSlug = asciiWords
    ? asciiWords.join('_').toLowerCase().replace(/^_+|_+$/g, '')
    : ''

  if (baseSlug) {
    let candidate = baseSlug.slice(0, 80)
    let suffix = 2
    while (existingKeys.has(candidate)) {
      candidate = `${baseSlug.slice(0, 72)}_${suffix}`
      suffix += 1
    }
    return candidate
  }

  let index = 1
  while (existingKeys.has(`field_${index}`)) {
    index += 1
  }
  return `field_${index}`
}

export function FieldBuilder({
  fields,
  onCreate,
  onUpdate,
  onReorder,
}: FieldBuilderProps) {
  const [actionError, setActionError] = useState('')
  const [busyId, setBusyId] = useState<number | null>(null)
  const [reordering, setReordering] = useState(false)
  const [inactiveOpen, setInactiveOpen] = useState(false)

  const [modalOpen, setModalOpen] = useState(false)
  const [editingField, setEditingField] = useState<CrfField | null>(null)
  const [form, setForm] = useState<FieldFormState>(EMPTY_FORM)
  const [keyTouched, setKeyTouched] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [modalError, setModalError] = useState('')

  const activeFields = useMemo(
    () => fields.filter((f) => f.is_active),
    [fields],
  )
  const inactiveFields = useMemo(
    () => fields.filter((f) => !f.is_active),
    [fields],
  )

  const sectionGroups = useMemo(() => {
    const groups: Array<{ section: string; items: CrfField[] }> = []
    const byName = new Map<string, CrfField[]>()
    for (const field of activeFields) {
      const sec = field.section.trim() || '基本信息'
      let list = byName.get(sec)
      if (!list) {
        list = []
        byName.set(sec, list)
        groups.push({ section: sec, items: list })
      }
      list.push(field)
    }
    return groups
  }, [activeFields])

  const sectionSuggestions = useMemo(() => {
    const set = new Set<string>(DEFAULT_SECTIONS)
    for (const f of fields) {
      if (f.section.trim()) {
        set.add(f.section.trim())
      }
    }
    return Array.from(set)
  }, [fields])

  const existingKeys = useMemo(
    () => new Set(fields.map((f) => f.field_key)),
    [fields],
  )

  useEffect(() => {
    if (!modalOpen) {
      return
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !submitting) {
        setModalOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [modalOpen, submitting])

  const openCreateModal = () => {
    setEditingField(null)
    setForm({
      ...EMPTY_FORM,
      section: sectionGroups[sectionGroups.length - 1]?.section ?? '基本信息',
    })
    setKeyTouched(false)
    setModalError('')
    setModalOpen(true)
  }

  const openEditModal = (field: CrfField) => {
    setEditingField(field)
    setForm({
      section: field.section || '基本信息',
      label: field.label,
      field_key: field.field_key,
      field_type: field.field_type,
      unit: field.unit || '',
      optionsText: (field.options ?? []).join('\n'),
      ai_hint: field.ai_hint || '',
    })
    setKeyTouched(true)
    setModalError('')
    setModalOpen(true)
  }

  const handleLabelChange = (nextLabel: string) => {
    setForm((prev) => {
      const shouldSuggest = !editingField && !keyTouched
      return {
        ...prev,
        label: nextLabel,
        field_key: shouldSuggest
          ? suggestFieldKey(nextLabel, existingKeys)
          : prev.field_key,
      }
    })
  }

  const handleSubmitModal = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const section = form.section.trim() || '基本信息'
    const label = form.label.trim()
    const fieldKey = form.field_key.trim()
    const needsOptions =
      form.field_type === 'select' || form.field_type === 'multiselect'
    const options = needsOptions ? parseOptionsText(form.optionsText) : []

    if (!label) {
      setModalError('请输入字段显示名称')
      return
    }
    if (!fieldKey) {
      setModalError('请输入字段键名（如 sbp、hba1c）')
      return
    }
    if (needsOptions && options.length === 0) {
      setModalError('单选或多选字段请至少填写一个可选项')
      return
    }

    setSubmitting(true)
    setModalError('')
    try {
      if (editingField) {
        await onUpdate(editingField.id, {
          section,
          label,
          field_key: fieldKey,
          field_type: form.field_type,
          unit: form.unit.trim(),
          options,
          ai_hint: form.ai_hint.trim(),
        })
      } else {
        await onCreate({
          section,
          label,
          field_key: fieldKey,
          field_type: form.field_type,
          unit: form.unit.trim(),
          options,
          ai_hint: form.ai_hint.trim(),
        })
      }
      setModalOpen(false)
    } catch (err) {
      setModalError(
        getErrorMessage(
          err,
          editingField ? '保存字段修改失败，请重试' : '添加字段失败，请重试',
        ),
      )
    } finally {
      setSubmitting(false)
    }
  }

  const handleMoveInSection = async (
    groupIndex: number,
    itemIndex: number,
    direction: -1 | 1,
  ) => {
    const targetGroup = sectionGroups[groupIndex]
    const nextItemIndex = itemIndex + direction
    if (
      !targetGroup ||
      nextItemIndex < 0 ||
      nextItemIndex >= targetGroup.items.length ||
      reordering ||
      busyId !== null
    ) {
      return
    }

    const nextActiveIds: number[] = []
    sectionGroups.forEach((group, gIdx) => {
      const items = [...group.items]
      if (gIdx === groupIndex) {
        const [moved] = items.splice(itemIndex, 1)
        items.splice(nextItemIndex, 0, moved)
      }
      for (const item of items) {
        nextActiveIds.push(item.id)
      }
    })
    const orderedIds = [
      ...nextActiveIds,
      ...inactiveFields.map((f) => f.id),
    ]

    setReordering(true)
    setActionError('')
    try {
      await onReorder(orderedIds)
    } catch (err) {
      setActionError(getErrorMessage(err, '调整字段顺序失败，请重试'))
    } finally {
      setReordering(false)
    }
  }

  const handleToggleActive = async (field: CrfField, isActive: boolean) => {
    if (busyId !== null || reordering) {
      return
    }
    setBusyId(field.id)
    setActionError('')
    try {
      await onUpdate(field.id, { is_active: isActive })
    } catch (err) {
      setActionError(
        getErrorMessage(
          err,
          isActive ? '恢复字段失败，请重试' : '停用字段失败，请重试',
        ),
      )
    } finally {
      setBusyId(null)
    }
  }

  const showOptionsInput =
    form.field_type === 'select' || form.field_type === 'multiselect'

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            eCRF 采集字段表
          </h2>
          <p className="text-xs text-slate-500">
            当前共 {activeFields.length} 个启用字段，按分组展示。AI
            抽取与表格导出均以启用字段及顺序为准。
          </p>
        </div>

        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-3.5 py-2 text-sm font-medium text-white shadow-xs transition hover:bg-teal-700"
        >
          <Plus className="h-4 w-4" />
          新增字段
        </button>
      </div>

      {actionError && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{actionError}</span>
          </div>
          <button
            type="button"
            onClick={() => setActionError('')}
            className="rounded-md p-0.5 text-rose-500 hover:bg-rose-100 hover:text-rose-700"
            aria-label="关闭错误提示"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {sectionGroups.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <p className="text-sm font-medium text-slate-700">
            当前暂无启用的采集字段
          </p>
          <p className="mt-1 text-xs text-slate-500">
            点击右上角“新增字段”开始搭建您的临床病例报告表（eCRF）。
          </p>
          <button
            type="button"
            onClick={openCreateModal}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2 text-sm font-medium text-white hover:bg-teal-700"
          >
            <Plus className="h-4 w-4" />
            添加第一个字段
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          {sectionGroups.map((group, groupIndex) => (
            <div
              key={group.section}
              className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs"
            >
              <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50/80 px-4 py-2.5">
                <div className="flex items-center gap-2">
                  <span className="inline-block h-2 w-2 rounded-full bg-teal-600" />
                  <h3 className="text-sm font-semibold text-slate-800">
                    {group.section}
                  </h3>
                </div>
                <span className="rounded-full bg-slate-200/70 px-2 py-0.5 text-xs font-medium text-slate-600">
                  {group.items.length} 项
                </span>
              </div>

              <ul className="divide-y divide-slate-100">
                {group.items.map((field, itemIndex) => {
                  const isBusy = busyId === field.id
                  const disableActions = isBusy || reordering
                  return (
                    <li
                      key={field.id}
                      className="flex flex-col gap-3 px-4 py-3 transition hover:bg-slate-50/60 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-slate-900">
                            {field.label}
                          </span>
                          <code className="rounded-md bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-600">
                            {field.field_key}
                          </code>
                          <span className="rounded-md bg-teal-50 px-1.5 py-0.5 text-xs font-medium text-teal-700">
                            {FIELD_TYPE_BADGE[field.field_type] ?? field.field_type}
                          </span>
                          {field.unit && (
                            <span className="rounded-md border border-slate-200 bg-white px-1.5 py-0.5 text-xs text-slate-600">
                              单位: {field.unit}
                            </span>
                          )}
                        </div>

                        {(field.options.length > 0 || field.ai_hint) && (
                          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                            {field.options.length > 0 && (
                              <span className="truncate">
                                选项：{field.options.join(' / ')}
                              </span>
                            )}
                            {field.ai_hint && (
                              <span className="truncate text-slate-500">
                                AI 提示：{field.ai_hint}
                              </span>
                            )}
                          </div>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-1 self-end sm:self-center">
                        <button
                          type="button"
                          onClick={() =>
                            void handleMoveInSection(groupIndex, itemIndex, -1)
                          }
                          disabled={disableActions || itemIndex === 0}
                          className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                          title="上移"
                          aria-label={`上移 ${field.label}`}
                        >
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void handleMoveInSection(groupIndex, itemIndex, 1)
                          }
                          disabled={
                            disableActions ||
                            itemIndex === group.items.length - 1
                          }
                          className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 transition hover:bg-slate-100 disabled:cursor-not-allowed disabled:opacity-40"
                          title="下移"
                          aria-label={`下移 ${field.label}`}
                        >
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEditModal(field)}
                          disabled={disableActions}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:border-teal-300 hover:bg-teal-50/50 hover:text-teal-800 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                          编辑
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleToggleActive(field, false)}
                          disabled={disableActions}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-rose-600 transition hover:border-rose-200 hover:bg-rose-50 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          {isBusy ? '处理中' : '停用'}
                        </button>
                      </div>
                    </li>
                  )
                })}
              </ul>
            </div>
          ))}
        </div>
      )}

      {inactiveFields.length > 0 && (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <button
            type="button"
            onClick={() => setInactiveOpen((prev) => !prev)}
            className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-medium text-slate-700 transition hover:bg-slate-50"
          >
            <span className="flex items-center gap-2">
              {inactiveOpen ? (
                <ChevronDown className="h-4 w-4 text-slate-400" />
              ) : (
                <ChevronRight className="h-4 w-4 text-slate-400" />
              )}
              已停用字段（{inactiveFields.length}）
            </span>
            <span className="text-xs text-slate-400">
              {inactiveOpen ? '收起' : '展开查看或恢复启用'}
            </span>
          </button>

          {inactiveOpen && (
            <ul className="divide-y divide-slate-100 border-t border-slate-100 bg-slate-50/40">
              {inactiveFields.map((field) => {
                const isBusy = busyId === field.id
                return (
                  <li
                    key={field.id}
                    className="flex items-center justify-between gap-3 px-4 py-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm text-slate-500 line-through">
                          {field.label}
                        </span>
                        <code className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-500">
                          {field.field_key}
                        </code>
                        <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-500">
                          {field.section}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleToggleActive(field, true)}
                      disabled={isBusy || reordering}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-teal-200 bg-white px-2.5 py-1.5 text-xs font-medium text-teal-700 transition hover:bg-teal-50 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <RotateCcw className="h-3.5 w-3.5" />
                      {isBusy ? '恢复中...' : '恢复启用'}
                    </button>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      )}

      {modalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="field-modal-title"
          onClick={() => {
            if (!submitting) {
              setModalOpen(false)
            }
          }}
        >
          <div
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <h3
                id="field-modal-title"
                className="text-base font-semibold text-slate-900"
              >
                {editingField ? '编辑字段' : '新增字段'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  if (!submitting) {
                    setModalOpen(false)
                  }
                }}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                aria-label="关闭"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSubmitModal(e)}
              className="mt-4 space-y-4"
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="field-section"
                    className="mb-1 block text-xs font-medium text-slate-700"
                  >
                    所属分组
                  </label>
                  <input
                    id="field-section"
                    type="text"
                    list="ecrf-section-suggestions"
                    value={form.section}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, section: e.target.value }))
                    }
                    placeholder="如：基本信息"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
                  />
                  <datalist id="ecrf-section-suggestions">
                    {sectionSuggestions.map((sec) => (
                      <option key={sec} value={sec} />
                    ))}
                  </datalist>
                </div>

                <div>
                  <label
                    htmlFor="field-type"
                    className="mb-1 block text-xs font-medium text-slate-700"
                  >
                    字段类型
                  </label>
                  <select
                    id="field-type"
                    value={form.field_type}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        field_type: e.target.value as FieldType,
                      }))
                    }
                    className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
                  >
                    {FIELD_TYPE_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label
                  htmlFor="field-label"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  字段显示名称 <span className="text-rose-500">*</span>
                </label>
                <input
                  id="field-label"
                  type="text"
                  autoFocus
                  value={form.label}
                  onChange={(e) => handleLabelChange(e.target.value)}
                  placeholder="如：糖化血红蛋白 (HbA1c)"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="field-key"
                    className="mb-1 block text-xs font-medium text-slate-700"
                  >
                    字段键名 <span className="text-rose-500">*</span>
                  </label>
                  <input
                    id="field-key"
                    type="text"
                    value={form.field_key}
                    onChange={(e) => {
                      setKeyTouched(true)
                      setForm((prev) => ({ ...prev, field_key: e.target.value }))
                    }}
                    placeholder="如：hba1c"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
                  />
                  <p className="mt-1 text-[11px] text-slate-400">
                    同一课题内唯一，用于数据存储与导出列名
                  </p>
                </div>

                <div>
                  <label
                    htmlFor="field-unit"
                    className="mb-1 block text-xs font-medium text-slate-700"
                  >
                    计量单位（可选）
                  </label>
                  <input
                    id="field-unit"
                    type="text"
                    value={form.unit}
                    onChange={(e) =>
                      setForm((prev) => ({ ...prev, unit: e.target.value }))
                    }
                    placeholder="如：%、mmHg、mmol/L"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
                  />
                </div>
              </div>

              {showOptionsInput && (
                <div>
                  <label
                    htmlFor="field-options"
                    className="mb-1 block text-xs font-medium text-slate-700"
                  >
                    可选项列表 <span className="text-rose-500">*</span>
                  </label>
                  <textarea
                    id="field-options"
                    rows={3}
                    value={form.optionsText}
                    onChange={(e) =>
                      setForm((prev) => ({
                        ...prev,
                        optionsText: e.target.value,
                      }))
                    }
                    placeholder="每行一个选项，或使用逗号分隔，如：阴性, 阳性"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label
                  htmlFor="field-ai-hint"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  AI 抽取提示（可选）
                </label>
                <textarea
                  id="field-ai-hint"
                  rows={2}
                  value={form.ai_hint}
                  onChange={(e) =>
                    setForm((prev) => ({ ...prev, ai_hint: e.target.value }))
                  }
                  placeholder="补充病历识别口径，例如：优先提取空腹静脉血检测结果"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
                />
              </div>

              {modalError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
                >
                  {modalError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  disabled={submitting}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="rounded-xl bg-teal-600 px-4 py-2 text-sm font-medium text-white shadow-xs transition hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {submitting
                    ? '保存中...'
                    : editingField
                      ? '保存修改'
                      : '确认添加'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  )
}
