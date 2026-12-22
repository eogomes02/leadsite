$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$shortcutPath = Join-Path ([Environment]::GetFolderPath('Programs')) 'LeadSite.lnk'
$linkId = (New-Object -ComObject Shell.Application).Namespace((Split-Path $shortcutPath)).ParseName('LeadSite.lnk').ExtendedProperty('System.AppUserModel.ID')
$probe = New-Object Net.Sockets.TcpListener([Net.IPAddress]::Loopback, 3237)
$probe.Start(); $probe.Stop()
$env:LEADSITE_DATA_DIR = Join-Path ([IO.Path]::GetTempPath()) ('leadsite-shortcut-' + [Guid]::NewGuid())
$env:PORT = '3237'
$launched = $null; $owner = $null
try {
    $launched = Start-Process -FilePath $shortcutPath -WindowStyle Hidden -PassThru
    $log = Join-Path $env:LOCALAPPDATA 'LeadSite/launcher.log'
    $native = $null; $deadline = [DateTime]::UtcNow.AddSeconds(35)
    do {
        Start-Sleep -Milliseconds 500
        $line = Get-Content -LiteralPath $log -ErrorAction SilentlyContinue | Where-Object { $_ -match '^\{".*iconApplied' } | Select-Object -Last 1
        if ($line) {
            $candidate = $line | ConvertFrom-Json
            $owners = @(Get-Process -Name brave,msedge,chrome -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle.ToInt64() -eq $candidate.window })
            if ($owners.Count -eq 1 -and $candidate.appId -eq $linkId) { $native = $candidate; $owner = $owners[0] }
        }
    } while (-not $native -and [DateTime]::UtcNow -lt $deadline)
    if (-not $native) { throw 'A janela nao confirmou o icone.' }
    $http = (Invoke-WebRequest -Uri 'http://127.0.0.1:3237' -UseBasicParsing).StatusCode
    $second = Start-Process -FilePath $shortcutPath -WindowStyle Hidden -PassThru
    $second.WaitForExit(15000) | Out-Null; $owner.Refresh()
    $same = $owner.MainWindowHandle.ToInt64() -eq $native.window
    $closed = $owner.CloseMainWindow()
    $launched.WaitForExit(15000) | Out-Null
    Start-Sleep -Milliseconds 500
    $released = $false
    try { $null = Invoke-WebRequest -Uri 'http://127.0.0.1:3237' -UseBasicParsing -TimeoutSec 2 } catch { $released = $true }
    $report = [ordered]@{
        checkedAt = [DateTime]::UtcNow.ToString('o'); syntheticDataDirectory = $true
        shortcutExists = (Test-Path -LiteralPath $shortcutPath); shortcutName = 'LeadSite.lnk'
        iconFile = 'public/leadsite.ico'; windowTitle = 'LeadSite'
        identityMatchesShortcut = ($native.appId -eq $linkId); iconApplied = $native.iconApplied
        httpStatus = $http; secondLaunchExited = $second.HasExited; windowReused = $same
        closeRequested = $closed; launcherStopped = $launched.HasExited; portReleased = $released
    }
    $report | ConvertTo-Json | Set-Content -Encoding utf8 (Join-Path $root 'tests/fixtures/windows-shortcut-report.json')
    $report | ConvertTo-Json
    if (-not $report.iconApplied -or -not $report.identityMatchesShortcut -or -not $report.windowReused -or -not $report.launcherStopped -or -not $report.portReleased) { throw 'Validacao do atalho falhou.' }
} finally {
    if ($owner -and -not $owner.HasExited) { $owner.CloseMainWindow() | Out-Null }
    if ($launched -and -not $launched.HasExited) { $launched.WaitForExit(5000) | Out-Null }
}

