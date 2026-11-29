#Requires -Version 5.1

<#
.SYNOPSIS
Enroll a Windows workstation and install infra-client from Verdaccio.
.DESCRIPTION
Use a trusted root CA file or HTTPS URL and a SHA-256 fingerprint obtained separately.
Set INFRA_NPM_TOKEN if the registry requires authentication and INFRA_OPENBAO_TOKEN
to a client-scoped token for the initial pull. The hosts update requests elevation
separately from user configuration.
.PARAMETER ManifestUrl
HTTPS URL of the public client manifest. Use a name with stable DNS resolution
if the server's LAN address can change.
#>
[CmdletBinding()]
param(
    [ValidateSet('Bootstrap', 'TrustStatus', 'TrustPull', 'HostsStatus', 'HostsPull')]
    [string]$Operation = 'Bootstrap',
    [uri]$ManifestUrl,
    [uri]$RegistryUrl = 'https://verdaccio.lan/',
    [string]$ServerAddress,
    [string]$RootCaPath,
    [uri]$RootCaUrl,
    [string]$RootCaSha256
)

$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest

function Get-Sha256([byte[]]$Bytes) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try {
        return [BitConverter]::ToString($sha.ComputeHash($Bytes)).Replace('-', '').ToLowerInvariant()
    } finally {
        $sha.Dispose()
    }
}

function Confirm-HttpsUrl([uri]$Url, [string]$Parameter) {
    if (!$Url -or !$Url.IsAbsoluteUri -or $Url.Scheme -ne 'https' -or
        $Url.UserInfo -or $Url.Query -or $Url.Fragment) {
        throw "Provide a credential-free HTTPS URL for $Parameter."
    }
}

function ConvertTo-LanAddress([string]$Address) {
    $parsed = $null
    if (!$Address -or $Address.Contains('%') -or ![Net.IPAddress]::TryParse($Address, [ref]$parsed)) {
        throw 'Provide a LAN IP address.'
    }
    $unmapped = if ($parsed.IsIPv4MappedToIPv6) { $parsed.MapToIPv4() } else { $parsed }
    if ([Net.IPAddress]::IsLoopback($unmapped) -or $unmapped.Equals([Net.IPAddress]::Any) -or
        $unmapped.Equals([Net.IPAddress]::IPv6Any)) {
        throw 'Provide a LAN IP address.'
    }
    return $parsed.ToString()
}

function Read-InfraRoot([byte[]]$Bytes, [string]$ExpectedHash) {
    $hash = ($ExpectedHash.Trim() -replace ':', '').ToLowerInvariant()
    $pem = [Text.Encoding]::ASCII.GetString($Bytes).Trim()
    if ($pem -match '\A-----BEGIN CERTIFICATE-----\r?\n([A-Za-z0-9+/=\r\n]+)\r?\n-----END CERTIFICATE-----\z') {
        $Bytes = [Convert]::FromBase64String($Matches[1])
    }
    if ($hash -notmatch '\A[a-f0-9]{64}\z' -or (Get-Sha256 $Bytes) -cne $hash) {
        throw 'Root CA SHA-256 fingerprint mismatch.'
    }

    $ca = [Security.Cryptography.X509Certificates.X509Certificate2]::new($Bytes)
    $extension = $ca.Extensions['2.5.29.19']
    if (!$extension) { throw 'Expected a root CA basic constraints extension.' }
    $constraints = [Security.Cryptography.X509Certificates.X509BasicConstraintsExtension]::new($extension, $extension.Critical)
    $chain = [Security.Cryptography.X509Certificates.X509Chain]::new()
    try {
        $chain.ChainPolicy.RevocationMode = 'NoCheck'
        $chain.ChainPolicy.VerificationFlags = 'AllowUnknownCertificateAuthority'
        if (!$constraints.CertificateAuthority -or
            [Convert]::ToBase64String($ca.SubjectName.RawData) -cne [Convert]::ToBase64String($ca.IssuerName.RawData) -or
            (Get-Sha256 $ca.RawData) -cne $hash -or !$chain.Build($ca) -or $chain.ChainElements.Count -ne 1) {
            throw 'Expected a valid self-signed root CA certificate.'
        }
        return $ca
    } finally {
        $chain.Dispose()
    }
}

function Sync-InfraTrust([Security.Cryptography.X509Certificates.X509Certificate2]$Certificate, [bool]$Apply) {
    $store = [Security.Cryptography.X509Certificates.X509Store]::new('Root', 'CurrentUser')
    try {
        $store.Open('ReadOnly')
        $installed = $store.Certificates.Find('FindByThumbprint', $Certificate.Thumbprint, $false).Count -gt 0
        if (!$installed -and $Apply) {
            $store.Close()
            $store.Open('ReadWrite')
            $store.Add($Certificate)
            $installed = $store.Certificates.Find('FindByThumbprint', $Certificate.Thumbprint, $false).Count -gt 0
        }
    } finally {
        $store.Dispose()
    }

    $nodeTrust = [Environment]::GetEnvironmentVariable('NODE_USE_SYSTEM_CA', 'User')
    if ($Apply -and $nodeTrust -cne '1') {
        [Environment]::SetEnvironmentVariable('NODE_USE_SYSTEM_CA', '1', 'User')
    }
    if ($Apply) {
        $env:NODE_USE_SYSTEM_CA = '1'
    }
    return $installed -and [Environment]::GetEnvironmentVariable('NODE_USE_SYSTEM_CA', 'User') -ceq '1'
}

function Get-InfraHostsPlan([string]$Address, [string[]]$Names, [switch]$Merge) {
    $ip = ConvertTo-LanAddress $Address
    $path = Join-Path ([Environment]::GetFolderPath('Windows')) 'System32\drivers\etc\hosts'
    $encoding = [Text.Encoding]::GetEncoding(28591)
    $before = [IO.File]::ReadAllBytes($path)
    $original = $encoding.GetString($before)
    if ($original.Contains([string][char]0)) {
        throw 'Unsupported Windows hosts file encoding.'
    }
    $bom = $encoding.GetString([byte[]](0xEF, 0xBB, 0xBF))
    if (!$original.StartsWith($bom)) { $bom = '' }
    $text = $original.Substring($bom.Length)
    $newline = if ($text.Contains("`r`n")) { "`r`n" } else { "`n" }
    $begin = '# BEGIN infra-client'
    $end = '# END infra-client'
    $block = [regex]::new('(?ms)^# BEGIN infra-client\r?\n(?<entries>.*?)^# END infra-client(?:\r?\n|\z)')
    $previous = $block.Match($text)
    $markers = [regex]::Matches($text, '(?m)^# (BEGIN|END) infra-client\r?$').Count
    if ($markers -ne 0 -and ($markers -ne 2 -or !$previous.Success)) {
        throw 'Invalid infra-client block in Windows hosts.'
    }

    $desired = @{}
    if ($Merge -and $previous.Success) {
        foreach ($line in ($previous.Groups['entries'].Value -split '\r?\n')) {
            if ($line -match '^(\S+)[ \t]+(\S+)$') {
                $desired[$Matches[2]] = $Matches[1]
            }
        }
    }
    $aliases = @{}
    foreach ($name in $Names) {
        if ($name.Length -gt 253 -or $name -notmatch '\A(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+lan\z') {
            throw 'Expected explicit .lan names for Windows hosts.'
        }
        $aliases[$name] = $true
        $desired[$name.ToLowerInvariant()] = $ip
    }

    $body = $block.Replace($text, '')
    # Remove only managed aliases from existing lines, retaining other aliases and comments.
    $row = '(?m)^(?<ip>[ \t]*[^#\s]+)(?<names>(?:[ \t]+[^#\s]+)+)(?<tail>[ \t]*(?:#[^\r\n]*)?)(?<ending>\r?\n|$)'
    $body = [regex]::Replace($body, $row, [Text.RegularExpressions.MatchEvaluator]{
        param($match)
        $parsed = $null
        if (![Net.IPAddress]::TryParse($match.Groups['ip'].Value.Trim(), [ref]$parsed)) { return $match.Value }
        $retained = [regex]::Matches($match.Groups['names'].Value, '[ \t]+(?<alias>[^ \t]+)') |
            Where-Object { !$aliases.ContainsKey($_.Groups['alias'].Value) } |
            ForEach-Object { $_.Value }
        $tail = $match.Groups['tail'].Value
        $ending = $match.Groups['ending'].Value
        if ($retained) { return $match.Groups['ip'].Value + ($retained -join '') + $tail + $ending }
        if ($tail.Contains('#')) { return $tail + $ending }
        return ''
    })
    if ($desired.Count -gt 0) {
        if ($body -and !$body.EndsWith("`n")) { $body += $newline }
        $entries = foreach ($name in ($desired.Keys | Sort-Object)) { "$($desired[$name])`t$name" }
        $body += ((@($begin) + @($entries) + @($end, '')) -join $newline)
    }
    $after = $bom + $body
    return @{ Before = $before; After = $encoding.GetBytes($after); Changed = $original -cne $after }
}

function Set-InfraHosts($Plan) {
    $staging = [IO.Path]::GetTempFileName()
    try {
        [IO.File]::WriteAllBytes($staging, $Plan.After)
        $stagingPath = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($staging))
        $program = @'
$ErrorActionPreference = 'Stop'
$hostsPath = Join-Path ([Environment]::GetFolderPath('Windows')) 'System32\drivers\etc\hosts'
$staging = [Text.Encoding]::Unicode.GetString([Convert]::FromBase64String('__STAGING__'))
$sha = [Security.Cryptography.SHA256]::Create()
function Get-Hash([byte[]]$Bytes) {
    [BitConverter]::ToString($sha.ComputeHash($Bytes)).Replace('-', '').ToLowerInvariant()
}
$mutex = [Threading.Mutex]::new($false, 'Global\InfraClientHosts')
$locked = $false
try {
    try { $locked = $mutex.WaitOne(30000) } catch [Threading.AbandonedMutexException] { $locked = $true }
    if (!$locked) { throw 'Windows hosts is busy.' }
    $contents = [IO.File]::ReadAllBytes($staging)
    if ((Get-Hash $contents) -cne '__DESIRED__' -or
        (Get-Hash ([IO.File]::ReadAllBytes($hostsPath))) -cne '__ORIGINAL__') {
        throw 'Windows hosts changed during synchronization.'
    }
    $temporary = "$hostsPath.$([Guid]::NewGuid().ToString('N')).tmp"
    try {
        [IO.File]::WriteAllBytes($temporary, $contents)
        [IO.File]::Replace($temporary, $hostsPath, [NullString]::Value)
    } finally {
        [IO.File]::Delete($temporary)
    }
    Clear-DnsClientCache -ErrorAction SilentlyContinue
} finally {
    if ($locked) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
    $sha.Dispose()
}
'@
        $program = $program.Replace('__STAGING__', $stagingPath).Replace('__DESIRED__', (Get-Sha256 $Plan.After)).Replace('__ORIGINAL__', (Get-Sha256 $Plan.Before))
        $encoded = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($program))
        $powershell = Join-Path ([Environment]::SystemDirectory) 'WindowsPowerShell\v1.0\powershell.exe'
        $child = Start-Process -FilePath $powershell -Verb RunAs -WindowStyle Hidden -Wait -PassThru `
            -ArgumentList @('-NoProfile', '-NonInteractive', '-EncodedCommand', $encoded)
        if ($child.ExitCode -ne 0) { throw 'Could not update Windows hosts.' }
    } finally {
        [IO.File]::Delete($staging)
    }
}

function Set-InfraTextFile([string]$Path, [string]$Contents) {
    if ([IO.File]::Exists($Path) -and [IO.File]::ReadAllText($Path) -ceq $Contents) { return }
    $temporary = "$Path.$([Guid]::NewGuid().ToString('N')).tmp"
    try {
        [IO.File]::WriteAllText($temporary, $Contents, [Text.UTF8Encoding]::new($false))
        if ([IO.File]::Exists($Path)) {
            [IO.File]::Replace($temporary, $Path, [NullString]::Value)
        } else {
            [IO.File]::Move($temporary, $Path)
        }
    } finally {
        [IO.File]::Delete($temporary)
    }
}

function Find-Application([string]$Name) {
    return Get-Command -Name $Name -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1
}

function Test-NodeAndNpm {
    $node = Find-Application 'node.exe'
    $npm = Find-Application 'npm.cmd'
    if (!$node -or !$npm) { return $false }
    $version = & $node.Source --version | Select-Object -First 1
    if ($version -notmatch '\Av(\d+\.\d+\.\d+)\z' -or [version]$Matches[1] -lt [version]'24.6.0') { return $false }
    & $npm.Source --version | Out-Null
    return $LASTEXITCODE -eq 0
}

function Install-InfraNode {
    if (Test-NodeAndNpm) { return }
    $winget = Find-Application 'winget.exe'
    if (!$winget) { throw 'Install Node.js 24.6 or newer with npm, or make WinGet available.' }
    & $winget.Source install --id OpenJS.NodeJS.LTS --exact --source winget --silent `
        --accept-package-agreements --accept-source-agreements --disable-interactivity | Out-Host
    $paths = [Environment]::GetEnvironmentVariable('Path', 'Machine'), [Environment]::GetEnvironmentVariable('Path', 'User'), $env:Path
    $env:Path = ($paths | Where-Object { $_ }) -join ';'
    $installed = Join-Path $env:ProgramFiles 'nodejs'
    if ([IO.File]::Exists((Join-Path $installed 'node.exe'))) { $env:Path = "$installed;$env:Path" }
    if (!(Test-NodeAndNpm)) { throw 'WinGet did not provide Node.js 24.6 or newer with npm.' }
}

function Add-UserPath([string]$Prefix) {
    $current = [Environment]::GetEnvironmentVariable('Path', 'User')
    $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
    $paths = [Environment]::ExpandEnvironmentVariables("$machine;$current") -split ';'
    if (!($paths | Where-Object { $_.TrimEnd('\') -ieq $Prefix.TrimEnd('\') })) {
        [Environment]::SetEnvironmentVariable('Path', "$current;$Prefix".TrimStart(';'), 'User')
    }
    if (!(($env:Path -split ';') -contains $Prefix)) { $env:Path = "$Prefix;$env:Path" }
}

function Install-InfraClient([uri]$Registry, [string]$CaPath) {
    $npm = (Find-Application 'npm.cmd').Source
    $registry = "$($Registry.AbsoluteUri.TrimEnd('/'))/"
    $tokenName = "//$($Registry.Authority)$($Registry.AbsolutePath.TrimEnd('/'))/:_authToken"
    $configuration = [IO.Path]::GetTempFileName()
    $originalToken = $env:INFRA_NPM_TOKEN
    try {
        if (!$env:INFRA_NPM_TOKEN) {
            $userConfig = $env:NPM_CONFIG_USERCONFIG
            if (!$userConfig) { $userConfig = Join-Path ([Environment]::GetFolderPath('UserProfile')) '.npmrc' }
            if ([IO.File]::Exists($userConfig)) {
                $pattern = '(?m)^[ \t]*' + [regex]::Escape($tokenName) + '[ \t]*=[ \t]*(?<token>[^\r\n]*)'
                $settings = [regex]::Matches([IO.File]::ReadAllText($userConfig), $pattern)
                if ($settings.Count -gt 0) {
                    $setting = $settings[$settings.Count - 1].Groups['token'].Value.Trim()
                    $env:INFRA_NPM_TOKEN = if ($setting -match '\A\$\{([a-zA-Z_][a-zA-Z0-9_]*)\}\z') {
                        [Environment]::GetEnvironmentVariable($Matches[1])
                    } else { $setting }
                }
            }
        }
        $contents = "@infra:registry=$registry`n"
        if ($env:INFRA_NPM_TOKEN) {
            if ($env:INFRA_NPM_TOKEN -notmatch '\A[a-zA-Z0-9+/=_.~-]+\z') { throw 'Invalid Verdaccio token.' }
            $contents += "$tokenName=" + '${INFRA_NPM_TOKEN}' + "`n"
        }
        [IO.File]::WriteAllText($configuration, $contents, [Text.UTF8Encoding]::new($false))
        $npmOptions = @('--loglevel=silent', '--logs-max=0')
        try {
            $prefix = & $npm prefix --global @npmOptions 2>$null | Select-Object -Last 1
            if ($LASTEXITCODE -ne 0 -or !$prefix) { throw 'npm prefix failed.' }
            $prefix = $prefix.Trim()
            if (![IO.Path]::IsPathRooted($prefix)) { throw 'npm returned an invalid global prefix.' }
            & $npm install --global '@infra/client' @npmOptions "--prefix=$prefix" "--userconfig=$configuration" `
                "--registry=$registry" "--cafile=$CaPath" --strict-ssl=true --ignore-scripts --no-audit --no-fund 2>$null | Out-Null
            if ($LASTEXITCODE -ne 0) { throw 'npm install failed.' }
        } catch {
            throw 'Could not install @infra/client from Verdaccio. Set INFRA_NPM_TOKEN if the registry requires authentication.'
        }
        Add-UserPath $prefix
        return Join-Path $prefix 'infra-client.cmd'
    } finally {
        $env:INFRA_NPM_TOKEN = $originalToken
        [IO.File]::Delete($configuration)
    }
}

if ($Operation -ne 'Bootstrap') {
    $payload = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::In.ReadToEnd())) | ConvertFrom-Json
    if ($Operation.StartsWith('Trust')) {
        $root = Read-InfraRoot ([Convert]::FromBase64String($payload.certificate)) $payload.fingerprint
        $current = Sync-InfraTrust $root ($Operation -eq 'TrustPull')
    } else {
        $plan = Get-InfraHostsPlan $payload.address $payload.names
        if ($plan.Changed -and $Operation -eq 'HostsPull') {
            Set-InfraHosts $plan
            $plan = Get-InfraHostsPlan $payload.address $payload.names
        }
        $current = !$plan.Changed
    }
    if ($current) { 'current' } else { 'drift' }
    return
}

Confirm-HttpsUrl $ManifestUrl 'ManifestUrl'
Confirm-HttpsUrl $RegistryUrl 'RegistryUrl'
$address = ConvertTo-LanAddress $ServerAddress
if (!$RootCaSha256 -or [bool]$RootCaPath -eq [bool]$RootCaUrl) {
    throw 'Provide RootCaSha256 and exactly one of RootCaPath or RootCaUrl.'
}
if ($RootCaPath) {
    $bytes = [IO.File]::ReadAllBytes((Resolve-Path -LiteralPath $RootCaPath).ProviderPath)
} else {
    Confirm-HttpsUrl $RootCaUrl 'RootCaUrl'
    $download = [IO.Path]::GetTempFileName()
    try {
        Invoke-WebRequest -Uri $RootCaUrl -UseBasicParsing -MaximumRedirection 0 -TimeoutSec 30 -OutFile $download
        $bytes = [IO.File]::ReadAllBytes($download)
    } finally {
        [IO.File]::Delete($download)
    }
}
$certificate = Read-InfraRoot $bytes $RootCaSha256
if (!(Sync-InfraTrust $certificate $true)) { throw 'Could not establish Windows and Node.js trust.' }

$names = @($RegistryUrl.IdnHost, $ManifestUrl.IdnHost) | Where-Object { $_.EndsWith('.lan') } | Select-Object -Unique
if ($names) {
    $plan = Get-InfraHostsPlan $address $names -Merge
    if ($plan.Changed) { Set-InfraHosts $plan }
}
if (@([Net.Dns]::GetHostAddresses($RegistryUrl.DnsSafeHost)).Count -eq 0) { throw 'Could not resolve Verdaccio.' }
Install-InfraNode

$directory = Join-Path ([Environment]::GetFolderPath('LocalApplicationData')) 'Infra\client'
[void][IO.Directory]::CreateDirectory($directory)
$caPath = Join-Path $directory 'root_ca.crt'
$base64 = [Convert]::ToBase64String($certificate.RawData)
$pem = ([regex]::Matches($base64, '.{1,64}') | ForEach-Object { $_.Value }) -join "`n"
Set-InfraTextFile $caPath "-----BEGIN CERTIFICATE-----`n$pem`n-----END CERTIFICATE-----`n"
$connectionPath = Join-Path $directory 'connection.json'
$connection = if ([IO.File]::Exists($connectionPath)) {
    [IO.File]::ReadAllText($connectionPath) | ConvertFrom-Json
} else { [PSCustomObject]@{} }
if ($connection -isnot [PSCustomObject]) { throw 'Invalid infra-client connection.json.' }
$connection | Add-Member -NotePropertyName manifestUrl -NotePropertyValue $ManifestUrl.AbsoluteUri -Force
Set-InfraTextFile $connectionPath (($connection | ConvertTo-Json -Depth 32) + "`n")

$client = Install-InfraClient $RegistryUrl $caPath
& $client pull
if ($LASTEXITCODE -ne 0) { throw 'infra-client pull reported a synchronization failure.' }
