using System;

// 只通过控制中心公开的单选项选择模式。
internal sealed class RemoteModeCycle : SwitchTool
{
    internal RemoteModeCycle() : base(Section.Mode, "RemoteModeCycle",
        "办公", "均衡", "狂暴", "自定义") { }

    [MTAThread]
    internal static int Main(string[] args)
    {
        return new RemoteModeCycle().Run(args);
    }

    internal override Selection Inspect(Snapshot view)
    {
        var modes = new Item[Options.Length];
        var submodes = new Item[2];
        foreach (Item item in view.Items)
        {
            // 狂暴模式生效时，部分版本会把主单选项替换为两个无标题子项。
            // 这里的 SlientRadio 是界面原有的标识，只识别，绝不点击子项。
            int sub = item.AutomationId == "SlientRadio" ? 0 :
                      item.AutomationId == "OverClockRadio" ? 1 : -1;
            if (sub >= 0)
            {
                Require(String.IsNullOrEmpty(item.Name) && submodes[sub] == null,
                        "狂暴子项重复或名称不符。");
                submodes[sub] = item;
                continue;
            }
            int index = Array.IndexOf(Options, item.Name);
            Require(index >= 0 && modes[index] == null, "模式名称未知或重复。");
            modes[index] = item;
        }

        int selected = -1;
        if (modes[2] == null)
        {
            Require(submodes[0] != null && submodes[1] != null &&
                    submodes[0].Active != submodes[1].Active, "无法识别狂暴子项。");
            selected = 2;
        }
        else
        {
            Require(submodes[0] == null && submodes[1] == null, "狂暴主项与子项同时存在。");
        }
        for (int i = 0; i < modes.Length; i++)
        {
            if (i == 2 && modes[i] == null) continue;
            Require(modes[i] != null, "缺少模式单选项。");
            if (!modes[i].Active.Value) continue;
            Require(selected < 0, "多个模式同时选中。");
            selected = i;
        }
        Require(selected >= 0, "没有选中的模式。");
        Require(view.RpmLabels >= 2, "请等待主页显示两处风扇转速。");
        return new Selection(selected, modes);
    }
}
