# Windows 本地语音试听

输入一段文字，用电脑上已有的语音生成一个 WAV 文件。脚本不会自动播放，也不下载语音包。

## 快速开始

在脚本所在目录打开 **Windows PowerShell 5.1**，运行以下命令。第一条列出可用语音，第二条在当前目录生成试听文件。

```powershell
.\voice-preview.ps1 -ListVoices
.\voice-preview.ps1 -Text '下一站是图书馆。' -OutputPath '.\报站 预览.wav'
```

成功后会显示新文件的完整路径。可以用相对路径或本地磁盘的绝对路径。请使用事先建好的普通本地目录。脚本在合成前和写入前会逐级检查路径，遇到网络盘、目录联接、符号链接或其他重解析点会停止。文件名以 `.wav` 结尾。再次运行时请换个文件名，脚本不会覆盖已有文件。

## 选择语音

省略 `-Voice` 时，文本里有常用汉字就优先选 `zh-CN`，其次选列表中的其他 `zh-*` 语音。如果没有中文语音，脚本会提示并停止。其他文本优先匹配 PowerShell 界面语言，匹配不到时使用列表中的第一项。

要试听特定语音，把 `-ListVoices` 输出的完整 `Name` 传给 `-Voice`。下例从列表中选出第一种中文语音。

```powershell
$voice = .\voice-preview.ps1 -ListVoices |
    Where-Object { $_.Language -like 'zh-*' } |
    Select-Object -First 1

if ($voice) {
    .\voice-preview.ps1 -Voice $voice.Name -Text '请从右侧下车。' -OutputPath '.\指定语音.wav'
}
```

## 常见问题

- **列表为空或找不到语音**　检查 Windows 的语音设置，确认已安装所需语言的文本转语音功能。Windows PowerShell 5.1 会尝试 WinRT 和 System.Speech。PowerShell 7 通过 System.Speech 合成，只列出能和桌面 SAPI 对应的语音，以免不同名称实际发出同一种声音。要查看更完整的列表，请用 Windows PowerShell 5.1。
- **中文显示异常**　请保留脚本的 UTF-8 BOM 编码，在 PowerShell 中直接输入文本。含空格的参数请用引号包住。
- **找不到输出目录**　先创建目录，再用新文件名重试。脚本会先在内存中合成，适合短句试听。

本目录仅提供脚本和说明，不含语音引擎、模型或录音。对外使用生成的音频前，请核对输入文本和所选语音的使用条款。
