[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repoRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../..'))
$compose = @('compose', '--project-directory', $repoRoot, '-f', (Join-Path $repoRoot 'compose.yaml'), 'exec', '-T')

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
Invoke-ClientCheck windmill-worker python3 windmill.lan python-smoke.py
Invoke-ClientCheck windmill-worker node windmill.lan node-smoke.cjs
Invoke-ClientCheck windmill-extra node windmill.lan node-smoke.cjs

foreach ($serviceHost in @(@('dagu', 'dagu.lan'), @('windmill', 'windmill.lan'))) {
    $dockerArguments = $compose + @($serviceHost[0], 'curl', '--silent', '--show-error',
        '--max-time', '10', '--output', '/dev/null', "https://$($serviceHost[1])/")
    & docker @dockerArguments
    if ($LASTEXITCODE -ne 0) { throw "curl TLS trust check failed: $($serviceHost[0])" }
}

# Go is already included in the Windmill worker image. Compile in an isolated
# temporary directory inside that container; remove the source and build cache.
$goRunner = 'set -eu; task_tmp=$(mktemp -d); trap ''rm -rf $task_tmp'' EXIT; cat > $task_tmp/main.go; GOCACHE=$task_tmp/cache GO111MODULE=off go run $task_tmp/main.go windmill.lan'
$dockerArguments = $compose + @('windmill-worker', 'sh', '-c', $goRunner)
Get-Content -LiteralPath (Join-Path $PSScriptRoot 'go-smoke.go') -Raw -Encoding UTF8 | & docker @dockerArguments
if ($LASTEXITCODE -ne 0) { throw 'Go TLS trust check failed in windmill-worker' }

Write-Host 'Container trust checks passed (Python, Node, curl, Go; public roots retained).'
