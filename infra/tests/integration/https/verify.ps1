[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repoRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../..'))
$compose = @('compose', '-f', (Join-Path $repoRoot 'infra/compose/compose.yaml'), 'exec', '-T')

function Invoke-ClientCheck {
    param([string]$Service, [string]$Runtime, [string]$Hostname, [string]$Source)
    Write-Host "Checking $Runtime TLS trust in $Service -> $Hostname"
    $dockerArguments = $compose + @($Service, $Runtime, '-', $Hostname)
    Get-Content -LiteralPath (Join-Path $PSScriptRoot $Source) -Raw -Encoding UTF8 | & docker @dockerArguments
    if ($LASTEXITCODE -ne 0) { throw "TLS trust check failed: $Service ($Runtime)" }
}

# exec inherits the configured service environment and the existing read-only
# public trust mount. No private CA state or bootstrap credentials are read.
Invoke-ClientCheck authentik python authentik.lan python-smoke.py
Invoke-ClientCheck authentik-worker python authentik.lan python-smoke.py
Invoke-ClientCheck litellm python litellm.lan python-smoke.py
Invoke-ClientCheck infisical node infisical.lan node-smoke.cjs

$dockerArguments = $compose + @('dagu', 'curl', '--silent', '--show-error',
    '--max-time', '10', '--output', '/dev/null', 'https://dagu.lan/')
& docker @dockerArguments
if ($LASTEXITCODE -ne 0) { throw 'curl TLS trust check failed: dagu' }

Write-Host 'Container trust checks passed (Python, Node, curl; public roots retained).'
