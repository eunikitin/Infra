#Requires -Version 5.1
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repositoryRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$utf8 = New-Object System.Text.UTF8Encoding($false)

function Invoke-Docker {
    & docker @args
    if ($LASTEXITCODE -ne 0) { throw "Docker command failed (exit $LASTEXITCODE)." }
}

Push-Location $repositoryRoot
try {
    Invoke-Docker info --format '{{.ServerVersion}}'
    foreach ($relative in @(
        'data/pki/authority', 'data/pki/offline', 'data/pki/issuer',
        'data/pki/trust', 'data/pki/tls', 'data/nginx', 'data/dagu', 'data/security',
        'data/infisical/postgres', 'data/infisical/redis',
        'data/openbao/raft',
        'data/vault/raft',
        'data/authentik/postgres', 'data/authentik/storage',
        'data/windmill/postgres', 'data/windmill/worker-cache',
        'data/windmill/worker-logs', 'data/windmill/extra-cache'
    )) {
        [IO.Directory]::CreateDirectory((Join-Path $repositoryRoot $relative)) | Out-Null
    }

    & (Join-Path $PSScriptRoot 'services/litellm/init.ps1')

    # Preserve existing databases and credentials, including on repeated runs.
    $windmillEnvironment = Join-Path $PSScriptRoot 'windmill/.env'
    if (-not (Test-Path -LiteralPath $windmillEnvironment)) {
        $bytes = New-Object byte[] 32
        $generator = [Security.Cryptography.RandomNumberGenerator]::Create()
        try { $generator.GetBytes($bytes) } finally { $generator.Dispose() }
        $password = [BitConverter]::ToString($bytes).Replace('-', '').ToLowerInvariant()
        $lines = @(
            'POSTGRES_USER=postgres', 'POSTGRES_DB=windmill',
            "POSTGRES_PASSWORD=$password",
            "DATABASE_URL=postgres://postgres:${password}@windmill-db:5432/windmill?sslmode=disable"
        )
        [IO.File]::WriteAllText($windmillEnvironment, ($lines -join "`n") + "`n", $utf8)
    }

    Invoke-Docker compose config --quiet
    Invoke-Docker compose build pki-init
    # Reconcile the name allowlist even when the services already exist.
    Invoke-Docker compose run --rm --no-deps pki-init
    Invoke-Docker compose up -d --force-recreate --no-deps pki-ca
    Invoke-Docker compose up -d --wait --wait-timeout 180 pki-ca
    Invoke-Docker compose run --rm --no-deps pki-issue
    Invoke-Docker compose up -d --wait --wait-timeout 300
    # Persisted instance settings take precedence over Windmill's BASE_URL env.
    Get-Content -LiteralPath (Join-Path $PSScriptRoot 'services/windmill/migrations/https.sql') -Raw -Encoding UTF8 |
        & docker compose exec -T windmill-db psql -U postgres -d windmill -v ON_ERROR_STOP=1
    if ($LASTEXITCODE -ne 0) { throw 'Windmill public URL migration failed.' }
    Invoke-Docker compose exec -T nginx nginx -t

    Write-Output ''
    Write-Output 'HTTPS is ready. Install data/pki/trust/root_ca.crt into Trusted Root Certification Authorities (Current User) in Windows.'
    Write-Output 'The same CA survives repeated starts. Host trust and hosts entries were not changed.'
    Write-Output 'Verify: curl.exe --ssl-revoke-best-effort --cacert data/pki/trust/root_ca.crt --resolve infra.lan:443:127.0.0.1 https://infra.lan/healthz'
}
finally { Pop-Location }
