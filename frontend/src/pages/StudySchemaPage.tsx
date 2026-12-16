import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowLeft,
  CalendarClock,
  Check,
  FileSpreadsheet,
  Plus,
  RefreshCw,
  Save,
  X,
} from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import { api, getErrorMessage } from '../api/client'
import type {
  CrfField,
  FieldCreatePayload,
  FieldUpdatePayload,
  StudyDetail,
} from '../api/types'
import { FieldBuilder } from '../components/FieldBuilder'

function areStringArraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) {
    return false
  }
  return a.every((val, idx) => val === b[idx])
}

export function StudySchemaPage() {
  const { studyId } = useParams<{ studyId: string }>()
  const numericStudyId = Number(studyId)
  const isValidId = Number.isInteger(numericStudyId) && numericStudyId > 0

  const [study, setStudy] = useState<StudyDetail | null>(null)
  const [fields, setFields] = useState<CrfField[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  const [visitNodes, setVisitNodes] = useState<string[]>(['基线'])
  const [newNodeText, setNewNodeText] = useState('')
  const [nodeHint, setNodeHint] = useState('')
  const [savingVisits, setSavingVisits] = useState(false)
  const [visitsSaved, setVisitsSaved] = useState(false)
  const [visitsError, setVisitsError] = useState('')
  const savedTimerRef = useRef<number | null>(null)
  const routeVersionRef = useRef(0)
  const loadReqIdRef = useRef(0)

  const clearSavedTimer = useCallback(() => {
    if (savedTimerRef.current !== null) {
      window.clearTimeout(savedTimerRef.current)
      savedTimerRef.current = null
    }
  }, [])

  const resetRouteState = useCallback(() => {
    clearSavedTimer()
    setStudy(null)
    setFields([])
    setVisitNodes(['基线'])
    setNewNodeText('')
    setNodeHint('')
    setSavingVisits(false)
    setVisitsSaved(false)
    setVisitsError('')
    setLoadError('')
  }, [clearSavedTimer])

  const loadData = useCallback(
    async (expectedVersion = routeVersionRef.current) => {
      const reqId = ++loadReqIdRef.current
      resetRouteState()

      if (!isValidId) {
        if (expectedVersion === routeVersionRef.current) {
          setLoading(false)
          setLoadError('无效的课题 ID')
        }
        return
      }

      setLoading(true)
      try {
        const [studyDetail, allFields] = await Promise.all([
          api.getStudy(numericStudyId),
          api.listStudyFields(numericStudyId, true),
        ])
        if (
          expectedVersion !== routeVersionRef.current ||
          reqId !== loadReqIdRef.current
        ) {
          return
        }
        setStudy(studyDetail)
        setFields(allFields)
        setVisitNodes(
          studyDetail.visit_template.length > 0
            ? studyDetail.visit_template
            : ['基线'],
        )
      } catch (err) {
        if (
          expectedVersion !== routeVersionRef.current ||
          reqId !== loadReqIdRef.current
        ) {
          return
        }
        setLoadError(getErrorMessage(err, '加载课题模板信息失败，请检查网络连接'))
      } finally {
        if (
          expectedVersion === routeVersionRef.current &&
          reqId === loadReqIdRef.current
        ) {
          setLoading(false)
        }
      }
    },
    [isValidId, numericStudyId, resetRouteState],
  )

  useEffect(() => {
    const version = ++routeVersionRef.current
    void loadData(version)
    return () => {
      routeVersionRef.current += 1
      loadReqIdRef.current += 1
      clearSavedTimer()
    }
  }, [numericStudyId, loadData, clearSavedTimer])

  const savedTemplate = useMemo(
    () =>
      study && study.visit_template.length > 0
        ? study.visit_template
        : ['基线'],
    [study],
  )
  const isVisitsDirty = !areStringArraysEqual(visitNodes, savedTemplate)

  const handleAddVisitNode = () => {
    const trimmed = newNodeText.trim()
    if (!trimmed) {
      setNodeHint('请输入访视节点名称')
      return
    }
    if (visitNodes.includes(trimmed)) {
      setNodeHint(`已存在访视节点“${trimmed}”`)
      return
    }
    setVisitNodes((prev) => [...prev, trimmed])
    setNewNodeText('')
    setNodeHint('')
    setVisitsError('')
    setVisitsSaved(false)
  }

  const handleRemoveVisitNode = (nodeToRemove: string) => {
    if (visitNodes.length <= 1) {
      setNodeHint('至少保留 1 个默认访视节点')
      return
    }
    setVisitNodes((prev) => prev.filter((item) => item !== nodeToRemove))
    setNodeHint('')
    setVisitsError('')
    setVisitsSaved(false)
  }

  const handleSaveVisits = async () => {
    if (!study || visitNodes.length === 0 || savingVisits) {
      return
    }
    const version = routeVersionRef.current
    const targetStudyId = study.id
    setSavingVisits(true)
    setVisitsError('')
    setVisitsSaved(false)
    clearSavedTimer()
    try {
      const updated = await api.updateStudy(targetStudyId, {
        visit_template: visitNodes,
      })
      if (version !== routeVersionRef.current) {
        return
      }
      setStudy((prev) =>
        prev && prev.id === targetStudyId
          ? {
              ...prev,
              visit_template: updated.visit_template,
              updated_at: updated.updated_at,
            }
          : prev,
      )
      setVisitNodes(
        updated.visit_template.length > 0 ? updated.visit_template : ['基线'],
      )
      setVisitsSaved(true)
      savedTimerRef.current = window.setTimeout(() => {
        if (version === routeVersionRef.current) {
          setVisitsSaved(false)
        }
        savedTimerRef.current = null
      }, 2500)
    } catch (err) {
      if (version !== routeVersionRef.current) {
        return
      }
      setVisitsError(getErrorMessage(err, '保存默认访视节点失败，请重试'))
    } finally {
      if (version === routeVersionRef.current) {
        setSavingVisits(false)
      }
    }
  }

  const handleCreateField = async (payload: FieldCreatePayload) => {
    const version = routeVersionRef.current
    const created = await api.createStudyField(numericStudyId, payload)
    if (version !== routeVersionRef.current) {
      return
    }
    setFields((prev) => [...prev, created])
  }

  const handleUpdateField = async (
    fieldId: number,
    payload: FieldUpdatePayload,
  ) => {
    const version = routeVersionRef.current
    const updated = await api.updateField(fieldId, payload)
    if (version !== routeVersionRef.current) {
      return
    }
    setFields((prev) => prev.map((f) => (f.id === fieldId ? updated : f)))
  }

  const handleReorderFields = async (fieldIds: number[]) => {
    const version = routeVersionRef.current
    const reordered = await api.reorderStudyFields(numericStudyId, fieldIds)
    if (version !== routeVersionRef.current) {
      return
    }
    setFields(reordered)
  }

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-slate-200 bg-white py-20 text-slate-500">
        <RefreshCw className="h-6 w-6 animate-spin text-teal-600" />
        <p className="mt-3 text-sm">正在加载课题模板与字段表...</p>
      </div>
    )
  }

  if (loadError || !study) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-white p-8 text-center shadow-2xs">
        <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
          <AlertCircle className="h-5 w-5" />
        </div>
        <p className="mt-3 text-sm font-medium text-rose-700">
          {loadError || '未找到该课题'}
        </p>
        <div className="mt-5 flex items-center justify-center gap-2">
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <ArrowLeft className="h-4 w-4" />
            返回课题列表
          </Link>
          {isValidId && (
            <button
              type="button"
              onClick={() => void loadData()}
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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <Link to="/" className="hover:text-teal-700 hover:underline">
              全部课题
            </Link>
            <span>/</span>
            <Link
              to={`/studies/${study.id}/patients`}
              className="inline-flex items-center gap-1 font-medium text-teal-700 hover:underline"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              返回病例列表
            </Link>
          </div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">
            {study.name} · 模板与字段配置
          </h1>
          {study.description && (
            <p className="text-sm text-slate-500">{study.description}</p>
          )}
        </div>

        <Link
          to={`/studies/${study.id}/patients`}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2 text-sm font-medium text-white shadow-xs transition hover:bg-teal-700"
        >
          <FileSpreadsheet className="h-4 w-4" />
          进入病例录入
        </Link>
      </div>

      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
              <CalendarClock className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                默认随访节点模板
              </h2>
              <p className="text-xs text-slate-500">
                新建病例时自动生成以下随访节点（至少保留 1 个节点）
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {visitsSaved && (
              <span className="inline-flex items-center gap-1 rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700">
                <Check className="h-3.5 w-3.5" />
                已保存
              </span>
            )}
            <button
              type="button"
              onClick={() => void handleSaveVisits()}
              disabled={!isVisitsDirty || savingVisits}
              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-3.5 py-1.5 text-xs font-medium text-white shadow-2xs transition hover:bg-teal-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500"
            >
              <Save className="h-3.5 w-3.5" />
              {savingVisits ? '保存中...' : '保存访视模板'}
            </button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap gap-2">
          {visitNodes.map((node) => (
            <span
              key={node}
              className="inline-flex items-center gap-1.5 rounded-full border border-teal-200 bg-teal-50/70 px-3 py-1 text-xs font-medium text-teal-800"
            >
              <span>{node}</span>
              <button
                type="button"
                onClick={() => handleRemoveVisitNode(node)}
                disabled={visitNodes.length <= 1 || savingVisits}
                className="rounded-full p-0.5 text-teal-600 transition hover:bg-teal-100 hover:text-teal-900 disabled:cursor-not-allowed disabled:opacity-35"
                title={
                  visitNodes.length <= 1
                    ? '至少保留 1 个访视节点'
                    : `移除 ${node}`
                }
                aria-label={`移除访视节点 ${node}`}
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          ))}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={newNodeText}
            onChange={(e) => {
              setNewNodeText(e.target.value)
              if (nodeHint) {
                setNodeHint('')
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                handleAddVisitNode()
              }
            }}
            placeholder="输入新访视节点，如：12个月、终点随访"
            className="w-full max-w-xs rounded-xl border border-slate-300 px-3 py-1.5 text-sm text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
          />
          <button
            type="button"
            onClick={handleAddVisitNode}
            disabled={savingVisits}
            className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition hover:border-teal-300 hover:bg-teal-50/50 hover:text-teal-800"
          >
            <Plus className="h-3.5 w-3.5" />
            添加节点
          </button>
          {nodeHint && (
            <span className="text-xs text-amber-700">{nodeHint}</span>
          )}
        </div>

        {visitsError && (
          <div
            role="alert"
            className="mt-3 flex items-center gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
          >
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{visitsError}</span>
          </div>
        )}
      </section>

      <FieldBuilder
        key={study.id}
        fields={fields}
        onCreate={handleCreateField}
        onUpdate={handleUpdateField}
        onReorder={handleReorderFields}
      />
    </div>
  )
}
