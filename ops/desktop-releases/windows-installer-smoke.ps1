# Run in a Windows CI user session. All test paths use a unique version.
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$nsis = Join-Path ${env:ProgramFiles(x86)} 'NSIS\makensis.exe'
if (!(Test-Path $nsis)) { $nsis = (Get-Command makensis.exe).Source }
$product = 'TestAudit-' + [guid]::NewGuid().ToString('N')
$version = 'v0.0.0-test'
$nextVersion = 'v0.0.1-test'
$temp = Join-Path ([IO.Path]::GetTempPath()) "installer $product"
$source = "$temp\payload"
$base = "$env:LOCALAPPDATA\Programs\MysticEgo\$product"
$target = "$base\$version"
$nextTarget = "$base\$nextVersion"
$shortcut = Join-Path ([Environment]::GetFolderPath('Programs')) "MysticEgo\$product.lnk"
$desktop = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) "MysticEgo $product.lnk"
$keyPrefix = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\MysticEgo-$product"
$key = "$keyPrefix-$version"
$wsh = New-Object -ComObject WScript.Shell
$template = Get-Content -Raw -LiteralPath "$PSScriptRoot\windows-installer.nsi"

function Build-Installer([string] $name, [string] $value, [string] $tag = $version) {
    $out = "$temp\$name.exe"
    Set-Content -LiteralPath "$source\desktop\audit-integrity.json" -Value $value -NoNewline -Encoding ascii
    $text = $template.Replace('@SOURCE@/', "$source\").Replace('@OUTPUT@', $out).
        Replace('@PRODUCT@', $product).Replace('@VERSION@', $tag).
        Replace('@LAUNCH_TARGET@', 'AuditDesktop.exe').Replace('@LAUNCH_ARGS@', '--agent-desktop')
    Set-Content -LiteralPath "$temp\test.nsi" -Value $text -Encoding utf8BOM
    & $nsis /V2 "$temp\test.nsi"
    if ($LASTEXITCODE) { throw "NSIS build failed ($name)" }
}
function Invoke-Installer([string] $name, [bool] $success) {
    $job = Start-Process -FilePath "$temp\$name.exe" -ArgumentList '/S' -Wait -PassThru
    if (($job.ExitCode -eq 0) -ne $success) { throw "Unexpected exit code $($job.ExitCode) for $name" }
}
function Assert-Shortcuts([string] $dir) {
    foreach ($path in @($shortcut, $desktop)) {
        if (!(Test-Path -LiteralPath $path)) { throw "Missing $path" }
        $link = $wsh.CreateShortcut($path)
        if ($link.TargetPath -ne "$dir\AuditDesktop.exe" -or $link.Arguments -ne '--agent-desktop' -or
            $link.WorkingDirectory -ne $dir) { throw "Wrong shortcut target or product: $path" }
    }
}
function Assert-File([string] $path, [string] $value) {
    if ((Get-Content -Raw -LiteralPath $path) -cne $value) { throw "Unexpected contents of $path" }
}

try {
    New-Item -ItemType Directory -Path "$source\desktop" -Force | Out-Null
    'Test' | Set-Content "$source\LICENSE"
    # This small offline stub fails unless NSIS ran verification from the staging directory.
    @'
using System;
using System.IO;
class Verify {
    public static int Main(string[] args) {
        if (args.Length != 1 || args[0] != "--verify-install" ||
            !Environment.CurrentDirectory.EndsWith(".staging")) return 5;
        return File.ReadAllText(@"desktop\audit-integrity.json") == "valid" ? 0 : 6;
    }
}
'@ | Set-Content -LiteralPath "$temp\Verify.cs" -Encoding ascii
    & "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe "/out:$source\AuditDesktop.exe" "$temp\Verify.cs"
    if ($LASTEXITCODE) { throw 'Fixture build failed' }
    Build-Installer good valid
    Build-Installer update valid $nextVersion
    Build-Installer bad corrupt

    # A foreign directory at the destination must survive even a valid installer.
    New-Item -ItemType Directory -Path $target -Force | Out-Null
    Set-Content -LiteralPath "$target\foreign.txt" -Value 'preserve' -NoNewline
    Invoke-Installer good $false
    Assert-File "$target\foreign.txt" preserve
    Remove-Item -LiteralPath "$target\foreign.txt"
    Remove-Item -LiteralPath $target

    Invoke-Installer bad $false
    if ((Test-Path $target) -or (Test-Path $shortcut) -or (Test-Path $desktop) -or (Test-Path $key)) { throw 'Bad installation published' }
    # RMDir /r in NSIS can otherwise cross a junction in an interrupted extraction.
    $junction = "$target.staging\foreign"
    New-Item -ItemType Junction -Path $junction -Target $source | Out-Null
    try {
        Invoke-Installer good $false
        Assert-File "$source\desktop\audit-integrity.json" corrupt
    } finally { [IO.Directory]::Delete($junction) }

    # Preserve a shortcut that was not created by this product.
    Set-Content -LiteralPath $desktop -Value 'preserve' -NoNewline
    Invoke-Installer good $true
    Assert-File "$desktop" preserve
    Remove-Item -LiteralPath $desktop
    if (!(Test-Path $shortcut) -or !(Test-Path $key)) { throw 'Missing registration' }
    Assert-File "$target\desktop\audit-integrity.json" valid

    # Simulate interruption after the first rename. Roll back before verifying again.
    Set-Content -LiteralPath "$target\extra.txt" -Value 'preserve' -NoNewline
    New-Item -ItemType Directory -Path "$target.staging" | Out-Null
    New-Item -ItemType File -Path "$target.staging\.mysticego-$product-$version" | Out-Null
    New-Item -ItemType File -Path "$target.staging\.mysticego-swap" | Out-Null
    Move-Item -LiteralPath $target -Destination "$target.previous"
    Invoke-Installer bad $false
    Assert-File "$target\extra.txt" preserve
    Assert-File "$target\desktop\audit-integrity.json" valid
    Remove-Item -LiteralPath "$target\AuditDesktop.exe"
    Invoke-Installer good $true
    if (!(Test-Path "$target\AuditDesktop.exe")) { throw 'Broken component was not repaired' }
    Assert-File "$target.previous\extra.txt" preserve
    if (Test-Path "$target.staging") { throw 'Staging directory still exists' }

    Assert-Shortcuts $target
    Invoke-Installer update $true
    Assert-Shortcuts $nextTarget
    $old = Start-Process -FilePath "$target\Uninstall.exe" -ArgumentList '/S' -Wait -PassThru
    if ($old.ExitCode -or (Test-Path $target) -or (Test-Path $key)) { throw 'Old uninstall failed' }
    Assert-Shortcuts $nextTarget
    $uninstall = Start-Process -FilePath "$nextTarget\Uninstall.exe" -ArgumentList '/S' -Wait -PassThru
    if ($uninstall.ExitCode -or (Test-Path "$keyPrefix-$nextVersion") -or (Test-Path $nextTarget) -or (Test-Path $shortcut) -or (Test-Path $desktop) -or (Test-Path $key)) {
        throw 'Uninstall failed'
    }
    Assert-File "$target.previous\extra.txt" preserve
    Invoke-Installer bad $false
    if (Test-Path $target) { throw 'Backup restored after intentional uninstall' }
    Write-Host 'NSIS install, recovery, repair and uninstall passed'
} finally {
    foreach ($path in @($temp, $base, $shortcut, $desktop, $key, "$keyPrefix-$nextVersion")) {
        if (Test-Path -LiteralPath $path) { Remove-Item -LiteralPath $path -Recurse -Force }
    }
}
