$ErrorActionPreference='Stop'
$hostFile=Join-Path $PSScriptRoot 'receiver-host.exe'
if(-not(Test-Path -LiteralPath $hostFile)){throw 'receiver-host.exe is missing; run build-host.ps1 first.'}
$installer=Start-Process -FilePath $hostFile -ArgumentList @('install','--quiet') -WindowStyle Hidden -PassThru
$installer.WaitForExit()
if($installer.ExitCode -ne 0){throw 'PC receiver installation failed.'}
