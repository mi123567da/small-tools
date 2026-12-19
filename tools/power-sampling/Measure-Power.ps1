#requires -Version 5.1
[CmdletBinding()]
param(
    [ValidateRange(1, 3600)]
    [int]$DurationSeconds = 72,

    [ValidateRange(1, 60)]
    [int]$IntervalSeconds = 3,

    [ValidateNotNullOrEmpty()]
    [string]$OutputPath = ('.\power-{0:yyyyMMdd-HHmmss}.csv' -f (Get-Date))
)

$ErrorActionPreference = 'Stop'

# 先检查位置，采样结束时仍由 -NoClobber 防止覆盖同名文件。
if ($OutputPath -match '^[\\/]{2}|::' -or $OutputPath -notmatch '\.csv\z') {
    throw '请指定本地 .csv 文件。'
}
$file = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputPath)
if ($file -notmatch '^[A-Za-z]:\\[^:]+\.csv\z' -or
    [IO.DriveInfo]::new([IO.Path]::GetPathRoot($file)).DriveType -eq 'Network') {
    throw '请指定本地 .csv 文件。'
}
if (-not [IO.Directory]::Exists([IO.Path]::GetDirectoryName($file))) {
    throw '输出目录不存在，请先创建目录。'
}
if (Test-Path -LiteralPath $file) { throw '文件已存在，请换一个文件名。' }

function Read-Metric {
    param([string]$Query, [string]$Namespace = 'root/cimv2')
    try {
        Get-CimInstance -Namespace $Namespace -Query $Query -OperationTimeoutSec 2 -ErrorAction Stop
    }
    catch {
        # 某个计数器不可用时仍可记录其他指标。
        return $null
    }
}

function Get-RawSample {
    $cpu = Read-Metric "SELECT PercentProcessorTime, Timestamp_Sys100NS FROM Win32_PerfRawData_PerfOS_Processor WHERE Name='_Total'"
    $meter = Read-Metric "SELECT Energy FROM Win32_PerfFormattedData_PowerMeterCounter_EnergyMeter WHERE Name='RAPL_Package0_PKG'"
    [pscustomobject]@{
        Seconds = $clock.Elapsed.TotalSeconds
        Idle    = if ($cpu) { $cpu.PercentProcessorTime } else { $null }
        Ticks   = if ($cpu) { $cpu.Timestamp_Sys100NS } else { $null }
        Energy  = if ($meter) { $meter.Energy } else { $null }
    }
}

function Get-MaxTemperature {
    $zones = Read-Metric 'SELECT HighPrecisionTemperature FROM Win32_PerfFormattedData_Counters_ThermalZoneInformation'
    $max = $null
    foreach ($zone in $zones) {
        $celsius = $zone.HighPrecisionTemperature / 10.0 - 273.15
        if ($celsius -ge 10 -and $celsius -le 120 -and $celsius -gt $max) { $max = $celsius }
    }
    if ($null -ne $max) { [math]::Round($max, 2) }
}

$clock = [Diagnostics.Stopwatch]::new()
$previous = Get-RawSample
$clock.Start()

# 按起点安排采样，跳过已错过的时刻，最后一段可以短于指定间隔。
$rows = @(for ($due = 0; $due -lt $DurationSeconds; ) {
    $due = [math]::Min($DurationSeconds, $due + $IntervalSeconds)
    $wait = $due * 1000 - $clock.ElapsedMilliseconds
    if ($wait -gt 0) { Start-Sleep -Milliseconds $wait }
    elseif ($due -lt $DurationSeconds) { continue }

    $current = Get-RawSample
    $seconds = $current.Seconds - $previous.Seconds
    $watts = $busy = $null
    # 能量计以 pWh 累计。缺测、回绕或重置时不计算该段功耗。
    if ($null -ne $previous.Energy -and $null -ne $current.Energy -and
        $current.Energy -ge $previous.Energy -and $seconds -gt 0) {
        $watts = [math]::Round(($current.Energy - $previous.Energy) * 3.6e-9 / $seconds, 2)
    }
    if ($null -ne $previous.Idle -and $null -ne $current.Idle -and
        $null -ne $previous.Ticks -and $current.Ticks -gt $previous.Ticks -and
        $current.Idle -ge $previous.Idle) {
        $idle = $current.Idle - $previous.Idle
        $elapsed = $current.Ticks - $previous.Ticks
        if ($idle -le $elapsed) { $busy = [math]::Round(100 * (1 - $idle / $elapsed), 2) }
    }

    $battery = Read-Metric 'SELECT PowerOnline FROM BatteryStatus' 'root/wmi'
    [pscustomobject]@{
        Seconds          = [math]::Round($current.Seconds, 3)
        Busy_pct         = $busy
        Package_W        = $watts
        ThermalZoneMax_C = Get-MaxTemperature
        AC               = if ($battery) { $battery[0].PowerOnline } else { $null }
    }
    $previous = $current
    if ($clock.Elapsed.TotalSeconds -ge $DurationSeconds) { break }
})

if (-not ($rows | Where-Object {
    $null -ne $_.Busy_pct -or $null -ne $_.Package_W -or $null -ne $_.ThermalZoneMax_C -or $null -ne $_.AC
})) {
    throw '未读到有效指标，未生成文件。请检查本机 CIM 性能计数器是否可用。'
}
$rows | Export-Csv -LiteralPath $file -Encoding UTF8 -NoTypeInformation -NoClobber
if (-not ($rows | Where-Object { $null -ne $_.Package_W })) {
    Write-Warning '未取得封装功耗，Package_W 列已留空。'
}
Write-Output ('已写入 {0} 行，文件名为 {1}' -f $rows.Count, [IO.Path]::GetFileName($file))
