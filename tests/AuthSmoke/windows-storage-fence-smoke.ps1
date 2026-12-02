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
import pathlib, sqlite3, sys, time, traceback, ctypes
root = pathlib.Path(sys.argv[1])
mode = sys.argv[2]
db = root / "auth.db"
key = root / "key-fixture.xml"
channel = pathlib.Path(sys.argv[3]) if len(sys.argv) > 3 else None
if channel is not None:
    ctypes.windll.kernel32.SetErrorMode(0x0001 | 0x0002 | 0x8000)
    def report(message):
        (channel / "status.txt").write_text(message, encoding="utf-8")
    def exception_hook(kind, value, tb):
        (channel / "error.txt").write_text("".join(traceback.format_exception(kind, value, tb)), encoding="utf-8")
    sys.excepthook = exception_hook
    report("started")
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
        report("held")
        deadline = time.monotonic() + 120
        while not (channel / "probe").exists():
            if time.monotonic() >= deadline:
                raise RuntimeError("probe timeout")
            time.sleep(0.1)
        handle.seek(0)
        if handle.read() != b"fixture-wrapped-key":
            raise RuntimeError("existing handle unexpectedly invalid")
        report("handle-still-readable")
        time.sleep(120)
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
if channel is not None:
    report("success")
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
    $channel = Join-Path $control ([Guid]::NewGuid().ToString('N'))
    New-Item -ItemType Directory -Path $channel | Out-Null
    Set-FixtureAcl @($channel,'/inheritance:r','/grant:r','*S-1-5-32-544:(OI)(CI)F','*S-1-5-18:(OI)(CI)F',"*$($Account.Sid):(OI)(CI)M")
    $info = [Diagnostics.ProcessStartInfo]::new()
    $info.FileName = $python
    $info.WorkingDirectory = $channel
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.UserName = $Account.Name
    $info.Domain = $env:COMPUTERNAME
    $info.Password = $Account.Password
    $info.LoadUserProfile = $false
    foreach ($arg in @('-I','-B',$childPath,$root,$Mode,$channel)) { $info.ArgumentList.Add($arg) }
    $proc = [Diagnostics.Process]::Start($info)
    return [PSCustomObject]@{ Process = $proc; Channel = $channel }
}
function Read-FixtureStatus($Child, [string]$Expected) {
    $clock = [Diagnostics.Stopwatch]::StartNew()
    $status = Join-Path $Child.Channel 'status.txt'
    $errorPath = Join-Path $Child.Channel 'error.txt'
    do {
        if (Test-Path -LiteralPath $errorPath) {
            throw "Fixture child error: $(Get-Content -LiteralPath $errorPath -Raw)"
        }
        if (Test-Path -LiteralPath $status) {
            $value = Get-Content -LiteralPath $status -Raw -ErrorAction SilentlyContinue
            if ($value -eq $Expected) { return }
        }
        if ($Child.Process.HasExited) { throw "Fixture child exited $($Child.Process.ExitCode) before $Expected" }
        Start-Sleep -Milliseconds 100
    } while ($clock.Elapsed.TotalSeconds -lt 45)
    throw "Fixture child timed out waiting for $Expected"
}
function Stop-FixtureChild($Child) {
    if (-not $Child.Process.HasExited) {
        $Child.Process.Kill()
        if (-not $Child.Process.WaitForExit(20000)) { throw 'Fixture child did not exit' }
    }
}
function Invoke-FixtureChild($Account, [string]$Mode) {
    $run = Start-FixtureChild $Account $Mode
    try {
        if (-not $run.Process.WaitForExit(45000)) {
            $observed = Get-Content -LiteralPath (Join-Path $run.Channel 'status.txt') -Raw -ErrorAction SilentlyContinue
            throw "Fixture child timed out ($Mode), last status: $observed"
        }
        $failure = Get-Content -LiteralPath (Join-Path $run.Channel 'error.txt') -Raw -ErrorAction SilentlyContinue
        $status = Get-Content -LiteralPath (Join-Path $run.Channel 'status.txt') -Raw -ErrorAction SilentlyContinue
        if ($run.Process.ExitCode -ne 0 -or $status -ne 'success') {
            throw "Fixture child failed ($Mode): exit=$($run.Process.ExitCode); status=$status; $failure"
        }
    } finally {
        Stop-FixtureChild $run
        $run.Process.Dispose()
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
    Read-FixtureStatus $held 'held'
    # Remove the old SID from this disposable directory and its descendants.
    # An already granted handle need not be revoked by an NTFS DACL change.
    Set-FixtureAcl @($root,'/remove:g',"*$($old.Sid)",'/T')
    Invoke-FixtureChild $old deny
    Invoke-FixtureChild $new deny
    Set-Content -LiteralPath (Join-Path $held.Channel 'probe') -Value 'probe'
    Read-FixtureStatus $held 'handle-still-readable'
    if ($held.Process.HasExited) { throw 'Old fixture process exited before termination' }
    Stop-FixtureChild $held
    if ($held.Process.ExitCode -eq 0) { throw 'Expected forced fixture termination' }
    $held.Process.Dispose()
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
        Stop-FixtureChild $held
        $held.Process.Dispose()
    }
    if ($createdRoot -and (Test-Path -LiteralPath $root)) { Remove-Item -LiteralPath $root -Recurse -Force }
    if ($createdControl -and (Test-Path -LiteralPath $control)) { Remove-Item -LiteralPath $control -Recurse -Force }
    # The names are randomly generated exclusively for this ephemeral fixture.
    foreach ($name in @($oldName,$newName)) {
        if (Get-LocalUser -Name $name -ErrorAction SilentlyContinue) { Remove-LocalUser -Name $name }
    }
}
