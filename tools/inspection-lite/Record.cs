using System;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Runtime.Serialization;
using System.Runtime.Serialization.Json;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml;

namespace InspectionLite
{
    // 仅映射旧记录中参与对比的字段，忽略归档路径、日志和采样明细。
    [DataContract]
    internal sealed class Record
    {
        [DataMember(IsRequired = true)] public string RecordId { get; set; }
        [DataMember] public string DeviceKey { get; set; }
        [DataMember(IsRequired = true)] public string TestTime { get; set; }
        [DataMember] public string RunStatus { get; set; }
        [DataMember] public string StorageStage { get; set; }
        [DataMember] public int[] CompletedStages { get; set; }
        [DataMember] public int[] FailedStages { get; set; }
        [DataMember] public string CpuName { get; set; }
        [DataMember] public string GpuName { get; set; }
        [DataMember] public Processor Cpu { get; set; }
        [DataMember] public GraphicsTest Gpu { get; set; }

        internal DateTimeOffset Time { get; private set; }
        internal string Archive { get; private set; }
        internal bool IsExample { get; private set; }

        private static FileAttributes CheckNode(string path)
        {
            FileAttributes attrs = File.GetAttributes(path);
            if ((attrs & FileAttributes.ReparsePoint) != 0)
                throw new IOException("路径包含目录联接、符号链接或其他重解析点，请选择普通本地路径。");
            return attrs;
        }

        internal static string LocalPath(string path, bool newReport)
        {
            if (String.IsNullOrWhiteSpace(path)) throw new InvalidDataException("请选择本地文件。");
            string full = Path.GetFullPath(path);
            string root = Path.GetPathRoot(full);
            if (full.StartsWith(@"\\", StringComparison.Ordinal) || full.IndexOf(':', 2) >= 0
                || new DriveInfo(root).DriveType == DriveType.Network)
                throw new InvalidDataException("请使用本地磁盘上的文件。");

            // 从盘符向下逐级检查，遇到联接时就停止，不穿过它访问下一层。
            string current = root;
            FileAttributes attrs = CheckNode(root);
            foreach (string part in full.Substring(root.Length).Split(Path.DirectorySeparatorChar))
            {
                if (part.Length == 0) continue;
                current = Path.Combine(current, part);
                try { attrs = CheckNode(current); }
                catch (FileNotFoundException)
                {
                    if (newReport && current == full) return full;
                    throw;
                }
            }
            if (newReport) throw new IOException("已有同名文件或目录，请换个文件名。");
            if ((attrs & FileAttributes.Directory) != 0)
            {
                current = Path.Combine(current, "result.json");
                CheckNode(current);
            }
            return current;
        }

        internal static Record Load(string path)
        {
            string file = LocalPath(path, newReport: false);
            if (!String.Equals(Path.GetExtension(file), ".json", StringComparison.OrdinalIgnoreCase))
                throw new InvalidDataException("请选择 JSON 格式的验机记录。");

            Record data;
            using (var input = File.OpenRead(file))
            {
                if (input.Length == 0 || input.Length > 8000000)
                    throw new InvalidDataException("记录为空或超过 8 MB。");
                try
                {
                    byte[] bytes;
                    using (var binary = new BinaryReader(input))
                        bytes = binary.ReadBytes((int)input.Length);
                    int start = bytes.Length >= 3 && bytes[0] == 0xef && bytes[1] == 0xbb && bytes[2] == 0xbf ? 3 : 0;
                    RequireOneObject(bytes, start);
                    var quotas = new XmlDictionaryReaderQuotas { MaxDepth = 32 };
                    using (var json = JsonReaderWriterFactory.CreateJsonReader(bytes, start, bytes.Length - start,
                        Encoding.UTF8, quotas, null))
                    {
                        var reader = new DataContractJsonSerializer(typeof(Record));
                        data = (Record)reader.ReadObject(json);
                    }
                }
                catch (SerializationException)
                {
                    throw new InvalidDataException("记录无法解析，请检查 JSON 格式和必要字段。");
                }
                catch (XmlException)
                {
                    throw new InvalidDataException("记录编码或结构无效，请使用 UTF-8 JSON 文件。");
                }
            }
            if (data == null) throw new InvalidDataException("没有读到验机记录。");
            data.Archive = Path.GetDirectoryName(file);
            data.Check();
            return data;
        }

        // 框架反序列化器会在第一个对象结束时停止。额外检查对象后的内容。
        private static void RequireOneObject(byte[] json, int start)
        {
            int depth = 0;
            bool quoted = false, complete = false;
            for (int i = start; i < json.Length; i++)
            {
                byte c = json[i];
                if (quoted)
                {
                    if (c == '\\') i++;
                    else if (c == '"') quoted = false;
                    continue;
                }
                if (c == ' ' || c == '\n' || c == '\r' || c == '\t') continue;
                if (complete || (depth == 0 && c != '{'))
                    throw new InvalidDataException("每个文件只能包含一份验机记录。");
                if (c == '"') quoted = true;
                else if (c == '{') depth++;
                else if (c == '}' && --depth == 0) complete = true;
            }
            if (!complete) throw new InvalidDataException("JSON 记录不完整。");
        }

        private static bool HasText(string value)
        {
            return !String.IsNullOrWhiteSpace(value) && value.Length <= 512 && !value.Any(Char.IsControl);
        }

        private static string GraphicsName(string name)
        {
            return Regex.Replace(name.ToUpperInvariant(), @"\s+|\((?:TM|R)\)", "");
        }

        internal static bool Positive(double number)
        {
            return number > 0 && !Double.IsInfinity(number);
        }

        private void Check()
        {
            DateTimeOffset timestamp;
            string[] formats = { "yyyy-MM-dd'T'HH:mm:ss.FFFFFFFK", "yyyy-MM-dd'T'HH:mm:ssK", "yyyy-MM-dd HH:mm:ssK" };
            if (!HasText(RecordId) || !DateTimeOffset.TryParseExact(TestTime, formats,
                CultureInfo.InvariantCulture, DateTimeStyles.AssumeLocal, out timestamp))
                throw new InvalidDataException("缺少记录编号或有效的测试时间。");
            Time = timestamp;

            if (RunStatus != "Completed" || StorageStage != "Complete" || CompletedStages == null
                || !CompletedStages.Contains(0) || !CompletedStages.Contains(4)
                || (FailedStages != null && FailedStages.Length != 0))
                throw new InvalidDataException("请选用 CPU 和 GPU 都已完成且已保存的记录。");

            if (Cpu == null || Gpu == null || !HasText(CpuName) || !HasText(GpuName)
                || !HasText(Gpu.GpuName) || GraphicsName(GpuName).Length == 0
                || GraphicsName(GpuName) != GraphicsName(Gpu.GpuName))
                throw new InvalidDataException("硬件信息缺失，或两处显卡型号不符。");

            if (!HasText(Cpu.ToolVersion) || !HasText(Gpu.ToolVersion) || !HasText(Gpu.Demo)
                || Gpu.Width < 1 || Gpu.Height < 1 || Gpu.RequestedSeconds < 1
                || !Positive(Gpu.AvgFps) || !Positive(Gpu.BenchmarkSeconds)
                || Math.Abs(Gpu.RequestedSeconds - Gpu.BenchmarkSeconds) > Math.Max(2.0, 0.05 * Gpu.RequestedSeconds))
                throw new InvalidDataException("缺少测试版本、场景、分辨率或有效的帧率和时长。");

            RoundScore[] rounds = Cpu.Rounds;
            if (rounds == null || rounds.Length != 3
                || rounds.Any(r => r == null || !Positive(r.SingleCore) || !Positive(r.MultiCore))
                || !rounds.Select(r => r.Round).OrderBy(n => n).SequenceEqual(new[] { 1, 2, 3 }))
                throw new InvalidDataException("CPU 需要第 1、2、3 轮的有效单核和多核分数。");

            if (!Positive(Cpu.SingleCoreIterations) || !Positive(Cpu.MultiCoreIterations)
                || Math.Abs(Cpu.SingleCoreIterations - rounds.Average(r => r.SingleCore)) > 0.00001
                || Math.Abs(Cpu.MultiCoreIterations - rounds.Average(r => r.MultiCore)) > 0.00001)
                throw new InvalidDataException("CPU 均分与三轮分数不符。");
        }

        internal bool SameSetup(Record other)
        {
            return HasText(DeviceKey) && DeviceKey == other.DeviceKey && CpuName == other.CpuName
                && GraphicsName(GpuName) == GraphicsName(other.GpuName)
                && Cpu.ToolVersion == other.Cpu.ToolVersion && Gpu.ToolVersion == other.Gpu.ToolVersion
                && Gpu.Width == other.Gpu.Width && Gpu.Height == other.Gpu.Height
                && Gpu.RequestedSeconds == other.Gpu.RequestedSeconds && Gpu.Demo == other.Gpu.Demo;
        }

        internal static Record Example(bool second)
        {
            double single = second ? 106 : 100;
            double multi = second ? 530 : 500;
            var data = new Record {
                IsExample = true, RecordId = second ? "B" : "A", DeviceKey = "example",
                TestTime = second ? "2000-01-01T11:00:00Z" : "2000-01-01T10:00:00Z",
                RunStatus = "Completed", StorageStage = "Complete", CompletedStages = new[] { 0, 4 },
                CpuName = "示例处理器", GpuName = "示例显卡",
                Cpu = new Processor {
                    ToolVersion = "1", SingleCoreIterations = single, MultiCoreIterations = multi,
                    Rounds = Enumerable.Range(1, 3).Select(n => new RoundScore {
                        Round = n, SingleCore = single + n - 2, MultiCore = multi + n - 2
                    }).ToArray()
                },
                Gpu = new GraphicsTest {
                    GpuName = "示例显卡", ToolVersion = "1", Demo = "example",
                    Width = 1920, Height = 1080, RequestedSeconds = 60, BenchmarkSeconds = 60,
                    AvgFps = second ? 63 : 60, AverageTemperatureC = second ? 72 : 80,
                    AveragePowerW = second ? 101 : 100
                }
            };
            data.Check();
            return data;
        }
    }

    [DataContract]
    internal sealed class Processor
    {
        [DataMember] public string ToolVersion { get; set; }
        [DataMember] public double SingleCoreIterations { get; set; }
        [DataMember] public double MultiCoreIterations { get; set; }
        [DataMember] public RoundScore[] Rounds { get; set; }
    }

    [DataContract]
    internal sealed class RoundScore
    {
        [DataMember] public int Round { get; set; }
        [DataMember] public double SingleCore { get; set; }
        [DataMember] public double MultiCore { get; set; }
    }

    [DataContract]
    internal sealed class GraphicsTest
    {
        [DataMember] public string GpuName { get; set; }
        [DataMember] public string ToolVersion { get; set; }
        [DataMember] public string Demo { get; set; }
        [DataMember] public int Width { get; set; }
        [DataMember] public int Height { get; set; }
        [DataMember] public int RequestedSeconds { get; set; }
        [DataMember] public double BenchmarkSeconds { get; set; }
        [DataMember] public double AvgFps { get; set; }
        [DataMember] public double? AverageTemperatureC { get; set; }
        [DataMember] public double? AveragePowerW { get; set; }
    }
}
