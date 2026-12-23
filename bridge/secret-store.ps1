param([ValidateSet('read','write')][string]$Action,[string]$StorePath)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Security
if($Action -eq 'write') {
    $plain=[Console]::In.ReadToEnd()
    $bytes=[Text.Encoding]::UTF8.GetBytes($plain)
    $sealed=[Security.Cryptography.ProtectedData]::Protect($bytes,$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
    [IO.File]::WriteAllBytes($StorePath,$sealed)
} else {
    $plain=[Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($StorePath),$null,[Security.Cryptography.DataProtectionScope]::CurrentUser)
    [Console]::Out.Write([Text.Encoding]::UTF8.GetString($plain))
}
