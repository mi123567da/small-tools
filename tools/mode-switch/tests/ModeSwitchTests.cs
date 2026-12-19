using System;
using System.IO;

// 测试构建只链接此替身。所有窗口、控件、动作和时间都来自内存。
internal sealed class WindowsPanel : IDisposable
{
    internal static int Opened, Closed, Reads, Actions;
    internal static string Last;
    internal static int Current;
    internal static long Time;
    internal static Action<Snapshot, int> Adjust;
    internal static bool IgnoreAction, FailAction;
    internal static Section Requested;
    private readonly Section section;
    private readonly string[] options;

    internal static void Reset()
    {
        Opened = Closed = Reads = Actions = Current = 0;
        Last = null;
        Time = 0;
        Adjust = null;
        IgnoreAction = FailAction = false;
    }

    internal WindowsPanel(Section section, string[] options)
    {
        this.section = Requested = section;
        this.options = options;
        Opened++;
    }

    public void Dispose() { Closed++; }
    internal long Milliseconds { get { return Time; } }
    internal void Wait(int milliseconds) { Time += milliseconds; }

    private void Send(int value)
    {
        Actions++;
        Last = options[value];
        if (FailAction) throw new Exception("private-provider-detail");
        if (!IgnoreAction) Current = value;
    }

    internal Snapshot Read()
    {
        var view = new Snapshot { Window = "window-a", RpmLabels = 2 };
        if (section == Section.Mode)
        {
            for (int i = 0; i < options.Length; i++)
            {
                int target = i;
                view.Items.Add(new Item {
                    Key = "radio-" + i, Name = options[i], Active = i == Current,
                    Enabled = true, Visible = true, Apply = delegate { Send(target); }
                });
            }
        }
        else
        {
            view.Items.Add(new Item {
                Key = "toggle", AutomationId = "FanSwitch", Active = Current == 1,
                Enabled = true, Visible = true, Apply = delegate { Send(1 - Current); }
            });
        }
        Reads++;
        if (Adjust != null) Adjust(view, Reads);
        return view;
    }
}

internal static class ModeSwitchTests
{
    private static int count;
    private const string SetMode = "--set 均衡 --apply";
    private const string SetFan = "--set on --apply";

    private static void Check(bool pass, string detail)
    {
        if (!pass) throw new Exception("Case " + count + " failed: " + detail);
    }

    private static void Run(Section section, string input, int code, string action = null,
                            string contains = null, bool offline = false, long minTime = 0)
    {
        count++;
        string[] args = input.Split(new[] { ' ' }, StringSplitOptions.RemoveEmptyEntries);
        var output = new StringWriter();
        var stdout = Console.Out;
        var stderr = Console.Error;
        int result;
        try
        {
            Console.SetOut(output);
            Console.SetError(output);
            result = section == Section.Mode ? RemoteModeCycle.Main(args) : RemoteFanBoost.Main(args);
        }
        finally
        {
            Console.SetOut(stdout);
            Console.SetError(stderr);
        }
        string text = output.ToString();
        string label = section + " " + input;
        Check(code == result, label + " exit " + result + " " + text);
        Check(WindowsPanel.Actions == (action == null ? 0 : 1) && WindowsPanel.Last == action,
              label + " unexpected action or retry");
        Check(WindowsPanel.Opened == (offline ? 0 : 1) && WindowsPanel.Opened == WindowsPanel.Closed,
              label + " unexpected panel lifetime");
        Check(offline || WindowsPanel.Requested == section, label + " wrong tool");
        Check(contains == null || text.Contains(contains), label + " missing output " + contains);
        Check(!text.Contains("private-provider-detail"), label + " leaked provider error");
        Check(WindowsPanel.Time >= minTime, label + " confirmed too soon");
        WindowsPanel.Reset();
    }

    private static void Reject(Section section, Action<Snapshot> change)
    {
        WindowsPanel.Adjust = (view, n) => change(view);
        Run(section, section == Section.Mode ? SetMode : SetFan, 3);
    }

    private static void Turbo(Snapshot view, int n)
    {
        view.Items[0].Active = false;
        view.Items.RemoveAt(2);
        view.Items.Add(new Item {
            Key = "a", AutomationId = "SlientRadio", Visible = true, Enabled = true, Active = true
        });
        view.Items.Add(new Item {
            Key = "b", AutomationId = "OverClockRadio", Visible = true, Enabled = true, Active = false
        });
    }

    private static int Main()
    {
        try { return CheckAll(); }
        catch (Exception error)
        {
            Console.Error.WriteLine(error.Message);
            return 1;
        }
    }

    private static int CheckAll()
    {
        WindowsPanel.Reset();
        const Section mode = Section.Mode;
        const Section fan = Section.Fan;
        foreach (Section section in new[] { mode, fan })
        {
            Run(section, "", 0, contains: "仅预览", offline: true);
            Run(section, "--help", 0, offline: true);
            foreach (string invalid in new[] {
                "--apply", "--set", "--set unknown --apply", "--status --apply",
                "--next --apply", "--quiet-office", "--toggle", "--set --apply"
            }) Run(section, invalid, 2, offline: true);
            string command = section == mode ? SetMode : SetFan;
            Run(section, command + " --apply", 2, offline: true);
            Run(section, command.Replace("--apply", "--force"), 2, offline: true);
            Run(section, command.Replace(" --apply", ""), 0, contains: "离线预览", offline: true);

            Reject(section, v => v.Window = null);
            Reject(section, v => v.Items.Clear());
            Reject(section, v => v.Items[0].Active = null);
            Reject(section, v => v.Items[0].Key = "");
            Reject(section, v => v.Items[0].Visible = false);
            Reject(section, v => v.Items[section == mode ? 1 : 0].Enabled = false);
            Reject(section, v => v.Items[section == mode ? 1 : 0].Apply = null);
            WindowsPanel.Adjust = (v, n) => { if (n == 2) v.Window = "window-b"; };
            Run(section, command, 3);
            WindowsPanel.Adjust = (v, n) => { if (n == 2) v.Items[section == mode ? 1 : 0].Key = "other"; };
            Run(section, command, 3);
            WindowsPanel.Adjust = (v, n) => { throw new Exception("private-provider-detail"); };
            Run(section, command, 3);
        }

        Run(mode, "--status", 0, contains: "办公");
        Run(mode, "--next", 0, contains: "下一项为 均衡");
        WindowsPanel.Current = 3;
        Run(mode, "--next", 0, contains: "下一项为 办公");
        Run(mode, "--set 办公 --apply", 0, contains: "未发送动作");
        Run(mode, "--set on --apply", 2, offline: true);
        Run(mode, SetMode, 0, "均衡", minTime: 3200);
        Run(mode, "--set 狂暴 --apply", 0, "狂暴");
        Run(mode, "--set 自定义 --apply", 0, "自定义");
        WindowsPanel.Current = 1;
        Run(mode, "--set 办公 --apply", 0, "办公");
        Reject(mode, v => v.Items[0].Active = false);
        Reject(mode, v => v.Items[3].Active = true);
        Reject(mode, v => v.Items[3].Key = v.Items[1].Key);
        Reject(mode, v => v.Items[3].Name = "均衡");
        Reject(mode, v => v.Items.RemoveAt(1));
        Reject(mode, v => v.Items.RemoveAt(2));
        Reject(mode, v => v.RpmLabels = 1);
        WindowsPanel.Adjust = (v, n) => { if (n == 2) v.Items[0].Key = "new-radio"; };
        Run(mode, SetMode, 3);
        WindowsPanel.Adjust = (v, n) => { if (n == 2) v.Items[3].AutomationId = "other"; };
        Run(mode, SetMode, 3);
        WindowsPanel.Adjust = Turbo;
        Run(mode, "--set 狂暴 --apply", 0, contains: "未发送动作");
        WindowsPanel.Adjust = (v, n) => { if (n <= 2) Turbo(v, n); };
        Run(mode, SetMode, 0, "均衡");
        Reject(mode, v => { Turbo(v, 1); v.Items[4].Active = true; });
        Reject(mode, v => { Turbo(v, 1); v.Items.RemoveAt(4); });
        Reject(mode, v => { Turbo(v, 1); v.Items[3].Active = false; });
        Reject(mode, v => { Turbo(v, 1); v.Items[4].AutomationId = "SlientRadio"; });

        Run(fan, "--status", 0, contains: "off");
        Run(fan, "--next", 2, offline: true);
        Run(fan, "--set 均衡 --apply", 2, offline: true);
        Run(fan, SetFan, 0, "on", minTime: 3200);
        WindowsPanel.Current = 1;
        Run(fan, SetFan, 0, contains: "未发送动作");
        WindowsPanel.Current = 1;
        Run(fan, "--set off --apply", 0, "off");
        Reject(fan, v => v.Items[0].AutomationId = "other");
        Reject(fan, v => v.Items.Add(new Item {
            Key = "copy", AutomationId = "FanSwitch", Active = false, Visible = true, Enabled = true
        }));
        WindowsPanel.Adjust = (v, n) => { if (n == 2) v.Items[0].Active = true; };
        Run(fan, SetFan, 3);
        WindowsPanel.Adjust = (v, n) => { if (n == 2) v.Items[0].Name = "different"; };
        Run(fan, SetFan, 3);

        WindowsPanel.IgnoreAction = true;
        Run(mode, SetMode, 4, "均衡", minTime: 10000);
        WindowsPanel.FailAction = true;
        Run(fan, SetFan, 4, "on");
        WindowsPanel.Adjust = (v, n) => { if (n == 5) v.Window = "window-b"; };
        Run(mode, SetMode, 4, "均衡");
        WindowsPanel.Adjust = (v, n) => { if (n == 5) v.Items[0].Active = null; };
        Run(fan, SetFan, 4, "on");
        WindowsPanel.Adjust = (v, n) => { if (n == 12) v.Items[0].Active = false; };
        Run(fan, SetFan, 0, "on", minTime: 5400);
        WindowsPanel.Adjust = (v, n) => { if (n == 4) WindowsPanel.Time += 3000; };
        Run(fan, SetFan, 0, "on", minTime: 6600);

        Console.WriteLine("PASS {0} cases (in-memory panel and clock)", count);
        return 0;
    }
}
