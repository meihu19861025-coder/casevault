from __future__ import annotations

import csv
from io import BytesIO, StringIO
import json

from openpyxl import load_workbook
import pytest


def _seed_export_study(temp_data_dir):
    from app.db import get_connection, init_db

    init_db()
    with get_connection() as conn:
        study_id = conn.execute(
            "INSERT INTO studies (name, visit_template) VALUES (?, ?)",
            ("呼吸队列/测试", json.dumps(["基线", "3个月"], ensure_ascii=False)),
        ).lastrowid

        field_specs = [
            ("基本信息", "age", "年龄", "number", "岁", "[]", "患者年龄", 1, 1),
            (
                "基本信息",
                "gender",
                "性别",
                "select",
                "",
                json.dumps(["男", "女"], ensure_ascii=False),
                "患者性别",
                2,
                1,
            ),
            (
                "既往史",
                "comorbidities",
                "合并症",
                "multiselect",
                "",
                json.dumps(["高血压", "糖尿病", "冠心病"], ensure_ascii=False),
                "多选合并症",
                3,
                1,
            ),
            ("检验", "alt", "谷丙转氨酶", "number", "U/L", "[]", "", 4, 1),
            ("检验", "ast", "谷草转氨酶", "number", "U/L", "[]", "停用字段", 5, 0),
        ]
        fields = {}
        for section, key, label, ftype, unit, opts, hint, sort_order, is_active in field_specs:
            fid = conn.execute(
                """
                INSERT INTO crf_fields (
                    study_id, section, field_key, label, field_type,
                    unit, options, ai_hint, sort_order, is_active
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (study_id, section, key, label, ftype, unit, opts, hint, sort_order, is_active),
            ).lastrowid
            fields[key] = fid

        p1_id = conn.execute(
            "INSERT INTO patients (study_id, case_code, note, enrolled_at) VALUES (?, ?, ?, ?)",
            (study_id, "CASE-001", "首例患者", "2026-01-01"),
        ).lastrowid
        p2_id = conn.execute(
            "INSERT INTO patients (study_id, case_code, note, enrolled_at) VALUES (?, ?, ?, ?)",
            (study_id, "CASE-002", "", "2026-01-05"),
        ).lastrowid

        v1_base = conn.execute(
            """
            INSERT INTO visits (patient_id, visit_name, visit_date, sort_order, status)
            VALUES (?, ?, ?, ?, ?)
            """,
            (p1_id, "基线", "2026-01-02", 0, "verified"),
        ).lastrowid
        v1_m3 = conn.execute(
            """
            INSERT INTO visits (patient_id, visit_name, visit_date, sort_order, status)
            VALUES (?, ?, ?, ?, ?)
            """,
            (p1_id, "3个月", "2026-04-02", 1, "pending_review"),
        ).lastrowid
        v1_adhoc = conn.execute(
            """
            INSERT INTO visits (patient_id, visit_name, visit_date, sort_order, status)
            VALUES (?, ?, ?, ?, ?)
            """,
            (p1_id, "计划外", "2026-02-15", 2, "pending_extract"),
        ).lastrowid
        v2_base = conn.execute(
            """
            INSERT INTO visits (patient_id, visit_name, visit_date, sort_order, status)
            VALUES (?, ?, ?, ?, ?)
            """,
            (p2_id, "基线", "2026-01-06", 0, "pending_extract"),
        ).lastrowid

        values = [
            (v1_base, fields["age"], "32"),
            (v1_base, fields["gender"], "男"),
            (
                v1_base,
                fields["comorbidities"],
                json.dumps(["高血压", "糖尿病"], ensure_ascii=False),
            ),
            (v1_base, fields["alt"], "85"),
            (v1_base, fields["ast"], "40"),
            (v1_m3, fields["alt"], "-3.5"),
            (v1_adhoc, fields["age"], "32"),
            (v2_base, fields["age"], "45"),
        ]
        for vid, fid, val in values:
            conn.execute(
                "INSERT INTO field_values (visit_id, field_id, value, source) VALUES (?, ?, ?, 'manual')",
                (vid, fid, val),
            )
        conn.commit()

    return {"study_id": study_id, "fields": fields, "p1_id": p1_id, "p2_id": p2_id}


def test_export_wide_xlsx_structure_and_values(temp_data_dir):
    from app.db import get_connection
    from app.services.exporter import export_study_data

    seeded = _seed_export_study(temp_data_dir)
    with get_connection() as conn:
        content, media_type, filename = export_study_data(
            conn,
            study_id=seeded["study_id"],
            fmt="xlsx",
            layout="wide",
            status="all",
        )

    assert media_type == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    assert filename.endswith(".xlsx")
    assert "/" not in filename

    wb = load_workbook(BytesIO(content))
    assert wb.sheetnames == ["病例数据", "数据字典"]

    ws = wb["病例数据"]
    dict_ws = wb["数据字典"]
    assert ws.freeze_panes == "A2"
    assert dict_ws.freeze_panes == "A2"

    headers = [cell.value for cell in ws[1]]
    expected_headers = [
        "研究编号",
        "备注",
        "入组日期",
        "基线_访视日期",
        "基线_年龄(岁)",
        "基线_性别",
        "基线_合并症",
        "基线_谷丙转氨酶(U/L)",
        "3个月_访视日期",
        "3个月_年龄(岁)",
        "3个月_性别",
        "3个月_合并症",
        "3个月_谷丙转氨酶(U/L)",
        "计划外_访视日期",
        "计划外_年龄(岁)",
        "计划外_性别",
        "计划外_合并症",
        "计划外_谷丙转氨酶(U/L)",
    ]
    assert headers == expected_headers
    assert all("谷草转氨酶" not in h for h in headers)

    for cell in ws[1]:
        assert cell.font.bold is True
        assert cell.fill.fill_type == "solid"
    for cell in dict_ws[1]:
        assert cell.font.bold is True
        assert cell.fill.fill_type == "solid"

    rows = list(ws.iter_rows(min_row=2, values_only=True))
    assert len(rows) == 2

    row1 = dict(zip(headers, rows[0]))
    assert row1["研究编号"] == "CASE-001"
    assert row1["备注"] == "首例患者"
    assert row1["入组日期"] == "2026-01-01"
    assert row1["基线_访视日期"] == "2026-01-02"
    assert row1["基线_年龄(岁)"] == "32"
    assert row1["基线_性别"] == "男"
    assert row1["基线_合并症"] == "高血压; 糖尿病"
    assert row1["基线_谷丙转氨酶(U/L)"] == "85"
    assert row1["3个月_访视日期"] == "2026-04-02"
    assert row1["3个月_谷丙转氨酶(U/L)"] == "-3.5"
    assert row1["计划外_访视日期"] == "2026-02-15"
    assert row1["计划外_年龄(岁)"] == "32"

    row2 = dict(zip(headers, rows[1]))
    assert row2["研究编号"] == "CASE-002"
    assert row2["基线_年龄(岁)"] == "45"
    assert (row2["3个月_访视日期"] or "") == ""

    dict_headers = [cell.value for cell in dict_ws[1]]
    assert dict_headers == ["分区", "字段键名", "显示名称", "类型", "单位", "可选项", "AI提取说明"]
    dict_rows = list(dict_ws.iter_rows(min_row=2, values_only=True))
    assert len(dict_rows) == 4
    assert [v or "" for v in dict_rows[0]] == ["基本信息", "age", "年龄", "number", "岁", "", "患者年龄"]
    assert [v or "" for v in dict_rows[1]] == ["基本信息", "gender", "性别", "select", "", "男; 女", "患者性别"]
    assert [v or "" for v in dict_rows[2]] == [
        "既往史",
        "comorbidities",
        "合并症",
        "multiselect",
        "",
        "高血压; 糖尿病; 冠心病",
        "多选合并症",
    ]
    assert [v or "" for v in dict_rows[3]] == ["检验", "alt", "谷丙转氨酶", "number", "U/L", "", ""]


def test_export_wide_duplicate_visit_name_deterministic(temp_data_dir):
    from app.db import get_connection, init_db
    from app.services.exporter import export_study_data

    init_db()
    with get_connection() as conn:
        study_id = conn.execute(
            "INSERT INTO studies (name, visit_template) VALUES (?, ?)",
            ("复诊队列", json.dumps(["随访"], ensure_ascii=False)),
        ).lastrowid
        fid = conn.execute(
            """
            INSERT INTO crf_fields (study_id, field_key, label, field_type, sort_order)
            VALUES (?, 'score', '评分', 'number', 1)
            """,
            (study_id,),
        ).lastrowid
        pid = conn.execute(
            "INSERT INTO patients (study_id, case_code) VALUES (?, 'P-01')",
            (study_id,),
        ).lastrowid
        v_later = conn.execute(
            """
            INSERT INTO visits (patient_id, visit_name, visit_date, sort_order, status)
            VALUES (?, '随访', '2026-03-10', 2, 'verified')
            """,
            (pid,),
        ).lastrowid
        v_earlier = conn.execute(
            """
            INSERT INTO visits (patient_id, visit_name, visit_date, sort_order, status)
            VALUES (?, '随访', '2026-02-10', 1, 'verified')
            """,
            (pid,),
        ).lastrowid
        conn.execute(
            "INSERT INTO field_values (visit_id, field_id, value) VALUES (?, ?, '99')",
            (v_later, fid),
        )
        conn.execute(
            "INSERT INTO field_values (visit_id, field_id, value) VALUES (?, ?, '66')",
            (v_earlier, fid),
        )
        conn.commit()

        content, _, _ = export_study_data(
            conn, study_id=study_id, fmt="xlsx", layout="wide", status="all"
        )

    wb = load_workbook(BytesIO(content))
    ws = wb["病例数据"]
    headers = [c.value for c in ws[1]]
    row = dict(zip(headers, next(ws.iter_rows(min_row=2, values_only=True))))
    assert row["随访_访视日期"] == "2026-02-10"
    assert row["随访_评分"] == "66"


def test_export_long_xlsx_and_csv_with_bom(temp_data_dir):
    from app.db import get_connection
    from app.services.exporter import export_study_data

    seeded = _seed_export_study(temp_data_dir)
    with get_connection() as conn:
        xlsx_bytes, xlsx_mime, xlsx_name = export_study_data(
            conn, study_id=seeded["study_id"], fmt="xlsx", layout="long", status="all"
        )
        csv_bytes, csv_mime, csv_name = export_study_data(
            conn, study_id=seeded["study_id"], fmt="csv", layout="long", status="all"
        )

    assert xlsx_mime == "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    assert xlsx_name.endswith(".xlsx")
    assert csv_mime.startswith("text/csv")
    assert csv_name.endswith(".csv")
    assert csv_bytes.startswith(b"\xef\xbb\xbf")

    wb = load_workbook(BytesIO(xlsx_bytes))
    assert wb.sheetnames == ["病例数据", "数据字典"]
    ws = wb["病例数据"]
    assert ws.freeze_panes == "A2"

    expected_headers = [
        "研究编号",
        "备注",
        "入组日期",
        "访视节点",
        "访视日期",
        "核对状态",
        "年龄(岁)",
        "性别",
        "合并症",
        "谷丙转氨酶(U/L)",
    ]
    assert [c.value for c in ws[1]] == expected_headers
    xlsx_rows = list(ws.iter_rows(min_row=2, values_only=True))
    assert len(xlsx_rows) == 4
    statuses = [(r[0], r[3], r[5]) for r in xlsx_rows]
    assert statuses == [
        ("CASE-001", "基线", "已核对"),
        ("CASE-001", "3个月", "待核对"),
        ("CASE-001", "计划外", "待提取"),
        ("CASE-002", "基线", "待提取"),
    ]

    decoded = csv_bytes.decode("utf-8-sig")
    csv_rows = list(csv.reader(StringIO(decoded)))
    assert csv_rows[0] == expected_headers
    assert len(csv_rows) == 5
    assert csv_rows[1][3] == "基线"
    assert csv_rows[1][5] == "已核对"
    assert csv_rows[1][8] == "高血压; 糖尿病"
    assert csv_rows[2][9] == "-3.5"


def test_export_wide_csv(temp_data_dir):
    from app.db import get_connection
    from app.services.exporter import export_study_data

    seeded = _seed_export_study(temp_data_dir)
    with get_connection() as conn:
        csv_bytes, csv_mime, csv_name = export_study_data(
            conn, study_id=seeded["study_id"], fmt="csv", layout="wide", status="all"
        )

    assert csv_bytes.startswith(b"\xef\xbb\xbf")
    assert csv_mime.startswith("text/csv")
    assert csv_name.endswith(".csv")

    rows = list(csv.reader(StringIO(csv_bytes.decode("utf-8-sig"))))
    assert len(rows) == 3
    row1 = dict(zip(rows[0], rows[1]))
    assert row1["研究编号"] == "CASE-001"
    assert row1["基线_合并症"] == "高血压; 糖尿病"
    assert row1["3个月_谷丙转氨酶(U/L)"] == "-3.5"


@pytest.mark.parametrize(
    ("status", "expected_visit_names", "expected_case_codes"),
    [
        ("verified", [("CASE-001", "基线", "已核对")], ["CASE-001"]),
        ("pending_review", [("CASE-001", "3个月", "待核对")], ["CASE-001"]),
        (
            "pending_extract",
            [("CASE-001", "计划外", "待提取"), ("CASE-002", "基线", "待提取")],
            ["CASE-001", "CASE-002"],
        ),
    ],
)
def test_export_status_filtering(
    temp_data_dir, status, expected_visit_names, expected_case_codes
):
    from app.db import get_connection
    from app.services.exporter import export_study_data

    seeded = _seed_export_study(temp_data_dir)
    with get_connection() as conn:
        long_bytes, _, _ = export_study_data(
            conn, study_id=seeded["study_id"], fmt="xlsx", layout="long", status=status
        )
        wide_bytes, _, _ = export_study_data(
            conn, study_id=seeded["study_id"], fmt="xlsx", layout="wide", status=status
        )

    long_ws = load_workbook(BytesIO(long_bytes))["病例数据"]
    long_rows = list(long_ws.iter_rows(min_row=2, values_only=True))
    assert [(r[0], r[3], r[5]) for r in long_rows] == expected_visit_names

    wide_ws = load_workbook(BytesIO(wide_bytes))["病例数据"]
    wide_rows = list(wide_ws.iter_rows(min_row=2, values_only=True))
    assert [r[0] for r in wide_rows] == expected_case_codes


def test_export_empty_study_zero_patients(temp_data_dir):
    from app.db import get_connection, init_db
    from app.services.exporter import export_study_data

    init_db()
    with get_connection() as conn:
        study_id = conn.execute(
            "INSERT INTO studies (name, visit_template) VALUES (?, ?)",
            ("空队列", json.dumps(["基线"], ensure_ascii=False)),
        ).lastrowid
        conn.execute(
            """
            INSERT INTO crf_fields (study_id, field_key, label, field_type, unit, sort_order)
            VALUES (?, 'hgb', '血红蛋白', 'number', 'g/L', 1)
            """,
            (study_id,),
        )
        conn.commit()

        wide_xlsx, _, _ = export_study_data(conn, study_id=study_id, fmt="xlsx", layout="wide")
        long_xlsx, _, _ = export_study_data(conn, study_id=study_id, fmt="xlsx", layout="long")
        wide_csv, _, _ = export_study_data(conn, study_id=study_id, fmt="csv", layout="wide")

    wb_wide = load_workbook(BytesIO(wide_xlsx))
    assert wb_wide.sheetnames == ["病例数据", "数据字典"]
    assert [c.value for c in wb_wide["病例数据"][1]] == [
        "研究编号",
        "备注",
        "入组日期",
        "基线_访视日期",
        "基线_血红蛋白(g/L)",
    ]
    assert list(wb_wide["病例数据"].iter_rows(min_row=2, values_only=True)) == []
    assert len(list(wb_wide["数据字典"].iter_rows(min_row=2, values_only=True))) == 1

    wb_long = load_workbook(BytesIO(long_xlsx))
    assert [c.value for c in wb_long["病例数据"][1]] == [
        "研究编号",
        "备注",
        "入组日期",
        "访视节点",
        "访视日期",
        "核对状态",
        "血红蛋白(g/L)",
    ]
    assert list(wb_long["病例数据"].iter_rows(min_row=2, values_only=True)) == []

    assert wide_csv.startswith(b"\xef\xbb\xbf")
    csv_rows = list(csv.reader(StringIO(wide_csv.decode("utf-8-sig"))))
    assert len(csv_rows) == 1


def test_export_formula_injection_protection(temp_data_dir):
    from app.db import get_connection, init_db
    from app.services.exporter import export_study_data

    init_db()
    with get_connection() as conn:
        study_id = conn.execute(
            "INSERT INTO studies (name) VALUES ('安全测试')",
        ).lastrowid
        f_note = conn.execute(
            "INSERT INTO crf_fields (study_id, field_key, label, field_type, sort_order) VALUES (?, 'txt', '文本', 'text', 1)",
            (study_id,),
        ).lastrowid
        f_num = conn.execute(
            "INSERT INTO crf_fields (study_id, field_key, label, field_type, sort_order) VALUES (?, 'num', '数值', 'number', 2)",
            (study_id,),
        ).lastrowid
        pid = conn.execute(
            "INSERT INTO patients (study_id, case_code, note) VALUES (?, '=CASE-1', '+danger')",
            (study_id,),
        ).lastrowid
        vid = conn.execute(
            "INSERT INTO visits (patient_id, visit_name, visit_date, status) VALUES (?, '基线', '2026-01-01', 'verified')",
            (pid,),
        ).lastrowid
        conn.execute(
            "INSERT INTO field_values (visit_id, field_id, value) VALUES (?, ?, '@SUM(1+1)')",
            (vid, f_note),
        )
        conn.execute(
            "INSERT INTO field_values (visit_id, field_id, value) VALUES (?, ?, '-12.5')",
            (vid, f_num),
        )
        conn.commit()

        xlsx_bytes, _, _ = export_study_data(conn, study_id=study_id, fmt="xlsx", layout="long")
        csv_bytes, _, _ = export_study_data(conn, study_id=study_id, fmt="csv", layout="long")

    ws = load_workbook(BytesIO(xlsx_bytes))["病例数据"]
    row = next(ws.iter_rows(min_row=2, values_only=True))
    assert row[0] == "'=CASE-1"
    assert row[1] == "'+danger"
    assert row[6] == "'@SUM(1+1)"
    assert row[7] == "-12.5"

    csv_rows = list(csv.reader(StringIO(csv_bytes.decode("utf-8-sig"))))
    assert csv_rows[1][0] == "'=CASE-1"
    assert csv_rows[1][1] == "'+danger"
    assert csv_rows[1][6] == "'@SUM(1+1)"
    assert csv_rows[1][7] == "-12.5"


def test_export_invalid_inputs_raise_value_error(temp_data_dir):
    from app.db import get_connection
    from app.services.exporter import export_study_data

    seeded = _seed_export_study(temp_data_dir)
    with get_connection() as conn:
        with pytest.raises(ValueError, match="Study"):
            export_study_data(conn, study_id=999999)
        with pytest.raises(ValueError, match="fmt"):
            export_study_data(conn, study_id=seeded["study_id"], fmt="pdf")
        with pytest.raises(ValueError, match="layout"):
            export_study_data(conn, study_id=seeded["study_id"], layout="tall")
        with pytest.raises(ValueError, match="status"):
            export_study_data(conn, study_id=seeded["study_id"], status="unknown")


@pytest.mark.parametrize(
    ("raw_multiselect", "expected_export"),
    [
        ("[]", ""),
        ("null", ""),
        ("[null]", ""),
        ('[""]', ""),
        ("非JSON文本", "非JSON文本"),
    ],
)
def test_export_multiselect_edge_values(temp_data_dir, raw_multiselect, expected_export):
    from app.db import get_connection, init_db
    from app.services.exporter import export_study_data

    init_db()
    with get_connection() as conn:
        study_id = conn.execute(
            "INSERT INTO studies (name) VALUES ('多选边界')"
        ).lastrowid
        fid = conn.execute(
            """
            INSERT INTO crf_fields (study_id, field_key, label, field_type, sort_order)
            VALUES (?, 'tags', '标签', 'multiselect', 1)
            """,
            (study_id,),
        ).lastrowid
        pid = conn.execute(
            "INSERT INTO patients (study_id, case_code) VALUES (?, 'P-01')",
            (study_id,),
        ).lastrowid
        vid = conn.execute(
            "INSERT INTO visits (patient_id, visit_name, visit_date) VALUES (?, '基线', '2026-01-01')",
            (pid,),
        ).lastrowid
        conn.execute(
            "INSERT INTO field_values (visit_id, field_id, value) VALUES (?, ?, ?)",
            (vid, fid, raw_multiselect),
        )
        conn.commit()

        xlsx_bytes, _, _ = export_study_data(conn, study_id=study_id, fmt="xlsx", layout="long")
        csv_bytes, _, _ = export_study_data(conn, study_id=study_id, fmt="csv", layout="long")

    ws = load_workbook(BytesIO(xlsx_bytes))["病例数据"]
    row = next(ws.iter_rows(min_row=2, values_only=True))
    assert (row[6] or "") == expected_export

    csv_rows = list(csv.reader(StringIO(csv_bytes.decode("utf-8-sig"))))
    assert csv_rows[1][6] == expected_export


def test_export_malformed_json_options_and_visit_template(temp_data_dir):
    from app.db import get_connection, init_db
    from app.services.exporter import export_study_data

    init_db()
    with get_connection() as conn:
        study_id = conn.execute(
            "INSERT INTO studies (name, visit_template) VALUES (?, ?)",
            ("异常JSON", "{bad-json"),
        ).lastrowid
        conn.execute(
            """
            INSERT INTO crf_fields (study_id, field_key, label, field_type, options, sort_order)
            VALUES (?, 'opt_field', '选项', 'select', '{not-json', 1)
            """,
            (study_id,),
        )
        conn.commit()

        xlsx_bytes, _, _ = export_study_data(conn, study_id=study_id, fmt="xlsx", layout="wide")

    wb = load_workbook(BytesIO(xlsx_bytes))
    assert [c.value for c in wb["病例数据"][1]] == [
        "研究编号",
        "备注",
        "入组日期",
        "基线_访视日期",
        "基线_选项",
    ]
    dict_row = next(wb["数据字典"].iter_rows(min_row=2, values_only=True))
    assert dict_row[5] == "{not-json"


def test_export_zero_fields_study(temp_data_dir):
    from app.db import get_connection, init_db
    from app.services.exporter import export_study_data

    init_db()
    with get_connection() as conn:
        study_id = conn.execute(
            "INSERT INTO studies (name, visit_template) VALUES (?, ?)",
            ("无字段队列", json.dumps(["基线"], ensure_ascii=False)),
        ).lastrowid
        pid = conn.execute(
            "INSERT INTO patients (study_id, case_code, enrolled_at) VALUES (?, 'P-01', '2026-01-01')",
            (study_id,),
        ).lastrowid
        conn.execute(
            "INSERT INTO visits (patient_id, visit_name, visit_date, status) VALUES (?, '基线', '2026-01-02', 'verified')",
            (pid,),
        )
        conn.commit()

        wide_bytes, _, _ = export_study_data(conn, study_id=study_id, fmt="xlsx", layout="wide")
        long_bytes, _, _ = export_study_data(conn, study_id=study_id, fmt="xlsx", layout="long")

    wb_wide = load_workbook(BytesIO(wide_bytes))
    assert [c.value for c in wb_wide["病例数据"][1]] == [
        "研究编号",
        "备注",
        "入组日期",
        "基线_访视日期",
    ]
    assert list(wb_wide["数据字典"].iter_rows(min_row=2, values_only=True)) == []

    wb_long = load_workbook(BytesIO(long_bytes))
    assert [c.value for c in wb_long["病例数据"][1]] == [
        "研究编号",
        "备注",
        "入组日期",
        "访视节点",
        "访视日期",
        "核对状态",
    ]
    long_row = next(wb_long["病例数据"].iter_rows(min_row=2, values_only=True))
    assert list(long_row) == ["P-01", None, "2026-01-01", "基线", "2026-01-02", "已核对"]


def test_export_formula_xml_control_chars_headers_and_filename_fallback(temp_data_dir):
    from app.db import get_connection, init_db
    from app.services.exporter import export_study_data

    init_db()
    with get_connection() as conn:
        study_id = conn.execute(
            "INSERT INTO studies (name, visit_template) VALUES (?, ?)",
            ("///", json.dumps(["=EVIL"], ensure_ascii=False)),
        ).lastrowid
        f_bad_header = conn.execute(
            "INSERT INTO crf_fields (study_id, field_key, label, field_type, sort_order) VALUES (?, 'bad', '+BAD', 'text', 1)",
            (study_id,),
        ).lastrowid
        f_xml = conn.execute(
            "INSERT INTO crf_fields (study_id, field_key, label, field_type, sort_order) VALUES (?, 'xml', '控制符', 'text', 2)",
            (study_id,),
        ).lastrowid
        pid = conn.execute(
            "INSERT INTO patients (study_id, case_code, note) VALUES (?, ?, ?)",
            (study_id, "-1+1", "\t=1"),
        ).lastrowid
        vid = conn.execute(
            "INSERT INTO visits (patient_id, visit_name, visit_date, status) VALUES (?, ?, '2026-01-01', 'verified')",
            (pid, "=EVIL"),
        ).lastrowid
        conn.execute(
            "INSERT INTO field_values (visit_id, field_id, value) VALUES (?, ?, ?)",
            (vid, f_bad_header, "abc\x00\x0b\x1fdef"),
        )
        conn.execute(
            "INSERT INTO field_values (visit_id, field_id, value) VALUES (?, ?, ?)",
            (vid, f_xml, "\x00=1+1"),
        )
        conn.commit()

        wide_bytes, _, wide_filename = export_study_data(
            conn, study_id=study_id, fmt="xlsx", layout="wide"
        )
        long_bytes, _, long_filename = export_study_data(
            conn, study_id=study_id, fmt="csv", layout="long"
        )

    assert wide_filename == f"study_{study_id}_wide.xlsx"
    assert long_filename == f"study_{study_id}_long.csv"

    wb = load_workbook(BytesIO(wide_bytes))
    ws = wb["病例数据"]
    headers = [c.value for c in ws[1]]
    assert headers[3] == "'=EVIL_访视日期"
    assert headers[4] == "'=EVIL_+BAD"

    row = next(ws.iter_rows(min_row=2, values_only=True))
    assert row[0] == "'-1+1"
    assert row[1] == "'\t=1"
    assert row[4] == "abcdef"
    assert row[5] == "'=1+1"

    csv_rows = list(csv.reader(StringIO(long_bytes.decode("utf-8-sig"))))
    assert csv_rows[0][6] == "'+BAD"
    assert csv_rows[1][0] == "'-1+1"
    assert csv_rows[1][1] == "'\t=1"
    assert csv_rows[1][6] == "abcdef"
    assert csv_rows[1][7] == "'=1+1"
