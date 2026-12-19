# Blender 建模练习

用 [export.py](export.py) 生成四个模型。几何、材质和灯光都由代码创建，提灯的通风环也会一并生成。无需下载素材。

在脚本所在目录打开 PowerShell，运行下面的命令。需要带 glTF 2.0 导出器和 Cycles 的 Blender 4.5。若终端找不到 `blender`，将第一行引号内的内容换成 `blender.exe` 的完整路径。

```powershell
$blender = 'blender'
& $blender --background --factory-startup --offline-mode --disable-autoexec --python-exit-code 1 --python ".\export.py" -- tea --output-dir ".\我的 模型"
```

打开 `我的 模型\03-青釉茶席.blend`，在 Blender 文本编辑器中选择“读我 · 如何练习.txt”。同名的 `.glb` 只包含模型和材质，可导入其他三维软件。

把命令中 `--` 后的 `tea` 换成表内其他选项即可切换模型。

| 选项 | 文件名（不含扩展名） | 可以试着调整 |
| --- | --- | --- |
| `tea` | 03-青釉茶席 | 杯口轮廓、托盘竹片间距 |
| `radio` | 02-海湾收音机 | 机身倒角、调频刻度阵列 |
| `lamp` | 01-暮港提灯 | 提梁弧线、灯筒竖纹数量 |
| `vent` | 04-灯罩通风环 | 24 个通风孔的环形阵列 |

- 必须指定 `--output-dir`。目录缺失时自动创建，已有同名文件时停止，换个目录即可重试。
- 默认同时生成 BLEND 和 GLB。只需一种格式时，在命令末尾加 `--format blend` 或 `--format glb`。
- 默认不渲染。加 `--preview-width 320` 可用 CPU 另存一张 PNG，宽度范围为 64 到 1920 像素。
- 脚本仅在独立后台进程的出厂场景中运行，会移出默认立方体、灯和相机。请保留启动参数，不要附带已有工程。

这些模型用于外观练习。茶壶的壶嘴与内腔没有打通。源码尺寸用米，工程显示毫米。
