export type FieldType =
  | 'text'
  | 'number'
  | 'date'
  | 'select'
  | 'multiselect'
  | 'textarea'

export type VisitStatus = 'pending_extract' | 'pending_review' | 'verified'

export type OcrStatus = 'pending' | 'processing' | 'done' | 'failed'

export type ConflictAction = 'keep_current' | 'accept_conflict'

export interface PresetField {
  section: string
  field_key: string
  label: string
  field_type: FieldType
  unit: string
  options: string[]
  ai_hint: string
}

export interface PresetTemplate {
  id: string
  name: string
  description: string
  visit_template: string[]
  fields: PresetField[]
  field_count: number
}

export interface CrfField {
  id: number
  study_id: number
  section: string
  field_key: string
  label: string
  field_type: FieldType
  unit: string
  options: string[]
  ai_hint: string
  sort_order: number
  is_active: boolean
  created_at: string
}

export interface Study {
  id: number
  name: string
  description: string
  visit_template: string[]
  created_at: string
  updated_at: string
  field_count: number
  patient_count: number
  pending_visit_count: number
  fields?: CrfField[]
}

export interface StudyDetail extends Study {
  fields: CrfField[]
}

export interface Visit {
  id: number
  patient_id: number
  visit_name: string
  visit_date: string
  sort_order: number
  status: VisitStatus
  created_at: string
  updated_at: string
}

export interface Patient {
  id: number
  study_id: number
  case_code: string
  note: string
  enrolled_at: string
  created_at: string
  visits: Visit[]
  visit_count: number
  pending_count: number
}

export interface VisitImage {
  id: number
  visit_id: number
  url: string
  original_filename: string
  is_redacted: boolean
  ocr_status: OcrStatus
  ocr_error: string
  raw_ai_response: string
  created_at: string
}

export interface FieldValueRecord {
  field_id: number
  value: string
  source: string
  source_image_id: number | null
  confidence: string
  evidence: string
  conflict_value: string | null
  conflict_image_id: number | null
  conflict_confidence: string
  conflict_evidence: string
  updated_at: string
}

export interface VisitPatientContext {
  id: number
  study_id: number
  study_name: string
  case_code: string
  note: string
  enrolled_at: string
}

export interface VisitDetailResponse {
  visit: Visit
  patient: VisitPatientContext
  fields: CrfField[]
  images: VisitImage[]
  values: Record<string, FieldValueRecord>
}

export interface ExtractImageResult {
  image_id: number
  status: string
  filled?: number
  conflicts?: number
  skipped?: number
  error?: string
  reason?: string
}

export interface ExtractResponse {
  visit_id: number
  visit_status: VisitStatus
  processed: number
  succeeded: number
  failed: number
  filled: number
  conflicts: number
  skipped: number
  results: ExtractImageResult[]
}

export interface AppSettings {
  ai_base_url: string
  ai_api_key: string
  has_api_key: boolean
  ai_model_name: string
  max_image_edge: number
  save_redacted_only: boolean
  has_access_passcode: boolean
}

export interface NetworkInfo {
  port: number
  lan_ips: string[]
  urls: string[]
  local_url: string
}

export interface HealthResponse {
  status: string
  passcode_required: boolean
}

export interface LoginResponse {
  ok: boolean
  token: string
  passcode_required: boolean
}

export interface TestAIResponse {
  ok: boolean
  latency_ms: number
  message: string
}

export interface StudyCreatePayload {
  name: string
  description?: string
  visit_template?: string[]
  preset_id?: string | null
}

export interface StudyUpdatePayload {
  name?: string
  description?: string
  visit_template?: string[]
}

export interface FieldCreatePayload {
  section?: string
  field_key: string
  label: string
  field_type?: FieldType
  unit?: string
  options?: string[]
  ai_hint?: string
  sort_order?: number
}

export interface FieldUpdatePayload {
  section?: string
  field_key?: string
  label?: string
  field_type?: FieldType
  unit?: string
  options?: string[]
  ai_hint?: string
  sort_order?: number
  is_active?: boolean
}

export interface PatientCreatePayload {
  case_code: string
  note?: string
  enrolled_at?: string | null
}

export interface PatientUpdatePayload {
  case_code?: string
  note?: string
  enrolled_at?: string | null
}

export interface VisitCreatePayload {
  visit_name: string
  visit_date?: string | null
  sort_order?: number
}

export interface VisitUpdatePayload {
  visit_name?: string
  visit_date?: string | null
  sort_order?: number
  status?: VisitStatus
}

export interface SettingsUpdatePayload {
  ai_base_url?: string
  ai_api_key?: string
  ai_model_name?: string
  max_image_edge?: number
  save_redacted_only?: boolean
  access_passcode?: string
}

export interface TestAIPayload {
  ai_base_url?: string
  ai_api_key?: string
  ai_model_name?: string
}

export interface ValueUpdateItem {
  field_id?: number
  field_key?: string
  value: string | number | string[]
}
