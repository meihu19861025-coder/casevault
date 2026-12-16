import json
import httpx
import pytest

from app.services.ai_extractor import (
    AIExtractionError,
    SYSTEM_PROMPT,
    build_user_prompt,
    extract_from_image,
    parse_ai_json_response,
    test_ai_connection,
)


def test_parse_ai_json_response_fenced_json_and_skips_empty_keys() -> None:
    raw = """```json
    {
      "fields": [
        {"field_key": "alt", "value": 45, "confidence": "high", "evidence": "ALT 45 U/L"},
        {"field_key": "   ", "value": "ignored", "confidence": "low", "evidence": ""},
        {"field_key": "", "value": "also_ignored"},
        {"field_key": "ast", "value": null, "confidence": "low", "evidence": "未见"}
      ]
    }
    ```"""
    items = parse_ai_json_response(raw)
    assert len(items) == 2
    assert items[0]["field_key"] == "alt"
    assert items[0]["value"] == 45
    assert items[0]["confidence"] == "high"
    assert items[0]["evidence"] == "ALT 45 U/L"
    assert items[1]["field_key"] == "ast"
    assert items[1]["value"] is None


def test_parse_ai_json_response_plain_fields_array() -> None:
    raw = json.dumps(
        {
            "fields": [
                {"field_key": "hb", "value": "125", "confidence": "medium", "evidence": "Hb 125 g/L"},
                {"value": "missing_key"},
            ]
        },
        ensure_ascii=False,
    )
    items = parse_ai_json_response(raw)
    assert items == [
        {"field_key": "hb", "value": "125", "confidence": "medium", "evidence": "Hb 125 g/L"}
    ]


def test_parse_ai_json_response_flat_dict_fallback() -> None:
    raw = json.dumps({"alt": "45", "ast": "38", "  ": "skip_me"}, ensure_ascii=False)
    items = parse_ai_json_response(raw)
    assert items == [
        {"field_key": "alt", "value": "45", "confidence": "", "evidence": ""},
        {"field_key": "ast", "value": "38", "confidence": "", "evidence": ""},
    ]


def test_parse_ai_json_response_non_json_raises_502() -> None:
    raw = "这是一段非JSON说明文字 {broken"
    with pytest.raises(AIExtractionError) as exc_info:
        parse_ai_json_response(raw)
    assert exc_info.value.http_status == 502
    assert "JSON" in exc_info.value.user_message
    assert exc_info.value.raw_response == raw


def test_parse_ai_json_response_strips_prose_around_fenced_json() -> None:
    raw = (
        "提取结果如下：\n"
        "```JSON\n"
        '{"fields": [{"field_key": "alt", "value": 45, "confidence": "high", "evidence": "ALT 45"}]}\n'
        "```\n"
        "以上信息仅供核对。"
    )
    items = parse_ai_json_response(raw)
    assert items == [
        {"field_key": "alt", "value": 45, "confidence": "high", "evidence": "ALT 45"}
    ]


def test_parse_ai_json_response_strips_prose_around_unfenced_json() -> None:
    raw = '结果：{"fields": [{"field_key": "ast", "value": 38, "confidence": "medium", "evidence": "AST 38"}]} 请查收。'
    items = parse_ai_json_response(raw)
    assert items == [
        {"field_key": "ast", "value": 38, "confidence": "medium", "evidence": "AST 38"}
    ]


def test_parse_ai_json_response_strips_prose_around_unfenced_json_arrays() -> None:
    single = '提取结果：[{"field_key": "alt", "value": "45"}]'
    assert parse_ai_json_response(single) == [
        {"field_key": "alt", "value": "45", "confidence": "", "evidence": ""}
    ]

    multi = (
        '提取结果如下：[{"field_key": "alt", "value": "45", "confidence": "high", "evidence": "ALT 45"}, '
        '{"field_key": "ast", "value": "38", "confidence": "medium", "evidence": "AST 38"}] 请核对。'
    )
    assert parse_ai_json_response(multi) == [
        {"field_key": "alt", "value": "45", "confidence": "high", "evidence": "ALT 45"},
        {"field_key": "ast", "value": "38", "confidence": "medium", "evidence": "AST 38"},
    ]


def test_build_user_prompt_formats_field_metadata() -> None:
    prompt = build_user_prompt(
        [
            {
                "field_key": "alt",
                "label": "谷丙转氨酶",
                "type": "number",
                "unit": "U/L",
                "options": None,
                "ai_hint": "取最新一次检验值",
            },
            {
                "field_key": "child_pugh",
                "label": "Child-Pugh分级",
                "field_type": "select",
                "unit": "",
                "options": ["A", "B", "C"],
                "hint": "优先采用出院记录中的分级",
            },
        ]
    )
    assert "alt" in prompt
    assert "谷丙转氨酶" in prompt
    assert "number" in prompt
    assert "U/L" in prompt
    assert "取最新一次检验值" in prompt
    assert "child_pugh" in prompt
    assert "A" in prompt
    assert "优先采用出院记录中的分级" in prompt


def test_extract_from_image_success_verifies_request_and_returns_parsed_items() -> None:
    captured: dict[str, object] = {}
    data_url = "data:image/jpeg;base64,/9j/4AAQSkZJRg=="

    def handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        captured["auth"] = request.headers.get("Authorization")
        captured["body"] = json.loads(request.content.decode("utf-8"))
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "role": "assistant",
                            "content": json.dumps(
                                {
                                    "fields": [
                                        {
                                            "field_key": "alt",
                                            "value": 52,
                                            "confidence": "high",
                                            "evidence": "ALT 52 U/L",
                                        }
                                    ]
                                },
                                ensure_ascii=False,
                            ),
                        }
                    }
                ]
            },
        )

    transport = httpx.MockTransport(handler)
    raw_text, parsed = extract_from_image(
        base_url="https://api.example.com/v1/",
        api_key="sk-secret-123",
        model_name="gpt-4o",
        fields=[
            {
                "field_key": "alt",
                "label": "谷丙转氨酶",
                "type": "number",
                "unit": "U/L",
                "options": None,
                "hint": "",
            }
        ],
        data_url=data_url,
        transport=transport,
    )

    assert captured["url"] == "https://api.example.com/v1/chat/completions"
    assert captured["auth"] == "Bearer sk-secret-123"
    body = captured["body"]
    assert isinstance(body, dict)
    assert body["model"] == "gpt-4o"
    messages = body["messages"]
    assert messages[0]["role"] == "system"
    assert "严禁推测" in messages[0]["content"]
    assert "严禁推测" in SYSTEM_PROMPT
    user_content = messages[1]["content"]
    image_parts = [p for p in user_content if p.get("type") == "image_url"]
    assert len(image_parts) == 1
    assert image_parts[0]["image_url"]["url"] == data_url

    assert "alt" in raw_text
    assert parsed == [
        {
            "field_key": "alt",
            "value": 52,
            "confidence": "high",
            "evidence": "ALT 52 U/L",
        }
    ]


def test_extract_from_image_handles_list_content_parts() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "content": [
                                {"type": "text", "text": "```json\n"},
                                {"type": "text", "text": '{"fields": [{"field_key": "sex", "value": "男", "confidence": "high", "evidence": "性别：男"}]}'},
                                {"type": "text", "text": "\n```"},
                            ]
                        }
                    }
                ]
            },
        )

    raw_text, parsed = extract_from_image(
        base_url="https://api.example.com/v1/chat/completions",
        api_key="sk-test",
        model_name="qwen-vl-max",
        fields=[{"field_key": "sex", "label": "性别", "type": "select"}],
        data_url="data:image/png;base64,iVBORw0KGgo=",
        transport=httpx.MockTransport(handler),
    )
    assert "性别：男" in raw_text
    assert parsed == [
        {"field_key": "sex", "value": "男", "confidence": "high", "evidence": "性别：男"}
    ]


@pytest.mark.parametrize(
    "choices_payload",
    [
        [],
        None,
        [None],
        [{"message": {}}],
        [{"message": {"content": ""}}],
        [{"message": {"content": None}}],
        [{"message": {"content": {}}}],
    ],
)
def test_extract_from_image_empty_or_malformed_choices_raises_502(choices_payload: object) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"choices": choices_payload})

    with pytest.raises(AIExtractionError) as exc_info:
        extract_from_image(
            base_url="https://api.example.com/v1",
            api_key="sk-test",
            model_name="gpt-4o",
            fields=[],
            data_url="data:image/jpeg;base64,AAAA",
            transport=httpx.MockTransport(handler),
        )
    assert exc_info.value.http_status == 502


@pytest.mark.parametrize(
    "bad_url",
    ["", "   ", "ftp://api.example.com/v1", "not-a-url", "file:///etc/passwd", "http://:8080"],
)
def test_extract_from_image_invalid_base_url_raises_400(bad_url: str) -> None:
    def fail_if_called(request: httpx.Request) -> httpx.Response:
        raise AssertionError(f"Unexpected HTTP call to {request.url}")

    with pytest.raises(AIExtractionError) as exc_info:
        extract_from_image(
            base_url=bad_url,
            api_key="sk-test",
            model_name="gpt-4o",
            fields=[],
            data_url="data:image/jpeg;base64,AAAA",
            transport=httpx.MockTransport(fail_if_called),
        )
    assert exc_info.value.http_status == 400


@pytest.mark.parametrize(
    "bad_data_url",
    ["", "   ", "https://example.com/image.png", "data:text/plain;base64,AAAA"],
)
def test_extract_from_image_invalid_data_url_raises_400(bad_data_url: str) -> None:
    def fail_if_called(request: httpx.Request) -> httpx.Response:
        raise AssertionError(f"Unexpected HTTP call to {request.url}")

    with pytest.raises(AIExtractionError) as exc_info:
        extract_from_image(
            base_url="https://api.example.com/v1",
            api_key="sk-test",
            model_name="gpt-4o",
            fields=[],
            data_url=bad_data_url,
            transport=httpx.MockTransport(fail_if_called),
        )
    assert exc_info.value.http_status == 400


def test_extract_from_image_omits_auth_header_when_api_key_empty() -> None:
    captured_headers: dict[str, str] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured_headers.update(dict(request.headers))
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": '{"fields": []}'}}]},
        )

    _, parsed = extract_from_image(
        base_url="http://localhost:11434/v1",
        api_key="   ",
        model_name="qwen2.5vl",
        fields=[],
        data_url="data:image/jpeg;base64,AAAA",
        transport=httpx.MockTransport(handler),
    )
    assert parsed == []
    assert "authorization" not in {k.lower() for k in captured_headers}


@pytest.mark.parametrize("status_code", [200, 502])
def test_extract_from_image_non_json_html_response_raises_502(status_code: int) -> None:
    html = "<html><body><h1>Bad Gateway</h1></body></html>"

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(status_code, text=html, headers={"content-type": "text/html"})

    with pytest.raises(AIExtractionError) as exc_info:
        extract_from_image(
            base_url="https://api.example.com/v1",
            api_key="sk-test",
            model_name="gpt-4o",
            fields=[],
            data_url="data:image/jpeg;base64,AAAA",
            transport=httpx.MockTransport(handler),
        )
    assert exc_info.value.http_status == 502
    assert exc_info.value.raw_response == html


@pytest.mark.parametrize("bad_model", ["", "   "])
def test_extract_from_image_empty_model_name_raises_400(bad_model: str) -> None:
    with pytest.raises(AIExtractionError) as exc_info:
        extract_from_image(
            base_url="https://api.example.com/v1",
            api_key="sk-test",
            model_name=bad_model,
            fields=[],
            data_url="data:image/jpeg;base64,AAAA",
        )
    assert exc_info.value.http_status == 400


@pytest.mark.parametrize("status_code", [401, 403])
def test_extract_from_image_auth_error_raises_502_with_key_hint(status_code: int) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(status_code, json={"error": {"message": "Invalid API key"}})

    with pytest.raises(AIExtractionError) as exc_info:
        extract_from_image(
            base_url="https://api.example.com/v1",
            api_key="bad-key",
            model_name="gpt-4o",
            fields=[],
            data_url="data:image/jpeg;base64,AAAA",
            transport=httpx.MockTransport(handler),
        )
    assert exc_info.value.http_status == 502
    assert "密钥" in exc_info.value.user_message


def test_extract_from_image_rate_limit_raises_502_with_rate_limit_hint() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(429, json={"error": {"message": "Rate limit exceeded"}})

    with pytest.raises(AIExtractionError) as exc_info:
        extract_from_image(
            base_url="https://api.example.com/v1",
            api_key="sk-test",
            model_name="gpt-4o",
            fields=[],
            data_url="data:image/jpeg;base64,AAAA",
            transport=httpx.MockTransport(handler),
        )
    assert exc_info.value.http_status == 502
    assert "限流" in exc_info.value.user_message


@pytest.mark.parametrize(
    "error_msg",
    [
        "Invalid parameter: image is not supported by this model",
        "This model does not support vision inputs",
        "Multimodal input is disabled",
        "Unknown content type image_url",
    ],
)
def test_extract_from_image_vision_unsupported_400_raises_400_with_vision_hint(error_msg: str) -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(400, json={"error": {"message": error_msg}})

    with pytest.raises(AIExtractionError) as exc_info:
        extract_from_image(
            base_url="https://api.example.com/v1",
            api_key="sk-test",
            model_name="text-only-model",
            fields=[],
            data_url="data:image/jpeg;base64,AAAA",
            transport=httpx.MockTransport(handler),
        )
    assert exc_info.value.http_status == 400
    assert "视觉" in exc_info.value.user_message


def test_extract_from_image_non_json_content_raises_502() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(
            200,
            json={"choices": [{"message": {"content": "抱歉，我无法识别这张图片。"}}]},
        )

    with pytest.raises(AIExtractionError) as exc_info:
        extract_from_image(
            base_url="https://api.example.com/v1",
            api_key="sk-test",
            model_name="gpt-4o",
            fields=[],
            data_url="data:image/jpeg;base64,AAAA",
            transport=httpx.MockTransport(handler),
        )
    assert exc_info.value.http_status == 502
    assert "JSON" in exc_info.value.user_message


def test_extract_from_image_timeout_raises_504() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("timed out", request=request)

    with pytest.raises(AIExtractionError) as exc_info:
        extract_from_image(
            base_url="https://api.example.com/v1",
            api_key="sk-test",
            model_name="gpt-4o",
            fields=[],
            data_url="data:image/jpeg;base64,AAAA",
            transport=httpx.MockTransport(handler),
        )
    assert exc_info.value.http_status == 504


def test_extract_from_image_http_error_raises_502() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ConnectError("connection refused", request=request)

    with pytest.raises(AIExtractionError) as exc_info:
        extract_from_image(
            base_url="https://api.example.com/v1",
            api_key="sk-test",
            model_name="gpt-4o",
            fields=[],
            data_url="data:image/jpeg;base64,AAAA",
            transport=httpx.MockTransport(handler),
        )
    assert exc_info.value.http_status == 502


def test_test_ai_connection_success() -> None:
    captured: dict[str, object] = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        captured["auth"] = request.headers.get("Authorization")
        return httpx.Response(
            200,
            json={"choices": [{"message": {"role": "assistant", "content": "OK"}}]},
        )

    result = test_ai_connection(
        base_url="https://api.example.com/v1",
        api_key="sk-conn",
        model_name="gpt-4o-mini",
        transport=httpx.MockTransport(handler),
    )
    assert captured["url"] == "https://api.example.com/v1/chat/completions"
    assert captured["auth"] == "Bearer sk-conn"
    assert result["ok"] is True
    assert isinstance(result["latency_ms"], int)
    assert result["latency_ms"] >= 0
    assert result["message"]
