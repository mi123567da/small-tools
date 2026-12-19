using System;
using System.Collections.Generic;

internal enum Section { Mode, Fan }

internal sealed class Item
{
    internal string Key, Name, AutomationId;
    internal bool Visible, Enabled;
    internal bool? Active;
    internal Action Apply;
}

internal sealed class Snapshot
{
    internal string Window;
    internal int RpmLabels;
    internal readonly List<Item> Items = new List<Item>();
}

internal sealed class Selection
{
    internal readonly int Current;
    internal readonly Item[] Targets;

    internal Selection(int current, Item[] targets)
    {
        Current = current;
        Targets = targets;
    }
}

// 只将程序自身的诊断信息输出给调用方，不打印底层异常里的路径或窗口内容。
internal sealed class Unavailable : Exception
{
    internal Unavailable(string message) : base(message) { }
}

internal abstract class SwitchTool
{
    private readonly Section section;
    private readonly string name;
    protected readonly string[] Options;

    protected SwitchTool(Section section, string name, params string[] options)
    {
        this.section = section;
        this.name = name;
        Options = options;
    }

    internal abstract Selection Inspect(Snapshot view);

    internal static void Require(bool condition, string message)
    {
        if (!condition) throw new Unavailable(message);
    }

    private void Usage()
    {
        Console.WriteLine("{0}  可选目标  {1}", name, String.Join(" / ", Options));
        Console.WriteLine("  --status              只读控制中心当前状态");
        if (section == Section.Mode)
            Console.WriteLine("  --next                只读预览下一个模式");
        Console.WriteLine("  --set 目标            离线预览，不访问窗口");
        Console.WriteLine("  --set 目标 --apply    确认目标后执行一次");
    }

    private Selection Read(WindowsPanel panel, ref Snapshot baseline, bool beforeAction = false)
    {
        Snapshot view = panel.Read();
        Require(!String.IsNullOrEmpty(view.Window) && (baseline == null || baseline.Window == view.Window),
                "控制中心窗口已变化。");
        if (baseline == null) baseline = view;
        if (beforeAction)
            Require(baseline.Items.Count == view.Items.Count, "控件数量已变化。");
        var keys = new HashSet<string>();
        foreach (Item item in view.Items)
        {
            Require(!String.IsNullOrEmpty(item.Key) && keys.Add(item.Key), "控件标识缺失或重复。");
            Require(item.Visible && item.Active.HasValue, "控件被隐藏或状态不明。");
            if (beforeAction)
            {
                Item old = baseline.Items.Find(i => i.Key == item.Key);
                Require(old != null && old.AutomationId == item.AutomationId && old.Name == item.Name &&
                        old.Active == item.Active && old.Enabled == item.Enabled, "控件或状态已变化。");
            }
        }
        return Inspect(view);
    }

    private static Item Writable(Selection state, int target)
    {
        Item item = state.Targets[target];
        Require(item != null && item.Enabled && item.Apply != null, "目标不可操作。");
        return item;
    }

    // 同一窗口连续 3 秒显示目标才确认，等待期间只读，不再次发送动作。
    private void Confirm(WindowsPanel panel, Snapshot baseline, int target)
    {
        long start = panel.Milliseconds;
        long last = start;
        long since = -1;
        while (panel.Milliseconds - start < 10000)
        {
            panel.Wait(200);
            Selection state = Read(panel, ref baseline);
            long now = panel.Milliseconds;
            if (now - start > 10000) break;
            // 界面卡住时，不能把没有采样的时间算成连续确认。
            if (now - last > 1000) since = -1;
            last = now;
            if (state.Current != target) since = -1;
            else if (since < 0) since = now;
            else if (now - since >= 3000) return;
        }
        throw new Unavailable("未观察到稳定的目标状态。");
    }

    internal int Run(string[] args)
    {
        if (args.Length == 0 || (args.Length == 1 && args[0] == "--help"))
        {
            Console.WriteLine("仅预览。未访问控制中心。");
            Usage();
            return 0;
        }
        bool status = args.Length == 1 && args[0] == "--status";
        bool next = section == Section.Mode && args.Length == 1 && args[0] == "--next";
        bool apply = args.Length == 3 && args[2] == "--apply";
        int target = (args.Length == 2 || apply) && args[0] == "--set" ?
                     Array.IndexOf(Options, args[1]) : -1;
        if (!status && !next && target < 0)
        {
            Console.Error.WriteLine("参数无效，未执行。");
            Usage();
            return 2;
        }
        if (target >= 0 && !apply)
        {
            Console.WriteLine("离线预览。目标为 {0}，未访问控制中心。", Options[target]);
            return 0;
        }

        bool attempted = false;
        try
        {
            using (var panel = new WindowsPanel(section, Options))
            {
                Snapshot baseline = null;
                Selection first = Read(panel, ref baseline);
                Console.WriteLine("当前为 {0}", Options[first.Current]);
                if (next)
                {
                    string value = Options[(first.Current + 1) % Options.Length];
                    Console.WriteLine("下一项为 {0}。如需切换，请使用 --set {0} --apply", value);
                    return 0;
                }
                if (status) return 0;
                if (first.Current == target)
                {
                    Console.WriteLine("已是目标状态，未发送动作。");
                    return 0;
                }

                Item before = Writable(first, target);
                panel.Wait(200);
                Selection second = Read(panel, ref baseline, true);
                Require(second.Current == first.Current, "当前状态已变化。");
                Item item = Writable(second, target);
                Require(item.Key == before.Key, "目标控件已变化。");

                attempted = true;
                item.Apply();
                Confirm(panel, baseline, target);
                Console.WriteLine("界面已连续 3 秒显示 {0}", Options[target]);
                return 0;
            }
        }
        catch (Exception error)
        {
            var reason = error as Unavailable;
            Console.Error.WriteLine(reason == null ? "无法读取或操作控制中心。" : reason.Message);
            Console.Error.WriteLine(attempted ? "动作未确认，请在控制中心核对。未重试。" :
                                               "未发送动作。请确认控制中心主页已打开且可见。");
            return attempted ? 4 : 3;
        }
    }
}
