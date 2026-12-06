$ErrorActionPreference = 'Stop'

# Tauri's generated Windows bundle is an NSIS installer; /S is NSIS's
# documented silent-install switch. Keep this aligned with tauri-action output.
$packageArgs = @{
  packageName    = $env:ChocolateyPackageName
  fileType       = 'exe'
  url64bit       = 'https://github.com/RefractMC/Refract_MC/releases/download/v1.5.1/Refract-Windows-x64.exe'
  checksum64     = 'e31f9bff1b6955b39b39f2d6f216108e0d05e7bb662e272aeafd8d5458e0a5bd'
  checksumType64 = 'sha256'
  silentArgs     = '/S'
  validExitCodes = @(0)
}

Install-ChocolateyPackage @packageArgs
