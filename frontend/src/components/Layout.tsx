import { useState, type ReactNode } from 'react'
import { ClipboardCheck, QrCode, Settings } from 'lucide-react'
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom'
import { QrConnectModal } from './QrConnectModal'

interface LayoutProps {
  children?: ReactNode
}

export function Layout({ children }: LayoutProps) {
  const [qrOpen, setQrOpen] = useState(false)
  const location = useLocation()
  const currentPath = `${location.pathname}${location.search}`

  return (
    <div className="flex min-h-screen flex-col bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-xs">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-3 px-4 sm:px-6">
          <Link
            to="/"
            className="flex min-w-0 items-center gap-2.5 rounded-lg py-1 transition hover:opacity-85"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-teal-600 text-white shadow-xs">
              <ClipboardCheck className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="truncate text-base font-bold tracking-tight text-slate-900">
                  CaseVault
                </span>
                <span className="hidden rounded-md bg-teal-50 px-1.5 py-0.5 text-[11px] font-medium text-teal-700 sm:inline-block">
                  病例采集助手
                </span>
              </div>
            </div>
          </Link>

          <nav className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setQrOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 shadow-2xs transition hover:border-teal-300 hover:bg-teal-50/60 hover:text-teal-800"
            >
              <QrCode className="h-4 w-4 text-teal-600" />
              <span>连接手机</span>
            </button>

            <NavLink
              to="/settings"
              className={({ isActive }) =>
                `inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-sm font-medium transition ${
                  isActive
                    ? 'bg-teal-600 text-white shadow-xs'
                    : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                }`
              }
            >
              <Settings className="h-4 w-4" />
              <span>设置</span>
            </NavLink>
          </nav>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-5 sm:px-6 sm:py-6">
        {children ?? <Outlet />}
      </main>

      <QrConnectModal
        open={qrOpen}
        onClose={() => setQrOpen(false)}
        targetPath={currentPath}
      />
    </div>
  )
}
