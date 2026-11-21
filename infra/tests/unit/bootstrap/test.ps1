#Requires -Version 5.1
# Synthetic Authentik filesystem fixtures only. No live state or Docker services.
$ErrorActionPreference = 'Stop'
$repositoryRoot = Split-Path (Split-Path (Split-Path (Split-Path $PSScriptRoot -Parent) -Parent) -Parent) -Parent
$sourceServices = Join-Path $repositoryRoot 'infra/services'
$testRoot = Join-Path ([IO.Path]::GetTempPath()) ('infra-bootstrap-tests-' + [Guid]::NewGuid().ToString('N'))
$utf8 = New-Object System.Text.UTF8Encoding($false)
$null = [IO.Directory]::CreateDirectory($testRoot)

function Assert-True([bool]$Condition, [string]$Message) {
    if (-not $Condition) { throw $Message }
}

function Assert-Throws([scriptblock]$Action, [string]$ExpectedMessage) {
    $caught = $false
    try { & $Action | Out-Null } catch {
        $caught = $true
        Assert-True ($_.Exception.Message.Contains($ExpectedMessage)) 'Unexpected bootstrap failure diagnostic.'
    }
    Assert-True $caught 'Expected bootstrap to reject unsafe existing state.'
}

function New-Fixture([string]$Name) {
    $root = Join-Path $testRoot $Name
    foreach ($relative in @('infra/services/authentik', 'data/bootstrap')) {
        $null = [IO.Directory]::CreateDirectory((Join-Path $root $relative))
    }
    foreach ($relative in @('bootstrap.ps1', 'authentik/init.ps1')) {
        [IO.File]::Copy((Join-Path $sourceServices $relative), (Join-Path $root ('infra/services/' + $relative)))
    }
    return $root
}

function Invoke-Authentik([string]$Root) {
    & (Join-Path $Root 'infra/services/authentik/init.ps1') -AdminEmail 'fixture@infra.local' | Out-Null
}

function Read-State([string]$Root, [string]$Name = 'security-bootstrap.json') {
    return ([IO.File]::ReadAllText((Join-Path $Root ('data/bootstrap/' + $Name))) | ConvertFrom-Json)
}

function Snapshot([string]$Root) {
    $result = @{}
    foreach ($file in Get-ChildItem -LiteralPath (Join-Path $Root 'data/bootstrap') -File) {
        $result[$file.Name] = (Get-FileHash -LiteralPath $file.FullName -Algorithm SHA256).Hash
    }
    return $result
}

function Assert-Unchanged([string]$Root, [hashtable]$Before) {
    $after = Snapshot $Root
    Assert-True ($after.Count -eq $Before.Count) 'Repeated bootstrap changed the file inventory.'
    foreach ($name in $Before.Keys) {
        Assert-True ($after[$name] -ceq $Before[$name]) 'Repeated bootstrap changed existing file bytes.'
    }
}

try {
    $fresh = New-Fixture 'fresh'
    $placeholderDirectory = Join-Path $fresh 'data/authentik/postgres'
    $null = [IO.Directory]::CreateDirectory($placeholderDirectory)
    [IO.File]::WriteAllText((Join-Path $placeholderDirectory '.gitkeep'), '', $utf8)
    Invoke-Authentik $fresh
    $state = Read-State $fresh
    $accounts = Read-State $fresh 'admin-credentials.json'
    Assert-True ($state.schemaVersion -eq 1 -and $state.authentik.secretKey.Length -eq 128) 'Authentik fresh state is incompatible.'
    Assert-True ($accounts.authentik.username -ceq 'akadmin') 'Authentik recovery contract changed.'
    $expectedFiles = @('admin-credentials.json', 'authentik-api.env', 'authentik-bootstrap.env', 'authentik-db.env', 'authentik.env', 'security-bootstrap.json') | Sort-Object
    $actualFiles = @(Get-ChildItem -LiteralPath (Join-Path $fresh 'data/bootstrap') -File | ForEach-Object { $_.Name } | Sort-Object)
    Assert-True (($actualFiles -join '|') -ceq ($expectedFiles -join '|')) 'Authentik bootstrap file contract changed.'
    $before = Snapshot $fresh
    $modified = (Get-Item -LiteralPath (Join-Path $fresh 'data/bootstrap/authentik.env')).LastWriteTimeUtc.Ticks
    Invoke-Authentik $fresh
    Assert-Unchanged $fresh $before
    Assert-True ((Get-Item -LiteralPath (Join-Path $fresh 'data/bootstrap/authentik.env')).LastWriteTimeUtc.Ticks -eq $modified) 'Repeated bootstrap rewrote unchanged configuration.'
    Write-Output 'PASS fresh Authentik initialization and repeat without writes'

    $authEnvironment = Join-Path $fresh 'data/bootstrap/authentik.env'
    [IO.File]::AppendAllText($authEnvironment, "FIXTURE_UNKNOWN=preserve`n", $utf8)
    $before = Snapshot $fresh
    Assert-Throws { Invoke-Authentik $fresh } 'Automatic credential rotation is disabled'
    Assert-Unchanged $fresh $before
    Write-Output 'PASS differing existing environment is rejected without replacement'

    $legacy = New-Fixture 'legacy-state'
    $legacySource = @'
{
  "schemaVersion": 1,
  "authentik": {"secretKey":"fixture-auth-key","databasePassword":"fixture-auth-db","password":"fixture-auth-password","bootstrapToken":"fixture-auth-token","email":"legacy@infra.local","custom":"preserve"},
  "custom": {"nested":["preserve",42]}
}
'@
    $legacyRecovery = '{"authentik":{"username":"akadmin","email":"edited@infra.local","password":"edited-auth-password"},"custom":"preserve"}'
    $sourcePath = Join-Path $legacy 'data/bootstrap/security-bootstrap.json'
    $recoveryPath = Join-Path $legacy 'data/bootstrap/admin-credentials.json'
    [IO.File]::WriteAllText($sourcePath, $legacySource, $utf8)
    [IO.File]::WriteAllText($recoveryPath, $legacyRecovery, $utf8)
    Invoke-Authentik $legacy
    Assert-True ([IO.File]::ReadAllText($sourcePath) -ceq $legacySource) 'Legacy source JSON was rewritten.'
    Assert-True ([IO.File]::ReadAllText($recoveryPath) -ceq $legacyRecovery) 'Edited recovery credentials were rewritten.'
    $before = Snapshot $legacy
    Invoke-Authentik $legacy
    Assert-Unchanged $legacy $before
    Write-Output 'PASS legacy schema, credentials, unknown fields and edited recovery bytes are preserved'

    $partial = New-Fixture 'partial-credentials'
    $partialSource = '{"schemaVersion":1,"authentik":{"secretKey":"partial-keep"},"custom":"preserve"}'
    $partialPath = Join-Path $partial 'data/bootstrap/security-bootstrap.json'
    [IO.File]::WriteAllText($partialPath, $partialSource, $utf8)
    $before = Snapshot $partial
    Assert-Throws { Invoke-Authentik $partial } 'refusing to regenerate credentials'
    Assert-Unchanged $partial $before
    Write-Output 'PASS incomplete existing credentials are rejected without regeneration'

    $unrelated = New-Fixture 'unrelated-state'
    [IO.File]::WriteAllText((Join-Path $unrelated 'data/bootstrap/security-bootstrap.json'), '{"schemaVersion":1,"custom":{"preserve":true}}', $utf8)
    [IO.File]::WriteAllText((Join-Path $unrelated 'data/bootstrap/admin-credentials.json'), '{"custom":"preserve"}', $utf8)
    Invoke-Authentik $unrelated
    Assert-True ((Read-State $unrelated).custom.preserve -eq $true) 'Adding Authentik changed unrelated source fields.'
    Assert-True ((Read-State $unrelated 'admin-credentials.json').custom -ceq 'preserve') 'Adding Authentik changed unrelated recovery fields.'
    Write-Output 'PASS missing Authentik section can be added while preserving unrelated state'

    $orphan = New-Fixture 'orphan-env'
    $orphanPath = Join-Path $orphan 'data/bootstrap/authentik.env'
    [IO.File]::WriteAllText($orphanPath, 'FIXTURE=preserve', $utf8)
    $before = Snapshot $orphan
    Assert-Throws { Invoke-Authentik $orphan } 'refusing to generate replacements'
    Assert-Unchanged $orphan $before
    $orphanRecovery = New-Fixture 'orphan-recovery'
    [IO.File]::WriteAllText((Join-Path $orphanRecovery 'data/bootstrap/admin-credentials.json'), '{"authentik":{"password":"manual-keep"}}', $utf8)
    $before = Snapshot $orphanRecovery
    Assert-Throws { Invoke-Authentik $orphanRecovery } 'refusing to generate replacements'
    Assert-Unchanged $orphanRecovery $before
    foreach ($directory in @('postgres', 'storage')) {
        $orphanData = New-Fixture ('orphan-' + $directory)
        $dataDirectory = Join-Path $orphanData ('data/authentik/' + $directory + '/partial-data')
        $null = [IO.Directory]::CreateDirectory($dataDirectory)
        Assert-Throws { Invoke-Authentik $orphanData } 'refusing to generate replacements'
        Assert-True (-not (Test-Path -LiteralPath (Join-Path $orphanData 'data/bootstrap/security-bootstrap.json'))) 'Missing source credentials were regenerated for persistent data.'
    }
    Write-Output 'PASS lost source state cannot replace credentials for existing env, recovery or persistent data'

    $invalid = New-Fixture 'invalid-schema'
    $invalidPath = Join-Path $invalid 'data/bootstrap/security-bootstrap.json'
    [IO.File]::WriteAllText($invalidPath, '{"schemaVersion":2}', $utf8)
    $before = Snapshot $invalid
    Assert-Throws { Invoke-Authentik $invalid } 'Unsupported bootstrap state schema'
    Assert-Unchanged $invalid $before
    [IO.File]::WriteAllText($invalidPath, '{"schemaVersion":1,"fixture-secret":INVALID}', $utf8)
    $before = Snapshot $invalid
    Assert-Throws { Invoke-Authentik $invalid } 'Invalid bootstrap JSON; existing state was not changed'
    Assert-Unchanged $invalid $before
    Write-Output 'PASS unsupported or malformed state is rejected with sanitized diagnostics'
} finally {
    $resolved = [IO.Path]::GetFullPath($testRoot)
    $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath())
    if (-not $resolved.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -or
        -not ([IO.Path]::GetFileName($resolved)).StartsWith('infra-bootstrap-tests-')) {
        throw 'Unsafe bootstrap test fixture cleanup target.'
    }
    Remove-Item -LiteralPath $resolved -Recurse -Force
}
