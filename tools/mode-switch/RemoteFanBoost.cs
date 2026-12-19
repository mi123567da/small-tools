using System;

// 风扇增强只有明确的开、关两个目标，不按程序文件名决定行为。
internal sealed class RemoteFanBoost : SwitchTool
{
    internal RemoteFanBoost() : base(Section.Fan, "RemoteFanBoost", "off", "on") { }

    [MTAThread]
    internal static int Main(string[] args)
    {
        return new RemoteFanBoost().Run(args);
    }

    internal override Selection Inspect(Snapshot view)
    {
        Require(view.Items.Count == 1 && view.Items[0].AutomationId == "FanSwitch",
                "找不到唯一的风扇增强开关。");
        Item toggle = view.Items[0];
        return new Selection(toggle.Active.Value ? 1 : 0, new[] { toggle, toggle });
    }
}
