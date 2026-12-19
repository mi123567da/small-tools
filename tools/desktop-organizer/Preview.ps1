# 对一个分组的固定项做离线预览，所有路径都只作为文本处理。
[CmdletBinding()]
param(
    [string[]] $Values,
    [string] $OldRoot,
    [string] $NewRoot,
    [ValidateRange(1, 100)] [int] $ColumnCount = 6
)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'DesktopToStart11.psm1') -Scope Local

if (-not $PSBoundParameters.ContainsKey('Values') -and
    -not $PSBoundParameters.ContainsKey('OldRoot') -and
    -not $PSBoundParameters.ContainsKey('NewRoot')) {
    $OldRoot = '示例 区\设计 工程'
    $NewRoot = '归档 区\设计 工程'
    $Values = @(
        '示例 区\设计 工程/草图 甲.lnk|-1|0|0|0|-1||3|0|0|-1',
        '示例 区\设计 工程 备份\配色 表.lnk|-1|0|2|0|-1||7|0|0|-1'
    )
}
elseif ($null -eq $Values -or [string]::IsNullOrWhiteSpace($OldRoot) -or [string]::IsNullOrWhiteSpace($NewRoot)) {
    throw '自定义预览请同时传入 -Values、-OldRoot 和 -NewRoot。'
}

function New-PreviewRow {
    param([string] $Action, [string] $Before, [string] $Value)

    $parts = $Value -split '\|'
    [pscustomobject]@{
        操作 = $Action
        原路径 = $Before
        预览路径 = $parts[0]
        列 = [int]$parts[3]
        行 = [int]$parts[4]
        序号 = [int]$parts[7]
        固定项 = $Value
    }
}

# 先核对整组输入，避免坏记录被当成空位。
for ($i = 0; $i -lt $Values.Count; $i++) {
    $parts = $Values[$i] -split '\|'
    $number = 0
    if ($parts.Count -lt 8 -or [string]::IsNullOrWhiteSpace($parts[0]) -or
        -not [int]::TryParse($parts[3], [ref]$number) -or
        -not [int]::TryParse($parts[4], [ref]$number) -or
        -not [int]::TryParse($parts[7], [ref]$number)) {
        throw "第 $($i + 1) 条固定项无效，请检查路径、列、行和序号。"
    }
}

$alreadyPinned = $false
$rows = @(
    foreach ($value in $Values) {
        $updated = Update-Start11PinPath -Value $value -OldRoot $OldRoot -NewRoot $NewRoot
        if (Test-EquivalentPinPath -Left (Get-Start11PinPath $updated) -Right $NewRoot) {
            $alreadyPinned = $true
        }
        $action = if ($updated -ceq $value) { '保留' } else { '改路径' }
        New-PreviewRow -Action $action -Before (Get-Start11PinPath $value) -Value $updated
    }

    if (-not $alreadyPinned) {
        # 映射只影响路径，原有坐标和序号可直接用于排位。
        $slot = Get-NextStart11Slot -Values $Values -ColumnCount $ColumnCount
        $pin = New-Start11PinValue -Path $NewRoot -Column $slot.Column -Row $slot.Row -Order $slot.Order
        New-PreviewRow -Action '新增' -Before '' -Value $pin
    }
)
$rows
