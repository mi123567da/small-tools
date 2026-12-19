[CmdletBinding()]
param(
    [ValidateSet('All', 'Mode', 'Fan', 'Test')]
    [string] $Target = 'All',
    [string] $OutDir = (Join-Path $PSScriptRoot 'bin')
)
$ErrorActionPreference = 'Stop'

$framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319'
if (-not (Test-Path -LiteralPath (Join-Path $framework 'csc.exe') -PathType Leaf)) {
    $framework = Join-Path $env:WINDIR 'Microsoft.NET\Framework\v4.0.30319'
}
$compiler = Join-Path $framework 'csc.exe'
if (-not (Test-Path -LiteralPath $compiler -PathType Leaf)) {
    throw '未找到 .NET Framework 4.x 的 C# 编译器。'
}
$out = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutDir)
[void] [IO.Directory]::CreateDirectory($out)

function Build-ModeSwitchProgram {
    param([string] $Name, [string[]] $Sources, [switch] $TestOnly)
    $flags = @('/nologo', '/noconfig', '/target:exe', '/platform:anycpu',
               '/codepage:65001', '/warnaserror+', '/optimize+', '/debug-',
               '/reference:System.dll', '/reference:System.Core.dll',
               "/out:$(Join-Path $out ($Name + '.exe'))")
    if ($TestOnly) {
        $flags += '/main:ModeSwitchTests'
    }
    else {
        foreach ($assembly in @('WindowsBase', 'UIAutomationClient', 'UIAutomationTypes')) {
            $path = Join-Path $framework "WPF\$assembly.dll"
            if (-not (Test-Path -LiteralPath $path -PathType Leaf)) {
                throw "缺少 .NET Framework 程序集 $assembly。"
            }
            $flags += "/reference:$path"
        }
    }
    foreach ($source in $Sources) {
        $flags += (Join-Path $PSScriptRoot $source)
    }
    & $compiler @flags
    if ($LASTEXITCODE -ne 0) { throw "$Name 编译失败。" }
    Write-Output "已生成 $Name.exe"
}

if ($Target -eq 'Test') {
    # No WindowsPanel.cs or UI Automation reference in this build.
    Build-ModeSwitchProgram -Name 'ModeSwitchTests' -TestOnly -Sources @(
        'SwitchTool.cs', 'RemoteModeCycle.cs', 'RemoteFanBoost.cs', 'tests\ModeSwitchTests.cs')
    & (Join-Path $out 'ModeSwitchTests.exe')
    if ($LASTEXITCODE -ne 0) { throw '测试失败。' }
}
else {
    foreach ($tool in @('Mode', 'Fan')) {
        if ($Target -ne 'All' -and $Target -ne $tool) { continue }
        $name = if ($tool -eq 'Mode') { 'RemoteModeCycle' } else { 'RemoteFanBoost' }
        Build-ModeSwitchProgram -Name $name -Sources @('SwitchTool.cs', 'WindowsPanel.cs', "$name.cs")
    }
}
