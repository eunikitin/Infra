# Запускается вручную: создаёт каталоги секретов и данных, отсутствующий .env копирует из шаблона.
# Если .env уже существует, проверяет пароль. Контейнеры не запускает.
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repoRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../..'))
$secretDirectory = Join-Path $repoRoot 'secrets/opentofu-state'
$dataDirectory = Join-Path $repoRoot 'data/opentofu-state/postgres'
$envPath = Join-Path $secretDirectory '.env'

$null = New-Item -ItemType Directory -Path $secretDirectory -Force
$null = New-Item -ItemType Directory -Path $dataDirectory -Force
if (-not (Test-Path -LiteralPath $envPath -PathType Leaf)) {
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot '.env.example') -Destination $envPath
    Write-Output 'Created secrets/opentofu-state/.env with an empty placeholder. Fill POSTGRES_PASSWORD manually, then run prepare.ps1 again.'
    exit 0
}

. (Join-Path $PSScriptRoot 'credentials.ps1')
$password = $null
try {
    $password = Read-OpenTofuStatePassword -Path $envPath
    Write-Output 'State database input and data directory are ready. No containers were started.'
}
finally {
    $password = $null
}
