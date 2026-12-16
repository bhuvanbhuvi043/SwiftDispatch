$ErrorActionPreference = 'Stop'
Push-Location -LiteralPath $PSScriptRoot
try {
  $compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
  if (!(Test-Path -LiteralPath $compiler)) { throw 'Install the x64 .NET Framework 4.8 developer tools.' }
  & $compiler /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 /out:SwiftDispatch.exe /win32icon:SwiftDispatch.ico /win32manifest:app.manifest /reference:System.dll /reference:System.Core.dll /reference:System.Drawing.dll /reference:System.Windows.Forms.dll /reference:Microsoft.Web.WebView2.Core.dll /reference:Microsoft.Web.WebView2.WinForms.dll SwiftDispatch.cs
  if ($LASTEXITCODE) { throw "The SwiftDispatch build failed ($LASTEXITCODE)." }
  Write-Output 'Built desktop\SwiftDispatch.exe'
} finally {
  Pop-Location
}
