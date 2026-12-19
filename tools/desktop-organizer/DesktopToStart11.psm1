Set-StrictMode -Version 2.0

function Get-AvailableDestinationPath {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)] [string] $DestinationDirectory,
        [Parameter(Mandatory)] [ValidatePattern('^[^\\/:|\r\n]+$')] [string] $Name,
        [string[]] $ExistingNames = @(),
        [switch] $Directory
    )

    # 只比较调用者给出的名称，目标目录可以完全虚构。
    $root = $DestinationDirectory.TrimEnd([char[]]'\/') + '\'
    if ($ExistingNames -notcontains $Name) { return $root + $Name }

    if ($Directory) {
        $baseName = $Name
        $extension = ''
    }
    else {
        $baseName = [IO.Path]::GetFileNameWithoutExtension($Name)
        $extension = [IO.Path]::GetExtension($Name)
    }

    for ($number = 2; ; $number++) {
        $candidate = "{0} ({1}){2}" -f $baseName, $number, $extension
        if ($ExistingNames -notcontains $candidate) { return $root + $candidate }
    }
}

function New-Start11PinValue {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)] [string] $Path,
        [Parameter(Mandatory)] [int] $Column,
        [Parameter(Mandatory)] [int] $Row,
        [Parameter(Mandatory)] [int] $Order
    )

    [void](Get-NormalizedPinPath $Path)
    '{0}|-1|0|{1}|{2}|-1||{3}|0|0|-1' -f $Path, $Column, $Row, $Order
}

function Get-NormalizedPinPath {
    param([Parameter(Mandatory)] [string] $Path)

    # 按 Windows 路径文本比较，不展开环境变量，也不查找实际盘符。
    $normalized = $Path.Replace('/', '\')
    if ($normalized -match '[|\r\n]' -or $normalized -match '(^|\\)\.\.(\\|$)') {
        throw '路径不能含有分隔符 |、换行或上级目录段 ..'
    }
    $normalized = ($normalized -replace '^(?:\.\\)+', '').TrimEnd([char]'\')
    if ([string]::IsNullOrWhiteSpace($normalized)) { throw '请指定目录或文件名。' }
    $normalized
}

function Test-EquivalentPinPath {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)] [string] $Left,
        [Parameter(Mandatory)] [string] $Right
    )

    [string]::Equals((Get-NormalizedPinPath $Left), (Get-NormalizedPinPath $Right), [StringComparison]::OrdinalIgnoreCase)
}

function Update-Start11PinPath {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)] [string] $Value,
        [Parameter(Mandatory)] [string] $OldRoot,
        [Parameter(Mandatory)] [string] $NewRoot
    )

    $separator = $Value.IndexOf('|')
    if ($separator -le 0) { return $Value }

    $pinPath = Get-NormalizedPinPath ($Value.Substring(0, $separator))
    $old = Get-NormalizedPinPath $OldRoot
    [void](Get-NormalizedPinPath $NewRoot)
    $metadata = $Value.Substring($separator)

    if ($pinPath.Equals($old, [StringComparison]::OrdinalIgnoreCase)) {
        return $NewRoot + $metadata
    }

    # 根目录后必须紧跟分隔符，“项目 备份”不属于“项目”。
    $prefix = $old + '\'
    if ($pinPath.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase)) {
        $relative = $pinPath.Substring($prefix.Length)
        return $NewRoot.TrimEnd([char[]]'\/') + '\' + $relative + $metadata
    }

    $Value
}

function Get-NextStart11Slot {
    [CmdletBinding()]
    param(
        [string[]] $Values = @(),
        [ValidateRange(1, 100)] [int] $ColumnCount = 6
    )

    $occupied = @{}
    $maximumOrder = 0
    foreach ($value in $Values) {
        $parts = $value -split '\|'
        if ($parts.Count -lt 8) { continue }

        $column = 0
        $row = 0
        $order = 0
        if ([int]::TryParse($parts[3], [ref]$column) -and [int]::TryParse($parts[4], [ref]$row)) {
            $occupied["$column,$row"] = $true
        }
        if ([int]::TryParse($parts[7], [ref]$order) -and $order -gt $maximumOrder) {
            $maximumOrder = $order
        }
    }

    for ($row = 0; ; $row++) {
        for ($column = 0; $column -lt $ColumnCount; $column++) {
            if (-not $occupied.ContainsKey("$column,$row")) {
                return [pscustomobject]@{
                    Column = $column
                    Row = $row
                    Order = $maximumOrder + 1
                }
            }
        }
    }
}

function Find-Start11GroupId {
    [CmdletBinding()]
    param(
        [Parameter(Mandatory)] [string[]] $GroupValues,
        [Parameter(Mandatory)] [string] $GroupName
    )

    foreach ($value in $GroupValues) {
        $parts = $value -split '\|'
        if ($parts.Count -ge 2 -and $parts[1].Trim().Equals($GroupName, [StringComparison]::OrdinalIgnoreCase)) {
            return $parts[0].Trim()
        }
    }

    $null
}

function Get-Start11PinPath {
    [CmdletBinding()]
    param([Parameter(Mandatory)] [string] $Value)

    $separator = $Value.IndexOf('|')
    if ($separator -lt 0) { return $Value }
    $Value.Substring(0, $separator)
}

Export-ModuleMember -Function @(
    'Get-AvailableDestinationPath',
    'New-Start11PinValue',
    'Test-EquivalentPinPath',
    'Update-Start11PinPath',
    'Get-NextStart11Slot',
    'Find-Start11GroupId',
    'Get-Start11PinPath'
)
