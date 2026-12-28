# Offline, no Pester required. Replace HTTP, Windows trust and process creation.
$ErrorActionPreference = 'Stop'
. "$PSScriptRoot/obsidian-windows.ps1"

if ($release.AbsoluteUri -cne 'https://github.com/obsidianmd/obsidian-releases/releases/download/v1.16.2/Obsidian-1.16.2.exe' -or
    $bytes -ne 250394528 -or $digest -ne '7091e2cbb364120d9a217a63c9eb95e09998d19cd888d1a5dced8b6f461d7f4c') {
    throw 'Review the official release pins before updating the installer'
}

$bytes = 5
$digest = (Get-FileHash -InputStream ([IO.MemoryStream]::new([Text.Encoding]::ASCII.GetBytes('hello')))).Hash
$fixture = Join-Path ([IO.Path]::GetTempPath()) "MysticEgo setup $([guid]::NewGuid().ToString('N')).bin"

function Get-ReleaseResponse([uri] $url) {
    $code = 302
    if ($url -ne $release) {
        if ($url.AbsoluteUri -cne 'https://release-assets.githubusercontent.com/test') {
            throw 'Unexpected request reached the transport'
        }
        $code = $scenario.status
    }
    $response = [pscustomobject]@{
        StatusCode = [Net.HttpStatusCode]$code
        Headers = @{ Location = $scenario.location }
        ContentLength = $scenario.length
    }
    $response | Add-Member ScriptMethod GetResponseStream {
        return [IO.MemoryStream]::new([Text.Encoding]::ASCII.GetBytes($scenario.body))
    }
    $response | Add-Member ScriptMethod Dispose {}
    return $response
}

function Get-AuthenticodeSignature([string] $LiteralPath) {
    if ($LiteralPath -ne $fixture) { throw 'Unexpected signature target' }
    $cert = [pscustomobject]@{}
    $cert | Add-Member ScriptMethod GetNameInfo { return $scenario.publisher }
    return [pscustomobject]@{ Status = $scenario.signature; SignerCertificate = $cert }
}

function Start-ObsidianInstaller([Diagnostics.ProcessStartInfo] $start) {
    $scenario.starts++
    if ($start.UseShellExecute -or $start.Arguments -cne '/S /currentuser' -or $start.FileName -ne $fixture) {
        throw 'Unexpected process launch parameters'
    }
    $child = [pscustomobject]@{ ExitCode = $scenario.exitCode }
    $child | Add-Member ScriptMethod WaitForExit { return !$scenario.timeout }
    $child | Add-Member ScriptMethod Dispose {}
    return $child
}

function Assert-Setup([string] $name, [hashtable] $options, [string] $expectedError, [int] $expectedStarts = 0) {
    $script:scenario = @{
        status = 200; location = 'https://release-assets.githubusercontent.com/test'
        length = 5; body = 'hello'; signature = 'Valid'; publisher = 'Dynalist Inc'
        starts = 0; exitCode = 0; timeout = $false
    }
    foreach ($key in $options.Keys) { $scenario[$key] = $options[$key] }
    $message = ''
    $stream = [IO.File]::Open($fixture, 'CreateNew', 'Write', 'None')
    try {
        try { Save-Obsidian $stream } finally { $stream.Dispose() }
        Install-VerifiedObsidian $fixture
    } catch { $message = $_.Exception.Message }
    finally { [IO.File]::Delete($fixture) }
    if ($message -ne $expectedError -or $scenario.starts -ne $expectedStarts) {
        throw "Failed '$name' with '$message' and $($scenario.starts) launch attempts"
    }
    Write-Output "Passed $name"
}

Assert-Setup 'valid fixture' @{} '' 1
Assert-Setup 'child failure' @{ exitCode = 1 } 'Obsidian setup failed' 1
Assert-Setup 'timeout' @{ timeout = $true } 'Obsidian setup failed' 1
Assert-Setup 'unsigned' @{ signature = 'NotSigned' } 'Untrusted Obsidian publisher'
Assert-Setup 'wrong publisher' @{ publisher = 'Other' } 'Untrusted Obsidian publisher'
Assert-Setup 'wrong hash' @{ body = 'heXlo' } 'Unexpected Obsidian installer'
Assert-Setup 'truncated body' @{ body = 'he' } 'Unexpected Obsidian installer'
Assert-Setup 'wrong length' @{ length = 12 } 'Unexpected release response'
Assert-Setup 'second redirect' @{ status = 302 } 'Unexpected release response'
foreach ($url in @(
    'http://release-assets.githubusercontent.com/test',
    'https://release-assets.githubusercontent.com.invalid/test',
    'https://release-assets.githubusercontent.com:8443/test',
    'https://user@release-assets.githubusercontent.com/test'
)) {
    Assert-Setup $url @{ location = $url } 'Unexpected release host'
}
