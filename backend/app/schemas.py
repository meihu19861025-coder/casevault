from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

FieldTypeLiteral = Literal["text", "number", "date", "select", "multiselect", "textarea"]
VisitStatusLiteral = Literal["pending_extract", "pending_review", "verified"]
ConflictActionLiteral = Literal["keep_current", "accept_conflict"]


class LoginRequest(BaseModel):
    passcode: str = ""


class SettingsUpdate(BaseModel):
    ai_base_url: str | None = None
    ai_api_key: str | None = None
    ai_model_name: str | None = None
    max_image_edge: int | None = Field(default=None, ge=256, le=4096)
    save_redacted_only: bool | None = None
    access_passcode: str | None = None


class TestAIRequest(BaseModel):
    ai_base_url: str | None = None
    ai_api_key: str | None = None
    ai_model_name: str | None = None


class StudyCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    description: str = ""
    visit_template: list[str] | None = None
    preset_id: str | None = None


class StudyUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=200)
    description: str | None = None
    visit_template: list[str] | None = None


class FieldCreate(BaseModel):
    section: str = "基本信息"
    field_key: str = Field(..., min_length=1, max_length=100)
    label: str = Field(..., min_length=1, max_length=200)
    field_type: FieldTypeLiteral = "text"
    unit: str = ""
    options: list[str] = Field(default_factory=list)
    ai_hint: str = ""
    sort_order: int | None = None


class FieldUpdate(BaseModel):
    section: str | None = None
    field_key: str | None = Field(default=None, min_length=1, max_length=100)
    label: str | None = Field(default=None, min_length=1, max_length=200)
    field_type: FieldTypeLiteral | None = None
    unit: str | None = None
    options: list[str] | None = None
    ai_hint: str | None = None
    sort_order: int | None = None
    is_active: bool | int | None = None


class FieldReorderRequest(BaseModel):
    field_ids: list[int]


class PatientCreate(BaseModel):
    case_code: str = Field(..., min_length=1, max_length=100)
    note: str = ""
    enrolled_at: str | None = None


class PatientUpdate(BaseModel):
    case_code: str | None = Field(default=None, min_length=1, max_length=100)
    note: str | None = None
    enrolled_at: str | None = None


class VisitCreate(BaseModel):
    visit_name: str = Field(..., min_length=1, max_length=100)
    visit_date: str | None = None
    sort_order: int | None = None


class VisitUpdate(BaseModel):
    visit_name: str | None = Field(default=None, min_length=1, max_length=100)
    visit_date: str | None = None
    sort_order: int | None = None
    status: VisitStatusLiteral | None = None


class ExtractRequest(BaseModel):
    image_ids: list[int] | None = None


class ValueUpdateItem(BaseModel):
    field_id: int | None = None
    field_key: str | None = None
    value: Any = ""


class ValuesUpdateRequest(BaseModel):
    values: list[ValueUpdateItem]


class ConflictResolveRequest(BaseModel):
    action: ConflictActionLiteral
