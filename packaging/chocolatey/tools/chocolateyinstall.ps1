$ErrorActionPreference = 'Stop'

# Tauri's generated Windows bundle is an NSIS installer; /S is NSIS's
# documented silent-install switch. Keep this aligned with tauri-action output.
$packageArgs = @{
  packageName    = $env:ChocolateyPackageName
  fileType       = 'exe'
  url64bit       = 'https://github.com/RefractMC/Refract_MC/releases/download/v1.5.2/Refract-Windows-x64.exe'
  checksum64     = '91dc803054b6e04b4793288d567ff39cf85f2a3cc4d9889420fdda6f9f08064f'
  checksumType64 = 'sha256'
  silentArgs     = '/S'
  validExitCodes = @(0)
}

Install-ChocolateyPackage @packageArgs
