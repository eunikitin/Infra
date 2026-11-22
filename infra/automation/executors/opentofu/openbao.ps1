[CmdletBinding()]
param(
    [ValidateSet('Init', 'Validate', 'Plan', 'Show', 'Apply', 'Verify')]
    [string]$Action = 'Plan',
    # Relative paths are resolved from the repository root.
    [string]$LiteLlmEnvFile = 'infra/services/litellm/.env',
    [string]$StateEnvFile = 'secrets/tofu-state/.env',
    # A basename only; saved plans always live in data/iac/openbao/base.
    [string]$PlanName = 'openbao-base.tfplan',
    # Optional binding of Apply to the reviewed saved plan.
    [string]$ExpectedPlanSha256 = ''
)

$ErrorActionPreference = 'Stop'
$repositoryRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../..'))
$composeFile = Join-Path $repositoryRoot 'infra/compose/compose.tofu.yaml'
$runtimeDirectory = Join-Path $repositoryRoot 'data/iac/openbao/base'
$planFile = Join-Path $repositoryRoot ('data/iac/openbao/base/' + $PlanName)
$originalKey = [Environment]::GetEnvironmentVariable('TF_VAR_litellm_master_key', 'Process')
$originalPassword = [Environment]::GetEnvironmentVariable('PGPASSWORD', 'Process')
$sourceKey = $headers = $rawResponse = $curlOutput = $document = $secretData = $null
$statePassword = $operationLock = $null
$locationPushed = $false
. (Join-Path $repositoryRoot 'infra/services/tofu-state/credentials.ps1')

function Assert-PgBackend {
    param([switch]$AllowUninitialized)
    $metadataPath = Join-Path $runtimeDirectory '.terraform/terraform.tfstate'
    if (-not (Test-Path -LiteralPath $metadataPath -PathType Leaf)) {
        if ($AllowUninitialized -and -not (Test-Path -LiteralPath (Join-Path $runtimeDirectory 'terraform.tfstate') -PathType Leaf)) {
            return
        }
        throw 'The PostgreSQL backend is not initialized. Inspect existing state and backend metadata before continuing.'
    }
    try { $metadata = [IO.File]::ReadAllText($metadataPath) | ConvertFrom-Json }
    catch { throw 'OpenTofu backend metadata is invalid. Inspect it before continuing.' }
    if ($metadata.backend.type -cne 'pg' -or $metadata.backend.config.schema_name -cne 'openbao_base') {
        throw 'Expected the PostgreSQL backend schema openbao_base. Inspect backend metadata before continuing.'
    }
}

function Read-LiteLlmMasterKey {
    param([string]$Path)
    $errorMessage = "Expected one nonempty literal LITELLM_MASTER_KEY assignment in $Path."
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) { throw $errorMessage }
    $lines = [IO.File]::ReadAllLines($Path)
    $assignments = @($lines | Where-Object {
        $_ -cmatch '^[ \t]*(?:export[ \t]+)?LITELLM_MASTER_KEY[ \t]*='
    })
    if ($assignments.Count -ne 1) { throw $errorMessage }
    $literal = ($assignments[0] -creplace '^[ \t]*(?:export[ \t]+)?LITELLM_MASTER_KEY[ \t]*=[ \t]*', '').TrimEnd()
    # Parse supported dotenv literals only. Never execute or expand the input.
    $value = $null
    if ($literal -cmatch "^'([^']*)'[ \t]*(?:#.*)?$") {
        $value = $Matches[1]
    }
    elseif ($literal -cmatch '^"([^"\\$`]*)"[ \t]*(?:#.*)?$') {
        $value = $Matches[1]
    }
    elseif ($literal -cmatch '^([^\s''"\\$`#]+)(?:[ \t]+(?:#.*)?)?$') {
        $value = $Matches[1]
    }
    if ([string]::IsNullOrEmpty($value)) { throw $errorMessage }
    return $value
}

function Invoke-Tofu {
    param([string[]]$TofuArguments)
    $dockerArguments = @('compose', '-f', $composeFile, 'run', '--rm', '--no-deps', '-T', 'openbao-tofu') + $TofuArguments
    & docker @dockerArguments
    if ($LASTEXITCODE -ne 0) { throw "OpenTofu command failed (exit $LASTEXITCODE)." }
}

try {
    if ($PlanName -cnotmatch '^[A-Za-z0-9][A-Za-z0-9._-]*\.tfplan$') {
        throw 'PlanName must be a .tfplan basename containing only letters, digits, dots, underscores and hyphens.'
    }
    if ($ExpectedPlanSha256 -and $ExpectedPlanSha256 -notmatch '^[A-Fa-f0-9]{64}$') {
        throw 'ExpectedPlanSha256 must contain exactly 64 hexadecimal characters.'
    }
    if ($Action -in @('Plan', 'Apply', 'Verify') -and [string]::IsNullOrWhiteSpace($env:VAULT_TOKEN)) {
        throw 'Set VAULT_TOKEN in the process environment before Plan, Apply or Verify.'
    }
    if ($env:VAULT_TOKEN -match '[\r\n]') { throw 'VAULT_TOKEN contains an invalid newline.' }
    if ($Action -in @('Show', 'Apply') -and -not (Test-Path -LiteralPath $planFile -PathType Leaf)) {
        throw "Saved plan does not exist: $planFile"
    }
    Push-Location -LiteralPath $repositoryRoot
    $locationPushed = $true

    if ($Action -in @('Init', 'Plan', 'Apply')) {
        [void][IO.Directory]::CreateDirectory($runtimeDirectory)
        try {
            $operationLock = [IO.File]::Open((Join-Path $runtimeDirectory '.operation.lock'), [IO.FileMode]::OpenOrCreate, [IO.FileAccess]::ReadWrite, [IO.FileShare]::None)
        } catch { throw 'Another OpenTofu operation holds the state operation lock. Wait for it to finish.' }
        Assert-PgBackend -AllowUninitialized:($Action -eq 'Init')
        $stateFile = if ([IO.Path]::IsPathRooted($StateEnvFile)) {
            [IO.Path]::GetFullPath($StateEnvFile)
        } else {
            [IO.Path]::GetFullPath((Join-Path $repositoryRoot $StateEnvFile))
        }
        $statePassword = Read-TofuStatePassword -Path $stateFile
        [Environment]::SetEnvironmentVariable('PGPASSWORD', $statePassword, 'Process')
    }

    if ($Action -in @('Plan', 'Verify')) {
        $sourceFile = if ([IO.Path]::IsPathRooted($LiteLlmEnvFile)) {
            [IO.Path]::GetFullPath($LiteLlmEnvFile)
        } else {
            [IO.Path]::GetFullPath((Join-Path $repositoryRoot $LiteLlmEnvFile))
        }
        $sourceKey = Read-LiteLlmMasterKey -Path $sourceFile
    }

    switch ($Action) {
        'Init' {
            Invoke-Tofu -TofuArguments @('init', '-input=false', '-no-color')
        }
        'Validate' {
            Invoke-Tofu -TofuArguments @('fmt', '-check', '-no-color')
            Invoke-Tofu -TofuArguments @('validate', '-no-color')
        }
        'Plan' {
            [Environment]::SetEnvironmentVariable('TF_VAR_litellm_master_key', $sourceKey, 'Process')
            Invoke-Tofu -TofuArguments @('plan', '-input=false', '-no-color', ('-out=/state/' + $PlanName))
            Write-Output "Saved plan: $planFile"
        }
        'Show' {
            Invoke-Tofu -TofuArguments @('show', '-no-color', ('/state/' + $PlanName))
        }
        'Apply' {
            if ($ExpectedPlanSha256) {
                $actualHash = (Get-FileHash -LiteralPath $planFile -Algorithm SHA256).Hash
                if (-not [string]::Equals($actualHash, $ExpectedPlanSha256, [StringComparison]::OrdinalIgnoreCase)) {
                    throw 'Saved plan SHA256 does not match the reviewed plan.'
                }
            }
            Invoke-Tofu -TofuArguments @('apply', '-input=false', '-no-color', ('/state/' + $PlanName))
        }
        'Verify' {
            $trustFile = Join-Path $repositoryRoot 'data/pki/trust/root_ca.crt'
            if (-not (Test-Path -LiteralPath $trustFile -PathType Leaf)) { throw 'OpenBao CA trust file is missing.' }
            $headers = "X-Vault-Token: $env:VAULT_TOKEN`nX-Vault-Namespace: infra`n"
            $curlArguments = @(
                '--silent', '--show-error', '--request', 'GET', '--cacert', $trustFile,
                '--resolve', 'openbao.lan:443:127.0.0.1', '--ssl-revoke-best-effort',
                '--header', '@-', '--write-out', "`n%{http_code}",
                'https://openbao.lan/v1/kv/data/litellm/master-key'
            )
            # Headers use stdin, and the secret response stays in memory.
            $curlOutput = @($headers | & curl.exe @curlArguments 2>$null)
            if ($LASTEXITCODE -ne 0) { throw "OpenBao verification request failed (curl exit $LASTEXITCODE)." }
            $rawResponse = [string]::Join("`n", [string[]]$curlOutput)
            $separator = $rawResponse.LastIndexOf("`n")
            if ($separator -lt 0) { throw 'OpenBao verification returned no HTTP status.' }
            $httpStatus = $rawResponse.Substring($separator + 1).Trim()
            if ($httpStatus -ne '200') { throw "OpenBao verification failed (HTTP $httpStatus)." }
            try {
                $document = $rawResponse.Substring(0, $separator) | ConvertFrom-Json
            } catch {
                throw 'OpenBao verification returned an invalid JSON response.'
            }
            $secretData = $document.data.data
            $fieldNames = @($secretData.PSObject.Properties.Name)
            if ($fieldNames.Count -ne 1 -or $fieldNames[0] -cne 'value' -or $secretData.value -isnot [string]) {
                throw 'OpenBao secret must contain exactly one string field named value.'
            }
            if (-not [string]::Equals($secretData.value, $sourceKey, [StringComparison]::Ordinal)) {
                throw 'OpenBao secret does not match the existing LITELLM_MASTER_KEY.'
            }
            $version = 0L
            if (-not [long]::TryParse([string]$document.data.metadata.version, [ref]$version) -or $version -lt 1) {
                throw 'OpenBao verification returned an invalid KV version.'
            }
            Write-Output "HTTP 200; value matches source: true; KV version: $version."
        }
    }
} finally {
    [Environment]::SetEnvironmentVariable('TF_VAR_litellm_master_key', $originalKey, 'Process')
    [Environment]::SetEnvironmentVariable('PGPASSWORD', $originalPassword, 'Process')
    if ($operationLock) { $operationLock.Dispose() }
    $statePassword = $originalPassword = $operationLock = $null
    $sourceKey = $originalKey = $headers = $rawResponse = $curlOutput = $document = $secretData = $null
    if ($locationPushed) { Pop-Location }
}
