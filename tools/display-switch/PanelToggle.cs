using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;

static class PanelToggle {
    const int Active = 1;
    const int CurrentSettings = -1;
    const int TestOnly = 2; // CDS_TEST

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct Device {
        public int cb;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 32)] public string name;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string label;
        public int flags;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string id;
        [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 128)] public string key;
    }

    // DEVMODEW, without driver-specific bytes.
    [StructLayout(LayoutKind.Explicit, Size = 220)]
    struct Mode {
        [FieldOffset(68)] public short size;
        [FieldOffset(70)] public short extra;
        [FieldOffset(72)] public int fields;
        [FieldOffset(76)] public int x;
        [FieldOffset(80)] public int y;
        [FieldOffset(84)] public int angle;
        [FieldOffset(172)] public int w;
        [FieldOffset(176)] public int h;
        [FieldOffset(184)] public int hz;

        public bool SameLayout(Mode other) {
            return angle == other.angle && w == other.w && h == other.h &&
                   x == other.x && y == other.y;
        }

        public override string ToString() {
            return String.Format("{0}x{1} @{2}Hz rotation={3} x={4} y={5}",
                                 w, h, hz, angle * 90, x, y);
        }
    }

    [DllImport("user32", CharSet = CharSet.Unicode)]
    static extern bool EnumDisplayDevices(string name, int index, ref Device d, int flags);
    [DllImport("user32", CharSet = CharSet.Unicode)]
    static extern bool EnumDisplaySettings(string name, int index, ref Mode m);
    [DllImport("user32", CharSet = CharSet.Unicode)]
    static extern int ChangeDisplaySettingsEx(string name, ref Mode m, IntPtr owner, int flags, IntPtr data);
    [DllImport("user32")]
    static extern bool SetProcessDPIAware();

    static Device Blank() {
        return new Device { cb = Marshal.SizeOf(typeof(Device)) };
    }

    static Mode Read(string name) {
        Mode m = new Mode { size = 220 };
        if (!EnumDisplaySettings(name, CurrentSettings, ref m) ||
            m.w <= 0 || m.h <= 0 || m.angle < 0 || m.angle > 3)
            throw new Exception("无法读取当前显示模式。");
        return m;
    }

    sealed class Display {
        public string name, id;
        public string Alias { get { return name.Substring(name.LastIndexOf('\\') + 1); } }
        public bool Usable { get { return !String.IsNullOrEmpty(id); } }
    }

    static IEnumerable<Display> Displays() {
        for (int i = 0; ; i++) {
            Device adapter = Blank();
            if (!EnumDisplayDevices(null, i, ref adapter, 0)) yield break;
            if ((adapter.flags & Active) == 0) continue;
            int count = 0;
            string id = null;
            for (int j = 0; ; j++) {
                Device child = Blank();
                if (!EnumDisplayDevices(adapter.name, j, ref child, 0)) break;
                if ((child.flags & Active) == 0) continue;
                count++;
                id = child.id;
            }
            // Keep the monitor ID in memory only, for the check before applying.
            yield return new Display { name = adapter.name, id = count == 1 ? id : null };
        }
    }

    static void State() {
        bool found = false, readable = false;
        foreach (Display display in Displays()) {
            found = true;
            string mode;
            try {
                mode = Read(display.name).ToString();
                readable = true;
            } catch (Exception e) {
                mode = e.Message;
            }
            Console.WriteLine("{0}  {1}{2}", display.Alias, mode,
                              display.Usable ? "" : "  [无法唯一确定屏幕，仅供查看]");
        }
        if (!found) throw new Exception("未检测到活动屏幕。");
        if (!readable) throw new Exception("所有屏幕的显示模式均无法读取。");
    }

    static Display Find(string alias) {
        Display target = null;
        foreach (Display display in Displays()) {
            if (!String.Equals(display.Alias, alias, StringComparison.OrdinalIgnoreCase)) continue;
            if (!display.Usable || target != null)
                throw new Exception("无法唯一确定屏幕。请在 Windows 显示设置中检查是否启用了复制模式。");
            target = display;
        }
        if (target == null) throw new Exception("找不到目标屏幕。请运行 state 核对屏幕名称。");
        return target;
    }

    static void CheckTarget(Display target) {
        Display current = Find(target.Alias);
        if (current.name != target.name || current.id != target.id)
            throw new Exception("目标屏幕已变更。请重新运行 state。");
    }

    static int Angle(Mode m, string action) {
        // 横竖方向由实际宽高决定。同方向的两个角度相差 180 度，保留用户当前的选择。
        int switched = (m.angle & 1) == 0 ? 3 : 0;
        switch (action) {
            case "toggle": return switched;
            case "landscape": return m.w >= m.h ? m.angle : switched;
            case "portrait": return m.h >= m.w ? m.angle : switched;
            case "0": return 0;
            case "90": return 1;
            case "180": return 2;
            case "270": return 3;
            default: throw new ArgumentException("无法识别操作或角度。");
        }
    }

    static Mode Plan(Mode m, int angle) {
        if ((m.angle & 1) != (angle & 1)) {
            // Keep the edge touching the desktop origin fixed on the left or above.
            if (m.x + m.w == 0) m.x = -m.h;
            if (m.y + m.h == 0) m.y = -m.w;
            int tmp = m.w; m.w = m.h; m.h = tmp;
        }
        m.angle = angle;
        m.extra = 0;
        m.fields = 0x1800A0; // width, height, orientation, position
        return m;
    }

    static void Change(Display target, Mode mode, int flags) {
        int status = ChangeDisplaySettingsEx(target.name, ref mode, IntPtr.Zero, flags, IntPtr.Zero);
        if (status != 0) {
            string message = flags == TestOnly ? "驱动预检失败（CDS_TEST=" : "应用显示设置失败（返回码 ";
            throw new Exception(message + status + "）。");
        }
    }

    static void Apply(Display target, Mode mode, Mode? previous) {
        CheckTarget(target);
        if (previous.HasValue && !Read(target.name).SameLayout(previous.Value))
            throw new Exception("屏幕布局已变更。请重新运行 state。");
        Change(target, mode, 0);
    }

    static Mode Verify(Display target, Mode expected) {
        CheckTarget(target);
        Mode actual = Read(target.name);
        if (!actual.SameLayout(expected)) throw new Exception("实际显示模式与预期不符。");
        return actual;
    }

    static void Rotate(string alias, string action, bool dry) {
        Display target = Find(alias);
        Mode old = Read(target.name);
        Mode next = Plan(old, Angle(old, action));
        Console.WriteLine("{0}  {1}", target.Alias, old);
        if (old.angle == next.angle) {
            Console.WriteLine("当前方向已符合要求，未更改显示设置。");
            return;
        }
        Console.WriteLine("目标  {0}", next);
        Change(target, next, TestOnly);
        if (dry) {
            Console.WriteLine("驱动预检通过，未更改显示设置。");
            return;
        }
        Apply(target, next, old);
        Mode now;
        try {
            now = Verify(target, next);
        } catch (Exception failure) {
            try {
                Mode restore = Plan(old, old.angle);
                CheckTarget(target);
                Change(target, restore, TestOnly);
                Apply(target, restore, null);
                Verify(target, restore);
            } catch (Exception recovery) {
                throw new Exception(failure.Message + "无法确认是否已恢复。" +
                                    recovery.Message + "请在 Windows 显示设置中检查屏幕方向和排列。");
            }
            throw new Exception(failure.Message + "已恢复原显示模式。");
        }
        Console.WriteLine("当前  {0}", now);
    }

    static void Usage() {
        Console.WriteLine("屏幕旋转用法（屏幕名取自 state 输出的第一列）");
        Console.WriteLine("只读命令");
        Console.WriteLine("  PanelToggle state        查看活动屏幕和当前角度");
        Console.WriteLine("  PanelToggle test 屏幕名 [toggle|portrait|landscape|0|90|180|270]");
        Console.WriteLine("                           预检指定操作，省略时预检横竖切换");
        Console.WriteLine("以下命令会实际更改显示设置");
        Console.WriteLine("  PanelToggle toggle 屏幕名      切换横竖方向");
        Console.WriteLine("  PanelToggle portrait 屏幕名    设为竖屏");
        Console.WriteLine("  PanelToggle landscape 屏幕名   设为横屏");
        Console.WriteLine("  PanelToggle rotate 屏幕名 角度  指定角度（0、90、180 或 270）");
    }

    static string ParseAction(string command, string[] args) {
        if (args.Length == 2 && command == "test") return "toggle";
        if (args.Length == 3 && (command == "rotate" || command == "test")) {
            string angle = args[2];
            if (angle == "0" || angle == "90" || angle == "180" || angle == "270") return angle;
        }
        string action;
        if (args.Length == 2) action = command;
        else if (args.Length == 3 && command == "test") action = args[2].ToLowerInvariant();
        else return null;
        return action == "toggle" || action == "portrait" || action == "landscape" ? action : null;
    }

    static int Main(string[] args) {
        if (args.Length == 0 || (args.Length == 1 && (args[0] == "--help" || args[0] == "/?"))) {
            Usage();
            return 0;
        }
        try {
            string command = args[0].ToLowerInvariant();
            bool state = command == "state" && args.Length == 1;
            string action = ParseAction(command, args);
            if (!state && action == null) {
                Usage();
                return 2;
            }
            SetProcessDPIAware();
            if (state) State();
            else Rotate(args[1], action, command == "test");
            return 0;
        } catch (Exception e) {
            Console.Error.WriteLine(e.Message);
            return 1;
        }
    }
}
