using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Threading;

namespace MicLock
{
    internal sealed class Endpoint
    {
        public string Id { get; private set; }
        public string Name { get; private set; }

        internal Endpoint(string id, string name) { Id = id; Name = name; }
    }

    internal interface IAudio
    {
        Endpoint[] ActiveCapture();
        string[] DefaultIds();
        void SetDefault(string id, int role);
    }

    internal sealed class Audio : IAudio
    {
        private const int Capture = 1;
        private const int NotFound = unchecked((int)0x80070490);
        private static readonly Guid EnumeratorClass = new Guid("BCDE0395-E52F-467C-8E3D-C4579291692E");
        private static readonly Guid PolicyClass = new Guid("870AF99C-171D-4F9E-AF0D-E63DF40C2BC9");

        private static object Create(Guid clsid)
        {
            return Activator.CreateInstance(Type.GetTypeFromCLSID(clsid, true));
        }

        private static void Release(object value)
        {
            if (value != null) Marshal.ReleaseComObject(value);
        }

        private static Endpoint Describe(IMMDevice device)
        {
            string id;
            device.GetId(out id);
            IPropertyStore store;
            device.OpenPropertyStore(0, out store);
            try
            {
                var key = new PropertyKey { Format = new Guid("A45C254E-DF1C-4EFD-8020-67D146A850E0"), Id = 14 };
                // PROPVARIANT is at most 24 bytes on Windows x64, with its pointer at offset 8.
                var value = new PropVariant();
                try
                {
                    store.GetValue(ref key, out value);
                    return new Endpoint(id, value.Type == 31 ? Marshal.PtrToStringUni(value.Pointer) : null);
                }
                finally { PropVariantClear(ref value); }
            }
            finally { Release(store); }
        }

        public Endpoint[] ActiveCapture()
        {
            var enumerator = (IMMDeviceEnumerator)Create(EnumeratorClass);
            IMMDeviceCollection collection = null;
            try
            {
                enumerator.EnumAudioEndpoints(Capture, 1, out collection);
                uint count;
                collection.GetCount(out count);
                var endpoints = new List<Endpoint>();
                for (uint index = 0; index < count; index++)
                {
                    IMMDevice device;
                    collection.Item(index, out device);
                    try { endpoints.Add(Describe(device)); }
                    finally { Release(device); }
                }
                return endpoints.ToArray();
            }
            finally { Release(collection); Release(enumerator); }
        }

        public string[] DefaultIds()
        {
            var enumerator = (IMMDeviceEnumerator)Create(EnumeratorClass);
            try
            {
                var defaults = new string[Program.Roles.Length];
                for (int role = 0; role < defaults.Length; role++)
                {
                    IMMDevice device;
                    int result = enumerator.GetDefaultAudioEndpoint(Capture, role, out device);
                    if (result == NotFound) continue;
                    Marshal.ThrowExceptionForHR(result);
                    try { device.GetId(out defaults[role]); }
                    finally { Release(device); }
                }
                return defaults;
            }
            finally { Release(enumerator); }
        }

        public void SetDefault(string id, int role)
        {
            var policy = (IPolicyConfig)Create(PolicyClass);
            try { policy.SetDefaultEndpoint(id, role); }
            finally { Release(policy); }
        }

        [DllImport("ole32.dll")]
        private static extern int PropVariantClear(ref PropVariant value);

        [StructLayout(LayoutKind.Sequential)]
        private struct PropertyKey { public Guid Format; public uint Id; }

        [StructLayout(LayoutKind.Explicit, Size = 24)]
        private struct PropVariant
        {
            [FieldOffset(0)] public ushort Type;
            [FieldOffset(8)] public IntPtr Pointer;
        }

        [ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IMMDeviceEnumerator
        {
            void EnumAudioEndpoints(int flow, uint states, out IMMDeviceCollection devices);
            [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IMMDevice device);
        }

        [ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IMMDeviceCollection
        {
            void GetCount(out uint count);
            void Item(uint index, out IMMDevice device);
        }

        [ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IMMDevice
        {
            void Activate(); // Reserved vtable slot.
            void OpenPropertyStore(uint access, out IPropertyStore store);
            void GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
        }

        [ComImport, Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IPropertyStore
        {
            void GetCount(out uint count);
            void GetAt(uint index, out PropertyKey key);
            void GetValue(ref PropertyKey key, out PropVariant value);
        }

        [ComImport, Guid("F8679F50-850A-41CF-9C72-430F290290C8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
        private interface IPolicyConfig
        {
            // Only SetDefaultEndpoint is called. The preceding methods reserve vtable slots.
            void GetMixFormat();
            void GetDeviceFormat();
            void ResetDeviceFormat();
            void SetDeviceFormat();
            void GetProcessingPeriod();
            void SetProcessingPeriod();
            void GetShareMode();
            void SetShareMode();
            void GetPropertyValue();
            void SetPropertyValue();
            void SetDefaultEndpoint([MarshalAs(UnmanagedType.LPWStr)] string id, int role);
        }
    }

    internal static class Program
    {
        internal static readonly string[] Roles = { "普通", "多媒体", "通信" };
        private static readonly ManualResetEvent Stop = new ManualResetEvent(false);
        private const string RecoveryHint = @"已生效的更改会保留。请运行 .\MicLock.exe --list 重新查询。如需恢复，请在 Windows 声音设置中手动切回原设备。";

        [MTAThread]
        private static int Main(string[] args)
        {
            Console.CancelKeyPress += delegate(object sender, ConsoleCancelEventArgs e)
            {
                e.Cancel = true;
                Stop.Set();
            };
            return Run(args, new Audio(), Stop);
        }

        internal static int Run(string[] args, IAudio audio, WaitHandle stop)
        {
            try
            {
                if (args.Length == 1 && args[0] == "--list")
                {
                    ListDevices(audio);
                    return 0;
                }

                if (args.Length != 2 || args[0] != "--start" || String.IsNullOrWhiteSpace(args[1]))
                {
                    Console.WriteLine("MicLock.exe --list           查看可用录音设备及当前默认用途");
                    Console.WriteLine("MicLock.exe --start \"设备 ID\"  锁定三种默认录音用途，按 Ctrl+C 停止");
                    return args.Length == 0 || (args.Length == 1 && args[0] == "--help") ? 0 : 2;
                }

                using (var mutex = new Mutex(false, @"Local\MicLock"))
                {
                    try
                    {
                        if (!mutex.WaitOne(0))
                        {
                            Console.Error.WriteLine("已有 MicLock 在运行，请先在原窗口按 Ctrl+C 停止。");
                            return 1;
                        }
                    }
                    catch (AbandonedMutexException) { } // The previous owner exited.
                    try { return Watch(audio, args[1], stop); }
                    finally { mutex.ReleaseMutex(); }
                }
            }
            catch (Exception error)
            {
                Console.Error.WriteLine("MicLock 已停止。{0}", error.Message);
                if (args.Length == 2 && args[0] == "--start") Console.Error.WriteLine(RecoveryHint);
                return 1;
            }
        }

        private static bool SameId(string first, string second)
        {
            return String.Equals(first, second, StringComparison.OrdinalIgnoreCase);
        }

        private static void ListDevices(IAudio audio)
        {
            Endpoint[] active = audio.ActiveCapture();
            if (active.Length == 0)
            {
                Console.WriteLine("没有可用的录音设备。");
                return;
            }

            string[] current = audio.DefaultIds();
            foreach (Endpoint device in active)
            {
                var roles = new List<string>();
                for (int role = 0; role < Roles.Length; role++)
                    if (SameId(current[role], device.Id)) roles.Add(Roles[role]);
                Console.WriteLine("{0}{1}", device.Name ?? "未命名设备",
                    roles.Count == 0 ? "" : "（默认用途：" + String.Join("、", roles) + "）");
                Console.WriteLine("  {0}", device.Id);
            }
        }

        private static void ReportProgress(List<string> written)
        {
            if (written.Count == 0)
                Console.Error.WriteLine("本轮未确认任何用途写入成功。");
            else
                Console.Error.WriteLine("本轮已成功写入{0}用途的默认设备设置。", String.Join("、", written));
            Console.Error.WriteLine(RecoveryHint);
        }

        private static int Watch(IAudio audio, string id, WaitHandle stop)
        {
            var written = new List<string>(Roles.Length);
            bool started = false;
            bool waiting = false;
            while (!stop.WaitOne(0))
            {
                // Match the selected ID every time. A name can refer to several devices.
                Endpoint target = Array.Find(audio.ActiveCapture(), device => SameId(device.Id, id));
                if (target == null)
                {
                    if (!started)
                    {
                        Console.Error.WriteLine("找不到指定的录音设备。请用 --list 核对完整设备 ID。");
                        return 2;
                    }
                    if (!waiting) Console.WriteLine("设备暂不可用，等待原设备重新连接。");
                    waiting = true;
                }
                else
                {
                    if (!started || waiting)
                        Console.WriteLine("正在锁定 {0}。按 Ctrl+C 停止，退出后保留当前设置。", target.Name ?? target.Id);
                    started = true;
                    waiting = false;
                    string[] current = audio.DefaultIds();
                    written.Clear();
                    for (int role = 0; role < Roles.Length; role++)
                    {
                        if (SameId(current[role], target.Id)) continue;
                        if (stop.WaitOne(0))
                        {
                            if (written.Count > 0) ReportProgress(written);
                            return 0;
                        }
                        try { audio.SetDefault(target.Id, role); }
                        catch (Exception error)
                        {
                            Console.Error.WriteLine("MicLock 已停止。{0}用途写入失败。{1}", Roles[role], error.Message);
                            ReportProgress(written);
                            return 1;
                        }
                        written.Add(Roles[role]);
                    }
                }
                if (stop.WaitOne(3000)) break;
            }
            return 0;
        }
    }
}
