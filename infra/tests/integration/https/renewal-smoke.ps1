#Requires -Version 5.1
[CmdletBinding()]
param()

$ErrorActionPreference = 'Stop'
$repositoryRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../..'))
$fingerprintCode = @'
import hashlib, socket, ssl
context = ssl.create_default_context()
with socket.create_connection(('litellm.lan', 443), timeout=10) as connection:
    with context.wrap_socket(connection, server_hostname='litellm.lan') as secure:
        print(hashlib.sha256(secure.getpeercert(binary_form=True)).hexdigest())
'@

function Get-ServedFingerprint {
    $fingerprint = & docker compose exec -T litellm python -c $fingerprintCode
    if ($LASTEXITCODE -ne 0 -or $fingerprint -notmatch '^[a-f0-9]{64}$') {
        throw 'Unable to validate the served TLS certificate.'
    }
    return $fingerprint
}

Push-Location $repositoryRoot
try {
    $beforeRoot = (Get-FileHash -LiteralPath 'data/pki/trust/root_ca.crt' -Algorithm SHA256).Hash
    $beforeNginx = & docker compose ps -q nginx
    if ($LASTEXITCODE -ne 0 -or -not $beforeNginx) { throw 'nginx is not running.' }
    $beforeLeaf = Get-ServedFingerprint
    & docker compose run --rm --no-deps pki-issue --once --force
    if ($LASTEXITCODE -ne 0) { throw 'Forced certificate issuance failed.' }
    $changed = $false
    for ($attempt = 0; $attempt -lt 12; $attempt++) {
        Start-Sleep -Seconds 2
        $afterLeaf = Get-ServedFingerprint
        if ($afterLeaf -cne $beforeLeaf) { $changed = $true; break }
    }
    if (-not $changed) { throw 'nginx did not serve the renewed certificate within 24 seconds.' }
    if ((Get-FileHash -LiteralPath 'data/pki/trust/root_ca.crt' -Algorithm SHA256).Hash -cne $beforeRoot) {
        throw 'Root CA changed during leaf renewal.'
    }
    $afterNginx = & docker compose ps -q nginx
    if ($LASTEXITCODE -ne 0 -or $afterNginx -cne $beforeNginx) { throw 'nginx container restarted during renewal.' }
    $summary = [ordered]@{
        checkedAt = [DateTime]::UtcNow.ToString('o')
        status = 'passed'
        rootPreserved = $true
        servedCertificateChanged = $true
        nginxContainerRestarted = $false
        certificateValidationEnabled = $true
    }
    $path = Join-Path $repositoryRoot 'data/security/tls-renewal-summary.json'
    [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($path)) | Out-Null
    [IO.File]::WriteAllText($path, ($summary | ConvertTo-Json) + "`n", (New-Object System.Text.UTF8Encoding($false)))
    Write-Output 'Certificate renewed and automatically applied; root preserved; nginx container did not restart.'
}
finally { Pop-Location }
