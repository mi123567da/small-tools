# 桌面整理 · Start11 固定项预览

用一组固定项预演目录换位置后的开始菜单布局。工具只处理文本，不扫描桌面、不读写注册表，也不会移动文件。无需安装 Start11。

## 先看示例

在本目录打开 Windows PowerShell 5.1 或 PowerShell 7，运行下面一行。

```powershell
.\Preview.ps1
```

内置示例会显示三条结果。草图的路径改到“归档 区”，名称相近的“设计 工程 备份”保持原样。目标目录还没固定，所以预览会把它放在第 0 行、第 1 列，序号为 8。行列都从 0 开始。

## 预览自己的布局

把同一分组的固定项字符串放进数组，同时传入原目录和目标目录。

```powershell
$items = @(
    '收集 箱\插画/线稿 甲.lnk|-1|0|0|0|-1||3|0|0|-1',
    '收集 箱\插画|-1|0|2|0|-1||7|0|0|-1'
)
$result = .\Preview.ps1 -Values $items -OldRoot '收集 箱\插画' -NewRoot '作品 集\插画'
$result | Format-Table 操作, 原路径, 预览路径, 列, 行, 序号 -Wrap
```

这次目录本身已经固定，结果只有两条。用 `$result.固定项` 查看完整字符串，路径后面的字段和空位会原样保留。

- 路径匹配忽略大小写，兼容 `/` 和 `\` 混用，只替换目录本身及其子路径。环境变量按字面比较，不接受 `..` 目录段。
- 每条记录至少有 8 个以 `|` 分隔的字段。第 1、4、5、8 个字段依次是路径、列、行、序号。新增时按行找第一个空位，序号取原最大值加一。默认每行 6 列，可用 `-ColumnCount` 调整为 1 到 100 列。

## 单独查分组和重名

```powershell
Import-Module .\DesktopToStart11.psm1
Find-Start11GroupId -GroupValues @('G1| 草稿 箱 |0||', 'G2|收藏|0||') -GroupName '草稿 箱'
Get-AvailableDestinationPath -DestinationDirectory '作品 集' -Name '封面 图.png' -ExistingNames @('封面 图.png')
```

依次得到 `G1` 和 `作品 集\封面 图 (2).png`。重名检查只用 `-ExistingNames` 里的名称，文件夹可加 `-Directory`。
