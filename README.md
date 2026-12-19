# 日常小工具

这里有 33 个项目，包括一款铁路调度小游戏。点名称查看用法，也可以[先试两个不改系统设置的例子](#先试一次)。

[屏幕和输入](#屏幕和输入) · [功耗和硬件](#功耗和硬件) · [文件和记录](#文件和记录) · [图片和音频](#图片和音频) · [视频剪辑和检查](#视频剪辑和检查) · [建模和计算](#建模和计算) · [算法和小游戏](#算法和小游戏)

## 屏幕和输入

| 想做什么 | 工具和用法 | 系统要求 |
| --- | --- | --- |
| 用笔记本亮度键调节外接显示器 | [内外屏亮度同步](tools/brightness-bridge/README.md) | Windows，.NET Framework，Twinkle Tray，支持 DDC/CI 的外屏 |
| 单独旋转一块显示器的画面 | [屏幕旋转](tools/display-switch/README.md) | 64 位 Windows，.NET Framework 编译器 |
| 插拔耳机时保留指定的默认麦克风 | [麦克风锁](tools/microphone/README.md) | 64 位 Windows，.NET Framework 4.x 编译器 |
| 在手机上打字，发到电脑后手动复制 | [手机文字传送](tools/phone-text/README.md) | 电脑装有 Python 3.10 及以上（含 Tk），手机浏览器支持 JavaScript |
| 修正终端换主题后残留的高亮底色 | [终端昼夜高亮](tools/terminal-theme/README.md) | 支持像素着色器的 Windows Terminal |
| 对比同一段文字在不同字体下的效果，检查缺字 | [字体对比图](tools/font-preview/README.md) | Windows，PowerShell 5.1 或带 WPF 的 PowerShell 7 |

## 功耗和硬件

| 想做什么 | 工具和用法 | 系统要求 |
| --- | --- | --- |
| 比较待机和播放视频时的电池耗电情况 | [电池功耗记录](tools/battery-monitor/README.md) | Windows，脚本用 PowerShell 5.1 或 7，窗口版用 Python 3.8 及以上（含 Tk） |
| 定时记录 CPU 占用率和封装功耗，导出 CSV | [功耗采样](tools/power-sampling/README.md) | Windows，PowerShell 5.1 或 7 |
| 汇总传感器峰值，找出连续高负载时段 | [传感器日志汇总](tools/sensor-report/README.md) | Python 3.10 及以上，CSV 前两列为日期和时间 |
| 对比两份散热日志，查看相近负载下的温差 | [温尺](tools/thermal-log/README.md) | 新版 Edge 或 Chrome |
| 对比两份旧版验机记录，导出 JPG 或 HTML | [轻量验机记录对比](tools/inspection-lite/README.md) | 64 位 Windows，.NET Framework 4.8 及以上 |
| 切换性能模式，开启或关闭风扇增强 | [控制中心模式与风扇](tools/mode-switch/README.md) | Windows，兼容的机械革命控制中心，.NET Framework 4.x |

## 文件和记录

| 想做什么 | 工具和用法 | 系统要求 |
| --- | --- | --- |
| 找出文件夹里占空间最多的子目录和文件 | [目录空间盘点](tools/disk-usage/README.md) | Python 3.10 及以上 |
| 预览移动文件夹后开始菜单里的固定项 | [Start11 固定项预览](tools/desktop-organizer/README.md) | Windows PowerShell 5.1 或 PowerShell 7 |
| 记下每天的体重，查看曲线和 7 日均值 | [体重记录](tools/daily-weight/README.md) | Windows，PowerShell，.NET Framework 4.8 编译器 |
| 把清灰前后的照片和实测数据排成交付单，导出长图或 PDF | [清灰交付单](tools/service-sheet/README.md) | 新版 Edge 或 Chrome |
| 给当前 Codex 会话改名 | [会话改名](tools/session-utils/README.md) | Windows，Python 3.10 及以上，Codex 支持 `app-server proxy` |
| 查找 Markdown 清单漏列的目录和缺失的附件 | [目录完整性检查](tools/handover-check/README.md) | Windows，PowerShell 5.1 或 7 |

## 图片和音频

| 想做什么 | 工具和用法 | 系统要求 |
| --- | --- | --- |
| 修补照片上的划痕或视频里的小块瑕疵 | [图片与视频局部修复](tools/image-repair/README.md) | Windows，Python 3.12（含 Tk），处理视频还需 FFmpeg |
| 查看录音的电平、频谱和疑似削波点 | [音频分析](tools/audio-analysis/README.md) | 推荐 Python 3.12，依赖见 `requirements.txt` |
| 对齐两版录音，切换试听或做 ABX 盲测 | [声鉴](tools/audio-compare/README.md) | Chrome 或 Edge |
| 把多段本地音频打包成一个离线试听网页 | [音乐试听页](tools/music-preview/README.md) | Python 3.8 及以上，启用 JavaScript 的浏览器 |
| 查日志，确认音频重连后有没有恢复数据提交 | [音频重连事件回放](tools/audio-replay/README.md) | Python 3.11 及以上 |
| 把一段文字合成为 WAV，试听系统语音 | [本地语音试听](tools/voice-preview/README.md) | 推荐 Windows PowerShell 5.1，需安装对应语言的语音 |

## 视频剪辑和检查

| 想做什么 | 工具和用法 | 系统要求 |
| --- | --- | --- |
| 从本地视频中选片段，调整取景和顺序，导出竖屏 MP4 | [镜格（Clip Desk）](tools/clip-desk/README.md) | Python 3.10 及以上、FFmpeg 和 FFprobe，浏览器需支持 H.264/AAC |
| 找出疑似黑帧、长静帧和长静音的片段，逐段复核 | [片检](tools/video-check/README.md) | 64 位 Windows，.NET 8 SDK、FFmpeg 和 FFprobe，回放需 FFplay |

## 建模和计算

| 想做什么 | 工具和用法 | 系统要求 |
| --- | --- | --- |
| 绘制 K80 Pro 手机壳背板的开孔图 | [背板开孔图](tools/case-cad/README.md) | Python 3.10 及以上 |
| 生成提灯、收音机等模型，练习调整造型 | [Blender 建模练习](tools/modeling/README.md) | Blender 4.5，含 glTF 2.0 导出器和 Cycles |
| 检查 STL 网格缺口，导出指定位置的剖面图 | [STL 网格分析与剖面](tools/mesh-section/README.md) | Python 3.10 及以上，NumPy，绘图需 Matplotlib |
| 输入复数算式，查看四则运算结果 | [复数计算器](tools/complex-calculator/README.md) | Windows，Visual Studio 2019 或 2022，C++ 桌面开发组件和 Windows SDK |

## 算法和小游戏

| 想做什么 | 工具和用法 | 系统要求 |
| --- | --- | --- |
| 用盘子演示栈的「后进先出」 | [栈的原理](tools/stack-demo/README.md) | 启用 JavaScript 的现代浏览器 |
| 在图上逐步观察广度优先搜索、深度优先搜索和最短路径算法 | [图巡](tools/graph-walk/README.md) | Chrome 或 Edge |
| 在雪夜车站切换道岔，把列车送到对应站台 | [夜班道岔](tools/night-shift/README.md) | 新版 Chrome 或 Edge，建议横屏 |

## 先试一次

在仓库首页选择 **Code → Download ZIP**，解压后可以任选一个示例。

### 用浏览器看盘子出栈

用浏览器打开 `tools/stack-demo/栈的原理.html`。点「看栈顶」，最上面是 C。再点三次「出栈」，每次等盘子停下再点下一次。取出的顺序是 **C → B → A**。

### 用 PowerShell 预览开始菜单

在 `tools/desktop-organizer` 文件夹里打开 PowerShell，运行下面的命令。无需安装 Start11。

```powershell
.\Preview.ps1
```

示例只处理内置文本，不会移动桌面文件或改动开始菜单。你会看到三条结果，其中新增项在第 0 行、第 1 列，序号是 8。

## 从源码使用

解压后，在 `tools` 里打开所选工具的文件夹。按里面的 `README.md` 准备运行环境，只需安装这个工具用到的依赖。运行命令前，先在说明指定的目录打开终端。

如果装了 Visual Studio 的 C++ 桌面开发组件，可以试着编译复数计算器。

1. 打开 `tools/complex-calculator/ConsoleApplication1.sln`，选择 `Release` 和 `x64`。
2. 按 `Ctrl+F5` 编译并运行。输入 `2` 后按回车，进入表达式计算。
3. 输入 `(1+2i)*(3-4i)`，结果应为 `11+2i`。

## 哪些操作会改设置

- **亮度同步**默认只查询。用 `--watch` 开始监听后，调整内屏亮度才会影响外屏。停止监听后，外屏亮度会保留。
- **屏幕旋转**的 `state` 用来查看当前方向，`test` 用来检查驱动是否支持切换。`toggle` 会立即切换，操作前记下目标屏幕的原角度。
- **麦克风锁**的 `--list` 只查询设备。用 `--start` 改过默认麦克风后，按 `Ctrl+C` 只会停止检查。要恢复原设备，请在 Windows 声音设置里手动切回。
- 修改**终端配色**前先备份 `settings.json`。切换主题后需要手动更换着色器。
- **会话改名**工具的 `--check` 只检查当前会话。新标题可能保存在终端历史里，请别填入敏感信息。
- **控制中心**工具直接运行只显示用法。`--set` 加目标只做离线预览，再加 `--apply` 才会尝试更改设置。结果不明确时，请在控制中心核对。

## 文件和隐私

- **手机文字传送**默认只允许本机访问。用手机连接要加 `--lan`，文字和配对码通过 HTTP 明文传输。只在可信局域网里传普通文字，别传密码或验证码。
- **体重记录**和备份以明文保存在 `bin/data`。清理 `bin` 前先备份，分享程序时排除 `data` 目录。天气默认关闭，开启查询后会向天气服务发送城市代码或坐标。
- **电池功耗记录**的窗口一打开就开始写 CSV。文件默认保存在 `功耗记录` 文件夹，表头可能包含设备信息。
- **图片和视频**的修复结果另存到原文件旁的 `成品` 目录。视频会重新编码，不保留字幕和附加视频流。
- **音乐试听页**把完整音频和原始元数据嵌入 HTML。分享网页时，接收者也会拿到音频和曲名。
- **清灰交付单**里的照片不会自动打码。导出前请在预览里检查序列号、联系方式和照片中的个人信息。
- **声鉴**的盲测结果和**片检**的报告都包含原文件名。分享前请检查文件名里是否有客户姓名或项目名称。
- **镜格**的工作目录保留原片副本、未遮挡的缩略图和草稿，镜头清单含源文件名。分享成片前，除了画面和声音，也请检查章节标题。

分享截图、日志或报告前，先检查文件名和设备标识里有没有个人信息。传感器日志汇总可用 `--hide-names` 隐藏列名，采样时间和统计值仍会保留。
