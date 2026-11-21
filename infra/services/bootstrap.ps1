# Shared file/state primitives for service bootstrap initializers.
# Call service initializers serially: both preserve sections in the same JSON files.

function New-InfraRandomBytes([int]$Count) {
    $bytes = New-Object byte[] $Count
    $generator = [Security.Cryptography.RandomNumberGenerator]::Create()
    try { $generator.GetBytes($bytes) } finally { $generator.Dispose() }
    return ,$bytes
}

function New-InfraRandomHex([int]$Count = 32) {
    return ([BitConverter]::ToString((New-InfraRandomBytes $Count))).Replace('-', '').ToLowerInvariant()
}

function New-InfraRandomBase64([int]$Count = 32) {
    return [Convert]::ToBase64String((New-InfraRandomBytes $Count))
}

function Write-InfraAtomicFile([string]$Path, [string]$Content) {
    $utf8 = New-Object System.Text.UTF8Encoding($false)
    $temporary = $Path + '.tmp-' + [Guid]::NewGuid().ToString('N')
    try {
        [IO.File]::WriteAllText($temporary, $Content, $utf8)
        if (Test-Path -LiteralPath $Path) {
            # PowerShell 5.1 converts $null to an empty backup path.
            [IO.File]::Replace($temporary, $Path, [System.Management.Automation.Language.NullString]::Value)
        } else {
            [IO.File]::Move($temporary, $Path)
        }
    } finally {
        if (Test-Path -LiteralPath $temporary) { Remove-Item -LiteralPath $temporary -Force }
    }
}

function Read-InfraBootstrapJson([string]$Path) {
    try {
        $document = [IO.File]::ReadAllText($Path) | ConvertFrom-Json
        if ($null -eq $document -or $document -isnot [System.Management.Automation.PSCustomObject]) {
            throw 'Expected a JSON object.'
        }
        return $document
    } catch {
        # Parser diagnostics may include the input, which contains credentials.
        throw 'Invalid bootstrap JSON; existing state was not changed.'
    }
}

function Get-InfraBootstrapSection(
    [string]$StateDirectory,
    [string]$Service,
    [string[]]$RequiredFields,
    [string[]]$ExistingArtifacts,
    [scriptblock]$CreateSection,
    [string[]]$ExistingDataDirectories = @()
) {
    $sourcePath = Join-Path $StateDirectory 'security-bootstrap.json'
    if (Test-Path -LiteralPath $sourcePath) {
        $state = Read-InfraBootstrapJson $sourcePath
        if ($state.schemaVersion -ne 1) { throw 'Unsupported bootstrap state schema.' }
    } else {
        $state = [pscustomobject][ordered]@{ schemaVersion = 1 }
    }

    $property = $state.PSObject.Properties[$Service]
    if ($null -eq $property) {
        foreach ($artifact in $ExistingArtifacts) {
            if (Test-Path -LiteralPath $artifact) {
                throw 'Bootstrap credentials are missing for an existing service; refusing to generate replacements.'
            }
        }
        foreach ($directory in $ExistingDataDirectories) {
            if ((Test-Path -LiteralPath $directory) -and
                (Get-ChildItem -LiteralPath $directory -Force | Where-Object { $_.Name -ne '.gitkeep' } | Select-Object -First 1)) {
                throw 'Bootstrap credentials are missing for an existing service; refusing to generate replacements.'
            }
        }
        $recoveryPath = Join-Path $StateDirectory 'admin-credentials.json'
        if (Test-Path -LiteralPath $recoveryPath) {
            $recovery = Read-InfraBootstrapJson $recoveryPath
            if ($null -ne $recovery.PSObject.Properties[$Service]) {
                throw 'Bootstrap credentials are missing for an existing service; refusing to generate replacements.'
            }
        }
        $section = & $CreateSection
    } else {
        $section = $property.Value
    }

    foreach ($field in $RequiredFields) {
        $value = if ($null -ne $section) { $section.$field } else { $null }
        if ($value -isnot [string] -or [string]::IsNullOrWhiteSpace($value) -or $value -match '[\r\n]') {
            throw 'Invalid existing bootstrap secret; refusing to regenerate credentials.'
        }
    }
    if ($null -eq $property) {
        Add-Member -InputObject $state -NotePropertyName $Service -NotePropertyValue $section
        Write-InfraAtomicFile $sourcePath (($state | ConvertTo-Json -Depth 50) + "`n")
    }
    return $section
}

function Write-InfraManagedEnvironment(
    [string]$StateDirectory,
    [string]$Name,
    [string[]]$Lines,
    [hashtable]$MigrateFields = @{}
) {
    $target = Join-Path $StateDirectory $Name
    $content = ($Lines -join "`n") + "`n"
    if (Test-Path -LiteralPath $target) {
        $existing = [IO.File]::ReadAllText($target)
        if ($MigrateFields.Count -gt 0) {
            # Only the caller's nonsecret transport fields may be migrated.
            $updated = $existing
            foreach ($key in $MigrateFields.Keys) {
                $line = "${key}=$($MigrateFields[$key])"
                $pattern = '(?m)^' + [regex]::Escape($key) + '=[^\r\n]*'
                if ([regex]::IsMatch($updated, $pattern)) {
                    $updated = [regex]::Replace($updated, $pattern, [System.Text.RegularExpressions.MatchEvaluator]{ param($match) $line })
                } else {
                    if ($updated.Length -gt 0 -and -not $updated.EndsWith("`n")) { $updated += "`n" }
                    $updated += $line + "`n"
                }
            }
            if ($updated -cne $existing) { Write-InfraAtomicFile $target $updated }
            return
        }
        if ($existing -cne $content) {
            throw "Existing bootstrap file differs: $target. Automatic credential rotation is disabled."
        }
        return
    }
    Write-InfraAtomicFile $target $content
}

function Add-InfraRecoveryEntry([string]$StateDirectory, [string]$Service, $Account) {
    $path = Join-Path $StateDirectory 'admin-credentials.json'
    if (Test-Path -LiteralPath $path) {
        $accounts = Read-InfraBootstrapJson $path
        # UI password changes and all existing recovery data are authoritative.
        if ($null -ne $accounts.PSObject.Properties[$Service]) { return }
    } else {
        $accounts = [pscustomobject][ordered]@{}
    }
    Add-Member -InputObject $accounts -NotePropertyName $Service -NotePropertyValue $Account
    Write-InfraAtomicFile $path (($accounts | ConvertTo-Json -Depth 50) + "`n")
}
