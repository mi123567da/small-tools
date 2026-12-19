#Requires -Version 5.1
using namespace System.IO
using namespace System.Windows
using namespace System.Windows.Media
using namespace System.Windows.Media.Imaging
using namespace System.Collections.Generic

<#
.SYNOPSIS
将同一段文字排成字体对比图，并导出各字体的缺字数量。

.EXAMPLE
.\New-FontPreview.ps1 -FontName '宋体','黑体' -Text '雨过天晴 Aa 123'

.EXAMPLE
.\New-FontPreview.ps1 -FontDirectory '.\候选 字体' -Text '晨光','Morning 08:30' -OutputDirectory '.\对比 结果'
#>
[CmdletBinding(DefaultParameterSetName = 'Installed', PositionalBinding = $false)]
param(
    [Parameter(Mandatory)]
    [ValidateNotNullOrEmpty()]
    [string[]]$Text,

    [Parameter(Mandatory, ParameterSetName = 'Installed')]
    [ValidateNotNullOrEmpty()]
    [string[]]$FontName,

    [Parameter(Mandatory, ParameterSetName = 'Folder')]
    [ValidateNotNullOrEmpty()]
    [string]$FontDirectory,

    [ValidateRange(12, 96)]
    [int]$FontSize = 44,

    [ValidateNotNullOrEmpty()]
    [string]$OutputDirectory = '.'
)

$ErrorActionPreference = 'Stop'
if ($env:OS -ne 'Windows_NT') { throw '此脚本需要 Windows 桌面环境的 WPF。' }
if ([Threading.Thread]::CurrentThread.ApartmentState -ne 'STA') {
    throw '请用 powershell.exe -STA 或 pwsh.exe -STA 打开终端后重试。'
}
Add-Type -AssemblyName PresentationCore, PresentationFramework, WindowsBase

# 在访问下一层之前先检查当前条目，避免经联接或链接越过本地目录。
function Test-LocalEntry([string]$Path) {
    try { $attributes = [File]::GetAttributes($Path) }
    catch [FileNotFoundException], [DirectoryNotFoundException] { return $false }
    if ($attributes -band [FileAttributes]::ReparsePoint) {
        throw '路径含有目录联接、符号链接或其他重解析点，请改用普通本地目录和文件。'
    }
    return $true
}

function Get-LocalDirectoryPath([string]$Path) {
    if ([string]::IsNullOrWhiteSpace($Path)) { throw '文件夹路径不能为空。' }
    if ($Path -match '^[\\/]{2}') { throw '不支持网络共享或设备路径。' }
    $provider = $drive = $null
    $full = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath(
        $Path, [ref]$provider, [ref]$drive)
    if ($provider.Name -ne 'FileSystem' -or $full -notmatch '^[A-Za-z]:\\') {
        throw '请输入本地文件夹路径。'
    }
    $root = [Path]::GetPathRoot($full)
    $kind = [DriveInfo]::new($root).DriveType
    if ($kind -notin 'Fixed', 'Removable', 'Ram', 'CDRom') {
        throw '不支持映射网络盘或类型未知的驱动器，请使用本地目录。'
    }
    $part = $root
    foreach ($name in $full.Substring($root.Length).Split([char]'\', [StringSplitOptions]::RemoveEmptyEntries)) {
        $part = [Path]::Combine($part, $name)
        if (!(Test-LocalEntry $part)) { break }
    }
    return $full
}

function Get-PreviewFaces {
    if ($FontDirectory) {
        $folder = Get-LocalDirectoryPath $FontDirectory
        if (![Directory]::Exists($folder)) { throw '找不到字体目录，请检查 -FontDirectory。' }
        $files = [HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
        foreach ($file in [Directory]::EnumerateFiles($folder)) {
            if (!(Test-LocalEntry $file)) { continue }
            if ([Path]::GetExtension($file) -in '.ttf', '.otf', '.ttc') {
                [void]$files.Add($file)
            }
        }
        if (!$files.Count) { throw '字体目录顶层没有 TTF、OTF 或 TTC 文件。' }

        # WPF 也会枚举模拟的粗体、斜体。只保留能追溯到候选文件的真实字形。
        $directoryUri = [uri]::new($folder.TrimEnd('\') + '\')
        $matched = [HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
        foreach ($face in [Fonts]::GetTypefaces($directoryUri)) {
            $glyph = $null
            if (!$face.TryGetGlyphTypeface([ref]$glyph)) { continue }
            $source = $glyph.FontUri.LocalPath
            if ($glyph.StyleSimulations -ne 'None' -or !$files.Contains($source)) { continue }
            [void]$matched.Add($source)
            [pscustomobject]@{ Typeface = $face; Glyph = $glyph }
        }
        if ($matched.Count -lt $files.Count) {
            Write-Warning "有 $($files.Count - $matched.Count) 个文件未匹配到字形，可能重复、损坏或不受支持。"
        }
    } else {
        foreach ($family in $FontName) {
            $name = $family.Trim()
            if (!$name -or $name -match '[#,:/\\]') { throw '请逐个传入已安装的字体族名。' }
            $face = [Typeface]::new($name)
            $glyph = $null
            if (!$face.TryGetGlyphTypeface([ref]$glyph) -or
                ($name -notin $glyph.FamilyNames.Values -and $name -notin $glyph.Win32FamilyNames.Values)) {
                throw "找不到已安装的字体族「$name」。"
            }
            [pscustomobject]@{ Typeface = $face; Glyph = $glyph }
        }
    }
}

function Get-DisplayName($Names) {
    foreach ($culture in 'zh-CN', 'zh-Hans', 'en-US') {
        if ($Names[[cultureinfo]$culture]) { return $Names[[cultureinfo]$culture] }
    }
    return $Names.Values | Select-Object -First 1
}

function New-PreviewText($Value, $Face, $Size, $Color) {
    $brush = [BrushConverter]::new().ConvertFromString($Color)
    return [FormattedText]::new($Value, [cultureinfo]'zh-CN', [FlowDirection]::LeftToRight,
        $Face, $Size, $brush, 1.0)
}

function Save-PreviewPair($Directory, $Encoder, $Report) {
    [void][Directory]::CreateDirectory($Directory)
    $json = [Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $Report -Depth 3))

    # 一组文件共用一个序号。CreateNew 在并发写入时也不会覆盖已有文件。
    for ($n = 1; $n -le 9999; $n++) {
        $stem = if ($n -eq 1) { 'font-preview' } else { "font-preview-$n" }
        $imagePath = [Path]::Combine($Directory, "$stem.png")
        $reportPath = [Path]::Combine($Directory, "$stem.json")
        if ((Test-LocalEntry $imagePath) -or (Test-LocalEntry $reportPath)) { continue }

        $imageFile = $reportFile = $null
        $saved = $false
        try {
            try {
                $imageFile = [File]::Open($imagePath, [FileMode]::CreateNew)
                $reportFile = [File]::Open($reportPath, [FileMode]::CreateNew)
            } catch [IOException] {
                if (($_.Exception.GetBaseException().HResult -band 65535) -in 80, 183) { continue }
                throw
            }
            $Encoder.Save($imageFile)
            $reportFile.Write($json, 0, $json.Length)
            $imageFile.Flush()
            $reportFile.Flush()
            $saved = $true
        } finally {
            foreach ($stream in $imageFile, $reportFile) {
                if ($null -ne $stream) {
                    $stream.Dispose()
                    if (!$saved) { [File]::Delete($stream.Name) }
                }
            }
        }
        return [pscustomobject]@{ Image = $imagePath; Report = $reportPath; Count = $Report.Count }
    }
    throw '输出文件名都已被占用，请换一个输出目录。'
}

$sample = $Text -join [Environment]::NewLine
if ([string]::IsNullOrWhiteSpace($sample)) { throw '预览文字不能为空。' }
if ($sample.Length -gt 512) { throw '预览文字过长，请缩短到 512 个 UTF-16 代码单元以内。' }
$destination = Get-LocalDirectoryPath $OutputDirectory
$faces = @(Get-PreviewFaces)
if (!$faces.Count) { throw 'WPF 没有识别出可用字形，请更换字体文件。' }
if ($faces.Count -gt 32) { throw '一次最多比较 32 款字形，请分批选择。' }

# 按 Unicode 码点去重，避免把扩展汉字的两个代理项分别算成缺字。
$codePoints = [HashSet[int]]::new()
for ($i = 0; $i -lt $sample.Length; $i++) {
    if ([char]::IsWhiteSpace($sample, $i)) { continue }
    $point = [char]::ConvertToUtf32($sample, $i)
    [void]$codePoints.Add($point)
    if ($point -gt 0xffff) { $i++ }
}

$width = 1200
$maxHeight = 8192
$ui = [Typeface]::new([SystemFonts]::MessageFontFamily, [FontStyles]::Normal,
    [FontWeights]::Normal, [FontStretches]::Normal)
$converter = [BrushConverter]::new()
$background = $converter.ConvertFromString('#122027')
$panel = $converter.ConvertFromString('#22353D')
$visual = [DrawingVisual]::new()
$dc = $visual.RenderOpen()
try {
    $dc.DrawRectangle($background, $null, [Rect]::new(0, 0, $width, $maxHeight))
    $title = New-PreviewText '字体对比' $ui 36 '#F0F5F6'
    $title.SetFontWeight([FontWeights]::Bold)
    $dc.DrawText($title, [Point]::new(40, 26))
    $summary = New-PreviewText "$($faces.Count) 款字形  ·  $FontSize px" $ui 23 '#AFC2CC'
    $dc.DrawText($summary, [Point]::new(1160 - $summary.Width, 38))

    $y = 102
    $number = 0
    $report = @(foreach ($item in $faces) {
        $number++
        $glyph = $item.Glyph
        $family = Get-DisplayName $glyph.FamilyNames
        $faceName = Get-DisplayName $glyph.FaceNames
        $weight = $glyph.Weight.ToOpenTypeWeight()
        $missing = 0
        foreach ($point in $codePoints) {
            if (!$glyph.CharacterToGlyphMap[$point]) { $missing++ }
        }

        $label = '{0:00}    {1}  ·  {2}  ·  {3}' -f $number, $family, $faceName, $weight
        $heading = New-PreviewText $label $ui 22 '#9ACAD7'
        $heading.MaxTextWidth = 800
        $body = New-PreviewText $sample $item.Typeface $FontSize '#F6F8F8'
        $body.MaxTextWidth = 1056
        $body.Trimming = [TextTrimming]::None
        $bodyY = $y + 36 + [math]::Ceiling($heading.Height)
        $bottom = $bodyY + [math]::Ceiling($body.Height + [math]::Max(0.0, $body.OverhangAfter)) + 26
        if ($bottom + 40 -gt $maxHeight) {
            throw '图片过高，请减少字体数量、缩短文字或调小字号。'
        }
        $dc.DrawRoundedRectangle($panel, $null, [Rect]::new(40, $y, 1120, $bottom - $y), 16, 16)
        $dc.DrawText($heading, [Point]::new(72, $y + 20))
        if ($missing) {
            $notice = New-PreviewText "缺 $missing 字 · 可能补字" $ui 22 '#FFCA85'
            $dc.DrawText($notice, [Point]::new(1128 - $notice.Width, $y + 20))
        }
        $dc.DrawText($body, [Point]::new(72, $bodyY))
        $y = $bottom + 16
        [pscustomobject]@{
            number = $number
            family = $family
            face = $faceName
            weight = $weight
            missingCodePoints = $missing
        }
    })
} finally {
    $dc.Close()
}

$bitmap = [RenderTargetBitmap]::new($width, $y + 24, 96, 96, [PixelFormats]::Pbgra32)
$bitmap.Render($visual)
$encoder = [PngBitmapEncoder]::new()
$encoder.Frames.Add([BitmapFrame]::Create($bitmap))
Save-PreviewPair $destination $encoder $report
