$ErrorActionPreference='Stop'
$target=Join-Path $env:LOCALAPPDATA 'SoonAiRoomBridge'
$link=Join-Path ([Environment]::GetFolderPath('Startup')) 'Soon AI Room Receiver.lnk'
if(Test-Path -LiteralPath $link){Remove-Item -LiteralPath $link}
$lock=Join-Path $target 'receiver.lock'
if(Test-Path -LiteralPath $lock){
    $receiverPid=[int](Get-Content -LiteralPath $lock)
    $process=Get-CimInstance Win32_Process -Filter "ProcessId=$receiverPid" -ErrorAction SilentlyContinue
    if($process -and $process.CommandLine -like ('*'+$target+'*receiver.mjs*')){Stop-Process -Id $receiverPid}
}
Write-Host '자동 실행을 해제했습니다. 인증 설정은 복구를 위해 남겨 두었습니다. 서버 장치 해제도 별도로 진행하세요.'
