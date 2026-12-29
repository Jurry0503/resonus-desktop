# CI: presses the keyboard's media keys, and the buttons of Windows' media
# flyout, at the installed app. Needs Windows PowerShell (not pwsh) for WinRT.
param([Parameter(Mandatory)][string]$Exe)
$ErrorActionPreference = 'Stop'
$env:RESONUS_EVAL = "$PSScriptRoot\page.js"
$out = "$env:TEMP\media-keys.txt"
$app = Start-Process $Exe -PassThru -RedirectStandardOutput $out

function Lines { @(Get-Content $out -ErrorAction SilentlyContinue | Where-Object { $_ -match 'media command' }) }

# Runs $press and waits for the app to receive $want (a regex).
function Expect($name, $want, [scriptblock]$press) {
  $before = (Lines).Count
  & $press
  foreach ($i in 1..20) {
    Start-Sleep -Milliseconds 500
    $new = @(Lines | Select-Object -Skip $before)
    if ($new -match "media command ($want)") { Write-Host "OK   $name -> $($new -join ', ')"; return }
  }
  Write-Host "FAIL $name (got: $($new -join ', '))"
  $script:failed += $name
}

try {
  $failed = @()
  foreach ($i in 1..60) {
    Start-Sleep 1
    if (Select-String -Path $out -Pattern 'media test ready' -Quiet) { break }
  }
  if (-not (Select-String -Path $out -Pattern 'media test ready' -Quiet)) { Get-Content $out; throw 'the app did not get ready' }
  Start-Sleep 3

  Add-Type -Name Kb -Namespace Test -MemberDefinition '[DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte scan, uint flags, System.UIntPtr extra);'
  function Key($vk) {
    [Test.Kb]::keybd_event($vk, 0, 1, [UIntPtr]::Zero)
    [Test.Kb]::keybd_event($vk, 0, 3, [UIntPtr]::Zero)
  }
  Expect 'play/pause key (pause)' 'pause|toggle' { Key 0xB3 }
  Expect 'play/pause key (play)' 'play|toggle' { Key 0xB3 }
  Expect 'next key' 'next' { Key 0xB0 }
  Expect 'previous key' 'previous' { Key 0xB1 }
  Expect 'stop key' 'pause|stop' { Key 0xB2 }

  # The same through the system's media session list, which is what the volume
  # flyout and headset buttons use.
  Add-Type -AssemblyName System.Runtime.WindowsRuntime
  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
  } | Select-Object -First 1
  function Await($op, [type]$type) {
    $task = $asTask.MakeGenericMethod($type).Invoke($null, @($op))
    $null = $task.Wait(10000)
    $task.Result
  }
  $managerType = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]
  $manager = Await ($managerType::RequestAsync()) $managerType
  $session = $manager.GetSessions() | Where-Object { $_.SourceAppUserModelId -match 'resonus' } | Select-Object -First 1
  if (-not $session) { $session = $manager.GetCurrentSession() }
  if ($session) {
    Write-Host "session: $($session.SourceAppUserModelId), $($session.GetPlaybackInfo().PlaybackStatus)"
    Expect 'flyout play' 'play|toggle' { $null = Await ($session.TryPlayAsync()) ([bool]) }
    Expect 'flyout pause' 'pause|toggle' { $null = Await ($session.TryPauseAsync()) ([bool]) }
    Expect 'flyout next' 'next' { $null = Await ($session.TrySkipNextAsync()) ([bool]) }
    Expect 'flyout previous' 'previous' { $null = Await ($session.TrySkipPreviousAsync()) ([bool]) }
  } else {
    Write-Host 'FAIL no media session for the app'
    $failed += 'media session'
  }
  if ($failed) { throw "media keys: $($failed -join ', ')" }
} finally {
  if (-not $app.HasExited) { Stop-Process -Id $app.Id -Force }
}
