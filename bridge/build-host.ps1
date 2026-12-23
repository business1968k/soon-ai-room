$ErrorActionPreference='Stop'
$compiler=Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if(-not(Test-Path -LiteralPath $compiler)){$compiler=Join-Path $env:SystemRoot 'Microsoft.NET\Framework\v4.0.30319\csc.exe'}
if(-not(Test-Path -LiteralPath $compiler)){throw '.NET Framework C# compiler unavailable'}
& $compiler /nologo /target:winexe /reference:System.Security.dll /reference:System.Windows.Forms.dll (('/out:')+(Join-Path $PSScriptRoot 'receiver-host.exe')) (Join-Path $PSScriptRoot 'receiver-host.cs')
if($LASTEXITCODE -ne 0){throw 'Receiver host build failed'}
& $compiler /nologo /target:exe /reference:System.Security.dll /reference:System.Windows.Forms.dll (('/out:')+(Join-Path $PSScriptRoot 'secret-store.exe')) (Join-Path $PSScriptRoot 'receiver-host.cs')
if($LASTEXITCODE -ne 0){throw 'Credential helper build failed'}
