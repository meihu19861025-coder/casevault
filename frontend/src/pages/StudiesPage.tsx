import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import {
  AlertCircle,
  ClipboardList,
  FileSpreadsheet,
  FolderPlus,
  Layers,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { Link } from 'react-router-dom'
import { api, getErrorMessage } from '../api/client'
import type { PresetTemplate, Study } from '../api/types'

function parseVisitTemplate(raw: string): string[] {
  const seen = new Set<string>()
  const result: string[] = []
  for (const part of raw.split(/[,，\n]+/)) {
    const trimmed = part.trim()
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed)
      result.push(trimmed)
    }
  }
  return result.length > 0 ? result : ['基线']
}

export function StudiesPage() {
  const [studies, setStudies] = useState<Study[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const [createOpen, setCreateOpen] = useState(false)
  const [presets, setPresets] = useState<PresetTemplate[]>([])
  const [presetsLoading, setPresetsLoading] = useState(false)
  const [presetsError, setPresetsError] = useState('')

  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [presetId, setPresetId] = useState('')
  const [visitText, setVisitText] = useState('基线')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState('')

  const [deleteTarget, setDeleteTarget] = useState<Study | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  const loadReqIdRef = useRef(0)
  const presetsReqIdRef = useRef(0)
  const mountedRef = useRef(true)

  const loadStudies = useCallback(async () => {
    const reqId = ++loadReqIdRef.current
    setLoading(true)
    setError('')
    try {
      const list = await api.listStudies()
      if (!mountedRef.current || reqId !== loadReqIdRef.current) {
        return
      }
      setStudies(list)
    } catch (err) {
      if (!mountedRef.current || reqId !== loadReqIdRef.current) {
        return
      }
      setError(getErrorMessage(err, '获取课题列表失败，请检查网络连接'))
    } finally {
      if (mountedRef.current && reqId === loadReqIdRef.current) {
        setLoading(false)
      }
    }
  }, [])

  const loadPresets = useCallback(async () => {
    const reqId = ++presetsReqIdRef.current
    setPresetsLoading(true)
    setPresetsError('')
    try {
      const list = await api.getPresets()
      if (!mountedRef.current || reqId !== presetsReqIdRef.current) {
        return
      }
      setPresets(list)
    } catch (err) {
      if (!mountedRef.current || reqId !== presetsReqIdRef.current) {
        return
      }
      setPresetsError(getErrorMessage(err, '加载预设模板失败'))
    } finally {
      if (mountedRef.current && reqId === presetsReqIdRef.current) {
        setPresetsLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    void loadStudies()
    return () => {
      mountedRef.current = false
      loadReqIdRef.current += 1
      presetsReqIdRef.current += 1
    }
  }, [loadStudies])

  useEffect(() => {
    if (!createOpen) {
      return
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !creating) {
        setCreateOpen(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [createOpen, creating])

  useEffect(() => {
    if (!deleteTarget) {
      return
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !deleting) {
        setDeleteTarget(null)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [deleteTarget, deleting])

  const openCreateModal = () => {
    setName('')
    setDescription('')
    setPresetId('')
    setVisitText('基线')
    setCreateError('')
    setCreateOpen(true)
    if (presets.length === 0 && !presetsLoading) {
      void loadPresets()
    }
  }

  const handlePresetChange = (nextPresetId: string) => {
    setPresetId(nextPresetId)
    if (!nextPresetId) {
      setVisitText('基线')
      return
    }
    const matched = presets.find((p) => p.id === nextPresetId)
    if (matched) {
      const visits =
        matched.visit_template.length > 0 ? matched.visit_template : ['基线']
      setVisitText(visits.join('，'))
    }
  }

  const selectedPreset = useMemo(
    () => presets.find((p) => p.id === presetId) ?? null,
    [presets, presetId],
  )

  const parsedVisitsPreview = useMemo(
    () => parseVisitTemplate(visitText),
    [visitText],
  )

  const handleCreateSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const trimmedName = name.trim()
    if (!trimmedName) {
      setCreateError('请输入课题名称')
      return
    }

    setCreating(true)
    setCreateError('')
    try {
      const created = await api.createStudy({
        name: trimmedName,
        description: description.trim(),
        preset_id: presetId || null,
        visit_template: parsedVisitsPreview,
      })
      if (!mountedRef.current) {
        return
      }
      // Invalidate any in-flight loadStudies() so it cannot overwrite the newly created study
      loadReqIdRef.current += 1
      setLoading(false)
      setStudies((prev) => [created, ...prev])
      setCreateOpen(false)
    } catch (err) {
      if (!mountedRef.current) {
        return
      }
      setCreateError(getErrorMessage(err, '创建课题失败，请重试'))
    } finally {
      if (mountedRef.current) {
        setCreating(false)
      }
    }
  }

  const openDeleteModal = (study: Study) => {
    setDeleteTarget(study)
    setDeleteError('')
  }

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) {
      return
    }
    setDeleting(true)
    setDeleteError('')
    try {
      await api.deleteStudy(deleteTarget.id)
      if (!mountedRef.current) {
        return
      }
      // Invalidate any in-flight loadStudies() so it cannot resurrect the deleted study
      loadReqIdRef.current += 1
      setLoading(false)
      setStudies((prev) => prev.filter((item) => item.id !== deleteTarget.id))
      setDeleteTarget(null)
    } catch (err) {
      if (!mountedRef.current) {
        return
      }
      setDeleteError(getErrorMessage(err, '删除课题失败，请重试'))
    } finally {
      if (mountedRef.current) {
        setDeleting(false)
      }
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
            临床研究课题工作台
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            选择课题进入病例拍照录入，或定制课题专属 eCRF 字段表与随访节点。
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void loadStudies()}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-2xs transition hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            刷新
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2 text-sm font-medium text-white shadow-xs transition hover:bg-teal-700"
          >
            <Plus className="h-4 w-4" />
            新建课题
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadStudies()}
            className="inline-flex items-center gap-1 rounded-lg bg-white px-3 py-1.5 text-xs font-medium text-rose-700 ring-1 ring-rose-200 hover:bg-rose-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            重试
          </button>
        </div>
      )}

      {loading && studies.length === 0 ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[1, 2, 3].map((item) => (
            <div
              key={item}
              className="h-56 animate-pulse rounded-2xl border border-slate-200 bg-white p-5"
            >
              <div className="h-5 w-2/3 rounded bg-slate-200" />
              <div className="mt-3 h-4 w-full rounded bg-slate-100" />
              <div className="mt-2 h-4 w-4/5 rounded bg-slate-100" />
              <div className="mt-6 flex gap-2">
                <div className="h-6 w-14 rounded-full bg-slate-100" />
                <div className="h-6 w-14 rounded-full bg-slate-100" />
              </div>
            </div>
          ))}
        </div>
      ) : studies.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-50 text-teal-700">
            <FolderPlus className="h-6 w-6" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-slate-900">
            还没有研究课题
          </h2>
          <p className="mt-1 max-w-md text-sm text-slate-500">
            可以从内置临床专病预设模板快速创建课题，或新建空白课题自定义采集字段。
          </p>
          <button
            type="button"
            onClick={openCreateModal}
            className="mt-5 inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2.5 text-sm font-medium text-white shadow-xs hover:bg-teal-700"
          >
            <Plus className="h-4 w-4" />
            新建第一个课题
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {studies.map((study) => (
            <article
              key={study.id}
              className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs transition hover:border-teal-200 hover:shadow-sm"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <Link
                    to={`/studies/${study.id}/patients`}
                    className="line-clamp-2 text-base font-semibold text-slate-900 transition hover:text-teal-700"
                  >
                    {study.name}
                  </Link>
                  <button
                    type="button"
                    onClick={() => openDeleteModal(study)}
                    className="shrink-0 rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                    title="删除课题"
                    aria-label={`删除课题 ${study.name}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>

                <p className="mt-2 line-clamp-2 min-h-[2.5rem] text-sm text-slate-500">
                  {study.description || '暂无课题简介'}
                </p>

                <div className="mt-3 flex flex-wrap gap-1.5">
                  {(study.visit_template.length > 0
                    ? study.visit_template
                    : ['基线']
                  ).map((node) => (
                    <span
                      key={node}
                      className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600"
                    >
                      {node}
                    </span>
                  ))}
                </div>

                <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-2.5 text-center">
                  <div>
                    <div className="flex items-center justify-center gap-1 text-xs text-slate-500">
                      <Layers className="h-3.5 w-3.5 text-slate-400" />
                      <span>字段</span>
                    </div>
                    <p className="mt-0.5 text-sm font-semibold text-slate-900">
                      {study.field_count}
                    </p>
                  </div>
                  <div>
                    <div className="flex items-center justify-center gap-1 text-xs text-slate-500">
                      <Users className="h-3.5 w-3.5 text-slate-400" />
                      <span>病例</span>
                    </div>
                    <p className="mt-0.5 text-sm font-semibold text-slate-900">
                      {study.patient_count}
                    </p>
                  </div>
                  <div>
                    <div className="flex items-center justify-center gap-1 text-xs text-slate-500">
                      <ClipboardList className="h-3.5 w-3.5 text-slate-400" />
                      <span>待核对</span>
                    </div>
                    <p
                      className={`mt-0.5 text-sm font-semibold ${
                        study.pending_visit_count > 0
                          ? 'text-amber-600'
                          : 'text-slate-900'
                      }`}
                    >
                      {study.pending_visit_count}
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-4 flex items-center gap-2 border-t border-slate-100 pt-4">
                <Link
                  to={`/studies/${study.id}/patients`}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-teal-600 px-3 py-2 text-sm font-medium text-white shadow-2xs transition hover:bg-teal-700"
                >
                  <FileSpreadsheet className="h-4 w-4" />
                  病例录入
                </Link>
                <Link
                  to={`/studies/${study.id}/schema`}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 transition hover:border-teal-300 hover:bg-teal-50/60 hover:text-teal-800"
                >
                  <SlidersHorizontal className="h-4 w-4" />
                  模板/字段表
                </Link>
              </div>
            </article>
          ))}
        </div>
      )}

      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-study-title"
          onClick={() => {
            if (!creating) {
              setCreateOpen(false)
            }
          }}
        >
          <div
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <h2
                id="create-study-title"
                className="text-base font-semibold text-slate-900"
              >
                新建研究课题
              </h2>
              <button
                type="button"
                onClick={() => setCreateOpen(false)}
                disabled={creating}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:cursor-not-allowed disabled:opacity-50"
                aria-label="关闭"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleCreateSubmit(e)}
              className="mt-4 space-y-4"
            >
              <div>
                <label
                  htmlFor="study-name"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  课题名称 <span className="text-rose-500">*</span>
                </label>
                <input
                  id="study-name"
                  type="text"
                  autoFocus
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如：2型糖尿病新药真实世界随访队列"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="study-desc"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  课题简介（可选）
                </label>
                <textarea
                  id="study-desc"
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="简要记录纳入标准、采集目标或队列说明"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
                />
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label
                    htmlFor="study-preset"
                    className="text-xs font-medium text-slate-700"
                  >
                    预设 eCRF 模板
                  </label>
                  {presetsError && (
                    <button
                      type="button"
                      onClick={() => void loadPresets()}
                      className="text-xs text-teal-700 hover:underline"
                    >
                      重新加载模板
                    </button>
                  )}
                </div>
                <select
                  id="study-preset"
                  value={presetId}
                  onChange={(e) => handlePresetChange(e.target.value)}
                  disabled={presetsLoading}
                  className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none disabled:bg-slate-50"
                >
                  <option value="">
                    {presetsLoading
                      ? '正在加载预设模板...'
                      : '空白课题（不使用预设模板）'}
                  </option>
                  {presets.map((preset) => (
                    <option key={preset.id} value={preset.id}>
                      {preset.name}（{preset.field_count} 个字段）
                    </option>
                  ))}
                </select>
                {presetsError && (
                  <p className="mt-1 text-xs text-amber-700">
                    {presetsError}（仍可先创建空白课题）
                  </p>
                )}
                {selectedPreset && (
                  <p className="mt-1.5 rounded-lg bg-teal-50/70 px-2.5 py-1.5 text-xs text-teal-800">
                    {selectedPreset.description}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="study-visits"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  默认随访节点（逗号分隔）
                </label>
                <input
                  id="study-visits"
                  type="text"
                  value={visitText}
                  onChange={(e) => setVisitText(e.target.value)}
                  placeholder="例如：基线，1个月，3个月，6个月"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
                />
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] text-slate-400">预览：</span>
                  {parsedVisitsPreview.map((v) => (
                    <span
                      key={v}
                      className="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600"
                    >
                      {v}
                    </span>
                  ))}
                </div>
              </div>

              {createError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
                >
                  {createError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  disabled={creating}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={creating}
                  className="rounded-xl bg-teal-600 px-4 py-2 text-sm font-medium text-white shadow-xs transition hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {creating ? '创建中...' : '创建课题'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-study-title"
          onClick={() => {
            if (!deleting) {
              setDeleteTarget(null)
            }
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
                <Trash2 className="h-5 w-5" />
              </div>
              <div>
                <h2
                  id="delete-study-title"
                  className="text-base font-semibold text-slate-900"
                >
                  确认删除课题？
                </h2>
                <p className="mt-1 text-sm text-slate-600">
                  即将永久删除课题{' '}
                  <span className="font-semibold text-slate-900">
                    “{deleteTarget.name}”
                  </span>
                  ，其下所有病例记录、访视数据及已上传影像均将被清除，无法恢复。
                </p>
              </div>
            </div>

            {deleteError && (
              <div
                role="alert"
                className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
              >
                {deleteError}
              </div>
            )}

            <div className="mt-5 flex items-center justify-end gap-2">
              <button
                type="button"
                autoFocus
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
                className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                取消
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmDelete()}
                disabled={deleting}
                className="rounded-xl bg-rose-600 px-4 py-2 text-sm font-medium text-white shadow-xs transition hover:bg-rose-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {deleting ? '正在删除...' : '确认删除'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
