$ErrorActionPreference='Stop'
$files=@('receiver.mjs','receiver-core.mjs','secret-store.ps1','launch.ps1','install.ps1','install.cmd','register-agent.ps1','uninstall.ps1','README.md') | ForEach-Object {Join-Path $PSScriptRoot $_}
$destination=Join-Path $PSScriptRoot 'pc-receiver.zip'
Compress-Archive -LiteralPath $files -DestinationPath $destination -Force
Get-Item -LiteralPath $destination | Select-Object Name,Length
