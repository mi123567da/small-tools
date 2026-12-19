using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Automation;

// 唯一接触 Windows 的部分。测试构建会用内存替身替换本文件。
internal sealed class WindowsPanel : IDisposable
{
    private const string Title = "机械革命控制中心";
    private const string ProcessName = "CCUWinUI";
    private readonly Section section;
    private readonly Stopwatch clock = Stopwatch.StartNew();
    private readonly Mutex gate;
    private readonly Condition filter;

    internal WindowsPanel(Section section, string[] options)
    {
        this.section = section;
        if (section == Section.Mode)
        {
            var names = new List<Condition>();
            foreach (string name in options)
                names.Add(new PropertyCondition(AutomationElement.NameProperty, name));
            names.Add(ById("SlientRadio"));
            names.Add(ById("OverClockRadio"));
            filter = new AndCondition(ByType(ControlType.RadioButton), new OrCondition(names.ToArray()));
        }
        else filter = ById("FanSwitch");

        bool created;
        gate = new Mutex(false, @"Local\ModeSwitch.ControlCenter", out created);
        if (!created)
        {
            gate.Dispose();
            throw new Unavailable("另一个工具正在读取或操作控制中心。");
        }
    }

    public void Dispose() { gate.Dispose(); }
    internal long Milliseconds { get { return clock.ElapsedMilliseconds; } }
    internal void Wait(int milliseconds) { Thread.Sleep(milliseconds); }

    private static Condition ByType(ControlType type)
    {
        return new PropertyCondition(AutomationElement.ControlTypeProperty, type);
    }

    private static Condition ById(string id)
    {
        return new PropertyCondition(AutomationElement.AutomationIdProperty, id);
    }

    private delegate bool WindowVisitor(IntPtr hwnd, IntPtr data);
    [DllImport("user32.dll")] private static extern bool EnumWindows(WindowVisitor visit, IntPtr data);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out int pid);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hwnd, StringBuilder text, int size);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool IsIconic(IntPtr hwnd);

    private static AutomationElement FindWindow(out string key)
    {
        int session;
        using (Process self = Process.GetCurrentProcess()) session = self.SessionId;
        var processes = new Dictionary<int, long>();
        foreach (Process app in Process.GetProcessesByName(ProcessName))
        {
            using (app)
            {
                if (app.SessionId == session && app.ProcessName == ProcessName)
                    processes.Add(app.Id, app.StartTime.ToFileTimeUtc());
            }
        }

        var matches = new List<IntPtr>();
        bool complete = EnumWindows(delegate(IntPtr handle, IntPtr data)
        {
            int pid;
            GetWindowThreadProcessId(handle, out pid);
            if (!processes.ContainsKey(pid) || !IsWindowVisible(handle)) return true;
            var text = new StringBuilder(Title.Length + 2);
            GetWindowText(handle, text, text.Capacity);
            if (text.ToString() == Title) matches.Add(handle);
            return true;
        }, IntPtr.Zero);
        SwitchTool.Require(complete && matches.Count == 1, "找不到唯一可见的控制中心窗口。");
        IntPtr hwnd = matches[0];
        int owner;
        GetWindowThreadProcessId(hwnd, out owner);
        var window = AutomationElement.FromHandle(hwnd);
        var root = window.Current;
        SwitchTool.Require(processes.ContainsKey(owner) && root.ProcessId == owner &&
                           root.NativeWindowHandle == hwnd.ToInt32() && root.Name == Title &&
                           root.IsEnabled && !root.IsOffscreen && !IsIconic(hwnd), "窗口不可用。");
        key = owner + "/" + processes[owner] + "/" + hwnd;
        return window;
    }

    private static string Identity(AutomationElement element)
    {
        int[] id = element.GetRuntimeId();
        SwitchTool.Require(id != null && id.Length > 0, "无法识别控件。");
        return String.Join(".", id);
    }

    private static bool Visible(AutomationElement.AutomationElementInformation info)
    {
        var bounds = info.BoundingRectangle;
        return !info.IsOffscreen && !bounds.IsEmpty && bounds.Width > 0 && bounds.Height > 0;
    }

    private Item Capture(AutomationElement element, int owner, string windowKey)
    {
        var info = element.Current;
        SwitchTool.Require(info.ProcessId == owner, "控件不属于目标进程。");
        var item = new Item {
            Key = Identity(element), Name = info.Name, AutomationId = info.AutomationId,
            Visible = Visible(info), Enabled = info.IsEnabled
        };
        ControlType type = info.ControlType;
        object pattern;
        Action perform;
        if (section == Section.Mode)
        {
            SwitchTool.Require(type == ControlType.RadioButton, "模式控件类型不匹配。");
            if (!element.TryGetCurrentPattern(SelectionItemPattern.Pattern, out pattern))
                throw new Unavailable("模式控件不支持选择。");
            var radio = (SelectionItemPattern)pattern;
            item.Active = radio.Current.IsSelected;
            perform = delegate
            {
                SwitchTool.Require(!radio.Current.IsSelected, "目标模式已变化。");
                radio.Select();
            };
        }
        else
        {
            SwitchTool.Require(type == ControlType.Button || type == ControlType.CheckBox,
                               "风扇开关控件类型不匹配。");
            if (!element.TryGetCurrentPattern(TogglePattern.Pattern, out pattern))
                throw new Unavailable("风扇开关不支持切换。");
            var toggle = (TogglePattern)pattern;
            ToggleState prior = toggle.Current.ToggleState;
            SwitchTool.Require(prior == ToggleState.On || prior == ToggleState.Off,
                               "无法判断风扇增强状态。");
            item.Active = prior == ToggleState.On;
            perform = delegate
            {
                SwitchTool.Require(toggle.Current.ToggleState == prior, "风扇增强状态已变化。");
                toggle.Toggle();
            };
        }

        item.Apply = delegate
        {
            string key;
            FindWindow(out key);
            var current = element.Current;
            SwitchTool.Require(key == windowKey && Identity(element) == item.Key &&
                               current.ProcessId == owner && current.ControlType == type &&
                               current.Name == item.Name && current.AutomationId == item.AutomationId &&
                               current.IsEnabled && Visible(current), "目标控件已变化。");
            perform();
        };
        return item;
    }

    internal Snapshot Read()
    {
        var view = new Snapshot();
        var window = FindWindow(out view.Window);
        int owner = window.Current.ProcessId;
        if (section == Section.Mode)
        {
            var labels = new HashSet<string>();
            foreach (AutomationElement label in window.FindAll(TreeScope.Descendants, ByType(ControlType.Text)))
            {
                var info = label.Current;
                if (info.ProcessId == owner && Visible(info) &&
                    Regex.IsMatch(info.Name ?? "", @"^[0-9]+\s+RPM$"))
                    labels.Add(Identity(label));
            }
            view.RpmLabels = labels.Count;
        }
        foreach (AutomationElement element in window.FindAll(TreeScope.Descendants, filter))
            view.Items.Add(Capture(element, owner, view.Window));
        return view;
    }
}
