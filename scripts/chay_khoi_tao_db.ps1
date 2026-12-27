$ErrorActionPreference = "Stop"

Write-Host "======================================================================" -ForegroundColor Cyan
Write-Host " KHOI TAO CO SO DU LIEU LEGACY (SCHEMA 'gia_pha' - BAO CAO CSDL V1.2)" -ForegroundColor Cyan
Write-Host "======================================================================" -ForegroundColor Cyan

$scriptPath = Join-Path $PSScriptRoot "..\docs\archive\khoi_tao_database.sql"
if (-not (Test-Path $scriptPath)) {
    Write-Error "Khong tim thay file kich ban SQL tai: $scriptPath"
    exit 1
}

$port = if ($env:DB_PORT) { $env:DB_PORT } else { "5432" }
$user = if ($env:DB_USER) { $env:DB_USER } else { "giapha" }
$db   = if ($env:DB_NAME) { $env:DB_NAME } else { "giapha" }
$env:PGPASSWORD = if ($env:DB_PASSWORD) { $env:DB_PASSWORD } else { "giapha" }

# 1. Kiem tra container Docker
Write-Host "`n[1/3] Dang kiem tra container Docker Database..." -ForegroundColor Yellow
$dockerRunning = $false
try {
    $psOut = docker compose ps --services --filter "status=running" 2>$null
    if ($LASTEXITCODE -eq 0 -and ($psOut -match "^db$")) {
        $dockerRunning = $true
    }
} catch {
    $dockerRunning = $false
}

if ($dockerRunning) {
    Write-Host "-> Phat hien container 'db' dang chay trong Docker Compose." -ForegroundColor Green
    Write-Host "[2/3] Dang thuc thi kich ban SQL vao Docker..." -ForegroundColor Yellow
    Get-Content $scriptPath -Encoding UTF8 -Raw | docker compose exec -T db psql -v ON_ERROR_STOP=1 -U $user -d $db
    if ($LASTEXITCODE -ne 0) {
        Write-Error "Thuc thi that bai trong Docker (exit code: $LASTEXITCODE)."
        exit $LASTEXITCODE
    }
    Write-Host "-> Khoi tao thanh cong trong Docker!" -ForegroundColor Green
} else {
    Write-Host "-> Container Docker chua bat. Dang thu ket noi PostgreSQL qua psql cuc bo..." -ForegroundColor Yellow
    if (Get-Command psql -ErrorAction SilentlyContinue) {
        Write-Host "Dang chay psql -h localhost -p $port -U $user -d $db..." -ForegroundColor Yellow
        psql -v ON_ERROR_STOP=1 -h localhost -p $port -U $user -d $db -f $scriptPath
        if ($LASTEXITCODE -ne 0) {
            Write-Error "Thuc thi psql cuc bo that bai (exit code: $LASTEXITCODE)."
            exit $LASTEXITCODE
        }
    } else {
        Write-Host "GOI Y: Hay bat Docker Compose truoc bang lenh: pnpm docker:up" -ForegroundColor Red
        Write-Host "Sau do chay lai script nay." -ForegroundColor Red
        exit 1
    }
}

# 3. Kiem tra ket qua
Write-Host "`n[3/3] Kiem tra du lieu vua khoi tao (Schema 'gia_pha'):" -ForegroundColor Yellow
$verifySql = "SET search_path TO gia_pha, public; SELECT 'So dong ho: ' || count(*) FROM dong_ho UNION ALL SELECT 'So thanh vien: ' || count(*) FROM ho_so_thanh_vien UNION ALL SELECT 'So tai khoan: ' || count(*) FROM tai_khoan UNION ALL SELECT 'So quy: ' || count(*) FROM quy;"
if ($dockerRunning) {
    docker compose exec -T db psql -U $user -d $db -c $verifySql
} else {
    psql -h localhost -p $port -U $user -d $db -c $verifySql
}
if ($LASTEXITCODE -ne 0) {
    Write-Error "Buoc kiem tra du lieu that bai (exit code: $LASTEXITCODE)."
    exit $LASTEXITCODE
}

Write-Host "`n======================================================================" -ForegroundColor Green
Write-Host " HOAN TAT KHOI TAO CSDL THANH CONG!" -ForegroundColor Green
Write-Host " - Luu y: Schema chuan hien tai do Prisma quan ly (apps/api/prisma/migrations)." -ForegroundColor Green
Write-Host "======================================================================" -ForegroundColor Green
