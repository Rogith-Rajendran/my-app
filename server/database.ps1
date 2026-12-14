param(
  [Parameter(Mandatory = $true, Position = 0)]
  [ValidateSet('start', 'create', 'stop')]
  [string]$Action
)

$ErrorActionPreference = 'Stop'
$projectRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$dataPath = Join-Path $projectRoot '.attendance-pgdata'
$envPath = Join-Path $projectRoot '.env'
$pgCtl = Get-Command pg_ctl.exe -ErrorAction SilentlyContinue
$createdb = Get-Command createdb.exe -ErrorAction SilentlyContinue

if (-not $pgCtl) { throw 'pg_ctl.exe was not found. Install PostgreSQL and add its bin folder to PATH.' }
if (-not (Test-Path -LiteralPath (Join-Path $dataPath 'PG_VERSION'))) { throw 'The project database is not initialized.' }

switch ($Action) {
  'start' {
    & $pgCtl.Source -D $dataPath -o '-h 127.0.0.1 -p 5433' -l (Join-Path $dataPath 'server.log') -w start
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  }
  'stop' {
    & $pgCtl.Source -D $dataPath -m fast -w stop
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  }
  'create' {
    if (-not $createdb) { throw 'createdb.exe was not found. Install PostgreSQL and add its bin folder to PATH.' }
    if (-not (Test-Path -LiteralPath $envPath)) { throw 'The project .env file is missing.' }
    $connection = Get-Content -LiteralPath $envPath | Where-Object { $_ -match '^DATABASE_URL=' } | Select-Object -First 1
    if (-not $connection) { throw 'DATABASE_URL is missing from .env.' }
    $uri = [Uri]($connection.Substring('DATABASE_URL='.Length))
    $credentials = $uri.UserInfo.Split(':', 2)
    $env:PGPASSWORD = [Uri]::UnescapeDataString($credentials[1])
    & $createdb.Source --host 127.0.0.1 --port 5433 --username ([Uri]::UnescapeDataString($credentials[0])) --no-password student_attendance
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  }
}
