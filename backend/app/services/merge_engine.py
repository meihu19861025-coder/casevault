from __future__ import annotations

from datetime import date
from decimal import Decimal, InvalidOperation
import json
import re
import sqlite3
from typing import Any

_NUMBER_RE = re.compile(r"([+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?)")
_DATE_RE = re.compile(
    r"(?<!\d)(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})(?!\d)\s*日?"
)
_COMPACT_DATE_RE = re.compile(r"^(\d{4})(\d{2})(\d{2})$")
_MULTI_SPLIT_RE = re.compile(r"[,，;；|/、\n]+")
_VALID_CONFIDENCE = {"high", "medium", "low"}
_MAX_SCI_EXP = 30


def _coerce_items(raw_value: Any) -> list[Any]:
    """Extract raw items from a Python collection, JSON array string, or delimited string."""
    if raw_value is None:
        return []
    if isinstance(raw_value, (list, tuple, set)):
        return list(raw_value)
    if isinstance(raw_value, str):
        text = raw_value.strip()
        if not text:
            return []
        if text.startswith("["):
            try:
                parsed = json.loads(text)
                if isinstance(parsed, list):
                    return parsed
            except json.JSONDecodeError:
                pass
        return _MULTI_SPLIT_RE.split(text)
    return [str(raw_value)]


def _parse_options(options: str | list[str] | None) -> list[str]:
    """Parse CRF field options from a JSON array string, delimited string, or list."""
    return [
        str(item).strip()
        for item in _coerce_items(options)
        if item is not None and str(item).strip()
    ]


def _match_option(value: str, option_list: list[str]) -> str:
    """Match a trimmed value against options (case-insensitively), else preserve trimmed text."""
    cleaned = value.strip()
    if cleaned in option_list:
        return cleaned
    lowered = cleaned.casefold()
    for opt in option_list:
        if opt.casefold() == lowered:
            return opt
    return cleaned


def _classify_decimal(text: str) -> tuple[str, Decimal | None]:
    """Classify a numeric string as ('finite', Decimal), ('nonfinite', None), or ('invalid', None)."""
    try:
        dec = Decimal(text)
    except (InvalidOperation, ValueError):
        return ("invalid", None)
    if not dec.is_finite():
        return ("nonfinite", None)
    return ("finite", dec)


def _format_decimal_plain(dec: Decimal) -> str:
    """Format a finite Decimal without scientific notation while preserving zero cleanly."""
    if dec == 0:
        return "0"
    if abs(dec.adjusted()) > _MAX_SCI_EXP:
        return str(dec)
    return format(dec.normalize(), "f")


def _normalize_number(raw_value: Any) -> str | None:
    """Extract and normalize a finite numeric token, expanding scientific notation."""
    if isinstance(raw_value, bool):
        return None
    text = str(raw_value).strip()
    if not text:
        return None
    kind, dec = _classify_decimal(text)
    if kind == "nonfinite":
        return None
    if kind == "finite" and dec is not None:
        return _format_decimal_plain(dec) if ("e" in text or "E" in text) else text
    cleaned = text.replace(",", "")
    match = _NUMBER_RE.search(cleaned)
    if not match:
        return None
    token = match.group(1)
    token_kind, token_dec = _classify_decimal(token)
    if token_kind != "finite" or token_dec is None:
        return None
    if "e" in token or "E" in token:
        return _format_decimal_plain(token_dec)
    return token


def _normalize_date(raw_value: Any) -> str | None:
    """Parse common date formats into ISO YYYY-MM-DD if valid on the calendar."""
    text = str(raw_value).strip()
    if not text:
        return None
    match = _DATE_RE.search(text) or _COMPACT_DATE_RE.fullmatch(text)
    if not match:
        return None
    year, month, day = int(match.group(1)), int(match.group(2)), int(match.group(3))
    try:
        parsed = date(year, month, day)
    except ValueError:
        return None
    return parsed.isoformat()


def _normalize_multiselect(raw_value: Any, option_list: list[str]) -> str | None:
    """Normalize multiselect items into a deduplicated JSON array string."""
    raw_items = _coerce_items(raw_value)
    seen: set[str] = set()
    normalized: list[str] = []
    for item in raw_items:
        if item is None:
            continue
        text = str(item).strip()
        if not text:
            continue
        canonical = _match_option(text, option_list)
        key = canonical.casefold()
        if key not in seen:
            seen.add(key)
            normalized.append(canonical)
    if not normalized:
        return None
    return json.dumps(normalized, ensure_ascii=False)


def normalize_value(
    field_type: str,
    raw_value: Any,
    options: str | list[str] | None = None,
) -> str | None:
    """Normalize a raw extracted or manual field value according to its CRF field type."""
    if raw_value is None:
        return None

    if field_type == "number":
        return _normalize_number(raw_value)
    if field_type == "date":
        return _normalize_date(raw_value)

    option_list = _parse_options(options)
    if field_type == "select":
        text = str(raw_value).strip()
        if not text:
            return None
        return _match_option(text, option_list)
    if field_type == "multiselect":
        return _normalize_multiselect(raw_value, option_list)

    if isinstance(raw_value, (list, tuple)):
        joined = ", ".join(str(x).strip() for x in raw_value if str(x).strip())
        return joined or None
    text = str(raw_value).strip()
    return text or None


def values_equivalent(field_type: str, left: str, right: str) -> bool:
    """Determine whether two stored string values represent the same clinical value."""
    left_s = (left or "").strip()
    right_s = (right or "").strip()

    if field_type == "number":
        left_kind, left_dec = _classify_decimal(left_s)
        right_kind, right_dec = _classify_decimal(right_s)
        if left_kind == "nonfinite" or right_kind == "nonfinite":
            return False
        if left_kind == "finite" and right_kind == "finite":
            return left_dec == right_dec
        return left_s == right_s

    if field_type == "date":
        norm_left = _normalize_date(left_s)
        norm_right = _normalize_date(right_s)
        if norm_left is not None and norm_right is not None:
            return norm_left == norm_right
        return left_s == right_s

    if field_type == "multiselect":
        left_items = {str(x).strip().casefold() for x in _coerce_items(left_s) if str(x).strip()}
        right_items = {str(x).strip().casefold() for x in _coerce_items(right_s) if str(x).strip()}
        return left_items == right_items

    return left_s.casefold() == right_s.casefold()


def _get_visit_and_fields(
    conn: sqlite3.Connection,
    visit_id: int,
    *,
    active_only: bool = True,
) -> tuple[sqlite3.Row, dict[str, sqlite3.Row], dict[int, sqlite3.Row]]:
    """Fetch the visit record (with study_id) and lookup maps of CRF fields."""
    visit = conn.execute(
        """
        SELECT v.id, v.status, p.study_id
        FROM visits v
        JOIN patients p ON p.id = v.patient_id
        WHERE v.id = ?
        """,
        (visit_id,),
    ).fetchone()
    if visit is None:
        raise ValueError(f"Visit {visit_id} not found")

    query = "SELECT id, field_key, field_type, options FROM crf_fields WHERE study_id = ?"
    if active_only:
        query += " AND is_active = 1"
    rows = conn.execute(query, (visit["study_id"],)).fetchall()
    by_key = {row["field_key"]: row for row in rows}
    by_id = {row["id"]: row for row in rows}
    return visit, by_key, by_id


def _resolve_field(
    item: dict[str, Any],
    by_key: dict[str, sqlite3.Row],
    by_id: dict[int, sqlite3.Row],
) -> sqlite3.Row | None:
    """Resolve a CRF field row by field_id (rejecting bool/non-int) or fallback field_key."""
    raw_id = item.get("field_id")
    if raw_id is not None and not isinstance(raw_id, bool):
        try:
            parsed_id = int(raw_id)
        except (TypeError, ValueError):
            parsed_id = None
        if parsed_id is not None:
            return by_id.get(parsed_id)
    field_key = item.get("field_key")
    if field_key is not None:
        return by_key.get(str(field_key))
    return None


def merge_extracted_into_db(
    conn: sqlite3.Connection,
    *,
    visit_id: int,
    image_id: int,
    extracted: list[dict[str, Any]],
) -> dict[str, int]:
    """Merge AI-extracted field items from a visit image into field_values, recording conflicts."""
    visit, by_key, by_id = _get_visit_and_fields(conn, visit_id, active_only=True)
    image_exists = conn.execute(
        "SELECT 1 FROM visit_images WHERE id = ? AND visit_id = ?",
        (image_id, visit_id),
    ).fetchone()
    if image_exists is None:
        raise ValueError(f"Image {image_id} not found for visit {visit_id}")

    counts = {"filled": 0, "conflicts": 0, "skipped": 0}

    for item in extracted:
        field = _resolve_field(item, by_key, by_id)
        if field is None:
            counts["skipped"] += 1
            continue

        norm_val = normalize_value(field["field_type"], item.get("value"), field["options"])
        if norm_val is None:
            counts["skipped"] += 1
            continue

        conf_raw = str(item.get("confidence") or "").strip().lower()
        confidence = conf_raw if conf_raw in _VALID_CONFIDENCE else ""
        evidence = str(item.get("evidence") or "").strip()

        existing = conn.execute(
            "SELECT id, value FROM field_values WHERE visit_id = ? AND field_id = ?",
            (visit_id, field["id"]),
        ).fetchone()

        if existing is None or existing["value"] == "":
            conn.execute(
                """
                INSERT INTO field_values (
                    visit_id, field_id, value, source, source_image_id,
                    confidence, evidence,
                    conflict_value, conflict_image_id, conflict_confidence, conflict_evidence,
                    updated_at
                ) VALUES (?, ?, ?, 'ai', ?, ?, ?, NULL, NULL, '', '', datetime('now', 'localtime'))
                ON CONFLICT(visit_id, field_id) DO UPDATE SET
                    value = excluded.value,
                    source = 'ai',
                    source_image_id = excluded.source_image_id,
                    confidence = excluded.confidence,
                    evidence = excluded.evidence,
                    conflict_value = NULL,
                    conflict_image_id = NULL,
                    conflict_confidence = '',
                    conflict_evidence = '',
                    updated_at = datetime('now', 'localtime')
                """,
                (visit_id, field["id"], norm_val, image_id, confidence, evidence),
            )
            counts["filled"] += 1
        elif values_equivalent(field["field_type"], existing["value"], norm_val):
            counts["skipped"] += 1
        else:
            conn.execute(
                """
                UPDATE field_values
                SET conflict_value = ?,
                    conflict_image_id = ?,
                    conflict_confidence = ?,
                    conflict_evidence = ?,
                    updated_at = datetime('now', 'localtime')
                WHERE visit_id = ? AND field_id = ?
                """,
                (norm_val, image_id, confidence, evidence, visit_id, field["id"]),
            )
            counts["conflicts"] += 1

    if (counts["filled"] > 0 or counts["conflicts"] > 0) and visit["status"] in (
        "pending_extract",
        "verified",
    ):
        conn.execute(
            """
            UPDATE visits
            SET status = 'pending_review',
                updated_at = datetime('now', 'localtime')
            WHERE id = ?
            """,
            (visit_id,),
        )

    conn.commit()
    return counts


def save_manual_values(
    conn: sqlite3.Connection,
    *,
    visit_id: int,
    updates: list[dict[str, Any]],
) -> int:
    """Save manual field edits, overriding AI provenance and clearing any pending conflicts."""
    _, by_key, by_id = _get_visit_and_fields(conn, visit_id, active_only=False)

    prepared: list[tuple[int, str]] = []
    for item in updates:
        field = _resolve_field(item, by_key, by_id)
        if field is None:
            raise ValueError(f"CRF field not found for update: {item}")

        norm_val = normalize_value(field["field_type"], item.get("value"), field["options"])
        value_to_save = "" if norm_val is None else norm_val
        prepared.append((field["id"], value_to_save))

    for field_id, value_to_save in prepared:
        conn.execute(
            """
            INSERT INTO field_values (
                visit_id, field_id, value, source, source_image_id,
                confidence, evidence,
                conflict_value, conflict_image_id, conflict_confidence, conflict_evidence,
                updated_at
            ) VALUES (?, ?, ?, 'manual', NULL, '', '', NULL, NULL, '', '', datetime('now', 'localtime'))
            ON CONFLICT(visit_id, field_id) DO UPDATE SET
                value = excluded.value,
                source = 'manual',
                source_image_id = NULL,
                confidence = '',
                evidence = '',
                conflict_value = NULL,
                conflict_image_id = NULL,
                conflict_confidence = '',
                conflict_evidence = '',
                updated_at = datetime('now', 'localtime')
            """,
            (visit_id, field_id, value_to_save),
        )

    if prepared:
        conn.execute(
            "UPDATE visits SET updated_at = datetime('now', 'localtime') WHERE id = ?",
            (visit_id,),
        )

    conn.commit()
    return len(prepared)


def resolve_field_conflict(
    conn: sqlite3.Connection,
    *,
    visit_id: int,
    field_id: int,
    action: str,
) -> None:
    """Resolve a pending field conflict by accepting the conflict value or keeping current."""
    if action not in ("accept_conflict", "keep_current"):
        raise ValueError(f"Unsupported conflict resolution action: {action}")

    row = conn.execute(
        """
        SELECT conflict_value, conflict_image_id, conflict_confidence, conflict_evidence
        FROM field_values
        WHERE visit_id = ? AND field_id = ?
        """,
        (visit_id, field_id),
    ).fetchone()
    if row is None:
        raise ValueError(f"Field value not found for visit_id={visit_id}, field_id={field_id}")

    if action == "accept_conflict":
        if row["conflict_value"] is None:
            raise ValueError(
                f"No pending conflict to accept for visit_id={visit_id}, field_id={field_id}"
            )
        conn.execute(
            """
            UPDATE field_values
            SET value = conflict_value,
                source = 'ai',
                source_image_id = conflict_image_id,
                confidence = conflict_confidence,
                evidence = conflict_evidence,
                conflict_value = NULL,
                conflict_image_id = NULL,
                conflict_confidence = '',
                conflict_evidence = '',
                updated_at = datetime('now', 'localtime')
            WHERE visit_id = ? AND field_id = ?
            """,
            (visit_id, field_id),
        )
    else:
        conn.execute(
            """
            UPDATE field_values
            SET conflict_value = NULL,
                conflict_image_id = NULL,
                conflict_confidence = '',
                conflict_evidence = '',
                updated_at = datetime('now', 'localtime')
            WHERE visit_id = ? AND field_id = ?
            """,
            (visit_id, field_id),
        )

    conn.commit()
