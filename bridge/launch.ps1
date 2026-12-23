$ErrorActionPreference='Stop'
$runtime=Get-Command node.exe -ErrorAction SilentlyContinue
$nodePath=if($runtime){$runtime.Source}else{$null}
if(-not $nodePath) {
    $package=Get-AppxPackage 'OpenAI.CodexPrimaryRuntime*' | Sort-Object Version -Descending | Select-Object -First 1
    if($package){$candidate=Join-Path $package.InstallLocation 'dependencies\node\bin\node.exe';if(Test-Path -LiteralPath $candidate){$nodePath=$candidate}}
}
if(-not $nodePath){throw 'Node.js 또는 Codex 실행 환경이 필요합니다. 실행 환경을 찾지 못해 수신기를 시작하지 않았습니다.'}
& $nodePath (Join-Path $PSScriptRoot 'receiver.mjs') run
