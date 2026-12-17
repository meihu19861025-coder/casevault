$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$OutputEncoding = [System.Text.Encoding]::UTF8

$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

if (-not (Test-Path ".venv\Scripts\python.exe")) {
    Write-Host "[1/3] 正在创建 Python 虚拟环境并安装后端依赖..." -ForegroundColor Cyan
    python -m venv .venv
    if ($LASTEXITCODE -ne 0) {
        Write-Host "创建虚拟环境失败，请确认已安装 Python 3。" -ForegroundColor Red
        exit $LASTEXITCODE
    }
    & .\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
    if ($LASTEXITCODE -ne 0) {
        Write-Host "安装后端依赖失败。" -ForegroundColor Red
        exit $LASTEXITCODE
    }
}

if (-not (Test-Path "frontend\dist\index.html")) {
    Write-Host "[2/3] 正在构建前端生产资源..." -ForegroundColor Cyan
    Push-Location frontend
    try {
        if (-not (Test-Path "node_modules")) {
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

$LanIps = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object {
        $_.IPAddress -and
        $_.IPAddress -notlike "127.*" -and
        $_.IPAddress -notlike "169.254.*"
    } |
    Select-Object -ExpandProperty IPAddress -Unique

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
