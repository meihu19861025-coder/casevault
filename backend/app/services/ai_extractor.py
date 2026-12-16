from __future__ import annotations

import json
import re
import time
from typing import Any, Iterable
from urllib.parse import urlparse

import httpx

from app.config import DEFAULT_AI_TIMEOUT_SECONDS

SYSTEM_PROMPT = (
    "你是一名严谨的临床研究病例采集助手，负责从医疗检验报告、病历或检查单图片中提取结构化字段。\n"
    "必须严格遵守以下规则：\n"
    "1. 仅提取图片中清晰可见、明确记载的信息。\n"
    "2. 若某个字段在图片中未出现、被遮挡/打码、或模糊无法辨认，请省略该字段或将其 value 设为 null。\n"
    "3. 严禁推测、补充、脑补或编造任何数值、参考范围或临床结论。\n"
    "4. 仅输出合法 JSON，不要输出多余解释文字；格式为：\n"
    '{"fields": [{"field_key": "字段键", "value": "提取值或null", '
    '"confidence": "high|medium|low", "evidence": "图片中的原始文本依据"}]}'
)

_CODE_FENCE_RE = re.compile(r"```(?:json)?\s*([\s\S]*?)```", re.IGNORECASE)
_VISION_ERROR_KEYWORDS = ("image", "vision", "multimodal", "image_url")


class AIExtractionError(Exception):
    """Structured error raised when AI extraction or connectivity check fails."""

    def __init__(
        self,
        user_message: str,
        http_status: int = 502,
        raw_response: str = "",
    ) -> None:
        super().__init__(user_message)
        self.user_message = user_message
        self.http_status = http_status
        self.raw_response = raw_response


def _field_attr(field: Any, *keys: str) -> Any:
    """Read the first matching attribute or mapping key from a field definition."""
    if isinstance(field, dict):
        for key in keys:
            if key in field and field[key] is not None:
                return field[key]
        return None
    if hasattr(field, "keys"):
        available = set(field.keys())
        for key in keys:
            if key in available and field[key] is not None:
                return field[key]
        return None
    for key in keys:
        val = getattr(field, key, None)
        if val is not None:
            return val
    return None


def _format_options(options: Any) -> str:
    """Render field options cleanly for prompt instructions."""
    if options is None:
        return ""
    if isinstance(options, (list, tuple)):
        parts = [str(item).strip() for item in options if str(item).strip()]
        return " / ".join(parts)
    text = str(options).strip()
    if not text:
        return ""
    if text.startswith("["):
        try:
            parsed = json.loads(text)
            if isinstance(parsed, list):
                parts = [str(item).strip() for item in parsed if str(item).strip()]
                return " / ".join(parts)
        except json.JSONDecodeError:
            pass
    return text


def build_user_prompt(fields: Iterable[Any]) -> str:
    """Build the user prompt listing target CRF fields and metadata."""
    lines = ["请从以下图片中提取下列 CRF 字段（仅提取清晰可见的信息，未见到则省略或填 null）："]
    field_lines: list[str] = []

    for field in fields:
        field_key = str(_field_attr(field, "field_key") or "").strip()
        if not field_key:
            continue
        label = str(_field_attr(field, "label") or field_key).strip()
        field_type = str(_field_attr(field, "type", "field_type") or "text").strip()
        unit = str(_field_attr(field, "unit") or "").strip()
        options_text = _format_options(_field_attr(field, "options"))
        hint = str(_field_attr(field, "ai_hint", "hint") or "").strip()

        parts = [f"- field_key: {field_key}", f"名称: {label}", f"类型: {field_type}"]
        if unit:
            parts.append(f"单位: {unit}")
        if options_text:
            parts.append(f"可选项: [{options_text}]")
        if hint:
            parts.append(f"采集提示: {hint}")
        field_lines.append(" | ".join(parts))

    if not field_lines:
        lines.append("- （暂无预设字段，请仅返回 {\"fields\": []}）")
    else:
        lines.extend(field_lines)

    lines.append("请严格返回 JSON 对象。")
    return "\n".join(lines)


def _strip_json_fences(text: str) -> str:
    """Strip outer Markdown code fences if present."""
    stripped = (text or "").strip()
    match = _CODE_FENCE_RE.search(stripped)
    if match:
        return match.group(1).strip()
    return stripped


def _decode_json_payload(cleaned: str, raw_text: str) -> dict[str, Any] | list[Any]:
    """Decode a JSON object or array, scanning candidate '{'/'[' offsets if prose surrounds it."""
    try:
        parsed = json.loads(cleaned)
    except json.JSONDecodeError as exc:
        decoder = json.JSONDecoder()
        for idx, ch in enumerate(cleaned):
            if ch not in "{[":
                continue
            try:
                obj, _ = decoder.raw_decode(cleaned, idx)
            except json.JSONDecodeError:
                continue
            if isinstance(obj, (dict, list)):
                return obj
        raise AIExtractionError(
            f"模型返回内容不是合法的 JSON：{exc.msg}",
            http_status=502,
            raw_response=raw_text,
        ) from exc

    if not isinstance(parsed, (dict, list)):
        raise AIExtractionError(
            "模型返回的 JSON 结构不受支持，应包含 fields 数组",
            http_status=502,
            raw_response=raw_text,
        )
    return parsed


def _normalize_parsed_items(items: list[Any]) -> list[dict[str, Any]]:
    """Normalize a list of field objects, skipping entries with empty field_key."""
    normalized: list[dict[str, Any]] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        raw_key = item.get("field_key")
        if raw_key is None:
            continue
        field_key = str(raw_key).strip()
        if not field_key:
            continue
        entry: dict[str, Any] = {
            "field_key": field_key,
            "value": item.get("value"),
            "confidence": str(item.get("confidence") or "").strip(),
            "evidence": str(item.get("evidence") or "").strip(),
        }
        if "field_id" in item and item["field_id"] is not None:
            entry["field_id"] = item["field_id"]
        normalized.append(entry)
    return normalized


def parse_ai_json_response(raw_text: str) -> list[dict[str, Any]]:
    """Parse AI response text into a normalized list of extracted field dicts."""
    cleaned = _strip_json_fences(raw_text or "")
    if not cleaned:
        raise AIExtractionError(
            "模型返回了空内容，无法解析 JSON",
            http_status=502,
            raw_response=raw_text or "",
        )
    parsed = _decode_json_payload(cleaned, raw_text)

    if isinstance(parsed, dict):
        if "fields" in parsed:
            fields_val = parsed["fields"]
            if not isinstance(fields_val, list):
                raise AIExtractionError(
                    "模型返回的 JSON 中 fields 不是数组",
                    http_status=502,
                    raw_response=raw_text,
                )
            return _normalize_parsed_items(fields_val)

        # Flat {field_key: value} fallback
        fallback_items: list[dict[str, Any]] = []
        for raw_key, value in parsed.items():
            field_key = str(raw_key).strip()
            if not field_key:
                continue
            fallback_items.append(
                {
                    "field_key": field_key,
                    "value": value,
                    "confidence": "",
                    "evidence": "",
                }
            )
        return fallback_items

    if isinstance(parsed, list):
        return _normalize_parsed_items(parsed)

    raise AIExtractionError(
        "模型返回的 JSON 结构不受支持，应包含 fields 数组",
        http_status=502,
        raw_response=raw_text,
    )


def _chat_completions_url(base_url: str) -> str:
    """Validate base_url and return the full /chat/completions endpoint URL."""
    cleaned = (base_url or "").strip().rstrip("/")
    if not cleaned:
        raise AIExtractionError("请先配置模型服务的 Base URL", http_status=400)

    parsed = urlparse(cleaned)
    if parsed.scheme not in ("http", "https") or not parsed.netloc or not parsed.hostname:
        raise AIExtractionError(
            "模型服务 Base URL 必须以 http:// 或 https:// 开头且包含有效域名",
            http_status=400,
        )

    if cleaned.endswith("/chat/completions"):
        return cleaned
    return f"{cleaned}/chat/completions"


def _validate_model_name(model_name: str) -> str:
    """Ensure a non-empty model name is provided."""
    cleaned = (model_name or "").strip()
    if not cleaned:
        raise AIExtractionError("请先配置模型名称（Model Name）", http_status=400)
    return cleaned


def _build_headers(api_key: str) -> dict[str, str]:
    """Build HTTP request headers for an OpenAI-compatible chat completions API."""
    headers = {"Content-Type": "application/json"}
    token = (api_key or "").strip()
    if token:
        headers["Authorization"] = f"Bearer {token}"
    return headers


def _raise_for_http_status(response: httpx.Response) -> None:
    """Translate HTTP error responses into user-facing AIExtractionError instances."""
    status = response.status_code
    if status < 400:
        return

    body_text = response.text
    if status in (401, 403):
        raise AIExtractionError(
            f"API 密钥无效或无访问权限（HTTP {status}），请检查密钥配置",
            http_status=502,
            raw_response=body_text,
        )
    if status == 429:
        raise AIExtractionError(
            "模型服务触发限流（HTTP 429），请稍后重试",
            http_status=502,
            raw_response=body_text,
        )
    if status == 400 and any(kw in body_text.lower() for kw in _VISION_ERROR_KEYWORDS):
        raise AIExtractionError(
            "当前模型可能不支持视觉/多模态图片输入（HTTP 400），请切换支持图片理解的模型",
            http_status=400,
            raw_response=body_text,
        )
    raise AIExtractionError(
        f"模型服务返回错误（HTTP {status}）",
        http_status=502,
        raw_response=body_text,
    )


def _extract_choice_text(response: httpx.Response) -> str:
    """Validate response JSON structure and extract assistant text content."""
    raw_body = response.text
    try:
        payload = response.json()
    except ValueError as exc:
        raise AIExtractionError(
            "模型服务返回了非 JSON 响应",
            http_status=502,
            raw_response=raw_body,
        ) from exc

    if not isinstance(payload, dict):
        raise AIExtractionError(
            "模型服务返回了非 JSON 对象响应",
            http_status=502,
            raw_response=raw_body,
        )

    choices = payload.get("choices")
    if not isinstance(choices, list) or not choices:
        raise AIExtractionError(
            "模型响应缺少有效的 choices 字段",
            http_status=502,
            raw_response=raw_body,
        )

    first = choices[0]
    message = first.get("message") if isinstance(first, dict) else None
    if not isinstance(message, dict):
        raise AIExtractionError(
            "模型响应缺少 message 内容",
            http_status=502,
            raw_response=raw_body,
        )

    content = message.get("content")
    if isinstance(content, str):
        text = content
    elif isinstance(content, list):
        parts: list[str] = []
        for part in content:
            if isinstance(part, dict) and (part.get("type") == "text" or "text" in part):
                parts.append(str(part.get("text") or ""))
        text = "".join(parts)
    else:
        text = ""

    if not text.strip():
        raise AIExtractionError(
            "模型响应中的文本内容为空",
            http_status=502,
            raw_response=raw_body,
        )
    return text


def _post_chat_completions(
    *,
    base_url: str,
    api_key: str,
    model_name: str,
    messages: list[dict[str, Any]],
    timeout_seconds: float,
    transport: httpx.BaseTransport | None = None,
    max_tokens: int | None = None,
) -> tuple[str, int]:
    """Send a chat completion request and return (assistant_text, latency_ms)."""
    url = _chat_completions_url(base_url)
    model = _validate_model_name(model_name)
    headers = _build_headers(api_key)

    payload: dict[str, Any] = {
        "model": model,
        "temperature": 0,
        "messages": messages,
    }
    if max_tokens is not None:
        payload["max_tokens"] = max_tokens

    started = time.perf_counter()
    try:
        with httpx.Client(timeout=timeout_seconds, transport=transport) as client:
            response = client.post(url, headers=headers, json=payload)
    except httpx.TimeoutException as exc:
        raise AIExtractionError(
            "调用模型服务超时，请检查网络或适当增大超时时间",
            http_status=504,
        ) from exc
    except httpx.HTTPError as exc:
        raise AIExtractionError(
            f"连接模型服务失败：{exc}",
            http_status=502,
        ) from exc

    latency_ms = round((time.perf_counter() - started) * 1000)
    _raise_for_http_status(response)
    text = _extract_choice_text(response)
    return text, latency_ms


def extract_from_image(
    *,
    base_url: str,
    api_key: str,
    model_name: str,
    fields: Iterable[Any],
    data_url: str,
    timeout_seconds: float = DEFAULT_AI_TIMEOUT_SECONDS,
    transport: httpx.BaseTransport | None = None,
) -> tuple[str, list[dict[str, Any]]]:
    """Call an OpenAI-compatible vision model to extract structured CRF fields from an image."""
    cleaned_data_url = (data_url or "").strip()
    if not cleaned_data_url or not cleaned_data_url.startswith("data:image/"):
        raise AIExtractionError("图片必须为有效的 image Data URL", http_status=400)

    messages = [
        {"role": "system", "content": SYSTEM_PROMPT},
        {
            "role": "user",
            "content": [
                {"type": "text", "text": build_user_prompt(fields)},
                {"type": "image_url", "image_url": {"url": cleaned_data_url}},
            ],
        },
    ]
    raw_text, _ = _post_chat_completions(
        base_url=base_url,
        api_key=api_key,
        model_name=model_name,
        messages=messages,
        timeout_seconds=timeout_seconds,
        transport=transport,
    )
    parsed_items = parse_ai_json_response(raw_text)
    return raw_text, parsed_items


def test_ai_connection(
    *,
    base_url: str,
    api_key: str,
    model_name: str,
    transport: httpx.BaseTransport | None = None,
) -> dict[str, Any]:
    """Verify connectivity and credentials against an OpenAI-compatible chat endpoint."""
    _, latency_ms = _post_chat_completions(
        base_url=base_url,
        api_key=api_key,
        model_name=model_name,
        messages=[{"role": "user", "content": "请仅回复 OK"}],
        timeout_seconds=min(DEFAULT_AI_TIMEOUT_SECONDS, 30.0),
        transport=transport,
        max_tokens=16,
    )
    return {
        "ok": True,
        "latency_ms": latency_ms,
        "message": "连接成功，模型服务响应正常",
    }


# Prevent pytest from collecting this service function when imported into test modules.
test_ai_connection.__test__ = False  # type: ignore[attr-defined]
