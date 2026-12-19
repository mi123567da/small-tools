using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.IO.Pipes;
using System.Management;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using Map = System.Collections.Generic.Dictionary<string, object>;

internal static class WindowsBrightnessBridge
{
    static readonly JavaScriptSerializer Json = new JavaScriptSerializer();

    // Only these messages are safe to display. Native errors may contain device IDs.
    sealed class BridgeError : Exception
    {
        public BridgeError(string message) : base(message) { }
    }

    sealed class Reading
    {
        public string Instance;
        public int Raw;
    }

    sealed class Plan
    {
        public int Logical;
        public readonly List<string> Targets = new List<string>();
    }

    static object Pipe(object command)
    {
        try
        {
            using (var pipe = new NamedPipeClientStream(".", "twinkle-tray\\cmds",
                PipeDirection.InOut, PipeOptions.Asynchronous))
            using (var content = new MemoryStream())
            {
                pipe.Connect(1200);
                byte[] bytes = Encoding.UTF8.GetBytes(Json.Serialize(command));
                pipe.Write(bytes, 0, bytes.Length);
                pipe.Flush();
                var buffer = new byte[65536];
                while (content.Length < 1048576)
                {
                    var read = pipe.ReadAsync(buffer, 0, buffer.Length);
                    if (!read.Wait(1800)) throw new TimeoutException();
                    if (read.Result == 0) throw new IOException();
                    content.Write(buffer, 0, read.Result);
                    string result = Encoding.UTF8.GetString(content.ToArray());
                    if (result == "undefined") return null;
                    try { return Json.DeserializeObject(result); }
                    catch (ArgumentException) { } // A response can span several reads.
                }
                throw new IOException();
            }
        }
        catch (TimeoutException)
        {
            throw new BridgeError("连接或等待 Twinkle Tray 超时。请在当前会话启动它，确认它能识别显示器。");
        }
        catch (Exception)
        {
            throw new BridgeError("无法与 Twinkle Tray 通信。请检查它是否正在运行且支持本地命名管道。");
        }
    }

    static double Number(Map data, string key, double fallback = Double.NaN)
    {
        object value;
        if (!data.TryGetValue(key, out value))
        {
            if (!Double.IsNaN(fallback)) return fallback;
            throw new BridgeError("内屏亮度校准点缺少 input 或 output。请检查 Twinkle Tray 的校准设置。");
        }
        if (!(value is int || value is long || value is double || value is decimal || value is float))
            throw new BridgeError("内屏亮度校准值必须是数字。请检查 Twinkle Tray 的校准设置。");
        double result = Convert.ToDouble(value, CultureInfo.InvariantCulture);
        if (Double.IsNaN(result) || result < 0 || result > 100)
            throw new BridgeError("内屏亮度校准值无效。请检查 Twinkle Tray 的校准设置。");
        return result;
    }

    // Invert the internal panel's piecewise calibration before sending logical brightness.
    static double LogicalBrightness(double raw, Map monitor)
    {
        double min = Number(monitor, "min", 0), max = Number(monitor, "max", 100);
        if (min >= max) throw new BridgeError("内屏亮度上限必须大于下限。请检查校准设置。");
        var points = new List<double[]> { new[] { 0.0, min } };
        object calibration;
        if (monitor.TryGetValue("calibration", out calibration))
        {
            if (!(calibration is object[])) throw new BridgeError("内屏亮度校准曲线必须是数组。");
            double previousInput = -1;
            foreach (object item in (object[])calibration)
            {
                var point = item as Map;
                if (point == null) throw new BridgeError("内屏亮度校准点格式无效。");
                double input = Number(point, "input"), output = Number(point, "output");
                if (input <= previousInput) throw new BridgeError("校准点的 input 必须严格递增，不能重复。");
                previousInput = input;
                if (input == 0 || input == 100)
                {
                    if (output != (input == 0 ? min : max))
                        throw new BridgeError("校准曲线端点与内屏亮度上下限不一致。");
                    continue;
                }
                if (output <= points[points.Count - 1][1] || output >= max)
                    throw new BridgeError("校准点的 output 必须在亮度上下限之间严格递增。");
                points.Add(new[] { input, output });
            }
        }
        // Validate the entire curve before interpolating, even when raw is at an endpoint.
        points.Add(new[] { 100.0, max });
        raw = Math.Max(min, Math.Min(max, raw));
        for (int i = 0; i < points.Count - 1; i++)
        {
            var a = points[i];
            var b = points[i + 1];
            if (raw > b[1]) continue;
            return a[0] + (raw - a[1]) * (b[0] - a[0]) / (b[1] - a[1]);
        }
        throw new BridgeError("无法换算内屏亮度。请检查 Twinkle Tray 的校准设置。");
    }

    static Reading ReadCurrent()
    {
        Reading source = null;
        using (var searcher = new ManagementObjectSearcher("root\\wmi",
            "SELECT InstanceName, CurrentBrightness FROM WmiMonitorBrightness WHERE Active=True"))
        using (var items = searcher.Get())
        {
            foreach (ManagementObject item in items)
            using (item)
            {
                if (source != null) throw new BridgeError("检测到多个活动的 WMI 亮度接口，无法确定来源。请只保留一个内屏亮度源。");
                if (item["CurrentBrightness"] == null || String.IsNullOrWhiteSpace(item["InstanceName"] as string))
                    throw new BridgeError("WMI 内屏亮度信息不完整。请检查显示驱动。");
                source = new Reading { Instance = (string)item["InstanceName"], Raw = Convert.ToInt32(item["CurrentBrightness"]) };
                if (source.Raw < 0 || source.Raw > 100) throw new BridgeError("WMI 返回的亮度超出 0–100 范围。");
            }
        }
        if (source == null) throw new BridgeError("未找到活动的 WMI 亮度接口。请启用内屏并检查显示驱动。只有外屏时可用 read_brightness.py 查询。");
        return source;
    }

    static string Field(Map display, string key)
    {
        object value;
        return display.TryGetValue(key, out value) ? value as string : null;
    }

    static Plan MakePlan(int raw, object response)
    {
        var displays = response as Map;
        if (displays == null) throw new BridgeError("Twinkle Tray 返回的显示器列表格式无效。");
        var plan = new Plan();
        Map panel = null;
        var ids = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (var entry in displays.Values)
        {
            var display = entry as Map;
            if (display == null) continue;
            string type = Field(display, "type");
            if (type == "wmi")
            {
                if (panel != null) throw new BridgeError("Twinkle Tray 列出多个 WMI 内屏，无法确定亮度来源。");
                panel = display;
            }
            else if (type == "ddcci")
            {
                string id = Field(display, "id");
                if (String.IsNullOrWhiteSpace(id) || !ids.Add(id))
                    throw new BridgeError("外屏标识缺失或重复。请在 Twinkle Tray 中重新检测显示器。");
                plan.Targets.Add(id);
            }
        }
        if (panel == null) throw new BridgeError("Twinkle Tray 未识别 WMI 内屏。请启用内屏并重新检测。");
        if (plan.Targets.Count == 0) throw new BridgeError("未找到支持 DDC/CI 的外屏。请检查连接、显示器菜单中的 DDC/CI 开关和 Twinkle Tray 检测结果。");
        if (ids.Contains(Field(panel, "id"))) throw new BridgeError("内外屏标识冲突。请重新检测显示器。");
        plan.Targets.Sort(StringComparer.OrdinalIgnoreCase);
        plan.Logical = (int)Math.Round(LogicalBrightness(raw, panel), MidpointRounding.AwayFromZero);
        return plan;
    }

    static void CheckTargets(Plan plan, bool all)
    {
        if (!all && plan.Targets.Count > 1)
            throw new BridgeError("检测到 " + plan.Targets.Count + " 台 DDC/CI 外屏。若要同步全部，请使用 --watch --all。");
    }

    static void CheckSource(Reading source, Reading current)
    {
        if (!String.Equals(current.Instance, source.Instance, StringComparison.OrdinalIgnoreCase))
            throw new BridgeError("内屏亮度来源已变化。请重新查询。");
    }

    static int Sync(Plan initial, Reading current, Func<Reading> read, Func<object, object> send)
    {
        var approved = new HashSet<string>(initial.Targets, StringComparer.OrdinalIgnoreCase);
        int completed = 0, logical = -1;
        foreach (string id in initial.Targets)
        {
            bool attempted = false;
            try
            {
                // The first source reading came from the event loop. Recheck before each subsequent write.
                if (completed > 0) CheckSource(current, read());
                var next = MakePlan(current.Raw, send(new { type = "list" }));
                if (!approved.SetEquals(next.Targets))
                    throw new BridgeError("外屏列表已变化。请先重新查询，再决定是否继续同步。");
                if (completed > 0 && logical != next.Logical)
                    throw new BridgeError("内屏亮度校准已变化。请重新查询。");
                logical = next.Logical;
                attempted = true;
                object reply = send(new { type = "set", monitor = id, vcp = "brightness", value = logical, mode = "set" });
                if (Object.Equals(reply, false) || (reply is Map && ((Map)reply).ContainsKey("error")))
                    throw new BridgeError("Twinkle Tray 拒绝了亮度请求。");
                completed++;
            }
            catch (Exception error)
            {
                string reason = error is BridgeError ? error.Message : "无法核对显示器或发送请求，请检查连接。";
                string state = attempted ? "第 " + (completed + 1) + " 个请求结果不确定，后续请求已停止。"
                                         : "其余请求未发送。";
                throw new BridgeError("已完成 " + completed + "/" + initial.Targets.Count + " 个请求。"
                    + state + reason + "请检查各屏亮度。");
            }
        }
        return logical;
    }

    static int Run(bool watch, bool all)
    {
        Reading source = ReadCurrent();
        Console.WriteLine("Windows 内屏亮度 {0}%", source.Raw);
        var initial = MakePlan(source.Raw, Pipe(new { type = "list" }));
        Console.WriteLine("换算亮度 {0}%，DDC/CI 外屏 {1} 台。", initial.Logical, initial.Targets.Count);
        if (!watch)
        {
            Console.WriteLine("仅查询。启动同步请使用 " + (initial.Targets.Count > 1 ? "--watch --all" : "--watch") + "。");
            return 0;
        }
        CheckTargets(initial, all);
        using (var changed = new AutoResetEvent(false))
        using (var watcher = new ManagementEventWatcher("root\\wmi", "SELECT * FROM WmiMonitorBrightnessEvent"))
        {
            watcher.EventArrived += delegate
            {
                try { changed.Set(); }
                catch (ObjectDisposedException) { } // Event already in flight during shutdown.
            };
            watcher.Start();
            Console.WriteLine("正在监听。下次内屏亮度变化时同步外屏，按 Ctrl+C 退出。");
            int last = source.Raw;
            while (true)
            {
                if (changed.WaitOne(30000)) Thread.Sleep(80);
                Reading current = ReadCurrent();
                CheckSource(source, current);
                if (current.Raw == last) continue;
                int logical = Sync(initial, current, ReadCurrent, Pipe);
                last = current.Raw;
                Console.WriteLine("已向 {0} 台外屏发送 {1}% 的亮度请求。", initial.Targets.Count, logical);
            }
        }
    }

    static bool Refused(Action action)
    {
        try { action(); return false; }
        catch (BridgeError) { return true; }
    }

    static int SelfTest()
    {
        var panel = new Map { { "type", "wmi" }, { "min", 20 }, { "max", 80 } };
        if (LogicalBrightness(0, panel) != 0 || LogicalBrightness(100, panel) != 100
            || LogicalBrightness(50, panel) != 50) return 11;
        panel["calibration"] = new object[] { new Map { { "input", 50 }, { "output", 40 } } };
        if (LogicalBrightness(40, panel) != 50 || LogicalBrightness(60, panel) != 75) return 12;
        var displays = new Map { { "panel", panel } };
        if (!Refused(() => MakePlan(40, displays))) return 13;
        displays["a"] = new Map { { "type", "ddcci" }, { "id", "a" } };
        var one = MakePlan(40, displays);
        CheckTargets(one, false);
        displays["b"] = new Map { { "type", "ddcci" }, { "id", "b" } };
        var two = MakePlan(60, displays);
        if (!Refused(() => CheckTargets(two, false))) return 14;
        CheckTargets(two, true);
        var sent = new List<string>();
        var reading = new Reading { Instance = "source", Raw = 60 };
        Func<Reading> read = () => reading;
        int lists = 0;
        Func<object, object> mock = delegate(object command)
        {
            var msg = (Map)Json.DeserializeObject(Json.Serialize(command));
            if (Field(msg, "type") == "list") { lists++; return displays; }
            if (Field(msg, "type") != "set" || Field(msg, "vcp") != "brightness" || (int)msg["value"] != 75)
                throw new InvalidOperationException();
            sent.Add(Field(msg, "monitor"));
            return null;
        };
        if (!Refused(() => Sync(one, reading, read, mock)) || sent.Count != 0) return 15;
        lists = 0;
        Sync(two, reading, read, mock);
        if (lists != 2 || sent.Count != 2 || sent[0] != "a" || sent[1] != "b") return 16;
        ((Map)displays["b"])["id"] = "a";
        if (!Refused(() => MakePlan(40, displays))) return 17;
        ((Map)displays["b"])["id"] = "b";
        sent.Clear();
        Func<Reading> unplug = delegate { displays.Remove("b"); return reading; };
        if (!Refused(() => Sync(two, reading, unplug, mock)) || sent.Count != 1 || sent[0] != "a") return 18;
        var point = new Map { { "input", 50 } };
        var curve = new Map { { "calibration", new object[] { point } } };
        if (!Refused(() => LogicalBrightness(0, curve))) return 19;
        point["output"] = 40;
        var other = new Map { { "input", 50 }, { "output", 60 } };
        curve["calibration"] = new object[] { point, other };
        if (!Refused(() => LogicalBrightness(0, curve))) return 20;
        other["input"] = 75;
        other["output"] = 30;
        if (!Refused(() => LogicalBrightness(0, curve))) return 21;
        Console.WriteLine("离线自测通过。");
        return 0;
    }

    static void Usage()
    {
        Console.WriteLine("WindowsBrightnessBridge.exe [--query | --watch [--all] | --self-test | --help]");
        Console.WriteLine("默认仅查询。--watch 监听内屏并同步一台外屏，多台外屏需加 --all。--self-test 完全离线。");
    }

    [STAThread]
    static int Main(string[] args)
    {
        try
        {
            if (args.Length == 1 && args[0] == "--self-test") return SelfTest();
            if (args.Length == 1 && args[0] == "--help") { Usage(); return 0; }
            if (args.Length == 0 || (args.Length == 1 && args[0] == "--query")) return Run(false, false);
            if (args[0] != "--watch" || args.Length > 2 || (args.Length == 2 && args[1] != "--all"))
            {
                Usage();
                return 2;
            }
            bool created;
            using (var mutex = new Mutex(false, @"Local\WindowsBrightnessBridge", out created))
            {
                if (!created) throw new BridgeError("当前会话已有同步进程。请先在原窗口按 Ctrl+C 停止。");
                return Run(true, args.Length == 2);
            }
        }
        catch (BridgeError e) { Console.Error.WriteLine(e.Message); }
        catch (ManagementException) { Console.Error.WriteLine("无法读取或监听 WMI 亮度接口。请检查显示驱动和 WMI 服务。"); }
        catch (UnauthorizedAccessException) { Console.Error.WriteLine("当前会话没有访问亮度接口的权限。"); }
        catch (Exception) { Console.Error.WriteLine("操作失败。请检查 WMI、Twinkle Tray 和显示器连接。"); }
        return 1;
    }
}
