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
  ArrowLeft,
  Calendar,
  CalendarPlus,
  FileSpreadsheet,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { api, getErrorMessage } from '../api/client'
import type { Patient, StudyDetail, Visit, VisitStatus } from '../api/types'
import { ExportModal } from '../components/ExportModal'

type StatusFilter = 'all' | VisitStatus

const VISIT_STATUS_META: Record<
  VisitStatus,
  { label: string; badgeClass: string; dotClass: string }
> = {
  pending_extract: {
    label: '待提取',
    badgeClass:
      'border-slate-200 bg-slate-100 text-slate-700 hover:border-slate-300 hover:bg-slate-200/80',
    dotClass: 'bg-slate-400',
  },
  pending_review: {
    label: '待核对',
    badgeClass:
      'border-amber-200 bg-amber-50 text-amber-800 hover:border-amber-300 hover:bg-amber-100/80',
    dotClass: 'bg-amber-500',
  },
  verified: {
    label: '已核对',
    badgeClass:
      'border-emerald-200 bg-emerald-50 text-emerald-700 hover:border-emerald-300 hover:bg-emerald-100/80',
    dotClass: 'bg-emerald-500',
  },
}

const STATUS_FILTER_OPTIONS: Array<{ value: StatusFilter; label: string }> = [
  { value: 'all', label: '全部状态' },
  { value: 'pending_extract', label: '待提取' },
  { value: 'pending_review', label: '待核对' },
  { value: 'verified', label: '已核对' },
]

function suggestNextCaseCode(existingCodes: string[]): string {
  const upperSet = new Set(existingCodes.map((code) => code.trim().toUpperCase()))
  let maxNumber = 0
  for (const code of existingCodes) {
    const match = code.trim().match(/^CASE-(\d+)$/i)
    if (match) {
      const parsed = Number.parseInt(match[1], 10)
      if (Number.isFinite(parsed) && parsed > maxNumber) {
        maxNumber = parsed
      }
    }
  }
  let candidateNum = Math.max(maxNumber + 1, existingCodes.length + 1)
  while (upperSet.has(`CASE-${String(candidateNum).padStart(3, '0')}`)) {
    candidateNum += 1
  }
  return `CASE-${String(candidateNum).padStart(3, '0')}`
}

function formatDateLabel(raw: string): string {
  if (!raw) {
    return '—'
  }
  const datePart = raw.trim().slice(0, 10)
  return datePart || '—'
}

export function PatientsPage() {
  const { studyId } = useParams<{ studyId: string }>()
  const navigate = useNavigate()
  const numericStudyId = Number(studyId)
  const isValidId = Number.isInteger(numericStudyId) && numericStudyId > 0

  const [study, setStudy] = useState<StudyDetail | null>(null)
  const [studyLoading, setStudyLoading] = useState(true)
  const [studyError, setStudyError] = useState('')

  const [patients, setPatients] = useState<Patient[]>([])
  const [patientsLoading, setPatientsLoading] = useState(true)
  const [patientsError, setPatientsError] = useState('')
  const [allCaseCodes, setAllCaseCodes] = useState<string[]>([])

  const [searchInput, setSearchInput] = useState('')
  const [filterState, setFilterState] = useState<{
    studyId: number
    q: string
    status: StatusFilter
  }>({
    studyId: numericStudyId,
    q: '',
    status: 'all',
  })

  const [exportOpen, setExportOpen] = useState(false)

  const [createOpen, setCreateOpen] = useState(false)
  const [caseCode, setCaseCode] = useState('')
  const [note, setNote] = useState('')
  const [enrolledAt, setEnrolledAt] = useState('')
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState('')

  const [addVisitTarget, setAddVisitTarget] = useState<Patient | null>(null)
  const [visitName, setVisitName] = useState('')
  const [visitDate, setVisitDate] = useState('')
  const [addingVisit, setAddingVisit] = useState(false)
  const [addVisitError, setAddVisitError] = useState('')

  const [deleteTarget, setDeleteTarget] = useState<Patient | null>(null)
  const [deleting, setDeleting] = useState(false)
  const [deleteError, setDeleteError] = useState('')

  const mountedRef = useRef(true)
  const routeVersionRef = useRef(0)
  const studyReqIdRef = useRef(0)
  const patientsReqIdRef = useRef(0)
  const searchDebounceRef = useRef<number | null>(null)
  const lastFetchedRef = useRef<{
    version: number
    q: string
    status: StatusFilter
  } | null>(null)

  const clearSearchDebounce = useCallback(() => {
    if (searchDebounceRef.current !== null) {
      window.clearTimeout(searchDebounceRef.current)
      searchDebounceRef.current = null
    }
  }, [])

  const loadStudy = useCallback(
    async (expectedVersion = routeVersionRef.current) => {
      const reqId = ++studyReqIdRef.current
      if (!isValidId) {
        if (mountedRef.current && expectedVersion === routeVersionRef.current) {
          setStudy(null)
          setStudyLoading(false)
          setStudyError('无效的课题 ID')
        }
        return
      }

      setStudyLoading(true)
      setStudyError('')
      try {
        const detail = await api.getStudy(numericStudyId)
        if (
          !mountedRef.current ||
          expectedVersion !== routeVersionRef.current ||
          reqId !== studyReqIdRef.current
        ) {
          return
        }
        setStudy(detail)
      } catch (err) {
        if (
          !mountedRef.current ||
          expectedVersion !== routeVersionRef.current ||
          reqId !== studyReqIdRef.current
        ) {
          return
        }
        setStudyError(getErrorMessage(err, '获取课题信息失败，请检查网络连接'))
      } finally {
        if (
          mountedRef.current &&
          expectedVersion === routeVersionRef.current &&
          reqId === studyReqIdRef.current
        ) {
          setStudyLoading(false)
        }
      }
    },
    [isValidId, numericStudyId],
  )

  const loadPatients = useCallback(
    async (
      q: string,
      status: StatusFilter,
      expectedVersion = routeVersionRef.current,
    ) => {
      const reqId = ++patientsReqIdRef.current
      lastFetchedRef.current = { version: expectedVersion, q, status }

      if (!isValidId) {
        if (mountedRef.current && expectedVersion === routeVersionRef.current) {
          setPatients([])
          setPatientsLoading(false)
          setPatientsError('无效的课题 ID')
        }
        return
      }

      setPatientsLoading(true)
      setPatientsError('')
      try {
        const list = await api.listPatients(numericStudyId, { q, status })
        if (
          !mountedRef.current ||
          expectedVersion !== routeVersionRef.current ||
          reqId !== patientsReqIdRef.current
        ) {
          return
        }
        setPatients(list)
        if (!q.trim() && status === 'all') {
          setAllCaseCodes(list.map((item) => item.case_code))
        }
      } catch (err) {
        if (
          !mountedRef.current ||
          expectedVersion !== routeVersionRef.current ||
          reqId !== patientsReqIdRef.current
        ) {
          return
        }
        setPatientsError(getErrorMessage(err, '获取患者列表失败，请检查网络连接'))
      } finally {
        if (
          mountedRef.current &&
          expectedVersion === routeVersionRef.current &&
          reqId === patientsReqIdRef.current
        ) {
          setPatientsLoading(false)
        }
      }
    },
    [isValidId, numericStudyId],
  )

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      routeVersionRef.current += 1
      studyReqIdRef.current += 1
      patientsReqIdRef.current += 1
      clearSearchDebounce()
    }
  }, [clearSearchDebounce])

  // Reset route-scoped state and load initial data whenever studyId changes
  useEffect(() => {
    clearSearchDebounce()
    const version = ++routeVersionRef.current
    lastFetchedRef.current = null

    setStudy(null)
    setStudyError('')
    setPatients([])
    setPatientsError('')
    setAllCaseCodes([])
    setSearchInput('')
    setFilterState({ studyId: numericStudyId, q: '', status: 'all' })
    setExportOpen(false)
    setCreateOpen(false)
    setCreating(false)
    setCreateError('')
    setAddVisitTarget(null)
    setAddingVisit(false)
    setAddVisitError('')
    setDeleteTarget(null)
    setDeleting(false)
    setDeleteError('')

    void loadStudy(version)
    void loadPatients('', 'all', version)
  }, [numericStudyId, clearSearchDebounce, loadStudy, loadPatients])

  // Debounce search input -> filterState.q
  useEffect(() => {
    clearSearchDebounce()
    if (filterState.studyId !== numericStudyId) {
      return
    }
    if (searchInput === filterState.q) {
      return
    }
    searchDebounceRef.current = window.setTimeout(() => {
      searchDebounceRef.current = null
      setFilterState((prev) =>
        prev.studyId === numericStudyId ? { ...prev, q: searchInput } : prev,
      )
    }, 250)
    return () => clearSearchDebounce()
  }, [searchInput, filterState.studyId, filterState.q, numericStudyId, clearSearchDebounce])

  // Fetch patients whenever debounced search or status filter changes for the active study
  useEffect(() => {
    if (filterState.studyId !== numericStudyId) {
      return
    }
    const version = routeVersionRef.current
    const last = lastFetchedRef.current
    if (
      last &&
      last.version === version &&
      last.q === filterState.q &&
      last.status === filterState.status
    ) {
      return
    }
    void loadPatients(filterState.q, filterState.status, version)
  }, [filterState, numericStudyId, loadPatients])

  // Escape key handlers for modals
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
    if (!addVisitTarget) {
      return
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !addingVisit) {
        setAddVisitTarget(null)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [addVisitTarget, addingVisit])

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

  const suggestedCode = useMemo(() => {
    const sourceCodes =
      allCaseCodes.length > 0
        ? allCaseCodes
        : patients.map((item) => item.case_code)
    return suggestNextCaseCode(sourceCodes)
  }, [allCaseCodes, patients])

  const visitTemplateSuggestions = useMemo(() => {
    const base = study?.visit_template ?? []
    const extras = ['1个月', '3个月', '6个月', '12个月', '末次随访']
    const seen = new Set<string>()
    const merged: string[] = []
    for (const item of [...base, ...extras]) {
      const trimmed = item.trim()
      if (trimmed && !seen.has(trimmed)) {
        seen.add(trimmed)
        merged.push(trimmed)
      }
    }
    return merged
  }, [study])

  const openCreateModal = () => {
    setCaseCode(suggestedCode)
    setNote('')
    setEnrolledAt('')
    setCreateError('')
    setCreateOpen(true)
  }

  const handleCreatePatient = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!isValidId || creating) {
      return
    }
    const trimmedCode = caseCode.trim()
    if (!trimmedCode) {
      setCreateError('请输入研究编号（如 CASE-001）')
      return
    }

    const versionAtSubmit = routeVersionRef.current
    setCreating(true)
    setCreateError('')
    try {
      const created = await api.createPatient(numericStudyId, {
        case_code: trimmedCode,
        note: note.trim(),
        enrolled_at: enrolledAt.trim() ? enrolledAt.trim() : null,
      })
      if (!mountedRef.current || versionAtSubmit !== routeVersionRef.current) {
        return
      }
      patientsReqIdRef.current += 1
      setPatientsLoading(false)
      setAllCaseCodes((prev) =>
        prev.includes(created.case_code) ? prev : [...prev, created.case_code],
      )
      setCreateOpen(false)
      if (created.visits.length > 0) {
        navigate(`/visits/${created.visits[0].id}`)
        return
      }
      setPatients((prev) => [created, ...prev])
    } catch (err) {
      if (!mountedRef.current || versionAtSubmit !== routeVersionRef.current) {
        return
      }
      setCreateError(getErrorMessage(err, '创建患者失败，请重试'))
    } finally {
      if (mountedRef.current && versionAtSubmit === routeVersionRef.current) {
        setCreating(false)
      }
    }
  }

  const openAddVisitModal = (patient: Patient) => {
    setAddVisitTarget(patient)
    setVisitName('')
    setVisitDate('')
    setAddVisitError('')
  }

  const handleAddVisit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!addVisitTarget || addingVisit) {
      return
    }
    const trimmedName = visitName.trim()
    if (!trimmedName) {
      setAddVisitError('请输入访视节点名称')
      return
    }

    const targetPatientId = addVisitTarget.id
    const versionAtSubmit = routeVersionRef.current
    setAddingVisit(true)
    setAddVisitError('')
    try {
      const createdVisit = await api.createVisit(targetPatientId, {
        visit_name: trimmedName,
        visit_date: visitDate.trim() ? visitDate.trim() : null,
      })
      if (!mountedRef.current || versionAtSubmit !== routeVersionRef.current) {
        return
      }
      patientsReqIdRef.current += 1
      setPatientsLoading(false)
      setPatients((prev) =>
        prev.map((patient) => {
          if (patient.id !== targetPatientId) {
            return patient
          }
          const nextVisits = [...patient.visits, createdVisit]
          return {
            ...patient,
            visits: nextVisits,
            visit_count: nextVisits.length,
            pending_count: nextVisits.filter((v) => v.status !== 'verified').length,
          }
        }),
      )
      setAddVisitTarget(null)
    } catch (err) {
      if (!mountedRef.current || versionAtSubmit !== routeVersionRef.current) {
        return
      }
      setAddVisitError(getErrorMessage(err, '新增访视失败，请重试'))
    } finally {
      if (mountedRef.current && versionAtSubmit === routeVersionRef.current) {
        setAddingVisit(false)
      }
    }
  }

  const openDeleteModal = (patient: Patient) => {
    setDeleteTarget(patient)
    setDeleteError('')
  }

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleting) {
      return
    }
    const target = deleteTarget
    const versionAtSubmit = routeVersionRef.current
    setDeleting(true)
    setDeleteError('')
    try {
      await api.deletePatient(target.id)
      if (!mountedRef.current || versionAtSubmit !== routeVersionRef.current) {
        return
      }
      patientsReqIdRef.current += 1
      setPatientsLoading(false)
      setPatients((prev) => prev.filter((item) => item.id !== target.id))
      setAllCaseCodes((prev) => prev.filter((code) => code !== target.case_code))
      setDeleteTarget(null)
    } catch (err) {
      if (!mountedRef.current || versionAtSubmit !== routeVersionRef.current) {
        return
      }
      setDeleteError(getErrorMessage(err, '删除患者失败，请重试'))
    } finally {
      if (mountedRef.current && versionAtSubmit === routeVersionRef.current) {
        setDeleting(false)
      }
    }
  }

  const handleClearFilters = () => {
    clearSearchDebounce()
    setSearchInput('')
    setFilterState({ studyId: numericStudyId, q: '', status: 'all' })
  }

  const handleRefresh = () => {
    const version = routeVersionRef.current
    void loadStudy(version)
    void loadPatients(filterState.q, filterState.status, version)
  }

  const handleCloseExportModal = useCallback(() => {
    setExportOpen(false)
  }, [])

  const renderVisitPills = (visits: Visit[]) => {
    if (visits.length === 0) {
      return <span className="text-xs text-slate-400">暂无访视</span>
    }
    return (
      <div className="flex flex-wrap gap-1.5">
        {visits.map((visit) => {
          const meta = VISIT_STATUS_META[visit.status]
          return (
            <Link
              key={visit.id}
              to={`/visits/${visit.id}`}
              title={
                visit.visit_date
                  ? `${visit.visit_name}（${visit.visit_date}）- ${meta.label}`
                  : `${visit.visit_name} - ${meta.label}`
              }
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition ${meta.badgeClass}`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${meta.dotClass}`} />
              <span>{visit.visit_name}</span>
              <span className="opacity-75">· {meta.label}</span>
            </Link>
          )
        })}
      </div>
    )
  }

  const isFiltered =
    searchInput.trim().length > 0 || filterState.status !== 'all'

  if (!isValidId) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-white p-8 text-center shadow-xs">
        <p className="text-sm font-medium text-rose-700">无效的课题 ID</p>
        <Link
          to="/"
          className="mt-4 inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          <ArrowLeft className="h-4 w-4" />
          返回课题列表
        </Link>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1.5">
          <Link
            to="/"
            className="inline-flex items-center gap-1 text-xs font-medium text-slate-500 transition hover:text-teal-700"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回课题列表
          </Link>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
              {study ? study.name : studyLoading ? '正在加载课题...' : '病例与访视管理'}
            </h1>
            {study && (
              <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600">
                共 {patients.length} 位患者
                {isFiltered ? '（筛选结果）' : ''}
              </span>
            )}
          </div>
          {study?.description ? (
            <p className="max-w-2xl text-sm text-slate-500">{study.description}</p>
          ) : (
            <p className="text-sm text-slate-500">
              点击任一访视状态标签即可进入病历拍照、AI 抽取与人工核对工作台。
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={`/studies/${numericStudyId}/schema`}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-2xs transition hover:border-teal-300 hover:bg-teal-50/50 hover:text-teal-800"
          >
            <SlidersHorizontal className="h-4 w-4" />
            模板字段
          </Link>
          <button
            type="button"
            onClick={() => setExportOpen(true)}
            disabled={Boolean(studyError && !study)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 shadow-2xs transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <FileSpreadsheet className="h-4 w-4 text-teal-700" />
            导出 Excel
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            disabled={Boolean(studyError && !study)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2 text-sm font-medium text-white shadow-xs transition hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="h-4 w-4" />
            新建患者
          </button>
        </div>
      </div>

      {studyError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{studyError}</span>
          </div>
          <button
            type="button"
            onClick={handleRefresh}
            className="inline-flex items-center gap-1 rounded-lg bg-white px-3 py-1.5 text-xs font-medium text-rose-700 ring-1 ring-rose-200 hover:bg-rose-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            重试
          </button>
        </div>
      )}

      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="搜索研究编号或备注（例如：CASE-001）..."
            aria-label="搜索研究编号或备注"
            className="w-full rounded-xl border border-slate-300 bg-white py-2 pr-9 pl-9 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
          />
          {searchInput && (
            <button
              type="button"
              onClick={() => {
                clearSearchDebounce()
                setSearchInput('')
                setFilterState((prev) =>
                  prev.studyId === numericStudyId ? { ...prev, q: '' } : prev,
                )
              }}
              className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
              aria-label="清空搜索"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <select
            value={filterState.status}
            onChange={(e) => {
              const nextStatus = e.target.value as StatusFilter
              setFilterState({
                studyId: numericStudyId,
                q: searchInput,
                status: nextStatus,
              })
              clearSearchDebounce()
            }}
            aria-label="按访视状态筛选"
            className="rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
          >
            {STATUS_FILTER_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleRefresh}
            disabled={patientsLoading || studyLoading}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-60"
          >
            <RefreshCw
              className={`h-4 w-4 ${patientsLoading ? 'animate-spin' : ''}`}
            />
            <span className="hidden sm:inline">刷新</span>
          </button>
        </div>
      </div>

      {patientsError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{patientsError}</span>
          </div>
          <button
            type="button"
            onClick={() =>
              void loadPatients(
                filterState.q,
                filterState.status,
                routeVersionRef.current,
              )
            }
            className="inline-flex items-center gap-1 rounded-lg bg-white px-3 py-1.5 text-xs font-medium text-rose-700 ring-1 ring-rose-200 hover:bg-rose-50"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            重试
          </button>
        </div>
      )}

      {patientsLoading && patients.length === 0 ? (
        <div className="space-y-3">
          {[1, 2, 3].map((item) => (
            <div
              key={item}
              className="h-24 animate-pulse rounded-2xl border border-slate-200 bg-white p-5"
            >
              <div className="flex items-center justify-between">
                <div className="h-5 w-28 rounded bg-slate-200" />
                <div className="h-6 w-20 rounded-full bg-slate-100" />
              </div>
              <div className="mt-3 flex gap-2">
                <div className="h-6 w-24 rounded-full bg-slate-100" />
                <div className="h-6 w-24 rounded-full bg-slate-100" />
              </div>
            </div>
          ))}
        </div>
      ) : patients.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white px-6 py-16 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-teal-50 text-teal-700">
            <Users className="h-6 w-6" />
          </div>
          <h2 className="mt-4 text-base font-semibold text-slate-900">
            {isFiltered ? '未找到符合条件的患者' : '当前课题还没有入组患者'}
          </h2>
          <p className="mt-1 max-w-md text-sm text-slate-500">
            {isFiltered
              ? '可以尝试调整研究编号关键词，或切换访视状态筛选条件。'
              : '点击「新建患者」创建匿名研究编号（如 CASE-001），系统将自动生成默认访视节点。'}
          </p>
          {isFiltered ? (
            <button
              type="button"
              onClick={handleClearFilters}
              className="mt-5 inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              清空筛选条件
            </button>
          ) : (
            <button
              type="button"
              onClick={openCreateModal}
              disabled={Boolean(studyError && !study)}
              className="mt-5 inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2.5 text-sm font-medium text-white shadow-xs hover:bg-teal-700 disabled:opacity-50"
            >
              <UserPlus className="h-4 w-4" />
              新建第一位患者
            </button>
          )}
        </div>
      ) : (
        <>
          {/* Desktop table */}
          <div className="hidden overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xs lg:block">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-xs font-semibold text-slate-600">
                  <th className="px-5 py-3.5">研究编号</th>
                  <th className="px-4 py-3.5">脱敏备注</th>
                  <th className="px-4 py-3.5">入组日期</th>
                  <th className="px-4 py-3.5">访视节点与状态（点击进入采集）</th>
                  <th className="px-5 py-3.5 text-right">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {patients.map((patient) => (
                  <tr
                    key={patient.id}
                    className="transition hover:bg-slate-50/70"
                  >
                    <td className="px-5 py-4 align-top">
                      <span className="inline-flex items-center rounded-lg bg-slate-900 px-2.5 py-1 font-mono text-xs font-semibold text-white">
                        {patient.case_code}
                      </span>
                    </td>
                    <td className="max-w-xs px-4 py-4 align-top text-slate-600">
                      <p className="line-clamp-2 text-sm">
                        {patient.note || (
                          <span className="text-slate-400">暂无备注</span>
                        )}
                      </p>
                    </td>
                    <td className="whitespace-nowrap px-4 py-4 align-top text-xs text-slate-500">
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="h-3.5 w-3.5 text-slate-400" />
                        {formatDateLabel(patient.enrolled_at)}
                      </span>
                    </td>
                    <td className="px-4 py-4 align-top">
                      {renderVisitPills(patient.visits)}
                    </td>
                    <td className="whitespace-nowrap px-5 py-4 align-top text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openAddVisitModal(patient)}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:border-teal-300 hover:bg-teal-50/60 hover:text-teal-800"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          新增访视
                        </button>
                        <button
                          type="button"
                          onClick={() => openDeleteModal(patient)}
                          className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
                          title="删除患者"
                          aria-label={`删除患者 ${patient.case_code}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile & tablet cards */}
          <div className="space-y-3 lg:hidden">
            {patients.map((patient) => (
              <article
                key={patient.id}
                className="rounded-2xl border border-slate-200 bg-white p-4 shadow-2xs"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="inline-flex items-center rounded-lg bg-slate-900 px-2.5 py-1 font-mono text-xs font-semibold text-white">
                      {patient.case_code}
                    </span>
                    <div className="mt-1.5 flex items-center gap-1 text-xs text-slate-500">
                      <Calendar className="h-3.5 w-3.5 text-slate-400" />
                      <span>入组：{formatDateLabel(patient.enrolled_at)}</span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openAddVisitModal(patient)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-teal-300 hover:bg-teal-50/60 hover:text-teal-800"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      新增访视
                    </button>
                    <button
                      type="button"
                      onClick={() => openDeleteModal(patient)}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                      aria-label={`删除患者 ${patient.case_code}`}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {patient.note && (
                  <p className="mt-2.5 text-sm text-slate-600">{patient.note}</p>
                )}

                <div className="mt-3 border-t border-slate-100 pt-3">
                  {renderVisitPills(patient.visits)}
                </div>
              </article>
            ))}
          </div>
        </>
      )}

      <ExportModal
        studyId={numericStudyId}
        studyName={study?.name}
        open={exportOpen}
        onClose={handleCloseExportModal}
      />

      {createOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="create-patient-title"
          onClick={() => {
            if (!creating) {
              setCreateOpen(false)
            }
          }}
        >
          <div
            className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                  <UserPlus className="h-5 w-5" />
                </div>
                <h2
                  id="create-patient-title"
                  className="text-base font-semibold text-slate-900"
                >
                  新建入组患者
                </h2>
              </div>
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
              onSubmit={(e) => void handleCreatePatient(e)}
              className="mt-4 space-y-4"
            >
              <div>
                <label
                  htmlFor="patient-case-code"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  研究编号（Case Code）<span className="text-rose-500">*</span>
                </label>
                <input
                  id="patient-case-code"
                  type="text"
                  autoFocus
                  disabled={creating}
                  value={caseCode}
                  onChange={(e) => setCaseCode(e.target.value)}
                  placeholder="例如：CASE-001"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none disabled:bg-slate-50 disabled:opacity-60"
                />
                <p className="mt-1 text-[11px] text-slate-500">
                  创建后将按课题默认访视模板自动生成访视节点，并直接进入首个访视采集工作台。
                </p>
              </div>

              <div>
                <label
                  htmlFor="patient-note"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  脱敏备注（可选）
                </label>
                <textarea
                  id="patient-note"
                  rows={2}
                  disabled={creating}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="可记录分组信息（如试验组 A / 门诊随访），请勿填写姓名或住院号"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none disabled:bg-slate-50 disabled:opacity-60"
                />
                <p className="mt-1 text-[11px] text-amber-700">
                  隐私提示：请勿填写患者真实姓名、身份证号、手机号或住院号等可识别信息。
                </p>
              </div>

              <div>
                <label
                  htmlFor="patient-enrolled-at"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  入组日期（可选）
                </label>
                <input
                  id="patient-enrolled-at"
                  type="date"
                  disabled={creating}
                  value={enrolledAt}
                  onChange={(e) => setEnrolledAt(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none disabled:bg-slate-50 disabled:opacity-60"
                />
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
                  {creating ? '创建中...' : '创建并开始采集'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {addVisitTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="add-visit-title"
          onClick={() => {
            if (!addingVisit) {
              setAddVisitTarget(null)
            }
          }}
        >
          <div
            className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                  <CalendarPlus className="h-5 w-5" />
                </div>
                <div>
                  <h2
                    id="add-visit-title"
                    className="text-base font-semibold text-slate-900"
                  >
                    新增访视节点
                  </h2>
                  <p className="text-xs text-slate-500">
                    患者编号：{addVisitTarget.case_code}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAddVisitTarget(null)}
                disabled={addingVisit}
                className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 disabled:cursor-not-allowed disabled:opacity-50"
                aria-label="关闭"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleAddVisit(e)}
              className="mt-4 space-y-4"
            >
              <div>
                <label
                  htmlFor="new-visit-name"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  访视名称 <span className="text-rose-500">*</span>
                </label>
                <input
                  id="new-visit-name"
                  type="text"
                  autoFocus
                  disabled={addingVisit}
                  value={visitName}
                  onChange={(e) => setVisitName(e.target.value)}
                  placeholder="例如：3个月复查、出院前、计划外随访"
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none disabled:bg-slate-50 disabled:opacity-60"
                />
                {visitTemplateSuggestions.length > 0 && (
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <span className="text-[11px] text-slate-400">快捷填入：</span>
                    {visitTemplateSuggestions.map((node) => (
                      <button
                        key={node}
                        type="button"
                        disabled={addingVisit}
                        onClick={() => setVisitName(node)}
                        className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-medium text-slate-600 transition hover:bg-teal-50 hover:text-teal-700 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {node}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div>
                <label
                  htmlFor="new-visit-date"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  访视日期（可选）
                </label>
                <input
                  id="new-visit-date"
                  type="date"
                  disabled={addingVisit}
                  value={visitDate}
                  onChange={(e) => setVisitDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none disabled:bg-slate-50 disabled:opacity-60"
                />
              </div>

              {addVisitError && (
                <div
                  role="alert"
                  className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
                >
                  {addVisitError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAddVisitTarget(null)}
                  disabled={addingVisit}
                  className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={addingVisit}
                  className="rounded-xl bg-teal-600 px-4 py-2 text-sm font-medium text-white shadow-xs transition hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {addingVisit ? '添加中...' : '确认新增'}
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
          aria-labelledby="delete-patient-title"
          onClick={() => {
            if (!deleting) {
              setDeleteTarget(null)
            }
          }}
        >
          <div
            className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
                <Trash2 className="h-5 w-5" />
              </div>
              <div>
                <h2
                  id="delete-patient-title"
                  className="text-base font-semibold text-slate-900"
                >
                  确认删除患者？
                </h2>
                <p className="mt-1 text-sm text-slate-600">
                  即将永久删除患者{' '}
                  <span className="font-mono font-semibold text-slate-900">
                    {deleteTarget.case_code}
                  </span>
                  ，其下所有访视记录、已抽取字段数据及上传影像均将被清除，无法恢复。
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
