// Only the playback flag leaves this module. No audio, titles or playlists.
import {execFile, spawn} from 'node:child_process';
import {promisify} from 'node:util';
import {join} from 'node:path';
import {createInterface} from 'node:readline';
const call = promisify(execFile);

export function personalSession(platform, env) {
  return ['linux','win32'].includes(platform) && env.MYSTICEGO_PERSONAL_COMPANION === '1' &&
    env.MYSTICEGO_DESKTOP_SCOPE === 'audit' && env.MYSTICEGO_AVATAR_HANDOFF !== '1' &&
    !env.MYSTICEGO_DESKTOP_DEV_URL && Boolean(env.MYSTICEGO_COMPANION_OWNER);
}

async function bus(args, signal) {
  const {stdout} = await call('/usr/bin/gdbus', ['call','--session',...args], {signal,timeout:1200,maxBuffer:65536});
  return stdout;
}
export async function playingOnLinux(signal, request=bus) {
  const listing = await request(['--dest','org.freedesktop.DBus','--object-path','/org/freedesktop/DBus',
    '--method','org.freedesktop.DBus.ListNames'],signal);
  const names = [...listing.matchAll(/'(org\.mpris\.MediaPlayer2\.[\w.-]{1,220})'/g)].slice(0,12);
  const flags = await Promise.all(names.map(async ([,name])=>{
    try {
      const result = await request(['--dest',name,'--object-path','/org/mpris/MediaPlayer2',
        '--method','org.freedesktop.DBus.Properties.Get','org.mpris.MediaPlayer2.Player','PlaybackStatus'],signal);
      return result.trim() === "(<'Playing'>,)";
    } catch { return false; } // A player can exit between ListNames and Get.
  }));
  return flags.some(Boolean);
}

// Use the OS media session API from the installed Windows PowerShell runtime.
// A single process per opt-in session exits on EOF, including when its parent exits.
const windowsQuery = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$type = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]
$task = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Length -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq ('IAsyncOperation' + [char]96 + '1') } | Select-Object -First 1
$manager = $task.MakeGenericMethod($type).Invoke($null, @($type::RequestAsync())).GetAwaiter().GetResult()
while ([Console]::ReadLine() -eq 'check') {
  $playing = 0
  foreach ($session in $manager.GetSessions()) {
    if ($session.GetPlaybackInfo().PlaybackStatus.ToString() -eq 'Playing') { $playing=1; break }
  }
  [Console]::WriteLine($playing)
}
`;

export function watchPlayback({platform, valid, update, linux = playingOnLinux}) {
  const abort = new AbortController();
  let child, timer, watchdog, last;
  function stop(){
    if(abort.signal.aborted)return;
    abort.abort();
    clearTimeout(timer);
    clearTimeout(watchdog);
    child?.stdin.end();
    child?.kill();
  }
  function failed(){
    if(abort.signal.aborted)return;
    stop();
    update('unavailable');
  }
  function sample(value) {
    if(abort.signal.aborted)return;
    if(!valid()){stop();update('off');return}
    clearTimeout(watchdog);
    const next=value?'playing':'paused';
    if(last!==next)update(next);
    last=next;
    timer=setTimeout(read,2400);
  }
  function read() {
    if(!valid()){stop();update('off');return}
    watchdog=setTimeout(failed,8000);
    if(child)child.stdin.write('check\n');
    else linux(abort.signal).then(sample,failed);
  }
  if(platform==='win32'){
    if(!process.env.SystemRoot){failed();return stop}
    child=spawn(join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe'),
      ['-NoProfile','-NonInteractive','-Command',windowsQuery],{windowsHide:true,stdio:['pipe','pipe','ignore']});
    child.once('error',failed);
    child.once('exit',failed);
    child.stdin.on('error',failed);
    createInterface({input:child.stdout}).on('line',line=>{
      if(line==='1'||line==='0')sample(line==='1');
    });
  }
  read();
  return stop;
}
