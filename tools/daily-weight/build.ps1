# 在脚本目录下构建，保留已有数据。
$ErrorActionPreference = 'Stop'
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (-not (Test-Path -LiteralPath $csc -PathType Leaf)) {
    $csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319\csc.exe'
}
if (-not (Test-Path -LiteralPath $csc -PathType Leaf)) {
    throw '未找到 csc.exe，请检查 .NET Framework 4.8 是否可用。'
}

$outDir = Join-Path $PSScriptRoot 'bin'
[void][System.IO.Directory]::CreateDirectory($outDir)
$out = Join-Path $outDir 'DailyWeight.exe'
$manifest = Join-Path $PSScriptRoot 'app.manifest'
$files = 'DailyWeight.cs','WeatherService.cs','WeatherBriefPanel.cs','WeightChartPanel.cs','WeightWindow.cs' |
    ForEach-Object { Join-Path $PSScriptRoot $_ }

$oldTmp = $env:TMP
$oldTemp = $env:TEMP
try {
    $env:TMP = $env:TEMP = $outDir
    & $csc /nologo /target:winexe /optimize+ /warn:4 /warnaserror+ /utf8output "/win32manifest:$manifest" /r:System.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:System.Web.Extensions.dll "/out:$out" @files
    if ($LASTEXITCODE -ne 0) { throw "构建失败，退出码 $LASTEXITCODE" }
    Write-Output "已生成 $out"
} finally {
    $env:TMP = $oldTmp
    $env:TEMP = $oldTemp
}
