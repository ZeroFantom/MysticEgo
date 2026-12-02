# Disposable GitHub-hosted Windows CI rehearsal only.
param([switch]$DisposableCi)
$ErrorActionPreference = 'Stop'
if (-not $DisposableCi -or $env:GITHUB_ACTIONS -ne 'true' -or
    $env:RUNNER_ENVIRONMENT -ne 'github-hosted' -or -not $IsWindows) {
    throw 'Requires disposable hosted Windows CI'
}
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$principal = [Security.Principal.WindowsPrincipal]::new($identity)
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    throw 'Administrative fixture setup required'
}
$python = (Get-Command python -CommandType Application).Source
$tag = [Guid]::NewGuid().ToString('N').Substring(0,12)
$oldName = "meold$tag"
$newName = "menew$tag"
$root = Join-Path $env:PUBLIC "mysticego-fence-$tag"
$control = Join-Path $env:PUBLIC "mysticego-fence-control-$tag"
$childPath = Join-Path $control "fixture.py"
$createdControl = $false
$old = $null
$new = $null
$held = $null
$createdRoot = $false
$child = @'
import pathlib, sqlite3, sys
root = pathlib.Path(sys.argv[1])
mode = sys.argv[2]
db = root / "auth.db"
key = root / "key-fixture.xml"
if mode == "init":
    key.write_bytes(b"fixture-wrapped-key")
    with sqlite3.connect(db) as c:
        c.execute("PRAGMA journal_mode=DELETE")
        c.execute("CREATE TABLE fixture(id INTEGER PRIMARY KEY,payload INTEGER NOT NULL)")
        c.execute("INSERT INTO fixture VALUES(1,10)")
elif mode == "deny":
    try:
        key.read_bytes()
    except PermissionError:
        pass
    else:
        raise RuntimeError("key path was readable")
    try:
        with sqlite3.connect(db.as_uri() + "?mode=rw", uri=True) as c:
            c.execute("SELECT payload FROM fixture").fetchone()
    except (PermissionError, sqlite3.OperationalError):
        pass
    else:
        raise RuntimeError("SQLite path was accessible")
elif mode == "hold":
    with key.open("rb") as handle, sqlite3.connect(db) as c:
        c.execute("UPDATE fixture SET payload=20 WHERE id=1")
        c.commit()
        c.execute("BEGIN IMMEDIATE")
        c.execute("UPDATE fixture SET payload=99 WHERE id=1")
        print("held", flush=True)
        if sys.stdin.readline().strip() != "probe":
            raise RuntimeError("unexpected control message")
        handle.seek(0)
        if handle.read() != b"fixture-wrapped-key":
            raise RuntimeError("existing handle unexpectedly invalid")
        print("handle-still-readable", flush=True)
        sys.stdin.readline()
        raise RuntimeError("old process was not terminated")
elif mode == "replacement":
    if key.read_bytes() != b"fixture-wrapped-key":
        raise RuntimeError("synthetic key changed")
    with sqlite3.connect(db) as c:
        if c.execute("SELECT payload FROM fixture WHERE id=1").fetchone() != (20,):
            raise RuntimeError("uncommitted old write survived")
        c.execute("UPDATE fixture SET payload=30 WHERE id=1")
elif mode == "verify":
    with sqlite3.connect(db.as_uri() + "?mode=ro", uri=True) as c:
        if c.execute("SELECT payload FROM fixture WHERE id=1").fetchone() != (30,):
            raise RuntimeError("replacement write not confirmed")
else:
    raise RuntimeError("unknown fixture mode")
'@
function Set-FixtureAcl {
    param([string[]]$Arguments)
    & icacls.exe @Arguments | Out-Null
    if ($LASTEXITCODE -ne 0) { throw 'Fixture ACL update failed' }
}
function New-FixtureCredential([string]$Name) {
    $password = ConvertTo-SecureString ("aA1!" + [Guid]::NewGuid().ToString('N') + [Guid]::NewGuid().ToString('N')) -AsPlainText -Force
    $user = New-LocalUser -Name $Name -Password $password -Description 'Disposable MysticEgo CI fixture'
    # Do not place the account in administrative groups.
    $users = Get-LocalGroup -SID 'S-1-5-32-545'
    if (-not (Get-LocalGroupMember -Group $users | Where-Object { $_.SID -eq $user.SID })) {
        Add-LocalGroupMember -Group $users -Member $user
    }
    return [PSCustomObject]@{ Name = $Name; Password = $password; Sid = $user.SID.Value }
}
function Start-FixtureChild($Account, [string]$Mode) {
    $info = [Diagnostics.ProcessStartInfo]::new()
    $info.FileName = $python
    $info.WorkingDirectory = $env:PUBLIC
    $info.UseShellExecute = $false
    $info.RedirectStandardInput = $true
    $info.RedirectStandardOutput = $true
    $info.RedirectStandardError = $true
    $info.CreateNoWindow = $true
    $info.UserName = $Account.Name
    $info.Domain = $env:COMPUTERNAME
    $info.Password = $Account.Password
    $info.LoadUserProfile = $false
    foreach ($arg in @('-I',$childPath,$root,$Mode)) { $info.ArgumentList.Add($arg) }
    return [Diagnostics.Process]::Start($info)
}
function Read-FixtureLine($Process, [string]$Expected) {
    $task = $Process.StandardOutput.ReadLineAsync()
    if (-not $task.Wait(20000) -or $task.Result -ne $Expected) {
        throw "Unexpected fixture process response ($Expected)"
    }
}
function Invoke-FixtureChild($Account, [string]$Mode) {
    $proc = Start-FixtureChild $Account $Mode
    try {
        $stderr = $proc.StandardError.ReadToEndAsync()
        $stdout = $proc.StandardOutput.ReadToEndAsync()
        if (-not $proc.WaitForExit(20000)) { throw "Fixture child timed out: $Mode" }
        if ($proc.ExitCode -ne 0) { throw "Fixture child failed ($Mode): $($stderr.Result)" }
    } finally {
        if (-not $proc.HasExited) { $proc.Kill(); $proc.WaitForExit() }
        $proc.Dispose()
    }
}
try {
    if ((Test-Path -LiteralPath $root) -or (Test-Path -LiteralPath $control) -or (Get-LocalUser -Name $oldName -ErrorAction SilentlyContinue) -or
        (Get-LocalUser -Name $newName -ErrorAction SilentlyContinue)) { throw 'Fixture already exists' }
    New-Item -ItemType Directory -Path $root | Out-Null
    $createdRoot = $true
    Set-FixtureAcl @($root,'/inheritance:r','/grant:r','*S-1-5-32-544:(OI)(CI)F','*S-1-5-18:(OI)(CI)F')
    New-Item -ItemType Directory -Path $control | Out-Null
    $createdControl = $true
    Set-FixtureAcl @($control,'/inheritance:r','/grant:r','*S-1-5-32-544:(OI)(CI)F','*S-1-5-18:(OI)(CI)F','*S-1-5-32-545:(OI)(CI)RX')
    Set-Content -LiteralPath $childPath -Value $child -Encoding utf8
    & $python -I $childPath $root init
    if ($LASTEXITCODE -ne 0) { throw 'Fixture initialization failed' }
    $old = New-FixtureCredential $oldName
    $new = New-FixtureCredential $newName
    if ($old.Sid -eq $new.Sid) { throw 'Distinct fixture SIDs required' }
    Set-FixtureAcl @($root,'/grant:r',"*$($old.Sid):(OI)(CI)M")
    Invoke-FixtureChild $new deny
    $held = Start-FixtureChild $old hold
    Read-FixtureLine $held 'held'
    # Remove the old SID from this disposable directory and its descendants.
    # An already granted handle need not be revoked by an NTFS DACL change.
    Set-FixtureAcl @($root,'/remove:g',"*$($old.Sid)",'/T')
    Invoke-FixtureChild $old deny
    Invoke-FixtureChild $new deny
    $held.StandardInput.WriteLine('probe')
    $held.StandardInput.Flush()
    Read-FixtureLine $held 'handle-still-readable'
    $held.Kill()
    if (-not $held.WaitForExit(20000)) { throw 'Old fixture process did not exit' }
    if ($held.ExitCode -eq 0) { throw 'Expected forced fixture termination' }
    $held.Dispose()
    $held = $null
    Set-FixtureAcl @($root,'/grant:r',"*$($new.Sid):(OI)(CI)M")
    Invoke-FixtureChild $old deny
    Invoke-FixtureChild $new replacement
    Invoke-FixtureChild $old deny
    & $python -I $childPath $root verify
    if ($LASTEXITCODE -ne 0) { throw 'Replacement verification failed' }
    Write-Output 'Windows storage fence smoke passed: distinct unprivileged SIDs, NTFS ACL denial, existing handle survives ACL change, exact process termination, SQLite rollback and replacement admission. Synthetic key fixture; no activation.'
} finally {
    if ($null -ne $held) {
        if (-not $held.HasExited) { $held.Kill(); $held.WaitForExit() }
        $held.Dispose()
    }
    if ($createdRoot -and (Test-Path -LiteralPath $root)) { Remove-Item -LiteralPath $root -Recurse -Force }
    if ($createdControl -and (Test-Path -LiteralPath $control)) { Remove-Item -LiteralPath $control -Recurse -Force }
    # The names are randomly generated exclusively for this ephemeral fixture.
    foreach ($name in @($oldName,$newName)) {
        if (Get-LocalUser -Name $name -ErrorAction SilentlyContinue) { Remove-LocalUser -Name $name }
    }
}
