[CmdletBinding()]
param(
    [ValidateNotNullOrEmpty()]
    [string]$OutputPath = (Join-Path $PSScriptRoot ("功耗记录\电量功耗_{0:yyyyMMdd_HHmmss_ffffff}.csv" -f (Get-Date))),
    [ValidateRange(0, 2147483647)]
    [int]$Count = 0
)

$ErrorActionPreference = 'Stop'

function ConvertTo-SensorValue($Raw, [double]$Divisor = 1) {
    if ($null -eq $Raw -or [string]::IsNullOrWhiteSpace([string]$Raw)) { return }
    try { $number = [double]$Raw } catch { return }
    if ($number -ge 0 -and $number -lt 2147483647) {
        return [math]::Round($number / $Divisor, 3)
    }
}

function Get-PowerSample {
    $time = Get-Date -Format 'yyyy-MM-dd HH:mm:ss'
    $status = @()
    try {
        $bat = Get-CimInstance -Namespace root/wmi -ClassName BatteryStatus -Filter 'Active=True' |
            Select-Object -First 1
    } catch { $bat = $null }
    $supply = if ($null -ne $bat.PowerOnline) {
        if ($bat.PowerOnline) { '插电' } else { '电池' }
    }
    $discharge = ConvertTo-SensorValue $bat.DischargeRate 1000
    $charge = ConvertTo-SensorValue $bat.ChargeRate 1000
    $capacity = ConvertTo-SensorValue $bat.RemainingCapacity
    if ($supply -eq '电池' -and $discharge -eq 0) { $discharge = $null }
    if ($null -eq $discharge -and $null -eq $charge) { $status += '电池功率不可用' }
    elseif ($null -eq $discharge) { $status += '放电读数不可用' }
    elseif ($null -eq $charge) { $status += '充电读数不可用' }

    try {
        $battery = Get-CimInstance -ClassName Win32_Battery -Property EstimatedChargeRemaining |
            Select-Object -First 1
        $level = ConvertTo-SensorValue $battery.EstimatedChargeRemaining
    } catch { $level = $null }
    if ($null -eq $level -or $level -gt 100) {
        $level = $null
        $status += '电量不可用'
    }

    $watts = $null
    try {
        # 多个封装或无法识别时留空，避免误记核心或显卡功耗。
        $packages = @(Get-CimInstance -ClassName Win32_PerfFormattedData_PowerMeterCounter_EnergyMeter -Property Name,Power |
            Where-Object { $_.Name -match '(?:^|[\s_.-])(?:package|pkg)(?:[\s_#-]*\d+)?$' })
        if ($packages.Count -eq 1) {
            $watts = ConvertTo-SensorValue $packages[0].Power 1000
        }
    } catch { $watts = $null }
    if (!$watts) {
        $watts = $null
        $status += 'CPU计数器不可用'
    }

    $state = if ($status.Count) { $status -join '、' } else { '正常' }
    # 只输出本地生成的文字和数值。小数点固定使用点号，防止区域设置改变 CSV 列数。
    $values = $time, $level, $supply, $discharge, $charge, $watts, $capacity, $state
    for ($i = 0; $i -lt $values.Count; $i++) {
        $values[$i] = [Convert]::ToString([object]$values[$i], [Globalization.CultureInfo]::InvariantCulture)
    }
    return $values -join ','
}

$file = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputPath)
if ([IO.Path]::GetExtension($file) -ne '.csv') { throw '输出文件名应以 .csv 结尾。' }
if (Test-Path -LiteralPath $file) { throw "文件已存在，请换一个输出路径。$file" }
[IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($file)) | Out-Null
$stream = [IO.File]::Open($file, 'CreateNew', 'Write', 'Read')
try {
    $writer = [IO.StreamWriter]::new($stream, [Text.UTF8Encoding]::new($true))
    try {
        $writer.WriteLine('时间,电量(%),供电,电池放电(W),电池充电(W),CPU封装(W),剩余电量(mWh),采样状态')
        Write-Host "正在记录，按 Ctrl+C 停止。$file"
        $written = 0
        while ($true) {
            $writer.WriteLine((Get-PowerSample))
            $writer.Flush()
            $stream.Flush($true)
            $written++
            if ($Count -gt 0 -and $written -ge $Count) { break }
            Start-Sleep -Milliseconds 950
        }
    } finally { $writer.Dispose() }
} finally { $stream.Dispose() }
Write-Host "已保存 $written 条。$file"
