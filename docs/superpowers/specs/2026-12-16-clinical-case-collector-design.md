# CaseVault（病例采集助手）设计规格说明书

**日期**：2026-12-16  
**状态**：待用户审阅确认  
**目标形态**：响应式 Web 应用 / PWA（单进程本地或局域网运行，手机拍照采集 + 电脑校对导出）

---

## 1. 产品定位与范围（MVP Scope & Non-Goals）

### 1.1 产品定位
CaseVault 是一款面向**个人临床医生与小型科研课题组**的病例拍照采集与结构化提取软件（对标“白塔数据 / 白色巨塔”核心采集体验），打通「**自定义科研病例表（eCRF） → 手机/电脑拍照与涂黑脱敏 → 视觉大模型 AI 结构化提取 → 原图对照核对与冲突裁决 → 一键导出科研表格**」的完整闭环。

### 1.2 第一阶段核心目标（In-Scope）
1. **课题与自定义 eCRF 模板**：多课题隔离、自定义访视节点模板（默认含“基线”）、自定义分区与字段（含 AI 同义词提示 `ai_hint`），内置常用临床模板一键套用。
2. **患者与访视管理**：按「课题 → 患者 → 访视节点」组织数据；新建患者自动创建默认“基线”访视，兼顾横断面单次采集与纵向随访；支持状态流转与检索。
3. **拍照/传图与不可逆本地脱敏**：移动端调用系统原生相机连续拍照，电脑端支持拖拽批量上传；上传前通过 Canvas 涂黑姓名、住院号等敏感区域，默认仅保留脱敏后图片。
4. **通用 OpenAI 兼容多模态 AI 提取**：支持配置任意 OpenAI 兼容接口（云端视觉大模型或本地 Ollama），逐图提取并自动合并填充，冲突值暂存人工裁决，字段可点击定位来源照片。
5. **双栏核对台与科研导出**：电脑端左右分栏（左图右表）、手机端上下切换；支持导出 **宽表 / 长表 Excel（`.xlsx`）**（含「数据字典」Sheet）及 **CSV**；提供局域网扫码访问与可选访问口令。

### 1.3 明确不纳入 v1 的范围（Out of Scope / Non-Goals）
为保证个人与小课题组场景快速落地，以下能力明确不作为第一阶段实现目标：
- 多租户账号体系与多中心复杂 RBAC 权限审批流；
- 患者端小程序、短信/微信自动随访触达与问卷推送；
- 医院 HIS / LIS / PACS 系统内网接口直连；
- 医学影像 DICOM 专业阅片器（当前仅处理普通图像格式如 JPG/PNG/WebP/HEIC 转换后的浏览器可读图像）；
- 统计检验引擎（如自动跑 t 检验/Cox 回归，v1 专注产出干净、可分析的长/宽表 Excel）。

---

## 2. 核心业务流程与页面设计

系统共包含 **5 个核心视图**，基于响应式栅格设计，在手机端（`< 768px`）优先保障单手拍照与快速浏览，在桌面端（`>= 1024px`）突出分栏核对与批量管理效率。

### 2.1 课题列表与新建页（`/`）
- 展示所有课题卡片：课题名称、描述、已配置字段数、患者总数、待核对访视数。
- **新建课题弹窗**：
  - 填写课题名称、简介、默认访视节点列表（默认预填 `["基线"]`，可增删如 `["术前", "术后1月", "术后3月"]`）。
  - 可选**一键套用内置临床模板**：
    1. *空白模板*：仅空课题，自行添加字段。
    2. *住院病例通用模板*：预置「基本信息」「血常规」「肝肾功生化」「出院/影像摘要」4 个分区共约 20 个常用字段（含单位与 `ai_hint`）。
    3. *肿瘤随访精简模板*：预置肿瘤分期、病理类型、肿瘤标志物、治疗方案与随访结局字段。
- 顶部导航提供「连接手机」按钮（弹出本机局域网访问 URL 与二维码）与「设置」入口。

### 2.2 eCRF 模板配置器（`/studies/:studyId/schema`）
- **默认访视模板管理**：增删改课题默认访视节点及顺序（仅影响后续新建患者或一键补齐，不破坏已有访视）。
- **表单分区与字段管理**：
  - 支持按分区（`section`，如“基本信息”“血常规”）分组展示和排序（上移/下移或拖拽排序）。
  - 字段属性：`field_key`（自动生成或手动修改的英文/下划线键名，导出列名基础）、`label`（中文显示名）、`field_type`（`text` | `number` | `date` | `select` | `multiselect` | `textarea`）、`unit`（单位，如 `g/L`、`U/L`）、`options`（单选/多选选项数组）、`ai_hint`（同义词/别名/提取要求，如 `"ALT、丙氨酸氨基转移酶，只取数值"`）。
  - **字段软删除机制**：停用字段将 `is_active` 置为 `0`，界面默认隐藏但数据库保留历史值和列溯源，可随时恢复或彻底清理无数据字段。

### 2.3 患者与访视列表页（`/studies/:studyId/patients`）
- **列表与筛选**：
  - 支持按 `case_code`（研究编号，如 `CASE-001`）、脱敏备注关键词搜索，以及按访视状态（`全部` / `待提取` / `待核对` / `已核对`）筛选。
  - 桌面端以表格展示患者编号、备注、入组日期、各访视节点状态标签；手机端以紧凑卡片展示。
- **快捷操作**：
  - 「新建患者」：只需输入 `case_code`（支持自动递增建议如 `CASE-001`）与可选脱敏备注、入组日期，提交后后端**自动按课题 `visit_template` 生成默认访视**（至少生成 1 个“基线”访视）。
  - 点击任意患者的某次访视直接进入「采集与核对台」；也可在患者行点击「+ 新增访视」追加随访节点。
  - 顶部提供「导出数据」按钮，打开导出选项弹窗（宽表/长表、`.xlsx` / `.csv`、状态过滤）。

### 2.4 访视采集与双栏核对台（`/visits/:visitId`）
这是整个系统的核心工作区。桌面端采用 **左（50% 图片区）右（50% 表单区）固定分栏**；手机端采用顶部 **「拍照与图片」/「表单核对」Tab 切换**。

1. **拍照与传图流程**：
   - 手机端点击主按钮「拍照采集」，触发 `<input type="file" accept="image/*" capture="environment" multiple>`，直接调用系统原生相机拍摄高分辨率病历/化验单；另设「从相册选择」入口。
   - 电脑端支持点击选择或拖拽多张本地图片进入待上传队列。
2. **本地隐私脱敏画板（`RedactionCanvas`）**：
   - 选中图片后进入预览与打码队列，可逐张用手指/鼠标涂抹矩形或画笔路径遮挡姓名、住院号、身份证号、条形码/二维码等敏感信息；支持撤销上一步、重置原图或跳过打码。
   - 画板默认勾选 **「仅保留脱敏图」**（与全局设置联动）：导出图片时将纯黑像素（`#000000`）不可逆绘制到图像像素矩阵中生成新 JPEG Blob 上传，未打码原图不发送到服务器也不落盘。
3. **AI 提取与逐图溯源**：
   - 支持单张图片点击「AI 提取」或点击「全部未提取图片一键提取」。
   - 图片列表显示每张图的提取状态徽章：`pending（待提取）`、`processing（提取中）`、`done（已完成）`、`failed（失败，可重试）`。
   - **字段溯源定位**：右侧表单中 AI 填充的字段显示浅蓝标记与「AI · 图N」角标，点击该角标或聚焦字段提示按钮时，左侧看图器自动切换至对应 `source_image_id` 的图片并支持滚轮/双指缩放、90° 旋转。
4. **冲突值高亮与核对流转**：
   - 若多张图片提取出同一字段的不同数值，该字段以琥珀色高亮显示冲突提示：「当前值：`45`（图1）｜ 新识别：`52`（图2）」，提供 **[采纳新值]** 与 **[保留当前]** 两个一键按钮。
   - 访视状态标签支持手动切换为 `已核对`（当仍存在未解决冲突时，界面给出明显提示确认是否强制完成）。

### 2.5 设置与连接手机页（`/settings`）
- **AI 模型配置**：`base_url`（如 `https://api.openai.com/v1`、`https://dashscope.aliyuncs.com/compatible-mode/v1`、`http://127.0.0.1:11434/v1`）、`api_key`（后端存储，前端只回显掩码如 `sk-****1234`，留空提交表示不修改已有 Key）、`model_name`（如 `qwen-vl-max`、`gemini-2.5-flash`、`gpt-4o`）。提供 **「测试连接」** 按钮，向模型发送极简探测请求并返回连通性与延迟结果。
- **采集与隐私默认配置**：`max_image_edge`（默认 `2048` px）、`save_redacted_only`（默认 `true`）、`access_passcode`（可选轻量访问口令，留空则免密）。
- **局域网手机连接面板**：展示本机局域网可访问的 HTTP 地址（如 `http://192.168.1.25:8000`）及前端直接生成的二维码 SVG，方便手机微信/浏览器扫码打开并添加到主屏幕（PWA）。

---

## 3. 数据模型（SQLite Schema）

数据库文件存放于 `data/casevault.db`，连接时统一开启 `PRAGMA foreign_keys = ON;` 与 `PRAGMA journal_mode = WAL;`。

```sql
-- 1. 课题表
CREATE TABLE IF NOT EXISTS studies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    visit_template TEXT NOT NULL DEFAULT '["基线"]', -- JSON 数组，如 ["基线", "术后1月"]
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 2. eCRF 字段定义表
CREATE TABLE IF NOT EXISTS crf_fields (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    study_id INTEGER NOT NULL,
    section TEXT NOT NULL DEFAULT '基本信息',
    field_key TEXT NOT NULL,
    label TEXT NOT NULL,
    field_type TEXT NOT NULL CHECK (field_type IN ('text', 'number', 'date', 'select', 'multiselect', 'textarea')),
    unit TEXT NOT NULL DEFAULT '',
    options TEXT NOT NULL DEFAULT '[]',              -- JSON 字符串数组，仅 select/multiselect 使用
    ai_hint TEXT NOT NULL DEFAULT '',              -- 同义词/提取规则说明
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (study_id) REFERENCES studies(id) ON DELETE CASCADE,
    UNIQUE (study_id, field_key)
);

-- 3. 患者表
CREATE TABLE IF NOT EXISTS patients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    study_id INTEGER NOT NULL,
    case_code TEXT NOT NULL,                       -- 匿名研究编号，如 CASE-001
    note TEXT NOT NULL DEFAULT '',                 -- 脱敏备注
    enrolled_at TEXT NOT NULL DEFAULT (date('now', 'localtime')),
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (study_id) REFERENCES studies(id) ON DELETE CASCADE,
    UNIQUE (study_id, case_code)
);

-- 4. 访视节点表
CREATE TABLE IF NOT EXISTS visits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_id INTEGER NOT NULL,
    visit_name TEXT NOT NULL DEFAULT '基线',
    visit_date TEXT NOT NULL DEFAULT (date('now', 'localtime')),
    sort_order INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending_extract'
        CHECK (status IN ('pending_extract', 'pending_review', 'verified')),
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE
);

-- 5. 病历照片表
CREATE TABLE IF NOT EXISTS visit_images (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    visit_id INTEGER NOT NULL,
    file_path TEXT NOT NULL,                       -- 相对于 data/uploads/ 的路径
    original_filename TEXT NOT NULL DEFAULT '',
    is_redacted INTEGER NOT NULL DEFAULT 1 CHECK (is_redacted IN (0, 1)),
    ocr_status TEXT NOT NULL DEFAULT 'pending'
        CHECK (ocr_status IN ('pending', 'processing', 'done', 'failed')),
    ocr_error TEXT NOT NULL DEFAULT '',
    raw_ai_response TEXT NOT NULL DEFAULT '',      -- 最近一次 AI 原始 JSON/文本，便于溯源
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (visit_id) REFERENCES visits(id) ON DELETE CASCADE
);

-- 6. 病例字段值与溯源/冲突表
CREATE TABLE IF NOT EXISTS field_values (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    visit_id INTEGER NOT NULL,
    field_id INTEGER NOT NULL,
    value TEXT NOT NULL DEFAULT '',                -- multiselect 存 JSON 字符串数组；空值存 ''
    source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('ai', 'manual')),
    source_image_id INTEGER NULL,
    confidence TEXT NOT NULL DEFAULT '' CHECK (confidence IN ('', 'high', 'medium', 'low')),
    evidence TEXT NOT NULL DEFAULT '',             -- AI 返回的原文片段依据
    conflict_value TEXT NULL,                      -- 待裁决冲突新值（NULL 表示无冲突）
    conflict_image_id INTEGER NULL,
    conflict_confidence TEXT NOT NULL DEFAULT '' CHECK (conflict_confidence IN ('', 'high', 'medium', 'low')),
    conflict_evidence TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (visit_id) REFERENCES visits(id) ON DELETE CASCADE,
    FOREIGN KEY (field_id) REFERENCES crf_fields(id) ON DELETE CASCADE,
    FOREIGN KEY (source_image_id) REFERENCES visit_images(id) ON DELETE SET NULL,
    FOREIGN KEY (conflict_image_id) REFERENCES visit_images(id) ON DELETE SET NULL,
    UNIQUE (visit_id, field_id)
);

-- 7. 应用配置表（单行 key-value 存储）
CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX IF NOT EXISTS idx_crf_fields_study_order ON crf_fields(study_id, is_active, sort_order);
CREATE INDEX IF NOT EXISTS idx_patients_study_code ON patients(study_id, case_code);
CREATE INDEX IF NOT EXISTS idx_visits_patient_order ON visits(patient_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_visit_images_visit ON visit_images(visit_id);
CREATE INDEX IF NOT EXISTS idx_field_values_visit ON field_values(visit_id);
```

### 字段状态与图片删除时的溯源行为
- 当用户删除某张 `visit_images` 时，外键 `ON DELETE SET NULL` 自动将引用该图的 `source_image_id` 置空，已保存的病例值保留；同时删除逻辑会在删图前将 `conflict_image_id` 指向该图的记录清空其 `conflict_value`、`conflict_confidence`、`conflict_evidence` 与 `conflict_image_id`，避免残留无来源的悬空冲突。
- `app_settings` 预置键名：`ai_base_url`、`ai_api_key`、`ai_model_name`、`max_image_edge`（默认 `"2048"`）、`save_redacted_only`（默认 `"true"`）、`access_passcode`（默认 `""`）。

---

## 4. REST API 契约

所有接口统一前缀 `/api`，返回 JSON（文件下载和图片二进制流除外）。当设置了 `access_passcode` 时，除 `/api/health` 与 `/api/auth/login` 外，所有 `/api/*` 请求须携带 `X-Access-Token` 请求头或 `casevault_token` Cookie，未授权返回 `401`。

### 4.1 系统、设置与认证
| 方法 | 路径 | 说明 |
| :--- | :--- | :--- |
| `GET` | `/api/health` | 健康检查，返回是否启用了口令保护 `passcode_required` |
| `POST` | `/api/auth/login` | 提交 `{ "passcode": "..." }`，校验通过设置 Cookie 并返回 token |
| `GET` | `/api/network-info` | 返回本机检测到的局域网 IPv4 访问 URL 列表与当前端口（供生成扫码二维码） |
| `GET` | `/api/settings` | 读取系统配置（`ai_api_key` 掩码返回，如 `sk-****abcd`，同时返回 `has_api_key: bool`） |
| `PUT` | `/api/settings` | 更新系统配置（若 `ai_api_key` 为空或保留掩码格式则不覆盖原有密钥） |
| `POST` | `/api/settings/test-ai` | 使用已保存配置或临时传入的配置向多模态模型发连通性测试请求 |

### 4.2 课题与 eCRF 模板
| 方法 | 路径 | 说明 |
| :--- | :--- | :--- |
| `GET` | `/api/templates/presets` | 获取内置临床模板清单（空白 / 住院病例通用 / 肿瘤随访精简） |
| `GET` | `/api/studies` | 获取课题列表及统计计数（字段数、患者数、待核对访视数） |
| `POST` | `/api/studies` | 创建课题，支持传入 `preset_id` 自动初始化字段 |
| `GET` | `/api/studies/{study_id}` | 获取课题详情、当前 `visit_template` 与启用字段列表 |
| `PATCH` | `/api/studies/{study_id}` | 修改课题名称、描述、`visit_template` |
| `DELETE` | `/api/studies/{study_id}` | 删除课题及其关联患者/访视/图片文件 |
| `GET` | `/api/studies/{study_id}/fields?include_inactive=false` | 查询课题字段列表 |
| `POST` | `/api/studies/{study_id}/fields` | 新增字段 |
| `PATCH` | `/api/fields/{field_id}` | 修改字段定义、排序、恢复启用或软删除（`is_active=0`） |
| `PUT` | `/api/studies/{study_id}/fields/reorder` | 批量更新字段 `sort_order` |

### 4.3 患者与访视
| 方法 | 路径 | 说明 |
| :--- | :--- | :--- |
| `GET` | `/api/studies/{study_id}/patients?q=&status=` | 搜索患者列表（含名下各访视摘要） |
| `POST` | `/api/studies/{study_id}/patients` | 创建患者，并按课题 `visit_template` 自动创建默认访视（至少 1 个“基线”） |
| `PATCH` | `/api/patients/{patient_id}` | 更新患者 `case_code`、备注、入组日期 |
| `DELETE` | `/api/patients/{patient_id}` | 删除患者及关联访视与图片 |
| `POST` | `/api/patients/{patient_id}/visits` | 为患者新增一次访视节点 |
| `GET` | `/api/visits/{visit_id}` | 获取访视详情（含患者信息、所属课题启用字段、已上传图片列表、当前 `field_values` 映射） |
| `PATCH` | `/api/visits/{visit_id}` | 更新访视名称、访视日期或状态（`pending_extract` / `pending_review` / `verified`） |
| `DELETE` | `/api/visits/{visit_id}` | 删除访视及关联图片 |

### 4.4 图片采集、AI 提取与字段核对
| 方法 | 路径 | 说明 |
| :--- | :--- | :--- |
| `POST` | `/api/visits/{visit_id}/images` | `multipart/form-data` 批量上传图片（附带 `is_redacted` 标记）；后端完成 EXIF 校正、压缩与落盘 |
| `GET` | `/api/images/{image_id}/file` | 返回本地存储图片文件（带缓存头与路径安全校验） |
| `DELETE` | `/api/images/{image_id}` | 删除图片记录与本地磁盘文件 |
| `POST` | `/api/visits/{visit_id}/extract` | 触发 AI 提取；请求体 `{ "image_ids": [1, 2] }`（省略则提取当前访视所有 `pending`/`failed` 图片），逐张执行提取并调用合并引擎写入 `field_values` |
| `PUT` | `/api/visits/{visit_id}/values` | 批量人工保存表单值 `{ "values": [{ "field_id": 10, "value": "..." }] }`，标记 `source='manual'` 并清除对应冲突 |
| `POST` | `/api/visits/{visit_id}/values/{field_id}/resolve` | 裁决冲突 `{ "action": "accept_conflict" \| "keep_current" }` |

### 4.5 数据导出
| 方法 | 路径 | 说明 |
| :--- | :--- | :--- |
| `GET` | `/api/studies/{study_id}/export?format=xlsx&layout=wide&status=all` | 下载课题数据：`format` 支持 `xlsx` / `csv`；`layout` 支持 `wide`（1 患者 1 行，列名为 `{visit_name}_{label}`）或 `long`（1 访视 1 行）；`xlsx` 自动附带第 2 个工作表 `数据字典` |

---

## 5. AI 多模态提取与合并引擎设计

### 5.1 图像预处理（`image_store.py`）
1. 上传文件通过白名单校验（仅允许 `image/jpeg`、`image/png`、`image/webp`，单张上限 `20 MB`）。
2. 使用 `Pillow` 的 `ImageOps.exif_transpose()` 自动纠正手机竖拍 EXIF 方向旋转问题。
3. 若图片宽高最大边超过配置阈值（`max_image_edge`，默认 `2048` px），使用 `Image.Resampling.LANCZOS` 等比缩放。
4. 统一转为 RGB 模式保存为高质量 JPEG（`quality=88`）存入 `data/uploads/<study_id>/<visit_id>/<uuid>.jpg`，同时生成内存/临时 Base64 Data URL 供多模态 API 调用。

### 5.2 防幻觉 Prompt 与结构化响应契约（`ai_extractor.py`）
后端按课题当前启用的 `crf_fields` 动态生成提取指令：
- **System Prompt 核心约束**：
  - 角色：严谨的临床科研数据录入助手。
  - **严格防幻觉规则**：只能提取图片中**清晰可见**的医学信息；未出现、被遮挡（包括黑色打码区域）或模糊无法辨认的字段**必须省略或返回 `null`**，严禁推测、计算未给出的结论或编造正常参考值。
  - 只返回合法 JSON 对象，不输出额外解释文字。
- **User Prompt**：附带当前字段定义清单（`field_key`、`label`、`field_type`、`unit`、`options`、`ai_hint`）以及待识别图片（`image_url` Base64 Data URL）。
- **期望 JSON 输出格式**：
```json
{
  "fields": [
    {
      "field_key": "alt",
      "value": "45.2",
      "confidence": "high",
      "evidence": "丙氨酸氨基转移酶(ALT): 45.2 U/L"
    }
  ]
}
```

### 5.3 跨模型解析与值规整（Parser & Normalizer）
1. 发送请求至 `{ai_base_url}/chat/completions`（默认超时 `90s`，OpenAI 兼容多模态 `image_url` 格式），先尝试解析 `choices[0].message.content`。
2. 容错剥离模型可能输出的 Markdown 代码块围栏（```` ```json ... ``` ````）及首尾说明文本，解析 `fields` 数组（若顶层直接返回 `{key: value}` 映射字典也兼容转换）。
3. 按字段类型做确定性规整：
   - `number`：提取首个合法整数或浮点数字符串（如 `"45.2 U/L"` → `"45.2"`，保留负号；若无法解析出数字则丢弃该条提取避免污染数值列）。
   - `date`：兼容 `YYYY/MM/DD`、`YYYY.MM.DD`、`YYYY年M月D日`，统一规整为 `YYYY-MM-DD`。
   - `select`：精确匹配或去空白/大小写匹配预设 `options`，若完全不在选项内则仍保留原值并在 `evidence` 中保留原文供核对，不强行丢弃有效临床描述。
   - `multiselect`：统一规范为去重后的 JSON 字符串数组。
   - `text` / `textarea`：去除首尾多余空白；`null` 或空字符串视为未提取，跳过不写入。

### 5.4 多图合并与冲突裁决规则（`merge_engine.py`）
为保证精准溯源与防止 Token 超限，批量提取时按顺序**逐张图片**调用 `ai_extractor`，每张图返回后立即经纯函数 `merge_extracted_fields()` 合并到 `field_values`：

1. **当前字段为空（无记录或 `value == ""`）**：
   - 直接写入提取结果：`value = new_val`，`source = "ai"`，`source_image_id = img_id`，`confidence`，`evidence`，`conflict_value = NULL`。
2. **当前字段非空，且归一化比较后与新值等价**（如 `"45.0"` 与 `"45"` 对 `number` 类型等价，字符串去空白后相等）：
   - 保持当前值与来源不变，不产生冲突。
3. **当前字段非空，且新值与当前值不同**：
   - **绝不静默覆盖**：保留原有 `value`、`source` 与 `source_image_id`，将新值写入 `conflict_value = new_val`、`conflict_image_id = img_id`、`conflict_confidence`、`conflict_evidence`。
4. **人工编辑与冲突裁决**：
   - 用户手动修改表单保存时，更新 `value`，设置 `source = "manual"`，`source_image_id = NULL`，并清空该字段任何待处理冲突（`conflict_value = NULL`）。
   - 用户点击「采纳新值」：将 `conflict_value` 提升为 `value`，`source = "ai"`，`source_image_id = conflict_image_id`，然后清空冲突字段。
   - 用户点击「保留当前」：保持 `value` 不变，仅清空 `conflict_*` 字段。
5. **访视状态自动推进**：
   - 图片提取成功写入至少 1 个字段或全部图片完成且当前状态为 `pending_extract` 时，访视状态自动推进为 `pending_review`（待核对）；若原状态已为 `verified`，触发新提取后自动回退为 `pending_review` 提醒复核。

---

## 6. 错误处理、隐私安全与部署运行

### 6.1 分类错误处理
| 故障场景 | 后端处理与返回状态 | 前端展示与用户操作 |
| :--- | :--- | :--- |
| 未配置 AI 地址/密钥/模型 | `400` 明确提示缺失项 | 提示并一键跳转到 `/settings` |
| API 鉴权失败（`401` / `403`） | `502` 附中文提示：API Key 无效或权限不足 | 图片标记 `failed`，提示检查密钥 |
| 上游限流（`429`）或请求超时（`90s`） | `502` / `504` 记录 `ocr_error` 并标 `failed` | 提示稍后点单图「重试」 |
| 模型不支持图片输入（`400` 视觉错误） | `400` 提示当前模型不支持多模态图像输入 | 建议切换 `qwen-vl-max` / `gpt-4o` / `gemini` 等视觉模型 |
| AI 返回无法解析的非 JSON 格式 | 记录 `raw_ai_response`，标 `failed` | 展示可展开的原始返回摘要以便排查 |
| 非法文件格式或超出大小限制 | `400` 拦截，不写入磁盘 | Toast 提示支持格式与大小上限 |

### 6.2 隐私安全设计
- **端侧不可逆脱敏**：`RedactionCanvas` 在浏览器端将涂抹区域绘制为纯黑像素后再生成上传图片；默认 `save_redacted_only = true`，未打码图片不上传、不存储。
- **密钥与路径安全**：`ai_api_key` 仅存本地 SQLite，接口永不明文回传完整密钥；图片下载接口严格校验路径位于 `data/uploads` 内，防止路径穿越。
- **可选局域网口令**：支持在设置中配置访问口令，开启后通过 HMAC-SHA256 签名 Token 校验访问，避免同局域网非授权人员误打开病例页面。

### 6.3 本地单进程启动与移动端访问
- 前端开发时使用 Vite（`5173`）代理 `/api` 到 FastAPI（`8000`）；日常运行时先构建 `frontend/dist`，由 FastAPI 通过 `StaticFiles` + SPA 回退路由直接托管全部静态资源。
- 根目录提供 `start.ps1` 与 `start.bat`：
  1. 自动检测并激活虚拟环境（不存在时自动创建并安装依赖，若 `frontend/dist` 缺失则自动执行构建）；
  2. 以 `--host 0.0.0.0 --port 8000` 启动 Uvicorn；
  3. 自动检测本机局域网 IPv4 地址并打印 `http://127.0.0.1:8000` 与 `http://<LAN_IP>:8000`，方便电脑打开及手机同 Wi-Fi 扫码使用。
- 前端配置基础 `manifest.webmanifest` 与图标，支持 iOS/Android 浏览器「添加到主屏幕」以独立全屏样式运行。

---

## 7. 项目目录结构与验证策略

### 7.1 目录结构
```text
gnz/
├── backend/
│   ├── requirements.txt
│   ├── app/
│   │   ├── __init__.py
│   │   ├── main.py              # FastAPI 应用初始化、CORS/鉴权中间件、静态资源托管
│   │   ├── config.py            # 路径常量、环境变量覆盖与运行参数
│   │   ├── db.py                # SQLite 连接上下文、建表初始化与默认配置播种
│   │   ├── schemas.py           # Pydantic 请求/响应模型
│   │   ├── presets.py           # 内置临床 eCRF 模板定义
│   │   ├── routers/
│   │   │   ├── system.py        # health / auth / network-info / settings
│   │   │   ├── studies.py       # studies & presets & crf_fields CRUD
│   │   │   ├── patients.py      # patients & visits CRUD
│   │   │   ├── images.py        # upload / file / delete
│   │   │   ├── extract.py       # AI extraction & values update & conflict resolution
│   │   │   └── export.py        # xlsx / csv export
│   │   └── services/
│   │       ├── ai_extractor.py  # OpenAI 兼容多模态请求、响应解析与类型规整
│   │       ├── merge_engine.py  # 多图合并与冲突检测纯逻辑
│   │       ├── exporter.py      # openpyxl 宽表/长表 + 数据字典 & CSV 生成
│   │       └── image_store.py   # EXIF 校正、压缩与文件安全读写
│   └── tests/
│       ├── conftest.py
│       ├── test_api_flow.py
│       ├── test_merge_engine.py
│       ├── test_ai_extractor.py
│       └── test_exporter.py
├── frontend/
│   ├── package.json
│   ├── tsconfig.json
│   ├── vite.config.ts
│   ├── public/
│   │   └── manifest.webmanifest
│   └── src/
│       ├── api/                 # API 请求封装与 TypeScript 类型定义
│       ├── components/
│       │   ├── Layout.tsx
│       │   ├── QrConnectModal.tsx
│       │   ├── RedactionCanvas.tsx
│       │   ├── ImageViewer.tsx
│       │   ├── DynamicForm.tsx
│       │   └── FieldBuilder.tsx
│       └── pages/
│           ├── StudiesPage.tsx
│           ├── StudySchemaPage.tsx
│           ├── PatientsPage.tsx
│           ├── VisitWorkspacePage.tsx
│           └── SettingsPage.tsx
├── data/                        # 运行期 SQLite 与上传图片（已加入 .gitignore）
├── docs/superpowers/specs/      # 设计文档目录
├── .gitignore
├── start.ps1
└── start.bat
```

### 7.2 验证与测试策略
1. **后端单元测试与接口集成测试（`pytest`）**：
   - `test_merge_engine.py`：验证空值写入、等价数值不冲突、差异值产生冲突、人工保存清冲突、采纳/保留冲突分支。
   - `test_ai_extractor.py`：Mock `httpx` 验证标准 JSON、Markdown 包裹 JSON、防幻觉空值过滤、数值/日期/选项清洗，以及 401/429/超时/非法 JSON 异常处理。
   - `test_exporter.py`：验证导出 `.xlsx` 的宽表列展开、长表行结构、`数据字典` Sheet 完整性及 CSV BOM UTF-8 编码（确保 Windows Excel 直接双击不乱码）。
   - `test_api_flow.py`：使用临时 SQLite 数据库测试从建课题（含预设模板）、字段软删除、新建患者自动建基线访视、上传测试图片（含 EXIF 方向验证）、冲突裁决到导出的完整 HTTP 链路。
2. **前端静态检查与构建验证**：
   - 运行 `npx tsc --noEmit` 与 `npm run build` 确保零类型错误且生产包可正确输出至 `frontend/dist`。
3. **单进程端到端冒烟测试**：
   - 启动后端服务加载 `frontend/dist`，验证首页加载、API 连通与核心业务流闭环。
