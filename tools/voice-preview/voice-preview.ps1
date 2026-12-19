#requires -Version 5.1
[CmdletBinding(DefaultParameterSetName = 'Preview', PositionalBinding = $false)]
param(
    [Parameter(ParameterSetName = 'Preview')][string]$Text,
    [Parameter(ParameterSetName = 'Preview')][string]$OutputPath,
    [Parameter(ParameterSetName = 'Preview')][string]$Voice,
    [Parameter(ParameterSetName = 'List')][switch]$ListVoices
)

$ErrorActionPreference = 'Stop'

function Assert-NewWavePath([string]$Path) {
    $root = [IO.Path]::GetPathRoot($Path)
    if ($root -notmatch '^[a-z]:\\\z' -or
        [IO.DriveInfo]::new($root).DriveType -notin 'Fixed', 'Removable', 'Ram') {
        throw '请指定本地磁盘上的 .wav 文件。'
    }

    # 每次只查看一级。确认当前目录不是链接后，才能访问下一层。
    $prefix = ''
    $parts = @($root) + $Path.Substring($root.Length).Split('\')
    foreach ($part in $parts) {
        $prefix = [IO.Path]::Combine($prefix, $part)
        try {
            $flags = [IO.File]::GetAttributes($prefix)
        } catch [IO.FileNotFoundException] {
            if ($prefix -ceq $Path) { return }
            throw '输出目录不存在，请先创建目录。'
        } catch {
            throw '输出目录不存在或无法访问，请检查路径。'
        }
        if ($flags -band [IO.FileAttributes]::ReparsePoint) {
            throw '输出路径含重解析点（如目录联接或符号链接），请改用普通本地目录。'
        }
        if ($prefix -ceq $Path) { throw '输出路径已存在，请换一个新文件名。' }
        if (-not ($flags -band [IO.FileAttributes]::Directory)) {
            throw '输出目录路径中含有普通文件。'
        }
    }
}

function Resolve-WavePath([string]$Path) {
    if ([string]::IsNullOrWhiteSpace($Path)) {
        throw '请用 -OutputPath 指定本地新文件的路径，扩展名为 .wav。'
    }
    # 先按字符串处理相对路径，不调用可能跟随链接的 PowerShell 路径解析器。
    $Path = $Path.Replace('/', '\')
    if ($Path -notmatch '^[a-z]:\\') {
        if ($Path -match '^\\|:' -or $PWD.Provider.Name -ne 'FileSystem') {
            throw '请指定本地磁盘上的 .wav 文件。'
        }
        $Path = [IO.Path]::Combine($PWD.ProviderPath, $Path)
    }
    if ($Path -notmatch '^[a-z]:\\[^:*?"<>|]+\.wav\z') {
        throw '请指定本地磁盘上的 .wav 文件。'
    }
    $full = [IO.Path]::GetFullPath($Path)
    if ([IO.Path]::GetFileName($full) -match '^(?:CON|CONIN\$|CONOUT\$|NUL|AUX|PRN|(?:COM|LPT)[0-9¹²³]) *\.') {
        throw '文件名包含 Windows 保留的设备名称，请换一个新文件名。'
    }
    Assert-NewWavePath $full
    return $full
}

function Get-LocalVoice {
    # Windows PowerShell 可以直接访问 WinRT 语音。
    if ($PSVersionTable.PSEdition -eq 'Desktop') {
        try {
            Add-Type -AssemblyName System.Runtime.WindowsRuntime
            $null = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType=WindowsRuntime]
            $null = [Windows.Media.SpeechSynthesis.SpeechSynthesisStream, Windows.Media.SpeechSynthesis, ContentType=WindowsRuntime]
            foreach ($item in [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices) {
                [pscustomobject]@{
                    Name = $item.DisplayName
                    Language = $item.Language
                    Engine = 'WinRT'
                    Native = $item
                }
            }
        } catch {
            Write-Verbose '无法枚举 WinRT 语音。'
        }
    }

    try {
        Add-Type -AssemblyName System.Speech
        $desktopIds = $null
        if ($PSVersionTable.PSEdition -eq 'Core') {
            # 某些 WinRT 语音在 System.Speech 中名称不同，实际输出却相同。
            # 在 PowerShell 7 中只列出能与桌面 SAPI 令牌对应的语音。
            $sapi = New-Object -ComObject SAPI.SpVoice
            try {
                $desktopIds = @(foreach ($token in $sapi.GetVoices()) { $token.Id.Split('\')[-1] })
            } finally {
                [void][Runtime.InteropServices.Marshal]::ReleaseComObject($sapi)
            }
        }
        $reader = [System.Speech.Synthesis.SpeechSynthesizer]::new()
        try {
            foreach ($item in $reader.GetInstalledVoices()) {
                if ($item.Enabled -and ($null -eq $desktopIds -or $item.VoiceInfo.Id -in $desktopIds)) {
                    [pscustomobject]@{
                        Name = $item.VoiceInfo.Name
                        Language = $item.VoiceInfo.Culture.Name
                        Engine = 'System.Speech'
                        Native = $null
                    }
                }
            }
        } finally {
            $reader.Dispose()
        }
    } catch {
        Write-Verbose '无法枚举 System.Speech 语音。'
    }
}

function Select-PreviewVoice($Voices, [string]$Content, [string]$Name) {
    if ($PSBoundParameters.ContainsKey('Name')) {
        $match = $Voices | Where-Object { $_.Name -eq $Name } | Select-Object -First 1
        if (-not $match) {
            throw '找不到指定的语音，请用 -ListVoices 查看可用的完整名称。'
        }
        return $match
    }

    if ($Content -match '[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]') {
        $chinese = @($Voices | Where-Object { $_.Language -like 'zh-*' })
        if (-not $chinese.Count) {
            throw '文本含汉字，但未找到中文语音。请用 -ListVoices 检查，或用 -Voice 明确指定语音。'
        }
        $mandarin = $chinese | Where-Object { $_.Language -eq 'zh-CN' } | Select-Object -First 1
        if ($mandarin) { return $mandarin }
        return $chinese[0]
    }

    $preferred = $Voices | Where-Object { $_.Language -eq $PSUICulture } | Select-Object -First 1
    if ($preferred) { return $preferred }
    return $Voices[0]
}

function Write-WinRTSpeech($Choice, [string]$Content, [IO.Stream]$Buffer) {
    $reader = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::new()
    try {
        $reader.Voice = $Choice.Native
        # 精确选择 AsTask(IAsyncOperation<T>)，避免误用带进度的重载。
        $method = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
            $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
            $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
        } | Select-Object -First 1
        $convert = $method.MakeGenericMethod([Windows.Media.SpeechSynthesis.SpeechSynthesisStream])
        $operation = $reader.SynthesizeTextToStreamAsync($Content)
        $stream = $convert.Invoke($null, @($operation)).GetAwaiter().GetResult()
        try {
            $source = [IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream)
            try { $source.CopyTo($Buffer) } finally { $source.Dispose() }
        } finally {
            $stream.Dispose()
        }
    } finally {
        $reader.Dispose()
    }
}

function Write-DesktopSpeech($Choice, [string]$Content, [IO.Stream]$Buffer) {
    $reader = [System.Speech.Synthesis.SpeechSynthesizer]::new()
    try {
        $reader.SetOutputToWaveStream($Buffer)
        $reader.SelectVoice($Choice.Name)
        if ($reader.Voice.Name -ne $Choice.Name) { throw '所选语音不可用。' }
        $reader.Speak($Content)
        $reader.SetOutputToNull()
    } finally {
        $reader.Dispose()
    }
}

if ([Environment]::OSVersion.Platform -ne [PlatformID]::Win32NT) {
    throw '此脚本需要 Windows 和可用的本地语音。'
}
if (-not $ListVoices) {
    if ([string]::IsNullOrWhiteSpace($Text)) { throw '请用 -Text 提供非空文本。' }
    $target = Resolve-WavePath $OutputPath
}

$voices = @(Get-LocalVoice)
if (-not $voices.Count) {
    throw '未检测到可用的本地语音引擎或语音。请检查 Windows 中的语音包，或尝试使用 Windows PowerShell 5.1。'
}
if ($ListVoices) {
    $voices | Select-Object Name, Language, Engine
    return
}

if ($PSBoundParameters.ContainsKey('Voice')) {
    $choice = Select-PreviewVoice $voices $Text -Name $Voice
} else {
    $choice = Select-PreviewVoice $voices $Text
}

# 在内存中完成合成和格式检查后再创建文件。
$audio = [IO.MemoryStream]::new()
try {
    if ($choice.Engine -eq 'WinRT') {
        Write-WinRTSpeech $choice $Text $audio
    } else {
        Write-DesktopSpeech $choice $Text $audio
    }
    if ($audio.Length -le 46 -or
        [Text.Encoding]::ASCII.GetString($audio.GetBuffer(), 0, 4) -ne 'RIFF' -or
        [Text.Encoding]::ASCII.GetString($audio.GetBuffer(), 8, 4) -ne 'WAVE') {
        throw '本地语音引擎没有返回有效的 WAV 音频。'
    }
    # 合成期间目录可能发生变化。重新逐级检查，再以独占方式新建文件。
    Assert-NewWavePath $target
    $file = [IO.File]::Open($target, 'CreateNew', 'Write', 'None')
    try { $audio.WriteTo($file) } finally { $file.Dispose() }
    Write-Output $target
} finally {
    $audio.Dispose()
}
