using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyVersion("0.0.0.0")]
[assembly: AssemblyFileVersion("0.0.0.5")]
[assembly: AssemblyTitle("体重记录")]

namespace DailyWeight
{
    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            bool demo = args.Length == 1 && args[0] == "--demo";
            bool view = args.Length == 1 && args[0] == "--view";
            if (args.Length != 0 && !demo && !view) return 2;

            WeightRecord record = new WeightRecord();
            string key;
            using (var hash = System.Security.Cryptography.SHA256.Create())
                key = BitConverter.ToString(hash.ComputeHash(Encoding.UTF8.GetBytes(record.Folder.ToUpperInvariant())));
            using (Mutex mutex = new Mutex(false, "Local\\DailyWeight." + key + (demo ? ".Demo" : "")))
            {
                try { if (!mutex.WaitOne(0)) return 0; }
                catch (AbandonedMutexException) { }
                try
                {
                    Application.EnableVisualStyles();
                    Application.SetCompatibleTextRenderingDefault(false);
                    bool hasToday;
                    try { hasToday = !demo && record.HasToday(); }
                    catch (IOException) { return ShowReadError(); }
                    catch (UnauthorizedAccessException) { return ShowReadError(); }
                    using (WeightWindow window = new WeightWindow(record, demo || view || hasToday, demo))
                        Application.Run(window);
                }
                finally { mutex.ReleaseMutex(); }
            }
            return 0;
        }

        private static int ShowReadError()
        {
            MessageBox.Show("无法读取 weights.csv。请检查文件占用、权限和编码后重新打开。", "体重记录",
                MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    internal struct WeightEntry
    {
        public readonly DateTime Date;
        public readonly decimal Kg;

        public WeightEntry(DateTime date, decimal kg)
        {
            Date = date;
            Kg = kg;
        }
    }

    internal enum SaveResult { Saved, AlreadyRecorded, Changed, CheckBackup }

    internal sealed class WeightRecord
    {
        private readonly string folder;
        private readonly string file;
        // 同一个窗口的启动判断、曲线和保存都基于同一份内容。null 字节数组表示打开时文件不存在。
        private byte[] originalBytes;
        private string originalText;

        public WeightRecord()
            : this(ResolveDefaultFolder())
        {
        }

        internal WeightRecord(string folder)
        {
            this.folder = folder;
            file = Path.Combine(folder, "weights.csv");
        }

        internal string Folder
        {
            get { return folder; }
        }

        internal static string ResolveDefaultFolder()
        {
            return Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "data");
        }

        public bool HasToday()
        {
            return ContainsDate(Read(), DateTime.Today);
        }

        public bool TryGetToday(out decimal kg)
        {
            List<WeightEntry> entries = ReadEntries();
            DateTime today = DateTime.Today;
            for (int i = entries.Count - 1; i >= 0; i--)
            {
                if (entries[i].Date == today)
                {
                    kg = entries[i].Kg;
                    return true;
                }
            }
            kg = 0m;
            return false;
        }

        public List<WeightEntry> ReadEntries()
        {
            List<WeightEntry> list = new List<WeightEntry>();
            string contents = Read();
            if (string.IsNullOrEmpty(contents))
            {
                return list;
            }

            Dictionary<DateTime, decimal> byDate = new Dictionary<DateTime, decimal>();
            using (StringReader reader = new StringReader(contents))
            {
                string line;
                while ((line = reader.ReadLine()) != null)
                {
                    WeightEntry entry;
                    if (TryParseEntry(line, out entry)) byDate[entry.Date] = entry.Kg;
                }
            }

            foreach (KeyValuePair<DateTime, decimal> kv in byDate)
            {
                list.Add(new WeightEntry(kv.Key, kv.Value));
            }
            list.Sort(CompareEntriesByDate);
            return list;
        }

        private static int CompareEntriesByDate(WeightEntry a, WeightEntry b)
        {
            return a.Date.CompareTo(b.Date);
        }

        public static bool TryParseWeight(string input, out decimal kg)
        {
            string normalized = (input ?? string.Empty).Trim().Normalize(NormalizationForm.FormKC).Replace(',', '.');
            if (decimal.TryParse(normalized, NumberStyles.AllowDecimalPoint, CultureInfo.InvariantCulture, out kg))
            {
                return kg > 0m;
            }
            return false;
        }

        public SaveResult SaveToday(decimal kg)
        {
            Directory.CreateDirectory(folder);
            using (FileStream lockStream = File.Open(Path.Combine(folder, "weights.lock"), FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None))
            {
                DateTime today = DateTime.Today;
                string existing = Read();
                if (ContainsDate(existing, today)) return SaveResult.AlreadyRecorded;

                string tempPath = Path.Combine(folder, Guid.NewGuid().ToString("N") + ".tmp");
                try
                {
                    using (FileStream fs = File.Open(tempPath, FileMode.CreateNew))
                    {
                        using (StreamWriter writer = new StreamWriter(fs, new UTF8Encoding(false)))
                        {
                            if (existing.Length == 0)
                            {
                                writer.WriteLine("date,kg");
                            }
                            else
                            {
                                writer.Write(existing);
                                if (!existing.EndsWith("\n", StringComparison.Ordinal))
                                {
                                    writer.WriteLine();
                                }
                            }

                            writer.WriteLine(DateKey(today) + "," + kg.ToString(CultureInfo.InvariantCulture));
                            writer.Flush();
                            fs.Flush(true);
                        }
                    }

                    SaveResult result = Commit(tempPath);
                    if (result == SaveResult.Saved)
                    {
                        originalBytes = null;
                        originalText = null;
                    }
                    return result;
                }
                finally
                {
                    if (File.Exists(tempPath))
                    {
                        File.Delete(tempPath);
                    }
                }
            }
        }

        private string Read()
        {
            if (originalText != null) return originalText;
            try { originalBytes = File.ReadAllBytes(file); }
            catch (FileNotFoundException) { originalBytes = null; }
            catch (DirectoryNotFoundException) { originalBytes = null; }
            if (originalBytes == null) return originalText = string.Empty;

            try
            {
                using (var stream = new MemoryStream(originalBytes, false))
                using (var reader = new StreamReader(stream, new UTF8Encoding(false, true)))
                    return originalText = reader.ReadToEnd();
            }
            catch (DecoderFallbackException error)
            {
                throw new IOException("无法解码体重记录。", error);
            }
        }

        private SaveResult Commit(string tempPath)
        {
            if (originalBytes == null)
            {
                // 首次保存只允许创建，不覆盖打开窗口后由其他程序创建的文件。
                try { File.Move(tempPath, file); }
                catch (IOException)
                {
                    if (File.Exists(file)) return SaveResult.Changed;
                    throw;
                }
                return SaveResult.Saved;
            }

            string backups = Path.Combine(folder, "backups");
            Directory.CreateDirectory(backups);
            string name = "weights-" + DateTime.Now.ToString("yyyyMMdd-HHmmss", CultureInfo.InvariantCulture)
                + "-" + Guid.NewGuid().ToString("N") + ".csv";
            string backup = Path.Combine(backups, name);
            // 在替换前逐字节复核，并在提交期间阻止原地写入。允许原子替换所需的删除共享。
            using (FileStream current = OpenForCheck())
            {
                if (current == null || !MatchesOriginal(current))
                {
                    using (FileStream copy = File.Open(backup, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                    {
                        copy.Write(originalBytes, 0, originalBytes.Length);
                        copy.Flush(true);
                    }
                    return SaveResult.Changed;
                }
                File.Replace(tempPath, file, backup);
            }
            // 外部程序也可能通过重命名换入文件。核对实际被替换的版本，并保留该版本供恢复。
            using (FileStream previous = File.OpenRead(backup))
                return MatchesOriginal(previous) ? SaveResult.Saved : SaveResult.CheckBackup;
        }

        private FileStream OpenForCheck()
        {
            try { return File.Open(file, FileMode.Open, FileAccess.Read, FileShare.Read | FileShare.Delete); }
            catch (FileNotFoundException) { return null; }
            catch (DirectoryNotFoundException) { return null; }
        }

        private bool MatchesOriginal(FileStream stream)
        {
            if (stream.Length != originalBytes.Length) return false;
            byte[] buffer = new byte[8192];
            int offset = 0;
            int read;
            while ((read = stream.Read(buffer, 0, buffer.Length)) > 0)
                for (int i = 0; i < read; i++)
                    if (buffer[i] != originalBytes[offset++]) return false;
            return offset == originalBytes.Length;
        }

        // 曲线、启动判断和保存前的查重都按同一规则解析 CSV。
        private static bool TryParseEntry(string line, out WeightEntry entry)
        {
            entry = default(WeightEntry);
            int comma = line.IndexOf(',');
            if (comma <= 0) return false;
            DateTime date;
            decimal kg;
            if (!DateTime.TryParseExact(line.Substring(0, comma).Trim(), "yyyy-MM-dd",
                CultureInfo.InvariantCulture, DateTimeStyles.None, out date)
                || !decimal.TryParse(line.Substring(comma + 1).Trim(), NumberStyles.AllowDecimalPoint,
                    CultureInfo.InvariantCulture, out kg) || kg <= 0m)
                return false;
            entry = new WeightEntry(date.Date, kg);
            return true;
        }

        private static bool ContainsDate(string contents, DateTime date)
        {
            using (StringReader reader = new StringReader(contents))
            {
                string line;
                while ((line = reader.ReadLine()) != null)
                {
                    WeightEntry entry;
                    if (TryParseEntry(line, out entry) && entry.Date == date.Date) return true;
                }
            }
            return false;
        }

        private static string DateKey(DateTime date)
        {
            return date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
        }
    }

    internal enum WeatherClimateKind
    {
        Sunny,
        PartlyCloudy,
        Overcast,
        LightRain,
        HeavyRain,
        Thunderstorm,
        Sleet,
        Snow,
        Fog,
        HazeDust,
        Windy
    }

    internal enum TempCompareKind
    {
        MuchColder,
        SlightlyColder,
        MuchWarmer,
        SlightlyWarmer,
        SplitCoolMorning,
        SplitCoolNoon,
        Similar,
        Unknown
    }

    internal sealed class WeatherAdvice
    {
        public WeatherClimateKind ClimateKind;
        public TempCompareKind CompareKind;
        public string CompareBadgeText;
        public string ClothingMain;
        public bool HasRedAlert;
        public string AlertTitle;
        public string AlertSub;
    }

    internal static class WeatherAdvisor
    {
        public static WeatherAdvice Analyze(WeatherSnapshot s)
        {
            WeatherAdvice advice = new WeatherAdvice();
            if (s == null)
            {
                advice.ClimateKind = WeatherClimateKind.PartlyCloudy;
                advice.CompareKind = TempCompareKind.Unknown;
                advice.CompareBadgeText = "暂无昨日对比";
                advice.ClothingMain = "按体感穿衣";
                advice.HasRedAlert = false;
                advice.AlertTitle = string.Empty;
                advice.AlertSub = string.Empty;
                return advice;
            }

            advice.ClimateKind = ClassifyClimate(s.WeatherType, s.WindMaxLevel, s.Aqi, s.Pm25);
            BuildCompare(s, advice);
            advice.ClothingMain = BuildClothingMain(s, advice.ClimateKind);
            BuildRedAlert(s, advice.ClimateKind, advice.CompareKind, advice);
            return advice;
        }

        internal static WeatherClimateKind ClassifyClimate(string weatherType, int windMaxLevel, int? aqi, double? pm25)
        {
            string w = (weatherType ?? string.Empty).Trim();

            if (w.Contains("雷") || w.Contains("冰雹"))
            {
                return WeatherClimateKind.Thunderstorm;
            }
            if (w.Contains("雨夹雪") || w.Contains("冻雨"))
            {
                return WeatherClimateKind.Sleet;
            }
            if (w.Contains("雪"))
            {
                return WeatherClimateKind.Snow;
            }
            if (w.Contains("暴雨") || w.Contains("大雨") || w.Contains("中雨"))
            {
                return WeatherClimateKind.HeavyRain;
            }
            if (w.Contains("雨"))
            {
                return WeatherClimateKind.LightRain;
            }
            if (w.Contains("沙") || w.Contains("尘") || w.Contains("霾"))
            {
                return WeatherClimateKind.HazeDust;
            }
            if (w.Contains("雾"))
            {
                return WeatherClimateKind.Fog;
            }
            if (w.Contains("台风") || w.Contains("大风") || windMaxLevel >= 6)
            {
                return WeatherClimateKind.Windy;
            }
            if (w.Contains("阴"))
            {
                return WeatherClimateKind.Overcast;
            }
            if (w.Contains("云"))
            {
                return WeatherClimateKind.PartlyCloudy;
            }
            if (w.Contains("晴"))
            {
                if ((aqi.HasValue && aqi.Value >= 150) || (pm25.HasValue && pm25.Value >= 115.0))
                {
                    return WeatherClimateKind.HazeDust;
                }
                return WeatherClimateKind.Sunny;
            }
            if (windMaxLevel >= 5)
            {
                return WeatherClimateKind.Windy;
            }
            return WeatherClimateKind.PartlyCloudy;
        }

        private static void BuildCompare(WeatherSnapshot s, WeatherAdvice advice)
        {
            if (!s.HasYesterday)
            {
                advice.CompareKind = TempCompareKind.Unknown;
                advice.CompareBadgeText = "今天" + (string.IsNullOrEmpty(s.WeatherType) ? "天气" : s.WeatherType);
                return;
            }

            double dHigh = s.TodayHigh - s.YesterdayHigh;
            double dLow = s.TodayLow - s.YesterdayLow;
            double dMean = ((s.TodayHigh + s.TodayLow) - (s.YesterdayHigh + s.YesterdayLow)) * 0.5;

            if (dMean <= -3.5 || (dHigh <= -4.0 && dLow <= -2.0))
            {
                advice.CompareKind = TempCompareKind.MuchColder;
                advice.CompareBadgeText = "↓ 比昨天冷 " + FmtAbsDeg(dMean) + "°";
                return;
            }
            if (dMean >= 3.5 || (dHigh >= 4.0 && dLow >= 2.0))
            {
                advice.CompareKind = TempCompareKind.MuchWarmer;
                advice.CompareBadgeText = "↑ 比昨天热 " + FmtAbsDeg(dMean) + "°";
                return;
            }
            if (dLow <= -2.0 && dHigh >= 1.0)
            {
                advice.CompareKind = TempCompareKind.SplitCoolMorning;
                advice.CompareBadgeText = "早晚比昨天冷";
                return;
            }
            if (dHigh <= -2.0 && dLow >= 1.0)
            {
                advice.CompareKind = TempCompareKind.SplitCoolNoon;
                advice.CompareBadgeText = "午间比昨天凉";
                return;
            }
            if (dMean <= -1.0 || (dHigh <= -2.0 && dLow <= 0.0) || (dLow <= -2.0 && dHigh <= 0.0))
            {
                advice.CompareKind = TempCompareKind.SlightlyColder;
                advice.CompareBadgeText = Math.Round(Math.Abs(dMean)) >= 2.0
                    ? ("↓ 比昨天冷 " + FmtAbsDeg(dMean) + "°")
                    : "↓ 比昨天冷一点";
                return;
            }
            if (dMean >= 1.0 || (dHigh >= 2.0 && dLow >= 0.0) || (dLow >= 2.0 && dHigh >= 0.0))
            {
                advice.CompareKind = TempCompareKind.SlightlyWarmer;
                advice.CompareBadgeText = Math.Round(Math.Abs(dMean)) >= 2.0
                    ? ("↑ 比昨天热 " + FmtAbsDeg(dMean) + "°")
                    : "↑ 比昨天热一点";
                return;
            }

            advice.CompareKind = TempCompareKind.Similar;
            advice.CompareBadgeText = "和昨天差不多";
        }

        private static string BuildClothingMain(WeatherSnapshot s, WeatherClimateKind climate)
        {
            double high = s.TodayHigh;
            double low = s.TodayLow;
            bool isRainOrSnow = climate == WeatherClimateKind.LightRain
                || climate == WeatherClimateKind.HeavyRain
                || climate == WeatherClimateKind.Thunderstorm
                || climate == WeatherClimateKind.Sleet
                || climate == WeatherClimateKind.Snow;
            bool isWindy = climate == WeatherClimateKind.Windy || s.WindMaxLevel >= 5;

            // 9 档全温度带大字极简穿衣建议
            if (low <= -10.0 || high <= -2.0)
            {
                return "厚羽绒服 + 帽子手套";
            }
            if (high <= 5.0)
            {
                return isRainOrSnow ? "防水厚羽绒 + 防滑鞋" : "厚羽绒服 + 毛衣";
            }
            if (high <= 11.0)
            {
                return isWindy ? "防风羽绒服 + 长裤" : "羽绒服 / 厚外套";
            }
            if (high <= 16.0)
            {
                return "冲锋衣 / 厚外套";
            }
            if (high <= 21.0)
            {
                return low <= 10.0 ? "长袖 + 外套（早晚冷）" : "长袖 + 薄外套";
            }
            if (high <= 25.0)
            {
                return isRainOrSnow ? "长袖 + 防水薄外套" : "长袖 / 衬衫";
            }
            if (high <= 29.0)
            {
                return "短袖 + 薄长裤";
            }
            if (high <= 34.0)
            {
                return "短袖短裤 · 注意防晒";
            }
            return "清凉短袖 · 少晒太阳";
        }

        private static void BuildRedAlert(WeatherSnapshot s, WeatherClimateKind climate, TempCompareKind compare, WeatherAdvice advice)
        {
            string w = (s.WeatherType ?? string.Empty).Trim();

            if (w.Contains("冰雹") || climate == WeatherClimateKind.Thunderstorm)
            {
                advice.HasRedAlert = true;
                advice.AlertTitle = "记得带伞！";
                advice.AlertSub = s.TodayHigh >= 35.0 ? "雷雨防暑 · 防滑" : "有雷阵雨 · 防滑";
                return;
            }
            if (climate == WeatherClimateKind.Sleet)
            {
                advice.HasRedAlert = true;
                advice.AlertTitle = "记得带伞！";
                advice.AlertSub = "雨夹雪 · 路面滑";
                return;
            }
            if (climate == WeatherClimateKind.HeavyRain)
            {
                advice.HasRedAlert = true;
                advice.AlertTitle = "务必带伞！";
                advice.AlertSub = "雨大 · 穿防水鞋";
                return;
            }
            if (climate == WeatherClimateKind.LightRain)
            {
                advice.HasRedAlert = true;
                advice.AlertTitle = "记得带伞！";
                advice.AlertSub = "今天有雨";
                return;
            }
            if (w.Contains("暴雪") || w.Contains("大雪"))
            {
                advice.HasRedAlert = true;
                advice.AlertTitle = "暴雪防滑！";
                advice.AlertSub = "穿防滑保暖靴";
                return;
            }
            if (climate == WeatherClimateKind.Snow)
            {
                advice.HasRedAlert = true;
                advice.AlertTitle = "下雪防滑！";
                advice.AlertSub = "注意路面结冰";
                return;
            }
            if (s.TodayHigh >= 35.0)
            {
                advice.HasRedAlert = true;
                advice.AlertTitle = "高温防暑！";
                advice.AlertSub = "多喝水 · 少暴晒";
                return;
            }
            if (climate == WeatherClimateKind.HazeDust || (s.Aqi.HasValue && s.Aqi.Value >= 101) || (s.Pm25.HasValue && s.Pm25.Value >= 75.0))
            {
                advice.HasRedAlert = true;
                advice.AlertTitle = "记得戴口罩！";
                advice.AlertSub = "空气差 / 有沙尘";
                return;
            }
            if (s.WindMaxLevel >= 5 || w.Contains("大风") || w.Contains("台风"))
            {
                advice.HasRedAlert = true;
                advice.AlertTitle = "大风防风！";
                advice.AlertSub = "穿防风外套";
                return;
            }
            if (climate == WeatherClimateKind.Fog)
            {
                advice.HasRedAlert = true;
                advice.AlertTitle = "有雾慢行！";
                advice.AlertSub = "早间能见度低";
                return;
            }
            if (compare == TempCompareKind.MuchColder)
            {
                advice.HasRedAlert = true;
                advice.AlertTitle = "大幅降温！";
                advice.AlertSub = "比昨天冷，多穿点";
                return;
            }

            advice.HasRedAlert = false;
            advice.AlertTitle = string.Empty;
            advice.AlertSub = string.Empty;
        }

        private static string FmtAbsDeg(double val)
        {
            return Math.Round(Math.Abs(val)).ToString("0", CultureInfo.InvariantCulture);
        }
    }

}
