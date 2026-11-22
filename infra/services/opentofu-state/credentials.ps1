# Определяет функцию чтения и проверки POSTGRES_PASSWORD из локального .env.

function Read-OpenTofuStatePassword {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory = $true)]
        [string]$Path
    )

    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        throw 'Create secrets/opentofu-state/.env from infra/services/opentofu-state/.env.example and fill POSTGRES_PASSWORD manually.'
    }

    $password = $null
    $assignments = 0
    foreach ($line in [System.IO.File]::ReadAllLines($Path)) {
        if ([string]::IsNullOrWhiteSpace($line) -or $line -match '^\s*#') {
            continue
        }
        if ($line -notmatch '^POSTGRES_PASSWORD=(.*)$') {
            throw 'The state database env file accepts only comments and POSTGRES_PASSWORD=<literal value>.'
        }
        $assignments++
        $password = $Matches[1]
    }
    if ($assignments -ne 1 -or [string]::IsNullOrEmpty($password)) {
        throw 'Set exactly one nonempty POSTGRES_PASSWORD in secrets/opentofu-state/.env.'
    }
    if ($password -match '[\s"''\x00-\x1F\x7F]') {
        throw 'POSTGRES_PASSWORD must be a literal single-line value without spaces, control characters, or quotes.'
    }

    return $password
}
