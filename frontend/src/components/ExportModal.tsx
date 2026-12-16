import { useEffect, useRef, useState, type FormEvent } from 'react'
import { AlertCircle, Download, FileSpreadsheet, Filter, Table2, X } from 'lucide-react'
import { api, getErrorMessage } from '../api/client'

export type ExportLayout = 'wide' | 'long'
export type ExportFormat = 'xlsx' | 'csv'
export type ExportStatusFilter =
  | 'all'
  | 'verified'
  | 'pending_review'
  | 'pending_extract'

export interface ExportModalProps {
  studyId: number
  studyName?: string
  open: boolean
  onClose: () => void
}

const LAYOUT_OPTIONS: Array<{
  value: ExportLayout
  title: string
  description: string
}> = [
  {
    value: 'wide',
    title: '宽表（Wide）',
    description: '每位患者一行，按「访视_字段」展开列，适合基线对比与 SPSS/R 统计。',
  },
  {
    value: 'long',
    title: '长表（Long）',
    description: '每次访视一行，包含访视节点与日期，适合纵向随访分析。',
  },
]

const FORMAT_OPTIONS: Array<{
  value: ExportFormat
  title: string
  description: string
}> = [
  {
    value: 'xlsx',
    title: 'Excel (.xlsx)',
    description: '双工作表导出（数据表 + 变量词典），保留清晰列结构。',
  },
  {
    value: 'csv',
    title: 'CSV (.csv)',
    description: 'UTF-8 BOM 编码，Excel 直接双击打开不乱码。',
  },
]

const STATUS_OPTIONS: Array<{ value: ExportStatusFilter; label: string }> = [
  { value: 'all', label: '全部访视（含待提取、待核对、已核对）' },
  { value: 'verified', label: '仅已核对（Verified）' },
  { value: 'pending_review', label: '仅待核对（Pending Review）' },
  { value: 'pending_extract', label: '仅待提取（Pending Extract）' },
]

export function ExportModal({
  studyId,
  studyName,
  open,
  onClose,
}: ExportModalProps) {
  const [layout, setLayout] = useState<ExportLayout>('wide')
  const [format, setFormat] = useState<ExportFormat>('xlsx')
  const [status, setStatus] = useState<ExportStatusFilter>('all')
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState('')

  const mountedRef = useRef(true)
  const reqIdRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      reqIdRef.current += 1
    }
  }, [])

  useEffect(() => {
    if (open) {
      setError('')
      setExporting(false)
    } else {
      reqIdRef.current += 1
    }
  }, [open])

  useEffect(() => {
    if (!open) {
      return
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !exporting) {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, exporting, onClose])

  if (!open) {
    return null
  }

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (exporting) {
      return
    }
    const reqId = ++reqIdRef.current
    setExporting(true)
    setError('')
    try {
      await api.downloadStudyExport(studyId, {
        format,
        layout,
        status,
      })
      if (!mountedRef.current || reqId !== reqIdRef.current) {
        return
      }
      onClose()
    } catch (err) {
      if (!mountedRef.current || reqId !== reqIdRef.current) {
        return
      }
      setError(getErrorMessage(err, '导出数据失败，请重试'))
    } finally {
      if (mountedRef.current && reqId === reqIdRef.current) {
        setExporting(false)
      }
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      onClick={() => {
        if (!exporting) {
          onClose()
        }
      }}
    >
      <div
        className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
              <FileSpreadsheet className="h-5 w-5" />
            </div>
            <div>
              <h2
                id="export-modal-title"
                className="text-base font-semibold text-slate-900"
              >
                导出研究数据
              </h2>
              <p className="text-xs text-slate-500">
                {studyName ? `课题：${studyName}` : '选择导出表结构、文件格式与访视范围'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={exporting}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 disabled:cursor-not-allowed disabled:opacity-50"
            aria-label="关闭"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={(e) => void handleSubmit(e)} className="mt-5 space-y-5">
          <div>
            <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-slate-700">
              <Table2 className="h-3.5 w-3.5 text-slate-400" />
              <span>数据表结构</span>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {LAYOUT_OPTIONS.map((option) => {
                const selected = layout === option.value
                return (
                  <button
                    key={option.value}
                    type="button"
                    disabled={exporting}
                    onClick={() => setLayout(option.value)}
                    aria-pressed={selected}
                    className={`rounded-xl border p-3 text-left transition ${
                      selected
                        ? 'border-teal-600 bg-teal-50/70 ring-1 ring-teal-600'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                    } disabled:cursor-not-allowed disabled:opacity-60`}
                  >
                    <p
                      className={`text-sm font-semibold ${
                        selected ? 'text-teal-900' : 'text-slate-900'
                      }`}
                    >
                      {option.title}
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-slate-500">
                      {option.description}
                    </p>
                  </button>
                )
              })}
            </div>
          </div>

          <div>
            <div className="mb-2 flex items-center gap-1.5 text-xs font-medium text-slate-700">
              <FileSpreadsheet className="h-3.5 w-3.5 text-slate-400" />
              <span>导出文件格式</span>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {FORMAT_OPTIONS.map((option) => {
                const selected = format === option.value
                return (
                  <button
                    key={option.value}
                    type="button"
                    disabled={exporting}
                    onClick={() => setFormat(option.value)}
                    aria-pressed={selected}
                    className={`rounded-xl border p-3 text-left transition ${
                      selected
                        ? 'border-teal-600 bg-teal-50/70 ring-1 ring-teal-600'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50'
                    } disabled:cursor-not-allowed disabled:opacity-60`}
                  >
                    <p
                      className={`text-sm font-semibold ${
                        selected ? 'text-teal-900' : 'text-slate-900'
                      }`}
                    >
                      {option.title}
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-slate-500">
                      {option.description}
                    </p>
                  </button>
                )
              })}
            </div>
          </div>

          <div>
            <label
              htmlFor="export-status-filter"
              className="mb-1.5 flex items-center gap-1.5 text-xs font-medium text-slate-700"
            >
              <Filter className="h-3.5 w-3.5 text-slate-400" />
              <span>访视状态筛选</span>
            </label>
            <select
              id="export-status-filter"
              value={status}
              onChange={(e) => setStatus(e.target.value as ExportStatusFilter)}
              disabled={exporting}
              className="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none disabled:bg-slate-50"
            >
              {STATUS_OPTIONS.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs text-rose-700"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 border-t border-slate-100 pt-4">
            <button
              type="button"
              onClick={onClose}
              disabled={exporting}
              className="rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={exporting}
              className="inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2 text-sm font-medium text-white shadow-xs transition hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              <Download className={`h-4 w-4 ${exporting ? 'animate-bounce' : ''}`} />
              {exporting ? '导出中...' : `下载 ${format === 'xlsx' ? 'Excel' : 'CSV'}`}
            </button>
          </div>
        </form>
      </div>
    </div>
  )
}
