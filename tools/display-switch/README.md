# 屏幕旋转 · Windows x64

在 PowerShell 里查看活动屏幕，指定一块屏幕切换横竖方向。只需编译 [PanelToggle.cs](PanelToggle.cs)，无需安装或常驻。无参数运行只显示帮助。

## 编译和只读检查

在源码所在目录打开 PowerShell。以下命令使用 .NET Framework 的 64 位 C# 编译器，在当前目录生成 `PanelToggle.exe`，随后查询屏幕状态。

```powershell
$csc = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path -LiteralPath $csc)) { throw '找不到 .NET Framework 编译器' }
& $csc /nologo /codepage:65001 /target:exe /platform:x64 /out:PanelToggle.exe .\PanelToggle.cs
if ($LASTEXITCODE -ne 0) { throw '编译失败' }
.\PanelToggle.exe state
```

用分辨率和桌面坐标 `x`、`y` 核对目标。第一列是屏幕名称，`rotation` 是当前角度。看到 `无法唯一确定屏幕`、无法读取状态或分不清屏幕时，请停止操作，先在 Windows 显示设置中确认屏幕和排列。

```powershell
$screen = Read-Host '输入目标屏幕第一列的名称'
$before = Read-Host '记录该屏幕的原始 rotation 数值（0、90、180 或 270）'
.\PanelToggle.exe test $screen
```

`test` 显示计划并请驱动检查，不改变显示设置。出现 `驱动预检通过` 后再决定是否切换。插拔屏幕或更改排列后，请重新运行 `state` 并核对名称。

## 实际切换

以下命令会立即改变方向。保留当前 PowerShell 窗口，以便用 `$before` 恢复。

```powershell
.\PanelToggle.exe toggle $screen
```

要固定为竖屏，可先用 `.\PanelToggle.exe test $screen portrait` 预检，再运行 `.\PanelToggle.exe portrait $screen`。横屏把 `portrait` 换成 `landscape`。程序根据当前宽高判断方向。已是竖屏时，`portrait` 会保留原角度，横屏执行 `landscape` 也一样。

## 恢复原方向

再次运行 `state` 核对目标。若已关闭窗口，重新设置 `$screen` 和原先记下的 `$before`。用原角度恢复也适用于倒置屏幕。

```powershell
.\PanelToggle.exe test $screen $before
if ($LASTEXITCODE -eq 0) { .\PanelToggle.exe rotate $screen $before }
.\PanelToggle.exe state
```

切换后程序会核对方向、分辨率和位置。读回异常时会尝试恢复原布局，只有核对成功才显示 `已恢复原显示模式`。若提示 `无法确认是否已恢复` 或画面不符合预期，请在 Windows「设置 → 系统 → 显示」中选中目标屏幕，手动恢复显示方向和排列。
