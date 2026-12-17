from __future__ import annotations

from io import BytesIO
from pathlib import Path
from typing import Any

from fastapi.testclient import TestClient
from PIL import Image
import pytest

from app.main import create_app
from app.services.ai_extractor import AIExtractionError


def _make_image_bytes(fmt: str = "JPEG", color: tuple[int, int, int] = (20, 90, 180)) -> bytes:
    buf = BytesIO()
    img = Image.new("RGB", (320, 240), color=color)
    img.save(buf, format=fmt)
    return buf.getvalue()


@pytest.fixture()
def client(temp_data_dir: Path) -> TestClient:
    app = create_app()
    with TestClient(app) as test_client:
        yield test_client


def test_health_presets_and_network_info(client: TestClient) -> None:
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json() == {"status": "ok", "passcode_required": False}

    presets_resp = client.get("/api/templates/presets")
    assert presets_resp.status_code == 200
    presets = presets_resp.json()
    preset_ids = {item["id"] for item in presets}
    assert {"blank", "general_inpatient", "oncology_followup"}.issubset(preset_ids)

    by_id = {item["id"]: item for item in presets}
    assert len(by_id["blank"]["fields"]) == 0
    assert len(by_id["general_inpatient"]["fields"]) == 18
    assert len(by_id["oncology_followup"]["fields"]) == 10

    net_resp = client.get("/api/network-info")
    assert net_resp.status_code == 200
    net = net_resp.json()
    assert isinstance(net["port"], int)
    assert isinstance(net["lan_ips"], list)
    assert isinstance(net["urls"], list)
    assert net["local_url"].startswith("http://127.0.0.1:")


def test_study_fields_soft_delete_restore_and_reorder(client: TestClient) -> None:
    create_resp = client.post(
        "/api/studies",
        json={
            "name": "住院病例队列",
            "description": "测试课题",
            "preset_id": "general_inpatient",
        },
    )
    assert create_resp.status_code in (200, 201)
    study = create_resp.json()
    study_id = study["id"]
    assert study["field_count"] == 18

    fields_resp = client.get(f"/api/studies/{study_id}/fields")
    assert fields_resp.status_code == 200
    fields = fields_resp.json()
    assert len(fields) == 18
    first_field = fields[0]
    second_field = fields[1]

    # Soft-delete first field
    del_resp = client.patch(f"/api/fields/{first_field['id']}", json={"is_active": False})
    assert del_resp.status_code == 200
    assert del_resp.json()["is_active"] is False

    # Default fields query & study detail return only active fields
    assert len(client.get(f"/api/studies/{study_id}/fields").json()) == 17
    assert len(client.get(f"/api/studies/{study_id}/fields", params={"include_inactive": "true"}).json()) == 18
    assert len(client.get(f"/api/studies/{study_id}").json()["fields"]) == 17

    studies_list = client.get("/api/studies").json()
    matched = [s for s in studies_list if s["id"] == study_id][0]
    assert matched["field_count"] == 17

    # Update study via PATCH
    patch_study = client.patch(f"/api/studies/{study_id}", json={"description": "已更新课题"})
    assert patch_study.status_code == 200
    assert patch_study.json()["description"] == "已更新课题"

    # Restore first field
    restore_resp = client.patch(f"/api/fields/{first_field['id']}", json={"is_active": True})
    assert restore_resp.status_code == 200
    assert restore_resp.json()["is_active"] is True

    # Reorder fields (swap first two)
    reordered_ids = [second_field["id"], first_field["id"]] + [f["id"] for f in fields[2:]]
    reorder_resp = client.put(
        f"/api/studies/{study_id}/fields/reorder",
        json={"field_ids": reordered_ids},
    )
    assert reorder_resp.status_code == 200
    after_fields = client.get(f"/api/studies/{study_id}/fields").json()
    assert [f["id"] for f in after_fields[:2]] == [second_field["id"], first_field["id"]]


def test_patients_visits_search_and_cleanup(client: TestClient) -> None:
    study = client.post(
        "/api/studies",
        json={"name": "随访研究", "preset_id": "oncology_followup"},
    ).json()
    study_id = study["id"]

    p1 = client.post(
        f"/api/studies/{study_id}/patients",
        json={"case_code": "CASE-001", "note": "肺癌基线入组"},
    )
    assert p1.status_code in (200, 201)
    p1_data = p1.json()
    visit_names = [v["visit_name"] for v in p1_data["visits"]]
    assert "基线" in visit_names

    p2 = client.post(
        f"/api/studies/{study_id}/patients",
        json={"case_code": "CASE-002", "note": "胃癌随访"},
    ).json()

    # Search by query
    filtered = client.get(f"/api/studies/{study_id}/patients", params={"q": "CASE-001"}).json()
    assert [p["case_code"] for p in filtered] == ["CASE-001"]

    # Add follow-up visit
    new_visit = client.post(
        f"/api/patients/{p1_data['id']}/visits",
        json={"visit_name": "计划外复诊", "visit_date": "2026-10-15"},
    )
    assert new_visit.status_code in (200, 201)
    assert new_visit.json()["visit_name"] == "计划外复诊"

    # Update patient via PATCH
    patch_p1 = client.patch(f"/api/patients/{p1_data['id']}", json={"note": "已更新备注"})
    assert patch_p1.status_code == 200
    assert patch_p1.json()["note"] == "已更新备注"

    # Mark one visit of p2 as verified and filter by status
    p2_visit_id = p2["visits"][0]["id"]
    upd = client.patch(f"/api/visits/{p2_visit_id}", json={"status": "verified"})
    assert upd.status_code == 200
    assert upd.json()["status"] == "verified"

    verified_patients = client.get(
        f"/api/studies/{study_id}/patients",
        params={"status": "verified"},
    ).json()
    assert [p["case_code"] for p in verified_patients] == ["CASE-002"]


def test_images_extract_conflicts_manual_edit_delete_and_export(
    client: TestClient,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # Configure AI settings first
    settings_resp = client.put(
        "/api/settings",
        json={
            "ai_base_url": "https://api.example.com/v1",
            "ai_api_key": "sk-test-123456",
            "ai_model_name": "gpt-4o-mini",
        },
    )
    assert settings_resp.status_code == 200

    study = client.post(
        "/api/studies",
        json={"name": "提取测试研究", "preset_id": "general_inpatient"},
    ).json()
    study_id = study["id"]
    fields = client.get(f"/api/studies/{study_id}/fields").json()
    fields_by_key = {f["field_key"]: f for f in fields}

    patient = client.post(
        f"/api/studies/{study_id}/patients",
        json={"case_code": "P-100"},
    ).json()
    visit_id = patient["visits"][0]["id"]

    # Invalid MIME rejected with 400 (and batch rollback leaves 0 images)
    bad_upload = client.post(
        f"/api/visits/{visit_id}/images",
        files=[
            ("files", ("good.jpg", _make_image_bytes("JPEG", (1, 2, 3)), "image/jpeg")),
            ("files", ("notes.txt", b"hello", "text/plain")),
        ],
    )
    assert bad_upload.status_code == 400
    assert client.get(f"/api/visits/{visit_id}").json()["images"] == []

    # Batch upload 2 valid images
    upload_resp = client.post(
        f"/api/visits/{visit_id}/images",
        files=[
            ("files", ("lab1.jpg", _make_image_bytes("JPEG", (10, 20, 30)), "image/jpeg")),
            ("files", ("lab2.png", _make_image_bytes("PNG", (40, 50, 60)), "image/png")),
        ],
    )
    assert upload_resp.status_code in (200, 201)
    uploaded_images = upload_resp.json()
    assert isinstance(uploaded_images, list)
    assert len(uploaded_images) == 2
    img1_id = uploaded_images[0]["id"]
    img2_id = uploaded_images[1]["id"]
    assert uploaded_images[0]["url"] == f"/api/images/{img1_id}/file"

    # Fetch stored JPEG file
    file_resp = client.get(f"/api/images/{img1_id}/file")
    assert file_resp.status_code == 200
    assert file_resp.headers["content-type"] == "image/jpeg"
    assert file_resp.content.startswith(b"\xff\xd8")

    # If all images fail on initial extraction, visit stays pending_extract
    def all_fail_extract(**kwargs: Any) -> tuple[str, list[dict[str, Any]]]:
        raise AIExtractionError("服务不可用", http_status=502, raw_response="")

    monkeypatch.setattr("app.routers.extract.extract_from_image", all_fail_extract)
    initial_fail_resp = client.post(f"/api/visits/{visit_id}/extract", json={})
    assert initial_fail_resp.status_code == 200
    assert initial_fail_resp.json()["failed"] == 2
    assert initial_fail_resp.json()["visit_status"] == "pending_extract"
    assert client.get(f"/api/visits/{visit_id}").json()["visit"]["status"] == "pending_extract"

    # Monkeypatch extract_from_image: image 1 fills wbc & age; image 2 conflicts on wbc and fills hb
    call_counter = {"n": 0}

    def fake_extract(**kwargs: Any) -> tuple[str, list[dict[str, Any]]]:
        call_counter["n"] += 1
        if call_counter["n"] == 1:
            return (
                '{"fields": []}',
                [
                    {"field_key": "wbc", "value": "6.5", "confidence": "high", "evidence": "WBC 6.5"},
                    {"field_key": "age", "value": "54", "confidence": "high", "evidence": "54岁"},
                ],
            )
        return (
            '{"fields": []}',
            [
                {"field_key": "wbc", "value": "8.2", "confidence": "medium", "evidence": "WBC 8.2"},
                {"field_key": "hb", "value": "132", "confidence": "high", "evidence": "Hb 132"},
            ],
        )

    monkeypatch.setattr("app.routers.extract.extract_from_image", fake_extract)

    extract_resp = client.post(f"/api/visits/{visit_id}/extract", json={})
    assert extract_resp.status_code == 200
    extract_data = extract_resp.json()
    assert extract_data["succeeded"] == 2
    assert extract_data["conflicts"] == 1

    visit_detail = client.get(f"/api/visits/{visit_id}").json()
    assert visit_detail["visit"]["status"] == "pending_review"
    assert visit_detail["patient"]["case_code"] == "P-100"
    assert visit_detail["patient"]["study_name"] == "提取测试研究"
    assert isinstance(visit_detail["values"], dict)

    wbc_id = fields_by_key["wbc"]["id"]
    hb_id = fields_by_key["hb"]["id"]
    age_id = fields_by_key["age"]["id"]
    assert visit_detail["values"][str(wbc_id)]["value"] == "6.5"
    assert visit_detail["values"][str(wbc_id)]["conflict_value"] == "8.2"
    assert visit_detail["values"][str(wbc_id)]["conflict_image_id"] == img2_id
    assert visit_detail["values"][str(hb_id)]["value"] == "132"

    # Resolve conflict with keep_current
    keep_resp = client.post(
        f"/api/visits/{visit_id}/values/{wbc_id}/resolve",
        json={"action": "keep_current"},
    )
    assert keep_resp.status_code == 200
    visit_detail = client.get(f"/api/visits/{visit_id}").json()
    assert visit_detail["values"][str(wbc_id)]["value"] == "6.5"
    assert visit_detail["values"][str(wbc_id)]["conflict_value"] is None

    # Upload image 3 -> raise AIExtractionError -> marked failed -> retry without image_ids picks it up
    img3_resp = client.post(
        f"/api/visits/{visit_id}/images",
        files=[("files", ("lab3.jpg", _make_image_bytes("JPEG", (90, 90, 90)), "image/jpeg"))],
    )
    assert img3_resp.status_code in (200, 201)
    img3_id = img3_resp.json()[0]["id"]

    def failing_extract(**kwargs: Any) -> tuple[str, list[dict[str, Any]]]:
        raise AIExtractionError("模型调用超时", http_status=504, raw_response="timeout")

    monkeypatch.setattr("app.routers.extract.extract_from_image", failing_extract)
    fail_resp = client.post(f"/api/visits/{visit_id}/extract", json={})
    assert fail_resp.status_code == 200
    assert fail_resp.json()["failed"] == 1

    visit_detail = client.get(f"/api/visits/{visit_id}").json()
    img3_info = [im for im in visit_detail["images"] if im["id"] == img3_id][0]
    assert img3_info["ocr_status"] == "failed"
    assert "超时" in img3_info["ocr_error"]

    # Retry without image_ids picks up failed image 3 and creates conflict on age
    def retry_extract(**kwargs: Any) -> tuple[str, list[dict[str, Any]]]:
        return (
            '{"fields": []}',
            [{"field_key": "age", "value": "55", "confidence": "medium", "evidence": "55岁"}],
        )

    monkeypatch.setattr("app.routers.extract.extract_from_image", retry_extract)
    retry_resp = client.post(f"/api/visits/{visit_id}/extract", json={})
    assert retry_resp.status_code == 200
    assert retry_resp.json()["processed"] == 1
    assert retry_resp.json()["succeeded"] == 1

    # Accept conflict on age
    accept_resp = client.post(
        f"/api/visits/{visit_id}/values/{age_id}/resolve",
        json={"action": "accept_conflict"},
    )
    assert accept_resp.status_code == 200
    visit_detail = client.get(f"/api/visits/{visit_id}").json()
    assert visit_detail["values"][str(age_id)]["value"] == "55"
    assert visit_detail["values"][str(age_id)]["conflict_value"] is None

    # Manual value update
    manual_resp = client.put(
        f"/api/visits/{visit_id}/values",
        json={"values": [{"field_key": "age", "value": "56"}]},
    )
    assert manual_resp.status_code == 200
    visit_detail = client.get(f"/api/visits/{visit_id}").json()
    assert visit_detail["values"][str(age_id)]["value"] == "56"
    assert visit_detail["values"][str(age_id)]["source"] == "manual"

    # Seed conflict pointing to image 2, then delete image 2 -> conflict_value must become None
    def seed_conflict(**kwargs: Any) -> tuple[str, list[dict[str, Any]]]:
        return (
            '{"fields": []}',
            [{"field_key": "wbc", "value": "9.9", "confidence": "low", "evidence": "WBC 9.9"}],
        )

    monkeypatch.setattr("app.routers.extract.extract_from_image", seed_conflict)
    reextract_img2 = client.post(f"/api/visits/{visit_id}/extract", json={"image_ids": [img2_id]})
    assert reextract_img2.status_code == 200
    visit_detail = client.get(f"/api/visits/{visit_id}").json()
    assert visit_detail["values"][str(wbc_id)]["conflict_value"] == "9.9"
    assert visit_detail["values"][str(wbc_id)]["conflict_image_id"] == img2_id

    del_img2 = client.delete(f"/api/images/{img2_id}")
    assert del_img2.status_code == 200
    visit_detail = client.get(f"/api/visits/{visit_id}").json()
    assert visit_detail["values"][str(wbc_id)]["conflict_value"] is None
    assert visit_detail["values"][str(wbc_id)]["conflict_image_id"] is None

    # Export wide xlsx
    export_resp = client.get(
        f"/api/studies/{study_id}/export",
        params={"format": "xlsx", "layout": "wide", "status": "all"},
    )
    assert export_resp.status_code == 200
    assert (
        export_resp.headers["content-type"]
        == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    )
    assert export_resp.content[:2] == b"PK"


def test_passcode_auth_and_api_key_masking(client: TestClient) -> None:
    # Save API key -> returned masked
    put_key = client.put(
        "/api/settings",
        json={
            "ai_base_url": "https://api.example.com/v1",
            "ai_api_key": "sk-secret-987654",
            "ai_model_name": "gpt-4o",
        },
    )
    assert put_key.status_code == 200
    assert put_key.json()["ai_api_key"] == "sk-****7654"
    assert put_key.json()["has_api_key"] is True

    # Updating settings with masked or empty key does NOT overwrite existing key
    put_masked = client.put(
        "/api/settings",
        json={"ai_api_key": "sk-****7654", "max_image_edge": 1024},
    )
    assert put_masked.status_code == 200
    assert put_masked.json()["ai_api_key"] == "sk-****7654"
    assert put_masked.json()["max_image_edge"] == 1024

    put_empty = client.put("/api/settings", json={"ai_api_key": ""})
    assert put_empty.status_code == 200
    assert put_empty.json()["ai_api_key"] == "sk-****7654"

    # Enable access passcode
    set_pass = client.put("/api/settings", json={"access_passcode": "2468"})
    assert set_pass.status_code == 200

    health = client.get("/api/health").json()
    assert health["passcode_required"] is True

    # Unauthenticated request rejected with 401
    unauth = client.get("/api/studies")
    assert unauth.status_code == 401

    # Wrong passcode rejected with 401
    wrong_login = client.post("/api/auth/login", json={"passcode": "0000"})
    assert wrong_login.status_code == 401

    # Valid login sets cookie and returns token
    ok_login = client.post("/api/auth/login", json={"passcode": "2468"})
    assert ok_login.status_code == 200
    token = ok_login.json()["token"]
    assert token
    assert "casevault_token" in ok_login.cookies

    # Cookie grants access (TestClient stores cookies automatically)
    authed_cookie = client.get("/api/studies")
    assert authed_cookie.status_code == 200

    # X-Access-Token header grants access even without cookies
    client.cookies.clear()
    assert client.get("/api/studies").status_code == 401
    authed_header = client.get("/api/studies", headers={"X-Access-Token": token})
    assert authed_header.status_code == 200


def test_delete_cascades_upload_dirs_error_codes_and_test_ai(
    client: TestClient,
    temp_data_dir: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    uploads_dir = temp_data_dir / "uploads"

    # 404 checks on non-existent resources
    assert client.get("/api/studies/9999").status_code == 404
    assert client.patch("/api/studies/9999", json={"name": "x"}).status_code == 404
    assert client.delete("/api/studies/9999").status_code == 404
    assert client.patch("/api/patients/9999", json={"note": "x"}).status_code == 404
    assert client.delete("/api/patients/9999").status_code == 404
    assert client.get("/api/visits/9999").status_code == 404
    assert client.patch("/api/visits/9999", json={"status": "verified"}).status_code == 404
    assert client.delete("/api/visits/9999").status_code == 404
    assert client.get("/api/images/9999/file").status_code == 404
    assert client.delete("/api/images/9999").status_code == 404

    # Create study + check 409 on duplicate field_key & case_code
    study_id = client.post("/api/studies", json={"name": "清理与校验测试", "preset_id": "blank"}).json()["id"]
    f_ok = client.post(
        f"/api/studies/{study_id}/fields",
        json={"field_key": "glucose", "label": "血糖", "field_type": "number"},
    )
    assert f_ok.status_code == 201
    f_dup = client.post(
        f"/api/studies/{study_id}/fields",
        json={"field_key": "glucose", "label": "血糖重复", "field_type": "number"},
    )
    assert f_dup.status_code == 409

    p1 = client.post(
        f"/api/studies/{study_id}/patients",
        json={"case_code": "DUP-01", "enrolled_at": "   "},
    ).json()
    assert p1["enrolled_at"] != ""
    p_dup = client.post(f"/api/studies/{study_id}/patients", json={"case_code": "DUP-01"})
    assert p_dup.status_code == 409

    # Upload images to p1 visit and a second visit, verify DELETE /visits/{id} cleans dir
    v1_id = p1["visits"][0]["id"]
    v2_id = client.post(
        f"/api/patients/{p1['id']}/visits",
        json={"visit_name": "复诊1", "visit_date": "  "},
    ).json()["id"]
    assert client.post(
        f"/api/visits/{v1_id}/images",
        files=[("files", ("v1.jpg", _make_image_bytes(), "image/jpeg"))],
    ).status_code == 201
    assert client.post(
        f"/api/visits/{v2_id}/images",
        files=[("files", ("v2.jpg", _make_image_bytes(), "image/jpeg"))],
    ).status_code == 201

    assert (uploads_dir / str(study_id) / str(v1_id)).is_dir()
    assert (uploads_dir / str(study_id) / str(v2_id)).is_dir()

    assert client.delete(f"/api/visits/{v1_id}").status_code == 200
    assert not (uploads_dir / str(study_id) / str(v1_id)).exists()
    assert (uploads_dir / str(study_id) / str(v2_id)).is_dir()

    # DELETE /patients/{id} cleans remaining visit upload dir
    assert client.delete(f"/api/patients/{p1['id']}").status_code == 200
    assert not (uploads_dir / str(study_id) / str(v2_id)).exists()

    # Re-create patient + upload + extract missing image_ids -> 404 + unexpected extract error marks failed
    p2 = client.post(f"/api/studies/{study_id}/patients", json={"case_code": "DEL-STUDY"}).json()
    v3_id = p2["visits"][0]["id"]
    img_id = client.post(
        f"/api/visits/{v3_id}/images",
        files=[("files", ("v3.jpg", _make_image_bytes(), "image/jpeg"))],
    ).json()[0]["id"]
    assert (uploads_dir / str(study_id)).is_dir()

    client.put(
        "/api/settings",
        json={
            "ai_base_url": "https://api.example.com/v1",
            "ai_api_key": "sk-real-key-9999",
            "ai_model_name": "gpt-4o",
        },
    )

    assert client.post(f"/api/visits/{v3_id}/extract", json={"image_ids": [999999]}).status_code == 404

    def boom_extract(**kwargs: Any) -> tuple[str, list[dict[str, Any]]]:
        raise RuntimeError("unexpected boom")

    monkeypatch.setattr("app.routers.extract.extract_from_image", boom_extract)
    err_extract = client.post(f"/api/visits/{v3_id}/extract", json={})
    assert err_extract.status_code == 200
    assert err_extract.json()["failed"] == 1
    img_after = client.get(f"/api/visits/{v3_id}").json()["images"][0]
    assert img_after["id"] == img_id
    assert img_after["ocr_status"] == "failed"
    assert "unexpected boom" in img_after["ocr_error"]

    # DELETE /studies/{id} cleans entire study upload directory
    assert client.delete(f"/api/studies/{study_id}").status_code == 200
    assert not (uploads_dir / str(study_id)).exists()

    # POST /api/settings/test-ai with masked key falls back to stored real key
    captured: dict[str, Any] = {}

    def fake_test_ai_connection(*, base_url: str, api_key: str, model_name: str) -> dict[str, Any]:
        captured["base_url"] = base_url
        captured["api_key"] = api_key
        captured["model_name"] = model_name
        return {"ok": True, "latency_ms": 42, "message": "连接成功"}

    monkeypatch.setattr("app.routers.system.test_ai_connection", fake_test_ai_connection)
    test_resp = client.post(
        "/api/settings/test-ai",
        json={"ai_api_key": "sk-****9999"},
    )
    assert test_resp.status_code == 200
    assert test_resp.json()["ok"] is True
    assert captured["api_key"] == "sk-real-key-9999"
    assert captured["base_url"] == "https://api.example.com/v1"
    assert captured["model_name"] == "gpt-4o"
