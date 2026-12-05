param(
  [Parameter(Mandatory = $true)]
  [string]$Installer
)

$ErrorActionPreference = 'Stop'
if (-not $env:RUNNER_TEMP) { throw 'This installer test is for a disposable CI runner.' }

$installerPath = (Resolve-Path -LiteralPath $Installer).Path
$installDir = Join-Path $env:RUNNER_TEMP 'AetherboundInstallCheck'
$expectedRoot = [System.IO.Path]::GetFullPath($env:RUNNER_TEMP).TrimEnd('\') + '\'
if (-not ([System.IO.Path]::GetFullPath($installDir) + '\').StartsWith($expectedRoot, [System.StringComparison]::OrdinalIgnoreCase)) {
  throw 'Installation target must stay under RUNNER_TEMP.'
}

function Read-RegistryValue($Path, $Name) {
  $key = Get-Item -LiteralPath $Path -ErrorAction SilentlyContinue
  if ($key) { $key.GetValue($Name) }
}

function Read-DefaultHandlers($Extension) {
  $choice = "HKCU:\Software\Microsoft\Windows\CurrentVersion\Explorer\FileExts\$Extension\UserChoice"
  [pscustomobject]@{
    UserChoice = (Read-RegistryValue $choice 'ProgId')
    CurrentUser = (Read-RegistryValue "HKCU:\Software\Classes\$Extension" '')
    LocalMachine = (Read-RegistryValue "HKLM:\Software\Classes\$Extension" '')
  }
}

$extensions = @('.txt', '.epub')
$defaultHandlers = @{}
foreach ($extension in $extensions) {
  $defaultHandlers[$extension] = Read-DefaultHandlers $extension
}

$portableDir = Join-Path (Split-Path -Parent $installerPath) 'win-unpacked'
$portableExe = Join-Path $portableDir 'Aetherbound.exe'
$desktopLink = Join-Path ([Environment]::GetFolderPath('DesktopDirectory')) 'Aetherbound.lnk'
if (Test-Path -LiteralPath $desktopLink) { throw 'The installer test requires a fresh user desktop.' }
$shell = New-Object -ComObject WScript.Shell
try {
  $shortcut = $shell.CreateShortcut($desktopLink)
  $shortcut.TargetPath = (Resolve-Path -LiteralPath $portableExe).Path
  $shortcut.Save()
  & "$PSScriptRoot/test-installer-destination.ps1" -Installer $installerPath -ExpectedDirectory $portableDir
  & "$PSScriptRoot/test-installer-destination.ps1" -Installer $installerPath -ExpectedDirectory $installDir -InstallerArguments "/currentuser /D=$installDir"
} finally {
  Remove-Item -LiteralPath $desktopLink -ErrorAction SilentlyContinue
}

$profileDir = Join-Path $env:APPDATA 'Aetherbound'
New-Item -ItemType Directory -Path $profileDir -Force | Out-Null
$sentinel = Join-Path $profileDir 'installer-preserve-data-check.txt'
Set-Content -LiteralPath $sentinel -Value 'Keep user data on uninstall.'

$install = Start-Process -FilePath $installerPath -ArgumentList '/S', "/D=$installDir" -WindowStyle Hidden -Wait -PassThru
if ($install.ExitCode -ne 0) { throw "Installer exited with $($install.ExitCode)." }

$executable = Join-Path $installDir 'Aetherbound.exe'
if (-not (Test-Path -LiteralPath $executable)) { throw 'Installed executable is missing.' }
$shortcut = $shell.CreateShortcut($desktopLink)
$shortcut.TargetPath = (Resolve-Path -LiteralPath $portableExe).Path
$shortcut.Save()
try {
  & "$PSScriptRoot/test-installer-destination.ps1" -Installer $installerPath -ExpectedDirectory $installDir
} finally {
  $shortcut.TargetPath = $executable
  $shortcut.Save()
}
$expectedCommand = '"' + $executable + '" "%1"'
$classes = @('HKCU:\Software\Classes', 'HKLM:\Software\Classes')
$registeredClass = $classes | Where-Object {
  (Read-RegistryValue "$_\Aetherbound.Book\shell\open\command" '') -eq $expectedCommand
} | Select-Object -First 1
if (-not $registeredClass) { throw 'The Aetherbound Open With command is missing.' }
if ((Read-RegistryValue "$registeredClass\aetherbound\shell\open\command" '') -ne $expectedCommand) {
  throw 'The Aetherbound record link command is missing.'
}
foreach ($extension in $extensions) {
  if ($null -eq (Read-RegistryValue "$registeredClass\$extension\OpenWithProgids" 'Aetherbound.Book')) {
    throw "$extension was not registered in Open With."
  }
  $before = ConvertTo-Json -InputObject $defaultHandlers[$extension] -Compress
  $after = ConvertTo-Json -InputObject (Read-DefaultHandlers $extension) -Compress
  if ($before -ne $after) {
    throw "$extension default handler changed during installation."
  }
}
$env:READER_E2E_EXECUTABLE = $executable
pnpm test:e2e:release
if ($LASTEXITCODE -ne 0) { throw 'Installed application smoke test failed.' }

$uninstaller = Get-ChildItem -LiteralPath $installDir -Filter '*uninstall*.exe' -File | Select-Object -First 1
if (-not $uninstaller) { throw 'Uninstaller is missing.' }
$uninstall = Start-Process -FilePath $uninstaller.FullName -ArgumentList '/S' -WindowStyle Hidden -Wait -PassThru
if ($uninstall.ExitCode -ne 0) { throw "Uninstaller exited with $($uninstall.ExitCode)." }
if (Read-RegistryValue "$registeredClass\aetherbound\shell\open\command" '') {
  throw 'The record link handler remains registered after uninstall.'
}
foreach ($extension in $extensions) {
  if ($null -ne (Read-RegistryValue "$registeredClass\$extension\OpenWithProgids" 'Aetherbound.Book')) {
    throw "$extension still lists Aetherbound in Open With after uninstall."
  }
}
if (-not (Test-Path -LiteralPath $sentinel)) { throw 'Uninstall removed user data.' }
Write-Output 'Installer, installed app, uninstaller, and user-data retention verified.'
