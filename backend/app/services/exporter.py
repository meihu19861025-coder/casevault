from __future__ import annotations

import csv
from io import BytesIO, StringIO
import json
import re
import sqlite3
from typing import Any, Sequence

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.worksheet import Worksheet

_VALID_FMTS = {"xlsx", "csv"}
_VALID_LAYOUTS = {"wide", "long"}
_VALID_STATUSES = {"all", "pending_extract", "pending_review", "verified"}

_STATUS_LABELS = {
    "pending_extract": "待提取",
    "pending_review": "待核对",
    "verified": "已核对",
}

_NEGATIVE_NUMBER_RE = re.compile(r"-\d+(?:\.\d+)?")
_FORMULA_PREFIX_CHARS = ("=", "+", "-", "@", "\t", "\r")
_XML_ILLEGAL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f]")
_UNSAFE_FILENAME_RE = re.compile(r'[\\/:*?"<>|\x00-\x1f]+')

_XLSX_MEDIA_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
_CSV_MEDIA_TYPE = "text/csv; charset=utf-8"

_HEADER_FONT = Font(bold=True, color="FFFFFF")
_HEADER_FILL = PatternFill(fill_type="solid", start_color="1E3A5F", end_color="1E3A5F")
_HEADER_ALIGNMENT = Alignment(horizontal="center", vertical="center")
_DICT_HEADERS = ["分区", "字段键名", "显示名称", "类型", "单位", "可选项", "AI提取说明"]


def _sanitize_cell(value: Any) -> str:
    """Strip XML-illegal control chars and neutralize formula injection while keeping negative numbers."""
    if value is None:
        return ""
    text = _XML_ILLEGAL_RE.sub("", str(value))
    if not text:
        return ""
    if _NEGATIVE_NUMBER_RE.fullmatch(text):
        return text
    if text[0] in _FORMULA_PREFIX_CHARS:
        return f"'{text}"
    return text


def _sanitize_filename(study_name: str, study_id: int, layout: str, fmt: str) -> str:
    """Build a safe download filename from the study name, layout, and format."""
    cleaned = _UNSAFE_FILENAME_RE.sub("_", study_name.strip()).strip(" _.")
    base = cleaned or f"study_{study_id}"
    return f"{base}_{layout}.{fmt}"


def _parse_json_list(raw: str | None) -> list[str]:
    """Parse a JSON array string into a list of non-empty trimmed strings."""
    if not raw:
        return []
    text = str(raw).strip()
    if not text:
        return []
    try:
        parsed = json.loads(text)
    except json.JSONDecodeError:
        return [text]
    if parsed is None:
        return []
    if not isinstance(parsed, list):
        return [str(parsed).strip()] if str(parsed).strip() else []
    return [str(item).strip() for item in parsed if item is not None and str(item).strip()]


def _parse_visit_template(raw: str | None) -> list[str]:
    """Parse study visit_template JSON into an ordered, deduplicated list of visit names."""
    if not raw:
        return ["基线"]
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return ["基线"]
    if not isinstance(parsed, list):
        return ["基线"]

    seen: set[str] = set()
    names: list[str] = []
    for item in parsed:
        name = str(item).strip() if item is not None else ""
        if name and name not in seen:
            seen.add(name)
            names.append(name)
    return names


def _format_field_header(field: sqlite3.Row) -> str:
    """Format a CRF field display header with optional unit suffix."""
    label = str(field["label"])
    unit = str(field["unit"] or "").strip()
    return f"{label}({unit})" if unit else label


def _format_field_value(field_type: str, raw_value: str | None) -> str:
    """Format a stored field value for tabular export and sanitize it."""
    if raw_value is None or raw_value == "":
        return ""
    if field_type == "multiselect":
        items = _parse_json_list(raw_value)
        return _sanitize_cell("; ".join(items))
    return _sanitize_cell(raw_value)


def _display_width(text: str) -> int:
    """Estimate terminal/Excel column display width treating non-ASCII chars as width 2."""
    return sum(2 if ord(ch) > 127 else 1 for ch in text)


def _populate_sheet(
    ws: Worksheet,
    headers: Sequence[str],
    rows: Sequence[Sequence[str]],
) -> None:
    """Write headers and rows to an openpyxl worksheet with frozen styled headers."""
    ws.append(list(headers))
    for col_idx in range(1, len(headers) + 1):
        cell = ws.cell(row=1, column=col_idx)
        cell.font = _HEADER_FONT
        cell.fill = _HEADER_FILL
        cell.alignment = _HEADER_ALIGNMENT

    for row in rows:
        ws.append(list(row))

    ws.freeze_panes = "A2"

    for col_idx, header in enumerate(headers, start=1):
        max_len = _display_width(str(header))
        for row in rows:
            cell_val = str(row[col_idx - 1]) if col_idx - 1 < len(row) else ""
            max_len = max(max_len, _display_width(cell_val))
        ws.column_dimensions[get_column_letter(col_idx)].width = min(max(max_len + 4, 12), 45)


def _build_wide_table(
    visit_template: list[str],
    active_fields: list[sqlite3.Row],
    patients: list[sqlite3.Row],
    visits: list[sqlite3.Row],
    values_by_visit: dict[int, dict[int, str]],
    *,
    status: str,
) -> tuple[list[str], list[list[str]]]:
    """Build wide-layout headers and rows (one patient per row, visits expanded horizontally)."""
    visit_names = list(visit_template)
    seen_names = set(visit_names)
    for visit in visits:
        vname = str(visit["visit_name"])
        if vname not in seen_names:
            seen_names.add(vname)
            visit_names.append(vname)

    field_headers = [_format_field_header(f) for f in active_fields]
    headers = [_sanitize_cell(h) for h in ("研究编号", "备注", "入组日期")]
    for vname in visit_names:
        headers.append(_sanitize_cell(f"{vname}_访视日期"))
        for fheader in field_headers:
            headers.append(_sanitize_cell(f"{vname}_{fheader}"))

    # Visits arrive sorted by (sort_order, visit_date, id); keep the earliest per visit_name.
    visits_by_patient: dict[int, dict[str, sqlite3.Row]] = {}
    for visit in visits:
        pid = int(visit["patient_id"])
        by_name = visits_by_patient.setdefault(pid, {})
        vname = str(visit["visit_name"])
        if vname not in by_name:
            by_name[vname] = visit

    rows: list[list[str]] = []
    for patient in patients:
        pid = int(patient["id"])
        patient_visits = visits_by_patient.get(pid, {})
        if status != "all" and not patient_visits:
            continue

        row = [
            _sanitize_cell(patient["case_code"]),
            _sanitize_cell(patient["note"]),
            _sanitize_cell(patient["enrolled_at"]),
        ]
        for vname in visit_names:
            visit = patient_visits.get(vname)
            if visit is None:
                row.extend([""] * (1 + len(active_fields)))
                continue

            visit_vals = values_by_visit.get(int(visit["id"]), {})
            row.append(_sanitize_cell(visit["visit_date"]))
            for field in active_fields:
                raw_val = visit_vals.get(int(field["id"]), "")
                row.append(_format_field_value(str(field["field_type"]), raw_val))
        rows.append(row)

    return headers, rows


def _build_long_table(
    active_fields: list[sqlite3.Row],
    patients: list[sqlite3.Row],
    visits: list[sqlite3.Row],
    values_by_visit: dict[int, dict[int, str]],
) -> tuple[list[str], list[list[str]]]:
    """Build long-layout headers and rows (one visit per row)."""
    headers = [
        _sanitize_cell(h)
        for h in (
            "研究编号",
            "备注",
            "入组日期",
            "访视节点",
            "访视日期",
            "核对状态",
            *(_format_field_header(f) for f in active_fields),
        )
    ]

    visits_by_patient: dict[int, list[sqlite3.Row]] = {}
    for visit in visits:
        visits_by_patient.setdefault(int(visit["patient_id"]), []).append(visit)

    rows: list[list[str]] = []
    for patient in patients:
        pid = int(patient["id"])
        for visit in visits_by_patient.get(pid, []):
            visit_vals = values_by_visit.get(int(visit["id"]), {})
            status_label = _STATUS_LABELS.get(str(visit["status"]), str(visit["status"]))
            row = [
                _sanitize_cell(patient["case_code"]),
                _sanitize_cell(patient["note"]),
                _sanitize_cell(patient["enrolled_at"]),
                _sanitize_cell(visit["visit_name"]),
                _sanitize_cell(visit["visit_date"]),
                _sanitize_cell(status_label),
            ]
            for field in active_fields:
                raw_val = visit_vals.get(int(field["id"]), "")
                row.append(_format_field_value(str(field["field_type"]), raw_val))
            rows.append(row)

    return headers, rows


def _build_dictionary_rows(active_fields: list[sqlite3.Row]) -> list[list[str]]:
    """Build Data Dictionary rows for all active CRF fields."""
    rows: list[list[str]] = []
    for field in active_fields:
        options_joined = "; ".join(_parse_json_list(field["options"]))
        rows.append(
            [
                _sanitize_cell(field["section"]),
                _sanitize_cell(field["field_key"]),
                _sanitize_cell(field["label"]),
                _sanitize_cell(field["field_type"]),
                _sanitize_cell(field["unit"]),
                _sanitize_cell(options_joined),
                _sanitize_cell(field["ai_hint"]),
            ]
        )
    return rows


def _render_xlsx(
    data_headers: Sequence[str],
    data_rows: Sequence[Sequence[str]],
    dict_rows: Sequence[Sequence[str]],
) -> bytes:
    """Render case data and data dictionary sheets into an in-memory .xlsx workbook."""
    wb = Workbook()
    data_ws = wb.active
    data_ws.title = "病例数据"
    _populate_sheet(data_ws, data_headers, data_rows)

    dict_ws = wb.create_sheet("数据字典")
    _populate_sheet(dict_ws, _DICT_HEADERS, dict_rows)

    buffer = BytesIO()
    wb.save(buffer)
    return buffer.getvalue()


def _render_csv(headers: Sequence[str], rows: Sequence[Sequence[str]]) -> bytes:
    """Render headers and rows as UTF-8 BOM CSV bytes for clean Windows Excel opening."""
    buffer = StringIO(newline="")
    writer = csv.writer(buffer)
    writer.writerow(headers)
    writer.writerows(rows)
    return buffer.getvalue().encode("utf-8-sig")


def export_study_data(
    conn: sqlite3.Connection,
    *,
    study_id: int,
    fmt: str = "xlsx",
    layout: str = "wide",
    status: str = "all",
) -> tuple[bytes, str, str]:
    """Export study patient/visit CRF data as wide or long .xlsx (with dictionary) or .csv."""
    if fmt not in _VALID_FMTS:
        raise ValueError(f"Unsupported export fmt: {fmt!r}. Expected one of {sorted(_VALID_FMTS)}")
    if layout not in _VALID_LAYOUTS:
        raise ValueError(
            f"Unsupported export layout: {layout!r}. Expected one of {sorted(_VALID_LAYOUTS)}"
        )
    if status not in _VALID_STATUSES:
        raise ValueError(
            f"Unsupported export status: {status!r}. Expected one of {sorted(_VALID_STATUSES)}"
        )
    if isinstance(study_id, bool) or not isinstance(study_id, int):
        raise ValueError(f"Study {study_id!r} not found")

    study = conn.execute(
        "SELECT id, name, visit_template FROM studies WHERE id = ?",
        (study_id,),
    ).fetchone()
    if study is None:
        raise ValueError(f"Study {study_id} not found")

    active_fields = conn.execute(
        """
        SELECT id, section, field_key, label, field_type, unit, options, ai_hint
        FROM crf_fields
        WHERE study_id = ? AND is_active = 1
        ORDER BY sort_order ASC, id ASC
        """,
        (study_id,),
    ).fetchall()

    patients = conn.execute(
        """
        SELECT id, case_code, note, enrolled_at
        FROM patients
        WHERE study_id = ?
        ORDER BY case_code ASC, id ASC
        """,
        (study_id,),
    ).fetchall()

    visits = conn.execute(
        """
        SELECT v.id, v.patient_id, v.visit_name, v.visit_date, v.sort_order, v.status
        FROM visits v
        JOIN patients p ON p.id = v.patient_id
        WHERE p.study_id = ?
          AND (? = 'all' OR v.status = ?)
        ORDER BY v.sort_order ASC, v.visit_date ASC, v.id ASC
        """,
        (study_id, status, status),
    ).fetchall()

    value_rows = conn.execute(
        """
        SELECT fv.visit_id, fv.field_id, fv.value
        FROM field_values fv
        JOIN visits v ON v.id = fv.visit_id
        JOIN patients p ON p.id = v.patient_id
        JOIN crf_fields cf ON cf.id = fv.field_id
        WHERE p.study_id = ?
          AND cf.is_active = 1
          AND (? = 'all' OR v.status = ?)
        """,
        (study_id, status, status),
    ).fetchall()

    values_by_visit: dict[int, dict[int, str]] = {}
    for row in value_rows:
        values_by_visit.setdefault(int(row["visit_id"]), {})[int(row["field_id"])] = str(
            row["value"]
        )

    if layout == "wide":
        visit_template = _parse_visit_template(study["visit_template"])
        headers, rows = _build_wide_table(
            visit_template,
            active_fields,
            patients,
            visits,
            values_by_visit,
            status=status,
        )
    else:
        headers, rows = _build_long_table(
            active_fields,
            patients,
            visits,
            values_by_visit,
        )

    filename = _sanitize_filename(str(study["name"]), study_id, layout, fmt)
    if fmt == "csv":
        return _render_csv(headers, rows), _CSV_MEDIA_TYPE, filename

    dict_rows = _build_dictionary_rows(active_fields)
    return _render_xlsx(headers, rows, dict_rows), _XLSX_MEDIA_TYPE, filename
