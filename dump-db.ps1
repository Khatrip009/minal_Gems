# dump-db.ps1 — direct pg_dump against Supabase (no Docker)
$ErrorActionPreference = "Stop"

$ProjectRef = "ssfyymkktkjbptyjeafz"
$Host_      = "aws-0-ap-northeast-1.pooler.supabase.com"
$Port       = 5432                    # session mode — required for pg_dump
$User_      = "postgres.$ProjectRef"
$DbName     = "postgres"
$OutDir     = ".\db-dumps"
$Stamp      = Get-Date -Format "yyyyMMdd_HHmmss"

if (-not (Get-Command pg_dump -ErrorAction SilentlyContinue)) {
  Write-Host "Install PostgreSQL 17 client first: winget install PostgreSQL.PostgreSQL.17" -ForegroundColor Yellow
  exit 1
}
Write-Host ("pg_dump: " + (pg_dump --version)) -ForegroundColor Cyan

$secure   = Read-Host "Supabase DB password" -AsSecureString
$plain    = [Runtime.InteropServices.Marshal]::PtrToStringAuto(
              [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure))
$env:PGPASSWORD = $plain
$plain    = $null   # wipe local copy

New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$common = @(
  "-h", $Host_, "-p", "$Port", "-U", $User_, "-d", $DbName,
  "--schema=public", "--no-owner", "--no-privileges",
  "--clean", "--if-exists"
)

$sql    = Join-Path $OutDir "public_$Stamp.sql"
$dump   = Join-Path $OutDir "public_$Stamp.dump"
$schema = Join-Path $OutDir "public_schema_$Stamp.sql"

Write-Host "`n[1/3] Full dump (SQL) → $sql" -ForegroundColor Green
& pg_dump @common -f $sql
if ($LASTEXITCODE) { throw "pg_dump failed ($LASTEXITCODE)" }

Write-Host "[2/3] Full dump (custom) → $dump" -ForegroundColor Green
& pg_dump @common -Fc -f $dump
if ($LASTEXITCODE) { throw "pg_dump -Fc failed ($LASTEXITCODE)" }

Write-Host "[3/3] Schema only → $schema" -ForegroundColor Green
& pg_dump @common --schema-only -f $schema
if ($LASTEXITCODE) { throw "pg_dump schema-only failed ($LASTEXITCODE)" }

Remove-Item Env:\PGPASSWORD -ErrorAction SilentlyContinue

Write-Host "`n✅ Done" -ForegroundColor Cyan
Get-ChildItem $OutDir | Sort-Object LastWriteTime -Descending |
  Select-Object -First 3 Name, @{N='MB';E={[math]::Round($_.Length/1MB,2)}}, LastWriteTime |
  Format-Table -AutoSize