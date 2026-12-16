import { useCallback, useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { BrowserRouter, Link, Navigate, Route, Routes } from 'react-router-dom'
import { api, ApiError, setOnUnauthorized } from './api/client'
import { Layout } from './components/Layout'
import { PasscodeGate } from './components/PasscodeGate'
import { StudiesPage } from './pages/StudiesPage'
import { StudySchemaPage } from './pages/StudySchemaPage'

type AuthState = 'checking' | 'authenticated' | 'locked' | 'error'

function PatientsPlaceholder() {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xs">
      <h1 className="text-xl font-semibold text-slate-900">病例与访视管理</h1>
      <p className="mt-2 text-sm text-slate-500">
        病例录入与导出视图即将接入。
      </p>
      <Link
        to="/"
        className="mt-4 inline-flex rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
      >
        返回课题列表
      </Link>
    </div>
  )
}

function VisitPlaceholder() {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xs">
      <h1 className="text-xl font-semibold text-slate-900">访视采集工作台</h1>
      <p className="mt-2 text-sm text-slate-500">
        影像脱敏上传、AI 结构化抽取与人工核对视图即将接入。
      </p>
      <Link
        to="/"
        className="mt-4 inline-flex rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
      >
        返回课题列表
      </Link>
    </div>
  )
}

function SettingsPlaceholder() {
  return (
    <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center shadow-xs">
      <h1 className="text-xl font-semibold text-slate-900">系统设置</h1>
      <p className="mt-2 text-sm text-slate-500">
        模型配置、图像压缩与访问口令设置页面即将接入。
      </p>
    </div>
  )
}

export default function App() {
  const [authState, setAuthState] = useState<AuthState>('checking')
  const [bootError, setBootError] = useState('')
  const sessionReqIdRef = useRef(0)

  const checkSession = useCallback(async () => {
    const reqId = ++sessionReqIdRef.current
    setAuthState('checking')
    setBootError('')
    try {
      const health = await api.getHealth()
      if (reqId !== sessionReqIdRef.current) {
        return
      }
      if (!health.passcode_required) {
        setAuthState('authenticated')
        return
      }
      // Verify whether existing HTTP-only cookie or stored token is valid
      try {
        await api.getSettings()
        if (reqId !== sessionReqIdRef.current) {
          return
        }
        setAuthState('authenticated')
      } catch (err) {
        if (reqId !== sessionReqIdRef.current) {
          return
        }
        if (err instanceof ApiError && err.status === 401) {
          setAuthState('locked')
          return
        }
        throw err
      }
    } catch (err) {
      if (reqId !== sessionReqIdRef.current) {
        return
      }
      const msg =
        err instanceof ApiError ? err.detail : '无法连接后端服务，请确认服务已启动'
      setBootError(msg)
      setAuthState('error')
    }
  }, [])

  useEffect(() => {
    setOnUnauthorized(() => {
      sessionReqIdRef.current += 1
      setAuthState('locked')
    })
    return () => {
      setOnUnauthorized(null)
    }
  }, [])

  useEffect(() => {
    void checkSession()
    return () => {
      sessionReqIdRef.current += 1
    }
  }, [checkSession])

  if (authState === 'checking') {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 text-slate-500">
        <RefreshCw className="h-7 w-7 animate-spin text-teal-600" />
        <p className="mt-3 text-sm">正在连接 CaseVault 服务...</p>
      </div>
    )
  }

  if (authState === 'error') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-4">
        <div className="w-full max-w-sm rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-sm">
          <p className="text-sm font-medium text-rose-700">{bootError}</p>
          <button
            type="button"
            onClick={() => void checkSession()}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2 text-sm font-medium text-white hover:bg-teal-700"
          >
            <RefreshCw className="h-4 w-4" />
            重新连接
          </button>
        </div>
      </div>
    )
  }

  if (authState === 'locked') {
    return <PasscodeGate onAuthenticated={() => setAuthState('authenticated')} />
  }

  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/" element={<StudiesPage />} />
          <Route path="/studies/:studyId/patients" element={<PatientsPlaceholder />} />
          <Route path="/studies/:studyId/schema" element={<StudySchemaPage />} />
          <Route path="/visits/:visitId" element={<VisitPlaceholder />} />
          <Route path="/settings" element={<SettingsPlaceholder />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
