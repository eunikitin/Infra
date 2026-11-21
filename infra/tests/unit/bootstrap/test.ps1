#Requires -Version 5.1
# Synthetic filesystem fixtures only. No Docker services or live bootstrap state.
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
    foreach ($relative in @('infra/services/authentik', 'infra/services/infisical', 'data/bootstrap')) {
        $null = [IO.Directory]::CreateDirectory((Join-Path $root $relative))
    }
    foreach ($relative in @('bootstrap.ps1', 'authentik/init.ps1', 'infisical/init.ps1')) {
        [IO.File]::Copy((Join-Path $sourceServices $relative), (Join-Path $root ('infra/services/' + $relative)))
    }
    return $root
}

function Invoke-Service([string]$Root, [string]$Service) {
    & (Join-Path $Root ('infra/services/' + $Service + '/init.ps1')) -AdminEmail 'fixture@infra.local' | Out-Null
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
    $authOnly = New-Fixture 'authentik-only'
    $placeholderDirectory = Join-Path $authOnly 'data/authentik/postgres'
    $null = [IO.Directory]::CreateDirectory($placeholderDirectory)
    [IO.File]::WriteAllText((Join-Path $placeholderDirectory '.gitkeep'), '', $utf8)
    Invoke-Service $authOnly 'authentik'
    $state = Read-State $authOnly
    $accounts = Read-State $authOnly 'admin-credentials.json'
    Assert-True ($state.schemaVersion -eq 1 -and $state.authentik.secretKey.Length -eq 128) 'Authentik fresh state is incompatible.'
    Assert-True ($null -eq $state.PSObject.Properties['infisical']) 'Authentik initialized another service state.'
    Assert-True ($accounts.authentik.username -ceq 'akadmin') 'Authentik recovery contract changed.'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $authOnly 'data/infisical'))) 'Authentik created another service data directories.'
    Assert-True ((Get-ChildItem -LiteralPath (Join-Path $authOnly 'data/bootstrap') -Filter '*.env').Count -eq 4) 'Authentik env file contract changed.'
    $before = Snapshot $authOnly
    Invoke-Service $authOnly 'authentik'
    Assert-Unchanged $authOnly $before
    $authEnvironment = Join-Path $authOnly 'data/bootstrap/authentik.env'
    [IO.File]::AppendAllText($authEnvironment, "FIXTURE_UNKNOWN=preserve`n", $utf8)
    $before = Snapshot $authOnly
    Assert-Throws { Invoke-Service $authOnly 'authentik' } 'Automatic credential rotation is disabled'
    Assert-Unchanged $authOnly $before
    Write-Output 'PASS Authentik independently initializes fresh state and repeats without writes'

    $infOnly = New-Fixture 'infisical-only'
    $placeholderDirectory = Join-Path $infOnly 'data/infisical/postgres'
    $null = [IO.Directory]::CreateDirectory($placeholderDirectory)
    [IO.File]::WriteAllText((Join-Path $placeholderDirectory '.gitkeep'), '', $utf8)
    Invoke-Service $infOnly 'infisical'
    $state = Read-State $infOnly
    $accounts = Read-State $infOnly 'admin-credentials.json'
    Assert-True ($state.schemaVersion -eq 1 -and $state.infisical.encryptionKey.Length -eq 32) 'Infisical fresh state is incompatible.'
    Assert-True ($null -eq $state.PSObject.Properties['authentik']) 'Infisical initialized another service state.'
    Assert-True ($accounts.infisical.firstName -ceq 'Infra' -and $accounts.infisical.lastName -ceq 'Admin') 'Infisical recovery contract changed.'
    Assert-True (-not (Test-Path -LiteralPath (Join-Path $infOnly 'data/authentik'))) 'Infisical created another service data directories.'
    $before = Snapshot $infOnly
    Invoke-Service $infOnly 'infisical'
    Assert-Unchanged $infOnly $before
    Write-Output 'PASS Infisical independently initializes fresh state and repeats without writes'

    foreach ($order in @(@('authentik', 'infisical'), @('infisical', 'authentik'))) {
        $root = New-Fixture ($order -join '-then-')
        Invoke-Service $root $order[0]
        $firstState = Read-State $root
        $firstAccount = Read-State $root 'admin-credentials.json'
        $firstSection = $firstState.($order[0]) | ConvertTo-Json -Depth 10 -Compress
        $firstRecovery = $firstAccount.($order[0]) | ConvertTo-Json -Depth 10 -Compress
        Invoke-Service $root $order[1]
        $state = Read-State $root
        $accounts = Read-State $root 'admin-credentials.json'
        Assert-True (($state.($order[0]) | ConvertTo-Json -Depth 10 -Compress) -ceq $firstSection) 'Adding a service changed existing bootstrap credentials.'
        Assert-True (($accounts.($order[0]) | ConvertTo-Json -Depth 10 -Compress) -ceq $firstRecovery) 'Adding a service changed existing recovery data.'
        $before = Snapshot $root
        Invoke-Service $root 'authentik'
        Invoke-Service $root 'infisical'
        Assert-Unchanged $root $before
    }
    Write-Output 'PASS both initialization orders preserve existing service state and recovery entries'

    $legacy = New-Fixture 'legacy-shared-state'
    $legacySource = @'
{
  "schemaVersion": 1,
  "authentik": {"secretKey":"fixture-auth-key","databasePassword":"fixture-auth-db","password":"fixture-auth-password","bootstrapToken":"fixture-auth-token","email":"legacy@infra.local","custom":"preserve"},
  "infisical": {"encryptionKey":"fixture-inf-key","authSecret":"fixture-inf-secret","databasePassword":"fixture-inf-db","redisPassword":"fixture-inf-redis","password":"fixture-inf-password","email":"legacy@infra.local"},
  "custom": {"nested":["preserve",42]}
}
'@
    $legacyRecovery = @'
{"authentik":{"username":"akadmin","email":"edited@infra.local","password":"edited-auth-password"},"infisical":{"email":"edited@infra.local","password":"edited-inf-password","firstName":"Edited","lastName":"Operator"},"custom":"preserve"}
'@
    $sourcePath = Join-Path $legacy 'data/bootstrap/security-bootstrap.json'
    $recoveryPath = Join-Path $legacy 'data/bootstrap/admin-credentials.json'
    [IO.File]::WriteAllText($sourcePath, $legacySource, $utf8)
    [IO.File]::WriteAllText($recoveryPath, $legacyRecovery, $utf8)
    Invoke-Service $legacy 'authentik'
    Invoke-Service $legacy 'infisical'
    Assert-True ([IO.File]::ReadAllText($sourcePath) -ceq $legacySource) 'Legacy source JSON was rewritten.'
    Assert-True ([IO.File]::ReadAllText($recoveryPath) -ceq $legacyRecovery) 'Legacy recovery JSON was rewritten.'
    $infEnvironment = Join-Path $legacy 'data/bootstrap/infisical.env'
    $fixture = "# preserve formatting`r`nAUTH_SECRET=edited-local-secret`r`nSITE_URL=http://infisical.lan`r`nHTTPS_ENABLED=false`r`nCUSTOM_SETTING=preserve"
    [IO.File]::WriteAllText($infEnvironment, $fixture, $utf8)
    Invoke-Service $legacy 'infisical'
    $expected = $fixture.Replace('SITE_URL=http://infisical.lan', 'SITE_URL=https://infisical.lan').Replace('HTTPS_ENABLED=false', 'HTTPS_ENABLED=true')
    Assert-True ([IO.File]::ReadAllText($infEnvironment) -ceq $expected) 'HTTPS migration changed unrelated fields, secrets or formatting.'
    $before = Snapshot $legacy
    Invoke-Service $legacy 'authentik'
    Invoke-Service $legacy 'infisical'
    Assert-Unchanged $legacy $before
    $modified = (Get-Item -LiteralPath $infEnvironment).LastWriteTimeUtc.Ticks
    Invoke-Service $legacy 'infisical'
    Assert-True ((Get-Item -LiteralPath $infEnvironment).LastWriteTimeUtc.Ticks -eq $modified) 'Unchanged Infisical environment was rewritten.'
    [IO.File]::WriteAllText($infEnvironment, 'AUTH_SECRET=edited-local-secret', $utf8)
    Invoke-Service $legacy 'infisical'
    $withMissingFields = [IO.File]::ReadAllText($infEnvironment)
    Assert-True ($withMissingFields.StartsWith("AUTH_SECRET=edited-local-secret`n") -and
        $withMissingFields.Contains('SITE_URL=https://infisical.lan') -and
        $withMissingFields.Contains('HTTPS_ENABLED=true')) 'Missing public HTTPS fields were not appended safely.'
    $before = Snapshot $legacy
    Invoke-Service $legacy 'infisical'
    Assert-Unchanged $legacy $before
    Write-Output 'PASS legacy schema, credentials, recovery bytes and unknown Infisical fields survive HTTPS migration'

    $partial = New-Fixture 'partial-other-service'
    $partialSource = '{"schemaVersion":1,"authentik":{"secretKey":"partial-keep"},"custom":"preserve"}'
    $partialPath = Join-Path $partial 'data/bootstrap/security-bootstrap.json'
    [IO.File]::WriteAllText($partialPath, $partialSource, $utf8)
    Assert-Throws { Invoke-Service $partial 'authentik' } 'refusing to regenerate credentials'
    Assert-True ([IO.File]::ReadAllText($partialPath) -ceq $partialSource) 'Invalid partial credentials were changed.'
    Invoke-Service $partial 'infisical'
    $state = Read-State $partial
    Assert-True ($state.authentik.secretKey -ceq 'partial-keep' -and $state.custom -ceq 'preserve') 'Initializing independent service changed partial unrelated state.'
    $before = Snapshot $partial
    Assert-Throws { Invoke-Service $partial 'authentik' } 'refusing to regenerate credentials'
    Assert-Unchanged $partial $before
    Write-Output 'PASS incomplete selected credentials are rejected; unrelated incomplete sections do not block independent setup'

    foreach ($service in @('authentik', 'infisical')) {
        $orphan = New-Fixture ($service + '-orphan-env')
        $orphanPath = Join-Path $orphan ('data/bootstrap/' + $service + '.env')
        [IO.File]::WriteAllText($orphanPath, 'FIXTURE=preserve', $utf8)
        Assert-Throws { Invoke-Service $orphan $service } 'refusing to generate replacements'
        Assert-True (-not (Test-Path -LiteralPath (Join-Path $orphan 'data/bootstrap/security-bootstrap.json'))) 'Missing source credentials were regenerated.'
        Assert-True ([IO.File]::ReadAllText($orphanPath) -ceq 'FIXTURE=preserve') 'Orphan environment was changed.'
    }
    $orphanRecovery = New-Fixture 'orphan-recovery'
    [IO.File]::WriteAllText((Join-Path $orphanRecovery 'data/bootstrap/admin-credentials.json'), '{"authentik":{"password":"manual-keep"}}', $utf8)
    Assert-Throws { Invoke-Service $orphanRecovery 'authentik' } 'refusing to generate replacements'
    foreach ($service in @('authentik', 'infisical')) {
        $orphanData = New-Fixture ($service + '-orphan-data')
        $dataDirectory = Join-Path $orphanData ('data/' + $service + '/postgres/partial-database')
        $null = [IO.Directory]::CreateDirectory($dataDirectory)
        Assert-Throws { Invoke-Service $orphanData $service } 'refusing to generate replacements'
        Assert-True (-not (Test-Path -LiteralPath (Join-Path $orphanData 'data/bootstrap/security-bootstrap.json'))) 'Missing source credentials were regenerated for persistent data.'
    }
    foreach ($name in @('infisical-bootstrap.json', 'infisical-dagu-identity.json')) {
        $orphanIdentity = New-Fixture ($name.Replace('.', '-'))
        [IO.File]::WriteAllText((Join-Path $orphanIdentity ('data/bootstrap/' + $name)), '{"fixture":"preserve"}', $utf8)
        Assert-Throws { Invoke-Service $orphanIdentity 'infisical' } 'refusing to generate replacements'
        Assert-True (-not (Test-Path -LiteralPath (Join-Path $orphanIdentity 'data/bootstrap/security-bootstrap.json'))) 'Missing source credentials were regenerated for existing machine bootstrap state.'
    }
    Write-Output 'PASS missing source state never replaces credentials for existing env, recovery or persistent data'

    $invalid = New-Fixture 'invalid-schema'
    $invalidPath = Join-Path $invalid 'data/bootstrap/security-bootstrap.json'
    [IO.File]::WriteAllText($invalidPath, '{"schemaVersion":2}', $utf8)
    Assert-Throws { Invoke-Service $invalid 'infisical' } 'Unsupported bootstrap state schema'
    [IO.File]::WriteAllText($invalidPath, '{"schemaVersion":1,"fixture-secret":INVALID}', $utf8)
    Assert-Throws { Invoke-Service $invalid 'authentik' } 'Invalid bootstrap JSON; existing state was not changed'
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
