import { useEffect, useState } from 'react'
import { Check, Copy, RefreshCw, Smartphone, Wifi, X } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { api, ApiError } from '../api/client'
import type { NetworkInfo } from '../api/types'

interface QrConnectModalProps {
  open: boolean
  onClose: () => void
  targetPath?: string
}

function appendTargetPath(baseUrl: string, targetPath?: string): string {
  const cleanBase = baseUrl.replace(/\/+$/, '')
  if (!targetPath || targetPath === '/') {
    return cleanBase
  }
  const normalizedPath = targetPath.startsWith('/') ? targetPath : `/${targetPath}`
  return `${cleanBase}${normalizedPath}`
}

export function QrConnectModal({ open, onClose, targetPath }: QrConnectModalProps) {
  const [info, setInfo] = useState<NetworkInfo | null>(null)
  const [selectedBaseUrl, setSelectedBaseUrl] = useState<string>('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)

  const loadNetworkInfo = async () => {
    setLoading(true)
    setError('')
    try {
      const data = await api.getNetworkInfo()
      setInfo(data)
      const firstUrl = data.urls[0] ?? data.local_url
      setSelectedBaseUrl(firstUrl)
    } catch (err) {
      const msg =
        err instanceof ApiError ? err.detail : '无法获取局域网地址信息，请检查服务是否运行'
      setError(msg)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!open) {
      return
    }
    setCopied(false)
    void loadNetworkInfo()
  }, [open])

  useEffect(() => {
    if (!open) {
      return
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [open, onClose])

  if (!open) {
    return null
  }

  const candidateBases = info
    ? info.urls.length > 0
      ? info.urls
      : [info.local_url]
    : []
  const activeBase =
    selectedBaseUrl && candidateBases.includes(selectedBaseUrl)
      ? selectedBaseUrl
      : candidateBases[0] ?? ''
  const activeUrl = activeBase ? appendTargetPath(activeBase, targetPath) : ''
  const hasLanUrls = Boolean(info && info.urls.length > 0)

  const handleCopy = async () => {
    if (!activeUrl) {
      return
    }
    try {
      await navigator.clipboard.writeText(activeUrl)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // Fallback for non-HTTPS LAN origins where navigator.clipboard may be restricted
      const input = document.createElement('input')
      input.value = activeUrl
      document.body.appendChild(input)
      input.select()
      document.execCommand('copy')
      input.remove()
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="qr-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-6 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
              <Smartphone className="h-5 w-5" />
            </div>
            <div>
              <h2 id="qr-modal-title" className="text-base font-semibold text-slate-900">
                手机扫码连接上传
              </h2>
              <p className="text-xs text-slate-500">
                确保手机与当前电脑处于同一局域网 / Wi-Fi
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
            aria-label="关闭"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5">
          {loading ? (
            <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50 py-12 text-sm text-slate-500">
              <RefreshCw className="mb-2 h-6 w-6 animate-spin text-teal-600" />
              正在检测本机局域网地址...
            </div>
          ) : error ? (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
              <p>{error}</p>
              <button
                type="button"
                onClick={() => void loadNetworkInfo()}
                className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-white px-3 py-1.5 text-xs font-medium text-rose-700 ring-1 ring-rose-200 hover:bg-rose-50"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                重试
              </button>
            </div>
          ) : (
            <div className="space-y-4">
              {!hasLanUrls && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                  <Wifi className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    未检测到可用的局域网 IP，当前仅显示本机回环地址。请检查 Wi-Fi 或有线网络连接后重新检测。
                  </span>
                </div>
              )}

              <div className="flex flex-col items-center rounded-2xl border border-slate-200 bg-slate-50 p-5">
                {activeUrl ? (
                  <div className="rounded-xl bg-white p-3 shadow-xs ring-1 ring-slate-200/80">
                    <QRCodeSVG
                      value={activeUrl}
                      size={192}
                      level="M"
                      includeMargin={false}
                    />
                  </div>
                ) : null}
                <p className="mt-3 text-center text-xs text-slate-500">
                  使用手机相机或浏览器扫描二维码，即可直接拍照上传病历
                </p>
              </div>

              {candidateBases.length > 1 && (
                <div>
                  <p className="mb-1.5 text-xs font-medium text-slate-600">
                    检测到多个网卡地址，可切换对应网段：
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {candidateBases.map((base) => {
                      const isSelected = base === activeBase
                      return (
                        <button
                          key={base}
                          type="button"
                          onClick={() => setSelectedBaseUrl(base)}
                          className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                            isSelected
                              ? 'bg-teal-600 text-white shadow-xs'
                              : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                          }`}
                        >
                          {base.replace(/^https?:\/\//, '')}
                        </button>
                      )
                    })}
                  </div>
                </div>
              )}

              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label
                    htmlFor="qr-connect-url"
                    className="text-xs font-medium text-slate-600"
                  >
                    访问地址
                  </label>
                  <button
                    type="button"
                    onClick={() => void loadNetworkInfo()}
                    className="inline-flex items-center gap-1 text-xs text-teal-700 hover:text-teal-800"
                  >
                    <RefreshCw className="h-3 w-3" />
                    刷新地址
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    id="qr-connect-url"
                    type="text"
                    readOnly
                    value={activeUrl}
                    onFocus={(e) => e.target.select()}
                    className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-700 focus:border-teal-500 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCopy()}
                    className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-teal-600 px-3.5 py-2 text-xs font-medium text-white transition hover:bg-teal-700"
                  >
                    {copied ? (
                      <>
                        <Check className="h-3.5 w-3.5" />
                        已复制
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        复制
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
