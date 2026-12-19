$ErrorActionPreference = 'Stop'
$framework = Join-Path $env:SystemRoot 'Microsoft.NET\Framework64\v4.0.30319'
$csc = Join-Path $framework 'csc.exe'
if (-not (Test-Path -LiteralPath $csc -PathType Leaf)) {
    throw '未找到 64 位 .NET Framework 编译器。请检查 Windows 的 .NET Framework 4.8 组件。'
}

$bin = Join-Path $PSScriptRoot 'bin'
[void][IO.Directory]::CreateDirectory($bin)
$exe = Join-Path $bin 'InspectionLite.exe'
$options = @(
    '/nologo', '/noconfig', '/nostdlib+', '/warnaserror+', '/optimize+',
    '/langversion:5', '/codepage:65001', '/target:winexe', '/platform:x64',
    ('/win32manifest:' + (Join-Path $PSScriptRoot 'app.manifest')),
    ('/out:' + $exe)
)
foreach ($lib in 'mscorlib', 'System', 'System.Core', 'System.Xml', 'System.Runtime.Serialization', 'System.Drawing', 'System.Windows.Forms') {
    $options += '/reference:' + (Join-Path $framework ($lib + '.dll'))
}
foreach ($name in 'Record.cs', 'Comparison.cs', 'Report.cs', 'Program.cs') {
    $options += Join-Path $PSScriptRoot $name
}
& $csc @options
if ($LASTEXITCODE -ne 0) { throw '编译失败，请检查上面的错误信息。' }
Write-Output "编译完成  $exe"
