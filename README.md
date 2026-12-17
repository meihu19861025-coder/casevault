# CaseVault · 病例采集助手

面向临床医生与小型科研课题组的本地优先病例采集工具：支持手机局域网拍照上传、浏览器端侧不可逆涂黑脱敏、OpenAI 兼容多模态大模型结构化提取、人机分屏核对及 CSV / Excel 导出（响应式 Web / PWA）。

## Windows 一键启动

双击项目根目录的 `start.bat`，或在 PowerShell 中运行：

```powershell
.\start.ps1
```

脚本首次运行时会自动完成：
1. 检查并创建 `.venv` 虚拟环境，安装 `backend\requirements.txt` 依赖；
2. 若缺少 `frontend\dist\index.html`，自动安装前端依赖并执行 `npm run build`；
3. 启动 FastAPI / Uvicorn 服务，并输出本机访问地址与局域网手机扫码地址。

启动后在浏览器打开 `http://127.0.0.1:8000`（Windows 防火墙首次弹窗时请允许 Python 访问专用网络）。

### 环境变量

| 变量名 | 默认值 | 说明 |
| --- | --- | --- |
| `CASEVAULT_PORT` | `8000` | 服务监听端口（1–65535），`start.ps1` 会同步该值给后端 `/api/network-info` 以保证二维码端口一致 |
| `CASEVAULT_DATA_DIR` | `./data` | 本地数据目录，存放 `casevault.db` 与 `uploads/` |

示例（自定义端口与数据目录）：

```powershell
$env:CASEVAULT_PORT = "8080"
$env:CASEVAULT_DATA_DIR = "D:\CaseVaultData"
.\start.ps1
```

## 局域网手机拍照与 PWA

1. 确保手机与运行 CaseVault 的电脑连接同一局域网 / Wi-Fi。
2. 点击页面右上角 **「连接手机」**（或在 **「设置」** 页面查看二维码），使用手机扫码即可直达当前采集页面。
3. 在手机浏览器中可通过 **「添加到主屏幕」** 将 CaseVault 安装为 PWA 应用。
4. **HTTP 局域网相机提示**：局域网通常通过 `http://<LAN-IP>:8000` 访问，部分手机浏览器在非 HTTPS 来源下会限制网页内嵌相机 API；CaseVault 采用原生拍照与相册选图双入口，若个别机型浏览器无法直接拉起系统相机，请使用 **「相册选图」** 上传已拍摄照片。

## 多模态 AI 配置（OpenAI 兼容）

进入 **「设置」** 页面即可配置视觉模型，支持任意 OpenAI 兼容 `/chat/completions` 多模态接口：

- **通义千问 DashScope**：`https://dashscope.aliyuncs.com/compatible-mode/v1`（如 `qwen-vl-max`）
- **OpenAI 官方**：`https://api.openai.com/v1`（如 `gpt-4o`）
- **本地 Ollama**：`http://127.0.0.1:11434/v1`（如 `qwen2.5vl:7b`，无需 API Key 可留空）
- **自定义兼容端点**：填写自建 vLLM / LM Studio / 中转服务的 `Base URL`、`API Key` 与 `Model Name`

填好参数后可先点击 **「测试 AI 连通性」** 验证接口可用性，再保存设置；同时可在设置中启用 **「局域网访问口令」** 保护同网段访问安全。

## 本地存储与端侧隐私脱敏

- **本地数据存储**：病例结构化数据保存于 `data/casevault.db`（SQLite），上传影像保存于 `data/uploads/`，全部数据留存在本机。
- **端侧涂黑脱敏**：上传图片前会先打开 **「隐私脱敏涂黑」** Canvas 画板（支持矩形框选涂黑与画笔涂抹），并在浏览器本地渲染为不可逆纯黑遮盖图像后再上传。默认开启 **「仅保留脱敏图」**（可在设置中调整默认开关），开启时未脱敏原图不会上传落盘。

## 开发测试与构建

在 Windows PowerShell 5.1 中运行后端测试与前端构建检查：

```powershell
# 后端单元测试与集成测试
.\.venv\Scripts\python.exe -m pytest backend\tests -v

# 前端类型检查与生产构建
cd frontend; npx tsc -p tsconfig.app.json --noEmit; npm run build; cd ..
```
