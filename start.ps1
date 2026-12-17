try { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8 } catch {}
$OutputEncoding = [System.Text.Encoding]::UTF8

$Root = $PSScriptRoot
Set-Location -LiteralPath $Root -ErrorAction Stop

if (-not (Test-Path ".venv\Scripts\python.exe")) {
    $PythonCmd = $null
    $PythonArgs = @()
    if (Get-Command python -ErrorAction SilentlyContinue) {
        $PythonCmd = "python"
    }
    elseif (Get-Command py -ErrorAction SilentlyContinue) {
        $PythonCmd = "py"
        $PythonArgs = @("-3")
    }
    else {
        Write-Host "未找到 Python 3（python 或 py 命令），请先安装 Python 3。" -ForegroundColor Red
        exit 1
    }

    Write-Host "[1/3] 正在创建 Python 虚拟环境..." -ForegroundColor Cyan
    & $PythonCmd @PythonArgs -m venv .venv
    if ($LASTEXITCODE -ne 0) {
        Write-Host "创建虚拟环境失败，请确认已安装 Python 3。" -ForegroundColor Red
        exit $LASTEXITCODE
    }
}

$NeedBackendDeps = -not (Test-Path ".venv\Scripts\uvicorn.exe")
if (-not $NeedBackendDeps) {
    & .\.venv\Scripts\python.exe -m uvicorn --version 2>&1 | Out-Null
    if ($LASTEXITCODE -ne 0) {
        $NeedBackendDeps = $true
    }
}
if ($NeedBackendDeps) {
    Write-Host "[1/3] 正在安装后端依赖..." -ForegroundColor Cyan
    & .\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
    if ($LASTEXITCODE -ne 0) {
        Write-Host "安装后端依赖失败。" -ForegroundColor Red
        exit $LASTEXITCODE
    }
}

if (-not (Test-Path "frontend\dist\index.html")) {
    if (-not (Get-Command npm -ErrorAction SilentlyContinue)) {
        Write-Host "未找到 npm，请先安装 Node.js 18+ 后重试。" -ForegroundColor Red
        exit 1
    }

    Write-Host "[2/3] 正在构建前端生产资源..." -ForegroundColor Cyan
    Push-Location -LiteralPath frontend -ErrorAction Stop
    try {
        if (-not (Test-Path "node_modules\.bin\vite.cmd")) {
            npm install
            if ($LASTEXITCODE -ne 0) {
                Write-Host "安装前端依赖失败。" -ForegroundColor Red
                exit $LASTEXITCODE
            }
        }
        npm run build
        if ($LASTEXITCODE -ne 0) {
            Write-Host "前端构建失败。" -ForegroundColor Red
            exit $LASTEXITCODE
        }
    }
    finally {
        Pop-Location
    }
}

$Port = if ($env:CASEVAULT_PORT -and $env:CASEVAULT_PORT.Trim()) { $env:CASEVAULT_PORT.Trim() } else { "8000" }
[int]$ParsedPort = 0
if (-not [int]::TryParse($Port, [ref]$ParsedPort) -or $ParsedPort -lt 1 -or $ParsedPort -gt 65535) {
    Write-Host "CASEVAULT_PORT 无效: '$Port'，请输入 1 到 65535 之间的整数。" -ForegroundColor Red
    exit 1
}
$Port = [string]$ParsedPort
$env:CASEVAULT_PORT = $Port

$LanIps = @()
try {
    $LanIps = @(
        Get-NetIPAddress -AddressFamily IPv4 -AddressState Preferred -ErrorAction SilentlyContinue |
            Where-Object {
                $_.IPAddress -and
                $_.IPAddress -notlike "127.*" -and
                $_.IPAddress -notlike "169.254.*"
            } |
            Select-Object -ExpandProperty IPAddress -Unique
    )
}
catch {
    $LanIps = @()
}

Write-Host ""
Write-Host "=== CaseVault 病例采集助手已就绪 ===" -ForegroundColor Green
Write-Host "电脑本机访问: http://127.0.0.1:$Port"
foreach ($ip in $LanIps) {
    Write-Host "手机局域网访问: http://${ip}:$Port" -ForegroundColor Yellow
}
Write-Host "按 Ctrl+C 停止服务"
Write-Host ""

$env:PYTHONPATH = Join-Path $Root "backend"
& .\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port $Port
exit $LASTEXITCODE
