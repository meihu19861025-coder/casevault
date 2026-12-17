import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from 'react'
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  RefreshCw,
  Save,
  ShieldCheck,
  ShieldOff,
  Smartphone,
  Sparkles,
  Wifi,
  Zap,
} from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { api, clearAccessToken, getErrorMessage } from '../api/client'
import type {
  AppSettings,
  NetworkInfo,
  SettingsUpdatePayload,
  TestAIPayload,
  TestAIResponse,
} from '../api/types'

interface ProviderPreset {
  id: string
  label: string
  baseUrl: string
  modelName: string
  hint: string
}

const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'dashscope',
    label: '通义千问 DashScope',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    modelName: 'qwen-vl-max',
    hint: '阿里云百炼兼容接口，推荐用于中文医疗检验单/病历识别',
  },
  {
    id: 'openai',
    label: 'OpenAI 官方',
    baseUrl: 'https://api.openai.com/v1',
    modelName: 'gpt-4o',
    hint: 'OpenAI Vision 多模态接口',
  },
  {
    id: 'ollama',
    label: '本地 Ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    modelName: 'qwen2.5vl:7b',
    hint: '全本地离线部署，无需 API Key（可留空）',
  },
]

function isMaskedKeyInput(value: string, serverMasked: string): boolean {
  const trimmed = value.trim()
  if (!trimmed) {
    return true
  }
  if (trimmed.includes('****')) {
    return true
  }
  if (serverMasked && trimmed === serverMasked) {
    return true
  }
  return false
}

export function SettingsPage() {
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  const [baseUrl, setBaseUrl] = useState('')
  const [apiKeyInput, setApiKeyInput] = useState('')
  const [showApiKey, setShowApiKey] = useState(false)
  const [modelName, setModelName] = useState('')
  const [maxImageEdge, setMaxImageEdge] = useState('2048')
  const [saveRedactedOnly, setSaveRedactedOnly] = useState(true)
  const [passcodeInput, setPasscodeInput] = useState('')
  const [showPasscode, setShowPasscode] = useState(false)

  const [saving, setSaving] = useState(false)
  const [disablingPasscode, setDisablingPasscode] = useState(false)
  const [testingAi, setTestingAi] = useState(false)
  const [testResult, setTestResult] = useState<TestAIResponse | null>(null)
  const [feedback, setFeedback] = useState<{
    type: 'ok' | 'err'
    text: string
  } | null>(null)

  const [networkInfo, setNetworkInfo] = useState<NetworkInfo | null>(null)
  const [networkLoading, setNetworkLoading] = useState(true)
  const [networkError, setNetworkError] = useState('')
  const [selectedBaseUrl, setSelectedBaseUrl] = useState('')
  const [copiedUrl, setCopiedUrl] = useState(false)

  const mountedRef = useRef(true)
  const reqIdRef = useRef(0)
  const testAiReqIdRef = useRef(0)
  const networkReqIdRef = useRef(0)
  const networkAbortRef = useRef<AbortController | null>(null)
  const copyTimerRef = useRef<number | null>(null)

  const applySettingsToForm = useCallback((data: AppSettings) => {
    setSettings(data)
    setBaseUrl(data.ai_base_url)
    setApiKeyInput(data.ai_api_key)
    setModelName(data.ai_model_name)
    setMaxImageEdge(String(data.max_image_edge))
    setSaveRedactedOnly(data.save_redacted_only)
    setPasscodeInput('')
  }, [])

  const loadSettings = useCallback(async () => {
    const reqId = ++reqIdRef.current
    setLoading(true)
    setLoadError('')
    try {
      const data = await api.getSettings()
      if (!mountedRef.current || reqId !== reqIdRef.current) {
        return
      }
      applySettingsToForm(data)
    } catch (err) {
      if (!mountedRef.current || reqId !== reqIdRef.current) {
        return
      }
      setLoadError(getErrorMessage(err, '加载系统设置失败'))
    } finally {
      if (mountedRef.current && reqId === reqIdRef.current) {
        setLoading(false)
      }
    }
  }, [applySettingsToForm])

  const loadNetworkInfo = useCallback(async () => {
    networkAbortRef.current?.abort()
    const controller = new AbortController()
    networkAbortRef.current = controller
    const reqId = ++networkReqIdRef.current

    setNetworkLoading(true)
    setNetworkError('')
    try {
      const info = await api.getNetworkInfo(controller.signal)
      if (
        !mountedRef.current ||
        reqId !== networkReqIdRef.current ||
        controller.signal.aborted
      ) {
        return
      }
      setNetworkInfo(info)
      setSelectedBaseUrl(info.urls[0] ?? info.local_url)
    } catch (err) {
      if (
        !mountedRef.current ||
        reqId !== networkReqIdRef.current ||
        controller.signal.aborted
      ) {
        return
      }
      setNetworkError(getErrorMessage(err, '无法获取局域网地址信息'))
    } finally {
      if (
        mountedRef.current &&
        reqId === networkReqIdRef.current &&
        !controller.signal.aborted
      ) {
        setNetworkLoading(false)
      }
    }
  }, [])

  useEffect(() => {
    mountedRef.current = true
    void loadSettings()
    void loadNetworkInfo()

    return () => {
      mountedRef.current = false
      reqIdRef.current += 1
      testAiReqIdRef.current += 1
      networkReqIdRef.current += 1
      networkAbortRef.current?.abort()
      networkAbortRef.current = null
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
        copyTimerRef.current = null
      }
    }
  }, [loadSettings, loadNetworkInfo])

  const handleApplyPreset = (preset: ProviderPreset) => {
    setBaseUrl(preset.baseUrl)
    setModelName(preset.modelName)
    setTestResult(null)
    setFeedback({
      type: 'ok',
      text: `已填入「${preset.label}」预设，请补充或确认 API Key 后点击保存。`,
    })
  }

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (saving || disablingPasscode || testingAi) {
      return
    }

    const parsedEdge = Number.parseInt(maxImageEdge.trim(), 10)
    if (!Number.isFinite(parsedEdge) || parsedEdge < 256 || parsedEdge > 4096) {
      setFeedback({
        type: 'err',
        text: '图像压缩最大边长须为 256 至 4096 之间的整数',
      })
      return
    }

    const payload: SettingsUpdatePayload = {
      ai_base_url: baseUrl.trim(),
      ai_model_name: modelName.trim(),
      max_image_edge: parsedEdge,
      save_redacted_only: saveRedactedOnly,
    }

    const serverMasked = settings?.ai_api_key ?? ''
    if (!isMaskedKeyInput(apiKeyInput, serverMasked)) {
      payload.ai_api_key = apiKeyInput.trim()
    } else if (!settings?.has_api_key && apiKeyInput.trim() === '') {
      // Allow clearing/keeping empty when no key existed
      payload.ai_api_key = ''
    }

    const nextPasscode = passcodeInput.trim()
    if (nextPasscode) {
      payload.access_passcode = nextPasscode
    }

    const reqId = ++reqIdRef.current
    setSaving(true)
    setFeedback(null)

    try {
      const updated = await api.updateSettings(payload)
      if (!mountedRef.current || reqId !== reqIdRef.current) {
        return
      }
      if (nextPasscode) {
        // Refresh current browser session token for the newly saved passcode
        try {
          await api.login(nextPasscode)
        } catch {
          // Ignore; next protected request will prompt PasscodeGate if needed
        }
      }
      if (!mountedRef.current || reqId !== reqIdRef.current) {
        return
      }
      applySettingsToForm(updated)
      setFeedback({
        type: 'ok',
        text: nextPasscode
          ? '系统设置与新访问口令已保存'
          : '系统设置已保存',
      })
    } catch (err) {
      if (mountedRef.current && reqId === reqIdRef.current) {
        setFeedback({
          type: 'err',
          text: getErrorMessage(err, '保存系统设置失败，请重试'),
        })
      }
    } finally {
      if (mountedRef.current && reqId === reqIdRef.current) {
        setSaving(false)
      }
    }
  }

  const handleDisablePasscode = async () => {
    if (saving || disablingPasscode || testingAi || !settings?.has_access_passcode) {
      return
    }
    const reqId = ++reqIdRef.current
    setDisablingPasscode(true)
    setFeedback(null)
    try {
      const updated = await api.updateSettings({ access_passcode: '' })
      clearAccessToken()
      if (!mountedRef.current || reqId !== reqIdRef.current) {
        return
      }
      applySettingsToForm(updated)
      setFeedback({
        type: 'ok',
        text: '已关闭局域网访问口令保护',
      })
    } catch (err) {
      if (mountedRef.current && reqId === reqIdRef.current) {
        setFeedback({
          type: 'err',
          text: getErrorMessage(err, '关闭口令失败，请重试'),
        })
      }
    } finally {
      if (mountedRef.current && reqId === reqIdRef.current) {
        setDisablingPasscode(false)
      }
    }
  }

  const handleTestAi = async () => {
    if (testingAi || saving || disablingPasscode) {
      return
    }
    const reqId = ++testAiReqIdRef.current
    setTestingAi(true)
    setTestResult(null)
    setFeedback(null)

    const payload: TestAIPayload = {
      ai_base_url: baseUrl.trim(),
      ai_model_name: modelName.trim(),
    }
    const serverMasked = settings?.ai_api_key ?? ''
    if (!isMaskedKeyInput(apiKeyInput, serverMasked)) {
      payload.ai_api_key = apiKeyInput.trim()
    }

    try {
      const res = await api.testAiConnection(payload)
      if (!mountedRef.current || reqId !== testAiReqIdRef.current) {
        return
      }
      setTestResult(res)
    } catch (err) {
      if (mountedRef.current && reqId === testAiReqIdRef.current) {
        setFeedback({
          type: 'err',
          text: getErrorMessage(err, 'AI 连通性测试失败'),
        })
      }
    } finally {
      if (mountedRef.current && reqId === testAiReqIdRef.current) {
        setTestingAi(false)
      }
    }
  }

  const candidateUrls = networkInfo
    ? networkInfo.urls.length > 0
      ? networkInfo.urls
      : [networkInfo.local_url]
    : []
  const activeNetworkUrl =
    selectedBaseUrl && candidateUrls.includes(selectedBaseUrl)
      ? selectedBaseUrl
      : (candidateUrls[0] ?? '')
  const hasLanUrls = Boolean(networkInfo && networkInfo.urls.length > 0)

  const handleCopyUrl = async () => {
    if (!activeNetworkUrl) {
      return
    }
    const markCopied = () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current)
      }
      setCopiedUrl(true)
      copyTimerRef.current = window.setTimeout(() => {
        if (mountedRef.current) {
          setCopiedUrl(false)
        }
        copyTimerRef.current = null
      }, 2000)
    }

    try {
      await navigator.clipboard.writeText(activeNetworkUrl)
      if (!mountedRef.current) {
        return
      }
      markCopied()
    } catch {
      const input = document.createElement('input')
      input.value = activeNetworkUrl
      input.readOnly = true
      input.style.position = 'fixed'
      input.style.opacity = '0'
      input.style.left = '-9999px'
      document.body.appendChild(input)
      let copied = false
      try {
        input.focus()
        input.select()
        input.setSelectionRange(0, input.value.length)
        copied = document.execCommand('copy')
      } catch {
        copied = false
      } finally {
        input.remove()
      }
      if (!mountedRef.current) {
        return
      }
      if (copied) {
        markCopied()
      } else {
        setFeedback({
          type: 'err',
          text: '自动复制失败，请手动选中访问地址后复制。',
        })
      }
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-[50vh] flex-col items-center justify-center text-slate-500">
        <Loader2 className="h-7 w-7 animate-spin text-teal-600" />
        <p className="mt-3 text-sm">正在加载系统设置...</p>
      </div>
    )
  }

  if (loadError) {
    return (
      <div className="mx-auto max-w-lg rounded-2xl border border-rose-200 bg-white p-6 text-center shadow-xs">
        <AlertCircle className="mx-auto h-8 w-8 text-rose-500" />
        <h1 className="mt-3 text-base font-semibold text-slate-900">
          无法加载系统设置
        </h1>
        <p className="mt-1 text-sm text-rose-700">{loadError}</p>
        <button
          type="button"
          onClick={() => void loadSettings()}
          className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-teal-600 px-4 py-2 text-sm font-medium text-white hover:bg-teal-700"
        >
          <RefreshCw className="h-4 w-4" />
          重新加载
        </button>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-slate-900">系统设置</h1>
        <p className="mt-1 text-sm text-slate-500">
          配置多模态视觉模型接口、本地脱敏上传参数、局域网访问口令及手机扫码连接。
        </p>
      </div>

      {feedback && (
        <div
          role={feedback.type === 'err' ? 'alert' : 'status'}
          className={`flex items-center gap-2 rounded-2xl border px-4 py-3 text-sm ${
            feedback.type === 'err'
              ? 'border-rose-200 bg-rose-50 text-rose-700'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          {feedback.type === 'err' ? (
            <AlertCircle className="h-4 w-4 shrink-0" />
          ) : (
            <CheckCircle2 className="h-4 w-4 shrink-0" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3 lg:items-start">
        {/* Left 2/3: Settings Form */}
        <form
          onSubmit={(e) => void handleSave(e)}
          className="space-y-6 lg:col-span-2"
        >
          {/* AI Model Config */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                  <Sparkles className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    视觉模型接口（OpenAI 兼容）
                  </h2>
                  <p className="text-xs text-slate-500">
                    支持通义千问 DashScope、OpenAI、本地 Ollama 或其他兼容服务
                  </p>
                </div>
              </div>
            </div>

            {/* Provider Quick-Fill Presets */}
            <div className="mt-4">
              <p className="mb-2 text-xs font-medium text-slate-600">
                快速填入常用服务商预设：
              </p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {PROVIDER_PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleApplyPreset(preset)}
                    className="rounded-xl border border-slate-200 bg-slate-50/70 p-2.5 text-left transition hover:border-teal-300 hover:bg-teal-50/60"
                  >
                    <p className="text-xs font-semibold text-slate-800">
                      {preset.label}
                    </p>
                    <p className="mt-0.5 truncate font-mono text-[11px] text-teal-700">
                      {preset.modelName}
                    </p>
                    <p className="mt-1 line-clamp-2 text-[11px] text-slate-500">
                      {preset.hint}
                    </p>
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-5 space-y-4">
              <div>
                <label
                  htmlFor="setting-ai-base-url"
                  className="mb-1.5 block text-xs font-medium text-slate-700"
                >
                  Base URL
                </label>
                <input
                  id="setting-ai-base-url"
                  type="url"
                  value={baseUrl}
                  onChange={(e) => setBaseUrl(e.target.value)}
                  placeholder="https://dashscope.aliyuncs.com/compatible-mode/v1"
                  className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="setting-ai-api-key"
                    className="mb-1.5 block text-xs font-medium text-slate-700"
                  >
                    API Key
                  </label>
                  <div className="relative">
                    <input
                      id="setting-ai-api-key"
                      type={showApiKey ? 'text' : 'password'}
                      autoComplete="off"
                      value={apiKeyInput}
                      onChange={(e) => setApiKeyInput(e.target.value)}
                      placeholder={
                        settings?.has_api_key
                          ? '已保存密钥，输入新密钥可覆盖'
                          : '请输入 API Key（本地 Ollama 可留空）'
                      }
                      className="w-full rounded-xl border border-slate-200 bg-white py-2 pr-10 pl-3.5 font-mono text-sm text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => setShowApiKey((prev) => !prev)}
                      className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                      aria-label={showApiKey ? '隐藏 API Key' : '显示 API Key'}
                    >
                      {showApiKey ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                  {settings?.has_api_key && (
                    <p className="mt-1 text-[11px] text-slate-500">
                      当前已保存密钥（{settings.ai_api_key}），留空或保留脱敏占位符将保持原密钥不变。
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="setting-ai-model"
                    className="mb-1.5 block text-xs font-medium text-slate-700"
                  >
                    模型名称（Model Name）
                  </label>
                  <input
                    id="setting-ai-model"
                    type="text"
                    value={modelName}
                    onChange={(e) => setModelName(e.target.value)}
                    placeholder="qwen-vl-max"
                    className="w-full rounded-xl border border-slate-200 bg-white px-3.5 py-2 font-mono text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-100 bg-slate-50 p-3">
                <div className="text-xs text-slate-600">
                  可使用当前输入框中的参数即时测试连通性（无需先保存）。
                </div>
                <button
                  type="button"
                  disabled={testingAi || saving || disablingPasscode}
                  onClick={() => void handleTestAi()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-teal-200 bg-white px-3.5 py-2 text-xs font-medium text-teal-700 transition hover:bg-teal-50 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {testingAi ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      测试中...
                    </>
                  ) : (
                    <>
                      <Zap className="h-3.5 w-3.5" />
                      测试 AI 连通性
                    </>
                  )}
                </button>
              </div>

              {testResult && (
                <div
                  role="status"
                  className={`flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                    testResult.ok
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-rose-200 bg-rose-50 text-rose-700'
                  }`}
                >
                  <span className="font-medium">{testResult.message}</span>
                  <span className="shrink-0 font-mono text-[11px] opacity-80">
                    {testResult.latency_ms} ms
                  </span>
                </div>
              )}
            </div>
          </section>

          {/* Image & Privacy Config */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
            <div className="flex items-center gap-2 border-b border-slate-100 pb-3">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-sky-50 text-sky-700">
                <ShieldCheck className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  图像压缩与隐私脱敏
                </h2>
                <p className="text-xs text-slate-500">
                  控制本地存储策略与发送给视觉模型的图片尺寸上限
                </p>
              </div>
            </div>

            <div className="mt-4 space-y-4">
              <div>
                <label
                  htmlFor="setting-max-edge"
                  className="mb-1.5 block text-xs font-medium text-slate-700"
                >
                  AI 识别最大图像边长（像素，256 – 4096）
                </label>
                <input
                  id="setting-max-edge"
                  type="number"
                  min={256}
                  max={4096}
                  step={64}
                  value={maxImageEdge}
                  onChange={(e) => setMaxImageEdge(e.target.value)}
                  className="w-48 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
                />
                <p className="mt-1 text-xs text-slate-500">
                  建议设为 2048，兼顾检验单小字清晰度与模型响应速度。
                </p>
              </div>

              <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                <input
                  type="checkbox"
                  checked={saveRedactedOnly}
                  onChange={(e) => setSaveRedactedOnly(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-600 focus:ring-teal-500"
                />
                <div>
                  <p className="text-xs font-semibold text-slate-800">
                    默认仅保存脱敏后影像
                  </p>
                  <p className="mt-0.5 text-xs text-slate-500">
                    开启后，拍照或相册选图在「本地涂黑画布」确认上传时，默认勾选仅保留不可逆涂黑后的图像。
                  </p>
                </div>
              </label>
            </div>
          </section>

          {/* Access Passcode Config */}
          <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
                  <KeyRound className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    局域网访问口令
                  </h2>
                  <p className="text-xs text-slate-500">
                    {settings?.has_access_passcode
                      ? '当前已开启口令保护，同局域网设备访问需先验证口令'
                      : '当前未设置口令，局域网设备扫码即可直接访问'}
                  </p>
                </div>
              </div>

              {settings?.has_access_passcode && (
                <button
                  type="button"
                  disabled={disablingPasscode || saving || testingAi}
                  onClick={() => void handleDisablePasscode()}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-medium text-rose-700 transition hover:bg-rose-100 disabled:opacity-60"
                >
                  {disablingPasscode ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <ShieldOff className="h-3.5 w-3.5" />
                  )}
                  关闭口令
                </button>
              )}
            </div>

            <div className="mt-4">
              <label
                htmlFor="setting-access-passcode"
                className="mb-1.5 block text-xs font-medium text-slate-700"
              >
                {settings?.has_access_passcode ? '修改访问口令' : '设置访问口令'}
              </label>
              <div className="relative max-w-sm">
                <input
                  id="setting-access-passcode"
                  type={showPasscode ? 'text' : 'password'}
                  autoComplete="new-password"
                  value={passcodeInput}
                  onChange={(e) => setPasscodeInput(e.target.value)}
                  placeholder={
                    settings?.has_access_passcode
                      ? '留空保持当前口令，输入新口令可修改'
                      : '输入口令以启用保护（留空则不启用）'
                  }
                  className="w-full rounded-xl border border-slate-200 bg-white py-2 pr-10 pl-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:ring-2 focus:ring-teal-500/20 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPasscode((prev) => !prev)}
                  className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600"
                  aria-label={showPasscode ? '隐藏口令' : '显示口令'}
                >
                  {showPasscode ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>
              </div>
            </div>
          </section>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={saving || disablingPasscode || testingAi}
              className="inline-flex items-center gap-2 rounded-xl bg-teal-600 px-5 py-2.5 text-sm font-medium text-white shadow-xs transition hover:bg-teal-700 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {saving ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  保存中...
                </>
              ) : (
                <>
                  <Save className="h-4 w-4" />
                  保存设置
                </>
              )}
            </button>
          </div>
        </form>

        {/* Right 1/3: Inline LAN QR Panel */}
        <aside className="rounded-2xl border border-slate-200 bg-white p-5 shadow-2xs">
          <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2">
              <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
                <Smartphone className="h-4 w-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  手机局域网连接
                </h2>
                <p className="text-xs text-slate-500">扫码在手机端打开工作台</p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void loadNetworkInfo()}
              disabled={networkLoading}
              className="rounded-lg p-1.5 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600 disabled:opacity-50"
              aria-label="刷新局域网地址"
            >
              <RefreshCw
                className={`h-4 w-4 ${networkLoading ? 'animate-spin' : ''}`}
              />
            </button>
          </div>

          <div className="mt-4">
            {networkLoading ? (
              <div className="flex flex-col items-center justify-center rounded-xl border border-slate-200 bg-slate-50 py-10 text-xs text-slate-500">
                <Loader2 className="mb-2 h-5 w-5 animate-spin text-teal-600" />
                正在检测局域网地址...
              </div>
            ) : networkError ? (
              <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">
                <p>{networkError}</p>
                <button
                  type="button"
                  onClick={() => void loadNetworkInfo()}
                  className="mt-2 inline-flex items-center gap-1 rounded-lg bg-white px-2.5 py-1 font-medium ring-1 ring-rose-200 hover:bg-rose-50"
                >
                  <RefreshCw className="h-3 w-3" />
                  重试
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                {!hasLanUrls && (
                  <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                    <Wifi className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>
                      未检测到可用局域网 IP，当前显示本机地址。请确认已连接同一 Wi-Fi。
                    </span>
                  </div>
                )}

                <div className="flex flex-col items-center rounded-2xl border border-slate-200 bg-slate-50 p-4">
                  {activeNetworkUrl && (
                    <div className="rounded-xl bg-white p-3 shadow-xs ring-1 ring-slate-200/80">
                      <QRCodeSVG
                        value={activeNetworkUrl}
                        size={176}
                        level="M"
                        includeMargin={false}
                      />
                    </div>
                  )}
                  <p className="mt-2.5 text-center text-xs text-slate-500">
                    请确保手机与电脑连接同一局域网 / Wi-Fi
                  </p>
                </div>

                {candidateUrls.length > 1 && (
                  <div>
                    <p className="mb-1.5 text-xs font-medium text-slate-600">
                      切换网卡地址：
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {candidateUrls.map((url) => {
                        const isSelected = url === activeNetworkUrl
                        return (
                          <button
                            key={url}
                            type="button"
                            onClick={() => setSelectedBaseUrl(url)}
                            className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                              isSelected
                                ? 'bg-teal-600 text-white'
                                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                            }`}
                          >
                            {url.replace(/^https?:\/\//, '')}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )}

                <div>
                  <label
                    htmlFor="settings-network-url"
                    className="mb-1.5 block text-xs font-medium text-slate-600"
                  >
                    访问地址
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="settings-network-url"
                      type="text"
                      readOnly
                      value={activeNetworkUrl}
                      onFocus={(e) => e.target.select()}
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-700 focus:border-teal-500 focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopyUrl()}
                      className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-teal-600 px-3 py-2 text-xs font-medium text-white transition hover:bg-teal-700"
                    >
                      {copiedUrl ? (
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
        </aside>
      </div>
    </div>
  )
}
