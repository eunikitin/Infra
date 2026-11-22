# Launcher tests: synthetic dotenv files, mocked Docker/curl, public CA existence only.
# Run in a separate process: powershell -NoProfile -File ./infra/tests/unit/opentofu/launcher.tests.ps1
$ErrorActionPreference = 'Stop'
$launcher = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../../../automation/executors/opentofu/openbao.ps1'))
$scratch = Join-Path ([IO.Path]::GetTempPath()) ('infra-tofu-launcher-' + [guid]::NewGuid().ToString('N'))
$fixture = Join-Path $scratch 'synthetic source.env'
$savedKey = [Environment]::GetEnvironmentVariable('TF_VAR_litellm_master_key', 'Process')
$savedToken = [Environment]::GetEnvironmentVariable('VAULT_TOKEN', 'Process')
$originalLocation = Get-Location
$originalDocker = Get-Item Function:global:docker -ErrorAction SilentlyContinue
$originalCurl = Get-Item Function:global:curl.exe -ErrorAction SilentlyContinue
$global:LauncherTestCalls = New-Object System.Collections.ArrayList
$global:LauncherTestCurlCalls = New-Object System.Collections.ArrayList
$global:LauncherTestResponse = ''
$global:LauncherTestExitCode = 0
$passed = 0

function Assert-True([bool]$Condition, [string]$Message) {
    if (-not $Condition) { throw $Message }
}
function global:docker {
    [void]$global:LauncherTestCalls.Add([pscustomobject]@{
        Arguments = @($args)
        Key = $env:TF_VAR_litellm_master_key
    })
    $global:LASTEXITCODE = $global:LauncherTestExitCode
    'Synthetic Docker output.'
}
function global:curl.exe {
    [void]$global:LauncherTestCurlCalls.Add([pscustomobject]@{
        Arguments = @($args)
        Headers = [string]::Join("`n", [string[]]@($input))
    })
    $global:LASTEXITCODE = 0
    $global:LauncherTestResponse
}
function Invoke-Fixture([string]$Content, [hashtable]$Options = @{}) {
    [IO.File]::WriteAllText($fixture, $Content)
    $global:LauncherTestCalls.Clear()
    $failure = $null
    $captured = @()
    try { $captured = @(& $launcher -LiteLlmEnvFile $fixture @Options *>&1) }
    catch { $failure = $_; $captured += $_ }
    [pscustomobject]@{ Error = $failure; Output = ($captured | Out-String) }
}
function Assert-Restored {
    Assert-True ($env:TF_VAR_litellm_master_key -ceq 'previous-synthetic-value') 'Previous TF_VAR value was not restored.'
    Assert-True ((Get-Location).Path -eq $scratch) 'Working directory was not restored.'
}

try {
    [void][IO.Directory]::CreateDirectory($scratch)
    Set-Location -LiteralPath $scratch
    $env:VAULT_TOKEN = 'synthetic-launcher-token'
    $env:TF_VAR_litellm_master_key = 'previous-synthetic-value'
    $validCases = @(
        @{ Text = 'LITELLM_MASTER_KEY=sk-synthetic-bare'; Value = 'sk-synthetic-bare' },
        @{ Text = "export LITELLM_MASTER_KEY = 'sk-synthetic-`$(throw)-`$env:PATH-#' # comment"; Value = 'sk-synthetic-$(throw)-$env:PATH-#' },
        @{ Text = "# ignored`nOTHER_VALUE=ignored`nLITELLM_MASTER_KEY=`"sk-synthetic-double`" # comment"; Value = 'sk-synthetic-double' }
    )
    foreach ($case in $validCases) {
        $result = Invoke-Fixture $case.Text
        Assert-True ($null -eq $result.Error) 'A supported literal assignment failed.'
        Assert-True ($global:LauncherTestCalls.Count -eq 1) 'Default action must invoke only one Docker command.'
        $call = $global:LauncherTestCalls[0]
        Assert-True ($call.Key -ceq $case.Value) 'The literal key changed during parsing.'
        Assert-True ($call.Arguments -contains 'plan') 'Default action did not run Plan.'
        Assert-True (-not ($call.Arguments -contains 'apply')) 'Default action applied changes.'
        Assert-True (-not (($call.Arguments -join ' ').Contains($case.Value))) 'Secret leaked into Docker arguments.'
        Assert-True (-not $result.Output.Contains($case.Value)) 'Secret leaked into launcher output.'
        Assert-Restored
        $passed++
    }
    $invalidCases = @(
        'OTHER_VALUE=sk-synthetic-missing',
        "LITELLM_MASTER_KEY=''",
        "LITELLM_MASTER_KEY=sk-synthetic-first`nLITELLM_MASTER_KEY=sk-synthetic-second",
        'LITELLM_MASTER_KEY="sk-synthetic-unclosed',
        'LITELLM_MASTER_KEY="sk-synthetic-$env:PATH"',
        'LITELLM_MASTER_KEY=sk-synthetic-$(throw)'
    )
    foreach ($content in $invalidCases) {
        $result = Invoke-Fixture $content
        Assert-True ($null -ne $result.Error) 'Malformed or ambiguous dotenv input was accepted.'
        Assert-True ($global:LauncherTestCalls.Count -eq 0) 'Docker ran for rejected dotenv input.'
        Assert-True (-not $result.Output.Contains('sk-synthetic-')) 'A rejected secret leaked into the error.'
        Assert-Restored
        $passed++
    }
    foreach ($badPlanName in @('../escape.tfplan', 'C:\escape.tfplan', 'plan.json')) {
        $result = Invoke-Fixture 'LITELLM_MASTER_KEY=sk-synthetic-safe' @{ PlanName = $badPlanName }
        Assert-True ($null -ne $result.Error -and $global:LauncherTestCalls.Count -eq 0) 'Unsafe plan basename reached Docker.'
        Assert-Restored
    }
    $passed++
    $global:LauncherTestExitCode = 23
    $result = Invoke-Fixture 'LITELLM_MASTER_KEY=sk-synthetic-failure'
    Assert-True ($null -ne $result.Error) 'Docker failure was not propagated.'
    Assert-True (-not $result.Output.Contains('sk-synthetic-failure')) 'Secret leaked on Docker failure.'
    Assert-Restored
    $passed++
    $global:LauncherTestExitCode = 0
    [Environment]::SetEnvironmentVariable('TF_VAR_litellm_master_key', $null, 'Process')
    $result = Invoke-Fixture 'LITELLM_MASTER_KEY=sk-synthetic-absent'
    Assert-True ($null -eq $result.Error) 'Plan with absent previous TF_VAR failed.'
    Assert-True ($null -eq [Environment]::GetEnvironmentVariable('TF_VAR_litellm_master_key', 'Process')) 'An originally absent TF_VAR was left set.'
    $passed++
    $global:LauncherTestCalls.Clear()
    & $launcher -Action Validate -LiteLlmEnvFile (Join-Path $scratch 'does-not-exist.env') *> $null
    Assert-True ($global:LauncherTestCalls.Count -eq 2) 'Validate unexpectedly read dotenv or skipped checks.'
    $passed++
    $env:TF_VAR_litellm_master_key = 'previous-synthetic-value'
    $verifyCases = @(
        @{ Body = '{"data":{"data":{"value":"sk-synthetic-verify"},"metadata":{"version":7}}}'; Status = 200; Success = $true },
        @{ Body = '{"data":{"data":{"value":"sk-synthetic-mismatch"},"metadata":{"version":7}}}'; Status = 200; Success = $false },
        @{ Body = '{"errors":["sk-synthetic-http"]}'; Status = 403; Success = $false },
        @{ Body = '{"data":"sk-synthetic-json'; Status = 200; Success = $false }
    )
    foreach ($case in $verifyCases) {
        $global:LauncherTestCurlCalls.Clear()
        $global:LauncherTestResponse = $case.Body + "`n" + $case.Status
        $result = Invoke-Fixture 'LITELLM_MASTER_KEY=sk-synthetic-verify' @{ Action = 'Verify' }
        Assert-True (($null -eq $result.Error) -eq $case.Success) 'Verify accepted a failed comparison or rejected a valid response.'
        Assert-True ($global:LauncherTestCalls.Count -eq 0 -and $global:LauncherTestCurlCalls.Count -eq 1) 'Verify used an unexpected command.'
        $call = $global:LauncherTestCurlCalls[0]
        Assert-True ($call.Arguments -contains '@-') 'Verify did not deliver headers on stdin.'
        Assert-True ($call.Headers.Contains('X-Vault-Token: synthetic-launcher-token')) 'Verify token header was not delivered on stdin.'
        Assert-True (-not (($call.Arguments -join ' ').Contains('synthetic-launcher-token'))) 'Verify token leaked into curl arguments.'
        Assert-True (-not $result.Output.Contains('sk-synthetic-') -and -not $result.Output.Contains('synthetic-launcher-token')) 'Verify leaked a secret response or token.'
        if ($case.Success) {
            Assert-True ($result.Output.Contains('value matches source: true; KV version: 7.')) 'Verify omitted the comparison result or version.'
        }
        Assert-Restored
        $passed++
    }
    Write-Output "PASS: $passed launcher checks; Docker/curl mocked; no OpenBao or source credentials accessed."
} finally {
    Set-Location -LiteralPath $originalLocation.Path
    [Environment]::SetEnvironmentVariable('TF_VAR_litellm_master_key', $savedKey, 'Process')
    [Environment]::SetEnvironmentVariable('VAULT_TOKEN', $savedToken, 'Process')
    Remove-Item Function:global:docker -ErrorAction SilentlyContinue
    if ($originalDocker) { Set-Item Function:global:docker $originalDocker.ScriptBlock }
    Remove-Item Function:global:curl.exe -ErrorAction SilentlyContinue
    if ($originalCurl) { Set-Item Function:global:curl.exe $originalCurl.ScriptBlock }
    Remove-Variable LauncherTestCalls, LauncherTestCurlCalls, LauncherTestResponse, LauncherTestExitCode -Scope Global -ErrorAction SilentlyContinue
    if (Test-Path -LiteralPath $scratch) {
        $cleanupPath = (Resolve-Path -LiteralPath $scratch).ProviderPath
        $tempRoot = [IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\', '/') + [IO.Path]::DirectorySeparatorChar
        if (-not $cleanupPath.StartsWith($tempRoot, [StringComparison]::OrdinalIgnoreCase) -or
            [IO.Path]::GetFileName($cleanupPath) -notmatch '^infra-tofu-launcher-[a-f0-9]{32}$') {
            throw 'Refusing cleanup outside the verified temporary fixture directory.'
        }
        Remove-Item -LiteralPath $cleanupPath -Recurse -Force
    }
}
