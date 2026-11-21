param(
    [string]$AdminEmail = 'admin@infra.local'
)

$ErrorActionPreference = 'Stop'
. (Join-Path (Split-Path $PSScriptRoot -Parent) 'bootstrap.ps1')
$repositoryRoot = Split-Path (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) -Parent
$stateDirectory = Join-Path $repositoryRoot 'data/bootstrap'
$dataDirectories = @('data/authentik/postgres', 'data/authentik/storage') |
    ForEach-Object { Join-Path $repositoryRoot $_ }
foreach ($relative in @('data/bootstrap', 'data/authentik/postgres', 'data/authentik/storage')) {
    $null = [IO.Directory]::CreateDirectory((Join-Path $repositoryRoot $relative))
}
$artifacts = @('authentik-db.env', 'authentik.env', 'authentik-bootstrap.env', 'authentik-api.env') |
    ForEach-Object { Join-Path $stateDirectory $_ }
$artifacts += Join-Path $repositoryRoot 'data/authentik/postgres/PG_VERSION'
$secrets = Get-InfraBootstrapSection -StateDirectory $stateDirectory -Service 'authentik' `
    -RequiredFields @('secretKey', 'databasePassword', 'password', 'bootstrapToken', 'email') `
    -ExistingArtifacts $artifacts -ExistingDataDirectories $dataDirectories -CreateSection {
        [pscustomobject][ordered]@{
            secretKey = New-InfraRandomHex 64
            databasePassword = New-InfraRandomHex
            password = New-InfraRandomBase64
            bootstrapToken = New-InfraRandomHex
            email = $AdminEmail
        }
    }

Write-InfraManagedEnvironment $stateDirectory 'authentik-db.env' @(
    'POSTGRES_USER=authentik', 'POSTGRES_DB=authentik',
    "POSTGRES_PASSWORD=$($secrets.databasePassword)"
)
Write-InfraManagedEnvironment $stateDirectory 'authentik.env' @(
    "AUTHENTIK_SECRET_KEY=$($secrets.secretKey)",
    'AUTHENTIK_POSTGRESQL__HOST=authentik-db',
    'AUTHENTIK_POSTGRESQL__NAME=authentik',
    'AUTHENTIK_POSTGRESQL__USER=authentik',
    "AUTHENTIK_POSTGRESQL__PASSWORD=$($secrets.databasePassword)",
    'AUTHENTIK_ERROR_REPORTING__ENABLED=false',
    'AUTHENTIK_DISABLE_UPDATE_CHECK=true',
    'AUTHENTIK_DISABLE_STARTUP_ANALYTICS=true'
)
Write-InfraManagedEnvironment $stateDirectory 'authentik-bootstrap.env' @(
    "AUTHENTIK_BOOTSTRAP_PASSWORD=$($secrets.password)",
    "AUTHENTIK_BOOTSTRAP_EMAIL=$($secrets.email)",
    "AUTHENTIK_BOOTSTRAP_TOKEN=$($secrets.bootstrapToken)"
)
Write-InfraManagedEnvironment $stateDirectory 'authentik-api.env' @(
    "AUTHENTIK_BOOTSTRAP_TOKEN=$($secrets.bootstrapToken)"
)
Add-InfraRecoveryEntry $stateDirectory 'authentik' ([pscustomobject][ordered]@{
    username = 'akadmin'; email = $secrets.email; password = $secrets.password
})
Write-Output 'Authentik bootstrap files are ready in data/bootstrap. Existing credentials were preserved.'
