import type {
  AppSettings,
  ConflictAction,
  CrfField,
  ExtractResponse,
  FieldCreatePayload,
  FieldUpdatePayload,
  HealthResponse,
  LoginResponse,
  NetworkInfo,
  Patient,
  PatientCreatePayload,
  PatientUpdatePayload,
  PresetTemplate,
  SettingsUpdatePayload,
  Study,
  StudyCreatePayload,
  StudyDetail,
  StudyUpdatePayload,
  TestAIPayload,
  TestAIResponse,
  ValueUpdateItem,
  Visit,
  VisitCreatePayload,
  VisitDetailResponse,
  VisitImage,
  VisitUpdatePayload,
} from './types'

const TOKEN_STORAGE_KEY = 'casevault_access_token'

export class ApiError extends Error {
  readonly status: number
  readonly detail: string

  constructor(status: number, detail: string) {
    super(detail)
    this.name = 'ApiError'
    this.status = status
    this.detail = detail
  }
}

export function getErrorMessage(
  err: unknown,
  fallback = '操作失败，请重试',
): string {
  if (err instanceof ApiError) {
    return err.detail
  }
  if (err instanceof Error && err.message) {
    return err.message
  }
  return fallback
}

let unauthorizedHandler: (() => void) | null = null

export function setOnUnauthorized(handler: (() => void) | null): void {
  unauthorizedHandler = handler
}

export function getAccessToken(): string {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY) ?? ''
  } catch {
    return ''
  }
}

export function setAccessToken(token: string): void {
  try {
    if (token) {
      localStorage.setItem(TOKEN_STORAGE_KEY, token)
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY)
    }
  } catch {
    // Ignore storage quota / privacy mode failures; HTTP-only cookie remains active.
  }
}

export function clearAccessToken(): void {
  setAccessToken('')
}

interface RequestOptions extends Omit<RequestInit, 'body'> {
  body?: unknown
  skipAuthCallback?: boolean
}

function buildHeaders(existing: HeadersInit | undefined, hasJsonBody: boolean): Headers {
  const headers = new Headers(existing)
  const token = getAccessToken()
  if (token && !headers.has('X-Access-Token')) {
    headers.set('X-Access-Token', token)
  }
  if (hasJsonBody && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  return headers
}

async function parseErrorDetail(res: Response): Promise<string> {
  const text = await res.text()
  if (!text) {
    return `请求失败（HTTP ${res.status}）`
  }
  try {
    const parsed = JSON.parse(text) as { detail?: unknown; message?: unknown }
    if (typeof parsed.detail === 'string' && parsed.detail.trim()) {
      return parsed.detail
    }
    if (typeof parsed.message === 'string' && parsed.message.trim()) {
      return parsed.message
    }
  } catch {
    // Fall back to plain response text below
  }
  return text.slice(0, 300)
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { body, headers: rawHeaders, skipAuthCallback = false, ...rest } = options
  const isFormData = typeof FormData !== 'undefined' && body instanceof FormData
  const hasJsonBody = body !== undefined && !isFormData

  const res = await fetch(path, {
    ...rest,
    credentials: 'include',
    headers: buildHeaders(rawHeaders, hasJsonBody),
    body: isFormData ? body : hasJsonBody ? JSON.stringify(body) : undefined,
  })

  if (!res.ok) {
    const detail = await parseErrorDetail(res)
    if (res.status === 401 && !skipAuthCallback) {
      clearAccessToken()
      unauthorizedHandler?.()
    }
    throw new ApiError(res.status, detail)
  }

  if (res.status === 204) {
    return undefined as T
  }
  return (await res.json()) as T
}

export const api = {
  // System & Auth
  getHealth(): Promise<HealthResponse> {
    return request<HealthResponse>('/api/health', { skipAuthCallback: true })
  },

  async login(passcode: string): Promise<LoginResponse> {
    const res = await request<LoginResponse>('/api/auth/login', {
      method: 'POST',
      body: { passcode },
      skipAuthCallback: true,
    })
    if (res.token) {
      setAccessToken(res.token)
    } else {
      clearAccessToken()
    }
    return res
  },

  getNetworkInfo(signal?: AbortSignal): Promise<NetworkInfo> {
    return request<NetworkInfo>('/api/network-info', { signal })
  },

  getSettings(): Promise<AppSettings> {
    return request<AppSettings>('/api/settings')
  },

  updateSettings(payload: SettingsUpdatePayload): Promise<AppSettings> {
    return request<AppSettings>('/api/settings', {
      method: 'PUT',
      body: payload,
    })
  },

  testAiConnection(payload?: TestAIPayload): Promise<TestAIResponse> {
    return request<TestAIResponse>('/api/settings/test-ai', {
      method: 'POST',
      body: payload ?? {},
    })
  },

  // Presets & Studies
  getPresets(): Promise<PresetTemplate[]> {
    return request<PresetTemplate[]>('/api/templates/presets')
  },

  listStudies(): Promise<Study[]> {
    return request<Study[]>('/api/studies')
  },

  createStudy(payload: StudyCreatePayload): Promise<Study> {
    return request<Study>('/api/studies', {
      method: 'POST',
      body: payload,
    })
  },

  getStudy(studyId: number): Promise<StudyDetail> {
    return request<StudyDetail>(`/api/studies/${studyId}`)
  },

  updateStudy(studyId: number, payload: StudyUpdatePayload): Promise<Study> {
    return request<Study>(`/api/studies/${studyId}`, {
      method: 'PATCH',
      body: payload,
    })
  },

  deleteStudy(studyId: number): Promise<{ ok: boolean; deleted_study_id: number }> {
    return request<{ ok: boolean; deleted_study_id: number }>(
      `/api/studies/${studyId}`,
      { method: 'DELETE' },
    )
  },

  // CRF Fields
  listStudyFields(studyId: number, includeInactive = false): Promise<CrfField[]> {
    const query = includeInactive ? '?include_inactive=true' : ''
    return request<CrfField[]>(`/api/studies/${studyId}/fields${query}`)
  },

  createStudyField(studyId: number, payload: FieldCreatePayload): Promise<CrfField> {
    return request<CrfField>(`/api/studies/${studyId}/fields`, {
      method: 'POST',
      body: payload,
    })
  },

  updateField(fieldId: number, payload: FieldUpdatePayload): Promise<CrfField> {
    return request<CrfField>(`/api/fields/${fieldId}`, {
      method: 'PATCH',
      body: payload,
    })
  },

  reorderStudyFields(studyId: number, fieldIds: number[]): Promise<CrfField[]> {
    return request<CrfField[]>(`/api/studies/${studyId}/fields/reorder`, {
      method: 'PUT',
      body: { field_ids: fieldIds },
    })
  },

  // Patients & Visits
  listPatients(
    studyId: number,
    params?: { q?: string; status?: string },
  ): Promise<Patient[]> {
    const search = new URLSearchParams()
    if (params?.q?.trim()) {
      search.set('q', params.q.trim())
    }
    if (params?.status?.trim()) {
      search.set('status', params.status.trim())
    }
    const qs = search.toString()
    return request<Patient[]>(
      `/api/studies/${studyId}/patients${qs ? `?${qs}` : ''}`,
    )
  },

  createPatient(studyId: number, payload: PatientCreatePayload): Promise<Patient> {
    return request<Patient>(`/api/studies/${studyId}/patients`, {
      method: 'POST',
      body: payload,
    })
  },

  updatePatient(patientId: number, payload: PatientUpdatePayload): Promise<Patient> {
    return request<Patient>(`/api/patients/${patientId}`, {
      method: 'PATCH',
      body: payload,
    })
  },

  deletePatient(
    patientId: number,
  ): Promise<{ ok: boolean; deleted_patient_id: number }> {
    return request<{ ok: boolean; deleted_patient_id: number }>(
      `/api/patients/${patientId}`,
      { method: 'DELETE' },
    )
  },

  createVisit(patientId: number, payload: VisitCreatePayload): Promise<Visit> {
    return request<Visit>(`/api/patients/${patientId}/visits`, {
      method: 'POST',
      body: payload,
    })
  },

  getVisitDetail(visitId: number): Promise<VisitDetailResponse> {
    return request<VisitDetailResponse>(`/api/visits/${visitId}`)
  },

  updateVisit(visitId: number, payload: VisitUpdatePayload): Promise<Visit> {
    return request<Visit>(`/api/visits/${visitId}`, {
      method: 'PATCH',
      body: payload,
    })
  },

  deleteVisit(visitId: number): Promise<{ ok: boolean; deleted_visit_id: number }> {
    return request<{ ok: boolean; deleted_visit_id: number }>(
      `/api/visits/${visitId}`,
      { method: 'DELETE' },
    )
  },

  // Images
  uploadVisitImages(
    visitId: number,
    files: File[],
    isRedacted = true,
  ): Promise<VisitImage[]> {
    const formData = new FormData()
    for (const file of files) {
      formData.append('files', file)
    }
    formData.append('is_redacted', isRedacted ? 'true' : 'false')
    return request<VisitImage[]>(`/api/visits/${visitId}/images`, {
      method: 'POST',
      body: formData,
    })
  },

  deleteImage(imageId: number): Promise<{ ok: boolean; deleted_image_id: number }> {
    return request<{ ok: boolean; deleted_image_id: number }>(
      `/api/images/${imageId}`,
      { method: 'DELETE' },
    )
  },

  // Extraction & Values
  extractVisitImages(
    visitId: number,
    imageIds?: number[],
  ): Promise<ExtractResponse> {
    return request<ExtractResponse>(`/api/visits/${visitId}/extract`, {
      method: 'POST',
      body: imageIds !== undefined ? { image_ids: imageIds } : {},
    })
  },

  updateVisitValues(
    visitId: number,
    values: ValueUpdateItem[],
  ): Promise<{ ok: boolean; updated: number }> {
    return request<{ ok: boolean; updated: number }>(
      `/api/visits/${visitId}/values`,
      {
        method: 'PUT',
        body: { values },
      },
    )
  },

  resolveFieldConflict(
    visitId: number,
    fieldId: number,
    action: ConflictAction,
  ): Promise<{ ok: boolean; action: ConflictAction; field_id: number }> {
    return request<{ ok: boolean; action: ConflictAction; field_id: number }>(
      `/api/visits/${visitId}/values/${fieldId}/resolve`,
      {
        method: 'POST',
        body: { action },
      },
    )
  },

  // Export
  getExportUrl(
    studyId: number,
    params?: {
      format?: 'xlsx' | 'csv'
      layout?: 'wide' | 'long'
      status?: string
    },
  ): string {
    const search = new URLSearchParams()
    search.set('format', params?.format ?? 'xlsx')
    search.set('layout', params?.layout ?? 'wide')
    search.set('status', params?.status ?? 'all')
    return `/api/studies/${studyId}/export?${search.toString()}`
  },

  async downloadStudyExport(
    studyId: number,
    params?: {
      format?: 'xlsx' | 'csv'
      layout?: 'wide' | 'long'
      status?: string
    },
  ): Promise<void> {
    const url = this.getExportUrl(studyId, params)
    const res = await fetch(url, {
      credentials: 'include',
      headers: buildHeaders(undefined, false),
    })
    if (!res.ok) {
      const detail = await parseErrorDetail(res)
      if (res.status === 401) {
        clearAccessToken()
        unauthorizedHandler?.()
      }
      throw new ApiError(res.status, detail)
    }

    const disposition = res.headers.get('Content-Disposition') ?? ''
    const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i)
    const asciiMatch = disposition.match(/filename="([^"]+)"/i)
    const fallbackExt = params?.format ?? 'xlsx'
    const fallbackName = asciiMatch?.[1] ?? `study_${studyId}.${fallbackExt}`
    let filename = fallbackName
    if (utf8Match?.[1]) {
      try {
        filename = decodeURIComponent(utf8Match[1])
      } catch {
        filename = fallbackName
      }
    }

    const blob = await res.blob()
    const blobUrl = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = blobUrl
    anchor.download = filename
    document.body.appendChild(anchor)
    try {
      anchor.click()
    } finally {
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000)
    }
  },
}
