# Windows 内外屏亮度同步

用笔记本的亮度键控制支持 DDC/CI 的外接显示器。C# 桥接程序默认只查询，显式加上 `--watch` 才会在内屏亮度变化时向外屏发送请求。只想查各屏亮度时，可以单独用 Python 脚本。

## 只查物理屏亮度

在本目录打开 PowerShell，使用 Windows 版 Python 3.8 或更高版本。脚本只用标准库，无需 Twinkle Tray。

```powershell
python .\read_brightness.py
```

标准输出是 JSON 数组。每条记录的 `display` 和 `monitor` 分别是本次枚举的逻辑屏序号和该逻辑屏下的物理屏序号，均从 1 开始，重连后可能变化。`current`、`minimum`、`maximum` 是设备报告的原始亮度和范围，单位未必是百分比。

某块屏幕读取失败时，成功记录仍会输出，失败屏幕的序号和可用的 Windows 错误码会写到标准错误。全部成功返回 0，部分失败或没有读数返回 1。没有可读屏幕时输出 `[]`。部分笔记本内屏只能通过 WMI 读取。

## 编译并离线自测

C# 程序使用 Windows 的 .NET Framework。下面以装有 .NET Framework 4.8 的 64 位 Windows 为例，在源码目录运行。

```powershell
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
& $csc /nologo /target:exe /codepage:65001 /r:System.Management.dll /r:System.Web.Extensions.dll /out:WindowsBrightnessBridge.exe .\WindowsBrightnessBridge.cs
if ($LASTEXITCODE -ne 0) { throw '编译失败' }
.\WindowsBrightnessBridge.exe --self-test
```

自测用模拟显示器检查校准换算、多屏保护和目标变化。它不访问 WMI、Twinkle Tray 或真实显示器。

## 查询并选择同步范围

桥接程序需要一个活动的 WMI 内屏亮度源。请先启动支持本地命名管道的 Twinkle Tray，确认其中能看到内屏和 DDC/CI 外屏。

```powershell
.\WindowsBrightnessBridge.exe
```

无参数与 `--query` 等效。它显示 Windows 内屏亮度、按 Twinkle Tray 内屏校准曲线换算的亮度和可同步外屏数量，随后退出。换算值是准备发给外屏的目标值。

程序会先检查整条校准曲线。亮度上下限默认为 0 和 100，未设置校准曲线或使用空数组时按上下限线性换算。若设置校准点，每个点都须提供 0 到 100 之间的数字 `input` 和 `output`，两列都须严格递增。若列出输入为 0 或 100 的端点，其输出须分别等于亮度下限或上限。曲线无效时程序会报错并停止，避免误调外屏亮度。

| 选择 | PowerShell 命令 | 行为 |
| --- | --- | --- |
| 只有一台可控外屏 | `.\WindowsBrightnessBridge.exe --watch` | 若发现多台则停止并提示 |
| 同步本次检测到的全部可控外屏 | `.\WindowsBrightnessBridge.exe --watch --all` | 内屏亮度变化时逐台发送同一目标值 |

启动监听时不会立即调整亮度。按 **Ctrl+C** 停止，已调整的亮度会保留。程序不会把换算值写回内屏，也不会保存状态文件或打印设备标识。

- **未找到外屏**　检查连接、显示器菜单中的 DDC/CI 开关以及 Twinkle Tray 的检测结果。
- **无法确定内屏或目标变化**　多个活动的 WMI 亮度源、重复或缺失的外屏标识都会阻止同步。向每台外屏发送请求前，程序都会重新读取并核对完整的目标列表。若中途发现换屏或增减外屏，程序会停止并报告已完成的请求数，剩余请求不会发送，已调整的亮度不会回滚。请重新查询再启动。
- **连接超时或请求中断**　检查 Twinkle Tray 是否在当前 Windows 会话运行。部分显示器可能已经变化，请逐台核对。发送请求成功也无法保证显示器已经执行。

常规查询成功返回 0，设备或通信错误返回 1，参数错误返回 2。`--help` 列出可用选项。离线自测失败会返回非零值。

## 依赖与验证范围

Twinkle Tray 需自行安装，适用其自身许可。本目录只提供桥接程序和查询脚本的源码及说明，未包含第三方软件或素材。已做编译和模拟验证，尚未验证真实设备、驱动和 Twinkle Tray 版本之间的兼容性。
