param([Parameter(Mandatory=$true)][string]$Mention,[string]$ThreadId=$env:CODEX_THREAD_ID)
$ErrorActionPreference='Stop'
if(-not $ThreadId){throw '팀장 채팅방에서 실행하거나 ThreadId를 지정해 주세요.'}
$runtime=Get-Command node.exe -ErrorAction SilentlyContinue
$nodePath=if($runtime){$runtime.Source}else{$null}
if(-not $nodePath){
    $package=Get-AppxPackage 'OpenAI.CodexPrimaryRuntime*' | Sort-Object Version -Descending | Select-Object -First 1
    if($package){$candidate=Join-Path $package.InstallLocation 'dependencies\node\bin\node.exe';if(Test-Path -LiteralPath $candidate){$nodePath=$candidate}}
}
if(-not $nodePath){throw 'Node.js 실행 환경을 찾지 못했습니다.'}
& $nodePath (Join-Path $PSScriptRoot 'receiver.mjs') register --mention $Mention --thread $ThreadId
if($LASTEXITCODE -ne 0){throw '팀장 멘션 등록 실패'}
