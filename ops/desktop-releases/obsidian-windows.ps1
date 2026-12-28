# Bundled with the interactive AuditDesktop installer. Called only after opt-in.
# Windows PowerShell 5.1. A failure is optional and handled by the NSIS caller.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version 3.0

# Update URL, size, SHA-256 and signer together from the official release.
$release = [uri]'https://github.com/obsidianmd/obsidian-releases/releases/download/v1.16.2/Obsidian-1.16.2.exe'
$bytes = 250394528
$digest = '7091e2cbb364120d9a217a63c9eb95e09998d19cd888d1a5dced8b6f461d7f4c'

function Get-ReleaseResponse([uri] $url) {
    $request = [Net.WebRequest]::CreateHttp($url)
    $request.AllowAutoRedirect = $false
    $request.UserAgent = 'MysticEgo-AuditDesktop'
    $request.Timeout = 30000
    $request.ReadWriteTimeout = 30000
    return $request.GetResponse()
}

function Save-Obsidian([IO.Stream] $destination) {
    $response = Get-ReleaseResponse $release
    try {
        # GitHub issues a temporary signed URL. Never follow arbitrary redirects.
        if ($response.StatusCode -eq 302) {
            $asset = [uri]$response.Headers['Location']
            if ($asset.Scheme -ne 'https' -or $asset.Host -ne 'release-assets.githubusercontent.com' -or
                $asset.Port -ne 443 -or $asset.UserInfo) { throw 'Unexpected release host' }
            $response.Dispose()
            $response = Get-ReleaseResponse $asset
        }
        if ($response.StatusCode -ne 200 -or $response.ContentLength -ne $bytes) {
            throw 'Unexpected release response'
        }
        $response.GetResponseStream().CopyTo($destination)
    } finally { $response.Dispose() }
}

function Start-ObsidianInstaller([Diagnostics.ProcessStartInfo] $start) {
    return [Diagnostics.Process]::Start($start)
}

function Install-VerifiedObsidian([string] $path) {
    # Keep a read-only handle through verification and launch to prevent replacement.
    $lock = [IO.File]::Open($path, 'Open', 'Read', 'Read')
    try {
        if ($lock.Length -ne $bytes -or (Get-FileHash -InputStream $lock -Algorithm SHA256).Hash -ne $digest) {
            throw 'Unexpected Obsidian installer'
        }
        $signature = Get-AuthenticodeSignature -LiteralPath $path
        if ($signature.Status -ne 'Valid' -or !$signature.SignerCertificate -or
            $signature.SignerCertificate.GetNameInfo('SimpleName', $false) -cne 'Dynalist Inc') {
            throw 'Untrusted Obsidian publisher'
        }
        # Do not use the shell or request elevation. Only install for this account.
        $start = [Diagnostics.ProcessStartInfo]::new($path, '/S /currentuser')
        $start.UseShellExecute = $false
        $start.WorkingDirectory = $PSScriptRoot
        $process = Start-ObsidianInstaller $start
        try {
            if (!$process.WaitForExit(180000) -or $process.ExitCode -ne 0) { throw 'Obsidian setup failed' }
        } finally { $process.Dispose() }
    } finally { $lock.Dispose() }
}

function Install-ObsidianForCurrentUser {
    $principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
    if ($principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { throw 'Elevated setup refused' }
    $path = Join-Path $PSScriptRoot 'Obsidian-1.16.2.exe'
    $file = [IO.File]::Open($path, 'CreateNew', 'Write', 'None')
    try {
        try { Save-Obsidian $file } finally { $file.Dispose() }
        Install-VerifiedObsidian $path
    } finally { [IO.File]::Delete($path) }
}

# Dot sourcing exposes the helpers without downloading or installing anything.
if ($MyInvocation.InvocationName -ne '.') { Install-ObsidianForCurrentUser }
