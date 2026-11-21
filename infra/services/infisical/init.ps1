param(
    [string]$AdminEmail = 'admin@infra.local'
)

$ErrorActionPreference = 'Stop'
. (Join-Path (Split-Path $PSScriptRoot -Parent) 'bootstrap.ps1')
$repositoryRoot = Split-Path (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) -Parent
$stateDirectory = Join-Path $repositoryRoot 'data/bootstrap'
$dataDirectories = @('data/infisical/postgres', 'data/infisical/redis', 'data/infisical/rendered') |
    ForEach-Object { Join-Path $repositoryRoot $_ }
foreach ($relative in @('data/bootstrap', 'data/infisical/postgres', 'data/infisical/redis', 'data/infisical/rendered')) {
    $null = [IO.Directory]::CreateDirectory((Join-Path $repositoryRoot $relative))
}
$artifacts = @('infisical-db.env', 'infisical-redis.env', 'infisical.env', 'infisical-redis.conf',
    'infisical-bootstrap.json', 'infisical-dagu-identity.json') |
    ForEach-Object { Join-Path $stateDirectory $_ }
$artifacts += Join-Path $repositoryRoot 'data/infisical/postgres/pgdata/PG_VERSION'
$artifacts += Join-Path $repositoryRoot 'data/infisical/postgres/PG_VERSION'
$secrets = Get-InfraBootstrapSection -StateDirectory $stateDirectory -Service 'infisical' `
    -RequiredFields @('encryptionKey', 'authSecret', 'databasePassword', 'redisPassword', 'password', 'email') `
    -ExistingArtifacts $artifacts -ExistingDataDirectories $dataDirectories -CreateSection {
        [pscustomobject][ordered]@{
            encryptionKey = New-InfraRandomHex 16
            authSecret = New-InfraRandomBase64
            databasePassword = New-InfraRandomHex
            redisPassword = New-InfraRandomHex
            password = New-InfraRandomBase64
            email = $AdminEmail
        }
    }

Write-InfraManagedEnvironment $stateDirectory 'infisical-db.env' @(
    'POSTGRES_USER=infisical', 'POSTGRES_DB=infisical',
    "POSTGRES_PASSWORD=$($secrets.databasePassword)"
)
Write-InfraManagedEnvironment $stateDirectory 'infisical-redis.env' @(
    "REDISCLI_AUTH=$($secrets.redisPassword)"
)
Write-InfraManagedEnvironment $stateDirectory 'infisical.env' @(
    'NODE_ENV=production', 'HOST=0.0.0.0', 'PORT=8080',
    'SITE_URL=https://infisical.lan', 'HTTPS_ENABLED=true',
    "ENCRYPTION_KEY=$($secrets.encryptionKey)",
    "AUTH_SECRET=$($secrets.authSecret)",
    "DB_CONNECTION_URI=postgresql://infisical:$($secrets.databasePassword)@infisical-db:5432/infisical",
    "REDIS_URL=redis://:$($secrets.redisPassword)@infisical-redis:6379",
    'TELEMETRY_ENABLED=false'
) -MigrateFields @{ SITE_URL = 'https://infisical.lan'; HTTPS_ENABLED = 'true' }
Write-InfraManagedEnvironment $stateDirectory 'infisical-redis.conf' @(
    'bind 0.0.0.0', 'protected-mode yes', 'port 6379',
    'dir /data', 'appendonly yes',
    "requirepass $($secrets.redisPassword)"
)
Add-InfraRecoveryEntry $stateDirectory 'infisical' ([pscustomobject][ordered]@{
    email = $secrets.email; password = $secrets.password
    firstName = 'Infra'; lastName = 'Admin'
})
Write-Output 'Infisical bootstrap files are ready in data/bootstrap. Existing credentials were preserved.'
