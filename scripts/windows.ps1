param([ValidateSet('Install','Launch','Window')][string]$Mode = 'Launch', [int]$BrowserProcessId = 0)
$ErrorActionPreference = 'Stop'
$projectRoot = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
$icon = Join-Path $projectRoot 'public\leadsite.ico'
$hash = [Security.Cryptography.SHA256]::Create()
$appId = 'LeadSite.Desktop.' + ([BitConverter]::ToString($hash.ComputeHash([Text.Encoding]::UTF8.GetBytes($projectRoot))).Replace('-','').Substring(0,16))
$hash.Dispose()
$powershell = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + $PSCommandPath + '" -Mode Launch'
$command = '"' + $powershell + '" ' + $arguments
Add-Type -Path (Join-Path $PSScriptRoot 'windows-shell.cs')
try {
    if ($Mode -eq 'Install') {
        $programs = [Environment]::GetFolderPath('Programs')
        if (-not $programs) { throw 'O menu Iniciar deste usuário não está disponível.' }
        $shortcutPath = Join-Path $programs 'LeadSite.lnk'
        $shell = New-Object -ComObject WScript.Shell
        $shortcut = $shell.CreateShortcut($shortcutPath)
        $shortcut.TargetPath = $powershell; $shortcut.Arguments = $arguments
        $shortcut.WorkingDirectory = $projectRoot; $shortcut.IconLocation = $icon + ',0'
        $shortcut.Description = 'LeadSite — prospecção local e gestão de leads'
        $shortcut.WindowStyle = 7; $shortcut.Save()
        [LeadSiteShell]::ShortcutIdentity($shortcutPath, $appId)
        Write-Output ('Atalho criado no menu Iniciar: ' + $shortcutPath)
    } elseif ($Mode -eq 'Window') {
        if ($BrowserProcessId -le 0) { throw 'Processo do navegador inválido.' }
        $browser = Get-Process -Id $BrowserProcessId
        $deadline = [DateTime]::UtcNow.AddSeconds(30)
        $window = [IntPtr]::Zero
        while ($window -eq [IntPtr]::Zero -and [DateTime]::UtcNow -lt $deadline -and -not $browser.HasExited) {
            $window = [LeadSiteShell]::WindowForProcess($BrowserProcessId)
            Start-Sleep -Milliseconds 200
        }
        if ($window -eq [IntPtr]::Zero) { throw 'A janela do LeadSite não abriu em 30 segundos.' }
        $reported = $false
        do {
            [LeadSiteShell]::Decorate($window, $appId, $icon, $command)
            if (-not $reported) {
                @{window=$window.ToInt64(); appId=[LeadSiteShell]::Identity($window); iconApplied=[LeadSiteShell]::HasIcon($window)} | ConvertTo-Json -Compress | Write-Output
                $reported = $true
            }
            Start-Sleep -Seconds 2; $browser.Refresh()
        } while (-not $browser.HasExited -and [LeadSiteShell]::IsWindow($window))
    } else {
        if ([LeadSiteShell]::Activate($appId)) { exit 0 }
        $mutex = New-Object Threading.Mutex($false, ('Local\' + $appId))
        if (-not $mutex.WaitOne(0)) { exit 0 }
        try {
            $env:LEADSITE_DESKTOP = '1'
            $logFolder = Join-Path $env:LOCALAPPDATA 'LeadSite'
            [IO.Directory]::CreateDirectory($logFolder) | Out-Null
            & node (Join-Path $PSScriptRoot 'launch.mjs') *> (Join-Path $logFolder 'launcher.log')
            if ($LASTEXITCODE -ne 0) { throw ('Falha ao iniciar. Consulte ' + (Join-Path $logFolder 'launcher.log')) }
        } finally { $mutex.ReleaseMutex(); $mutex.Dispose() }
    }
} catch {
    Add-Type -AssemblyName System.Windows.Forms
    [Windows.Forms.MessageBox]::Show($_.Exception.Message, 'LeadSite', 'OK', 'Error') | Out-Null
    exit 1
} finally { [LeadSiteShell]::ReleaseIcons() }

