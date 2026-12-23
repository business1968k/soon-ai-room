$ErrorActionPreference='Stop'
$source=$PSScriptRoot
$target=Join-Path $env:LOCALAPPDATA 'SoonAiRoomBridge'
[IO.Directory]::CreateDirectory($target) | Out-Null
foreach($name in @('receiver.mjs','receiver-core.mjs','secret-store.ps1','launch.ps1','register-agent.ps1','uninstall.ps1')) {Copy-Item -LiteralPath (Join-Path $source $name) -Destination (Join-Path $target $name) -Force}
$startup=[Environment]::GetFolderPath('Startup')
$shell=New-Object -ComObject WScript.Shell
$link=$shell.CreateShortcut((Join-Path $startup 'Soon AI Room Receiver.lnk'))
$link.TargetPath=Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
$link.Arguments='-NoProfile -WindowStyle Hidden -File "'+(Join-Path $target 'launch.ps1')+'"'
$link.WorkingDirectory=$target
$link.WindowStyle=7
$link.Save()
Start-Process -FilePath $link.TargetPath -ArgumentList $link.Arguments -WindowStyle Hidden
Write-Host 'PC 수신기를 설치했습니다. 채팅방으로 돌아가 연결 확인을 눌러주세요.'
Write-Host '설치만으로 AI가 등록되지는 않습니다. 팀장에게 본인 멘션과 채팅방 등록을 요청하세요.'
