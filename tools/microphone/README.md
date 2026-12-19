# MicLock 麦克风锁

如果插入耳机或打开会议软件后，Windows 总把默认麦克风换掉，可以用 MicLock 固定它。启动后立即检查普通、多媒体、通信三种默认录音用途，之后每 3 秒只纠正发生变化的项。它不录音，不调音量，也不更改播放设备。

## 编译和查询

在 64 位 Windows 上，打开 `MicLock.cs` 所在文件夹的 PowerShell。使用 .NET Framework 4.x 的 C# 编译器生成 `MicLock.exe`。

```powershell
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
& $csc /nologo /target:exe /platform:x64 /optimize+ /warnaserror /codepage:65001 /out:MicLock.exe .\MicLock.cs
```

编译成功后，运行下面的命令查看可用录音设备。名称后标着当前默认用途，下一行是完整设备 ID。建议先记下原来的选择，方便之后手动恢复。

```powershell
.\MicLock.exe --list
```

## 启动和退出

把单引号里的文字替换为目标麦克风的完整 ID，保留引号，然后执行。

```powershell
.\MicLock.exe --start '粘贴完整设备 ID'
```

- 只有 `--start` 加有效 ID 才会更改系统默认录音设备。无参数只显示帮助，`--list` 只查询。程序只在当前窗口运行，不安装，也不开机自启。
- 启动时找不到设备会退出。运行中拔掉设备会等待相同 ID 重新出现，同名设备不会被选中。如果换接口后 ID 变了，请先停止，再重新查询和启动。
- 按 **Ctrl+C** 停止检查。**已生效的设置会保留**。应用若单独指定了输入设备，请在应用内调整。
- 三种用途逐项写入。某一项写入失败时，程序会停止，显示失败项和本轮已成功写入的用途。请用 `.\MicLock.exe --list` 重新核对，如需恢复，在 Windows 声音设置中手动切回原设备。
