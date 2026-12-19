#Requires -Version 5.1
<#
.SYNOPSIS
    只读核对 Markdown 索引、子目录文档和收录状态。
.EXAMPLE
    .\Check-Handover.ps1 -Root '.\examples\纸船 画展'
#>
[CmdletBinding()]
param(
    [Parameter(Position = 0)][string]$Root,
    [string]$IndexName = 'index.md',
    [string]$DirectoryPattern = '*',
    [string]$DocumentName = 'note.md',
    [string]$LogName = 'status.md',
    [int]$DirectoryColumn = 1,
    [int]$StatusColumn = 2,
    [string]$ArchiveHeading = '已收录',
    [string[]]$OpenStates = @('待办', '处理中'),
    [string]$SummaryHeading = '摘要',
    [string[]]$ClutterPatterns = @('*.tmp', '*.bak', '*~')
)

Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$utf8 = [Text.UTF8Encoding]::new($false, $true)
$checks = [ordered]@{
    '目录登记' = [Collections.Generic.List[string]]::new()
    '文档或附件' = [Collections.Generic.List[string]]::new()
    '收录状态' = [Collections.Generic.List[string]]::new()
    '索引引用' = [Collections.Generic.List[string]]::new()
    '文档格式与根目录' = [Collections.Generic.List[string]]::new()
}

function Test-LeafName([string]$Name) {
    # 禁止路径分隔符、设备名、数据流及会被 Windows 截断的尾字符。
    return ($Name -notmatch '[\\/:*?"<>|\x00-\x1f]|[. ]$|^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[0-9¹²³]|LPT[0-9¹²³])\s*(\.|$)' -and
            -not [string]::IsNullOrWhiteSpace($Name))
}

function Get-LocalFile([string]$Base, [string]$Relative) {
    $path = $Base
    $parts = $Relative -split '[/\\]'
    foreach ($part in $parts) {
        if (-not (Test-LeafName $part)) { throw '请使用目录内的相对路径，每段都需有有效名称' }
        $path = [IO.Path]::Combine($path, $part)
        # 每段都先查属性，避免穿过链接、联接点或其他重解析点。
        try { $attrs = [IO.File]::GetAttributes($path) }
        catch [IO.FileNotFoundException] { return $null }
        catch [IO.DirectoryNotFoundException] { return $null }
        catch { throw '无法检查文件属性' }
        if ($attrs -band [IO.FileAttributes]::ReparsePoint) { throw '不允许链接或重解析点' }
    }
    if ($attrs -band [IO.FileAttributes]::Directory) { throw '目标是目录' }
    return [IO.FileInfo]::new($path)
}

function Read-Utf8([IO.FileInfo]$File) {
    try {
        $bytes = [IO.File]::ReadAllBytes($File.FullName)
        return $utf8.GetString($bytes).TrimStart([char]0xFEFF)
    } catch [Text.DecoderFallbackException] { throw '编码无效，请用 UTF-8 保存' }
    catch { throw '无法读取文件' }
}

function Get-MarkdownLine([string]$Text) {
    # 跳过引用和围栏代码，保留物理行号用于定位。
    $number = 0
    $fence = ''
    foreach ($line in ($Text -split '\r\n?|\n')) {
        $number++
        if ($fence) {
            if ($line -match $fence) { $fence = '' }
            continue
        }
        if ($line -match '^ {0,3}(```+|~~~+)') {
            $fence = '^ {0,3}' + $Matches[1][0] + '{' + $Matches[1].Length + ',}\s*$'
            continue
        }
        $trimmed = $line.Trim()
        if ($trimmed -and $trimmed[0] -ne '>') {
            [pscustomobject]@{ Text = $trimmed; Number = $number }
        }
    }
}

function Test-Index([string]$Text) {
    $inArchive = $false
    $foundArchive = $false
    foreach ($row in Get-MarkdownLine $Text) {
        if ($row.Text -match '^(#{1,2})\s+(.+)$') {
            $inArchive = $Matches[1] -eq '##' -and $Matches[2].Trim() -eq $ArchiveHeading
            if ($inArchive) { $foundArchive = $true }
            continue
        }
        if ($row.Text -notmatch '^\|.*`.*\|$') { continue }
        $where = "$IndexName L$($row.Number)"
        $cells = $row.Text.Substring(1, $row.Text.Length - 2).Split('|')
        if ($cells.Count -lt $DirectoryColumn -or $cells[$DirectoryColumn - 1].Trim() -notmatch '^`([^`]+)`$') {
            $checks['目录登记'].Add("$where 目录列应为用单反引号包裹的目录名")
            continue
        }
        $name = $Matches[1] -replace '[/\\]$', ''
        if (-not $directories.ContainsKey($name)) {
            $checks['目录登记'].Add("$where 找不到匹配的一级目录")
            continue
        }
        $item = $directories[$name]
        if ($item.Indexed) { $checks['目录登记'].Add("$where 重复登记 $name") }
        $item.Indexed = $true
        if ($inArchive) { $item.Archived = $true }

        for ($i = 0; $i -lt $cells.Count; $i++) {
            if ($i -eq $DirectoryColumn - 1) { continue }
            $cell = $cells[$i]
            if (($cell -replace '`[^`]+`', '').Contains('`')) {
                $checks['索引引用'].Add("$where 第 $($i+1) 列的反引号不成对或路径为空")
            }
            foreach ($ref in [regex]::Matches($cell, '`([^`]+)`')) {
                try {
                    $relative = $ref.Groups[1].Value
                    $file = Get-LocalFile $item.Path $relative
                    if (!$file) { throw '文件不存在' }
                    if ($file.Length -eq 0) { throw '文件为空' }
                    if ($relative -notin @($DocumentName, $LogName)) { $item.HasFile = $true }
                } catch {
                    $checks['索引引用'].Add("$where 第 $($i+1) 列，$($_.Exception.Message)")
                }
            }
        }
    }
    if (!$foundArchive) { $checks['收录状态'].Add("缺少二级标题「$ArchiveHeading」") }
}

function Test-Directory([string]$Name) {
    $item = $directories[$Name]
    if (!$item.Indexed) { $checks['目录登记'].Add("$Name 缺少索引行") }
    $hasText = $false
    try {
        $doc = Get-LocalFile $item.Path $DocumentName
        if ($doc) {
            $raw = Read-Utf8 $doc
            $hasText = -not [string]::IsNullOrWhiteSpace($raw)
            if ($raw -match '[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]') {
                $checks['文档格式与根目录'].Add("$Name/$DocumentName 含有控制字符")
            }
            $count = 0
            foreach ($line in Get-MarkdownLine $raw) {
                if ($line.Text -match '^#{1,6}\s+(.+)$' -and $Matches[1].Trim() -eq $SummaryHeading) { $count++ }
            }
            if ($count -gt 1) { $checks['文档格式与根目录'].Add("$Name/$DocumentName 重复标题「$SummaryHeading」") }
        }
    } catch { $checks['文档格式与根目录'].Add("$Name/$DocumentName $($_.Exception.Message)") }
    if (!$hasText -and !$item.HasFile) { $checks['文档或附件'].Add("$Name 缺少有效的 $DocumentName 或登记附件") }

    if (!$item.Archived) { return }
    try {
        $log = Get-LocalFile $item.Path $LogName
        if (!$log) { return }
        foreach ($row in Get-MarkdownLine (Read-Utf8 $log)) {
            if ($row.Text -notmatch '^\|.*\|$') { continue }
            $cells = $row.Text.Substring(1, $row.Text.Length - 2).Split('|')
            $where = "$Name/$LogName L$($row.Number)"
            if ($cells.Count -lt $StatusColumn) { $checks['收录状态'].Add("$where 缺少状态列") }
            elseif ($cells[$StatusColumn - 1].Trim() -in $OpenStates) { $checks['收录状态'].Add("$where 仍有未完成项") }
        }
    } catch { $checks['收录状态'].Add("$Name/$LogName $($_.Exception.Message)") }
}

try {
    if ([string]::IsNullOrWhiteSpace($Root)) { throw '请用 -Root 显式指定本地目录' }
    foreach ($name in @($IndexName, $DocumentName, $LogName)) {
        if (!(Test-LeafName $name)) { throw '索引、文档和状态表参数都必须是单独的文件名' }
    }
    if ($DirectoryColumn -lt 1 -or $StatusColumn -lt 1) { throw '列号从 1 开始' }
    if (!$DirectoryPattern -or !$ArchiveHeading -or !$SummaryHeading -or !$OpenStates) { throw '检查规则不能为空' }

    if ($Root -match '^[\\/]{2}') { throw '仅支持本地目录' }
    $cwd = $ExecutionContext.SessionState.Path.CurrentFileSystemLocation.ProviderPath
    $full = [IO.Path]::GetFullPath([IO.Path]::Combine($cwd, $Root))
    $drive = [IO.Path]::GetPathRoot($full)
    if ($drive -match '^[\\/]{2}' -or [IO.DriveInfo]::new($drive).DriveType -eq 'Network') { throw '仅支持本地目录' }
    $base = $drive
    foreach ($part in ($full.Substring($drive.Length).TrimEnd('/','\') -split '[/\\]')) {
        if (!(Test-LeafName $part)) { throw '请指定有效的本地子目录' }
        $base = [IO.Path]::Combine($base, $part)
        if ([IO.File]::GetAttributes($base) -band [IO.FileAttributes]::ReparsePoint) { throw '根路径不能经过链接或重解析点' }
    }
    $index = Get-LocalFile $base $IndexName
    if (!$index) { throw "找不到索引 $IndexName" }
    $indexText = Read-Utf8 $index
    $directories = [Collections.Hashtable]::new([StringComparer]::OrdinalIgnoreCase)
    foreach ($entry in [IO.DirectoryInfo]::new($base).GetFileSystemInfos()) {
        foreach ($pattern in $ClutterPatterns) {
            if ($entry.Name -like $pattern) {
                $checks['文档格式与根目录'].Add("临时或备份项 $($entry.Name)")
                break
            }
        }
        if (!($entry.Attributes -band [IO.FileAttributes]::Directory) -or
            ($entry.Attributes -band [IO.FileAttributes]::Hidden) -or
            $entry.Name.StartsWith('.') -or $entry.Name -notlike $DirectoryPattern) { continue }
        if ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) {
            $checks['目录登记'].Add("$($entry.Name) 是链接或重解析点")
            continue
        }
        $directories[$entry.Name] = @{ Path = $entry.FullName; Indexed = $false; Archived = $false; HasFile = $false }
    }
    # 同名目录（如 Keys、Count）也要按普通目录检查。
    if (!$directories.psbase.Count) { $checks['目录登记'].Add('没有匹配的一级目录') }
    Test-Index $indexText
    foreach ($name in ($directories.psbase.Keys | Sort-Object)) { Test-Directory $name }
} catch {
    if ($_.Exception -is [Management.Automation.RuntimeException] -and $_.Exception.WasThrownFromThrowStatement) {
        Write-Output "[ERROR] $($_.Exception.Message)"
    } else {
        Write-Output '[ERROR] 无法检查，请核对根目录、读取权限和参数格式'
    }
    exit 2
}

$failed = 0
foreach ($label in $checks.Keys) {
    $issues = $checks[$label]
    if ($issues.Count -eq 0) {
        Write-Output "[PASS] $label"
        continue
    }
    $failed++
    Write-Output "[FAIL] $label"
    foreach ($message in $issues) { Write-Output "  - $message" }
}
Write-Output "检查了 $($directories.psbase.Count) 个目录，$failed 项未通过"
if ($failed) { exit 1 }
exit 0
