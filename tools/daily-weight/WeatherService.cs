using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Text;
using System.Web.Script.Serialization;

namespace DailyWeight
{
    internal sealed class WeatherConfig
    {
        public string CityCode = string.Empty;
        public string CityName = string.Empty;
        public bool HasCustomCityName;
        public string Lat = string.Empty;
        public string Lon = string.Empty;
        public bool AutoRefresh { get; private set; }

        internal bool CanUseCode
        {
            get { return System.Text.RegularExpressions.Regex.IsMatch(CityCode, @"\A[0-9]{9}\z"); }
        }

        internal bool CanUseCoordinates
        {
            get
            {
                double lat, lon;
                const NumberStyles style = NumberStyles.AllowLeadingSign | NumberStyles.AllowDecimalPoint;
                return double.TryParse(Lat, style, CultureInfo.InvariantCulture, out lat) && Math.Abs(lat) <= 90 &&
                    double.TryParse(Lon, style, CultureInfo.InvariantCulture, out lon) && Math.Abs(lon) <= 180;
            }
        }

        internal bool IsConfigured
        {
            get { return CanUseCode || CanUseCoordinates; }
        }

        internal string CacheKey
        {
            get
            {
                string identity = (CanUseCode ? CityCode : "-") + "|" + (CanUseCoordinates ? Lat + "," + Lon : "-") + "|" + CityName;
                using (var sha = System.Security.Cryptography.SHA256.Create())
                    return BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(identity))).Replace("-", "");
            }
        }

        public static WeatherConfig Load(string dataDir)
        {
            WeatherConfig cfg = new WeatherConfig();
            if (string.IsNullOrEmpty(dataDir))
            {
                return cfg;
            }

            string path = Path.Combine(dataDir, "weather-config.txt");
            try
            {
                if (!File.Exists(path))
                {
                    return cfg;
                }
                string[] lines = File.ReadAllLines(path, Encoding.UTF8);
                for (int i = 0; i < lines.Length; i++)
                {
                    string line = lines[i].Trim();
                    if (line.Length == 0 || line.StartsWith("#", StringComparison.Ordinal) || line.StartsWith(";", StringComparison.Ordinal))
                    {
                        continue;
                    }
                    int eq = line.IndexOf('=');
                    if (eq <= 0)
                    {
                        continue;
                    }
                    string key = line.Substring(0, eq).Trim().ToLowerInvariant();
                    string val = line.Substring(eq + 1).Trim();
                    if (key == "city_code") cfg.CityCode = val;
                    else if (key == "city_name" && val.Length > 0)
                    {
                        cfg.CityName = val;
                        cfg.HasCustomCityName = true;
                    }
                    else if (key == "lat") cfg.Lat = val;
                    else if (key == "lon") cfg.Lon = val;
                    else if (key == "auto_refresh") cfg.AutoRefresh = val == "1";
                }
            }
            catch (IOException)
            {
            }
            catch (UnauthorizedAccessException)
            {
            }
            if (!cfg.IsConfigured) cfg.AutoRefresh = false;
            return cfg;
        }
    }

    internal sealed class WeatherSnapshot
    {
        public string CacheKey;
        public DateTime Date;
        public string CityDisplay;
        public string WeatherType;
        public double? CurrentTemp;
        public double TodayLow;
        public double TodayHigh;
        public bool HasYesterday;
        public double YesterdayLow;
        public double YesterdayHigh;
        public string YesterdayType;
        public int? Humidity;
        public string WindDir;
        public string WindLevelText;
        public int WindMaxLevel;
        public int? Aqi;
        public string AirQuality;
        public double? Pm25;
        public DateTime FetchedAt;
        public bool IsFromCache;
        public string SourceName;
    }

    internal sealed class WeatherService
    {
        private readonly Func<string, int, string> get;

        internal WeatherService(Func<string, int, string> transport = null)
        {
            get = transport ?? HttpGetString;
        }

        private static Dictionary<string, object> ParsePayload(string json)
        {
            var parser = new JavaScriptSerializer { MaxJsonLength = 512 * 1024, RecursionLimit = 40 };
            return parser.DeserializeObject(json) as Dictionary<string, object>;
        }

        private static bool ValidRange(double lo, double hi)
        {
            return lo >= -100 && hi <= 75 && lo <= hi;
        }

        private static bool IsForDay(string text, DateTime day)
        {
            return text == day.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)
                || text == day.ToString("yyyyMMdd", CultureInfo.InvariantCulture);
        }

        public static WeatherSnapshot LoadTodayCache(string dataDir)
        {
            return LoadTodayCache(dataDir, WeatherConfig.Load(dataDir));
        }

        internal static WeatherSnapshot LoadTodayCache(string dataDir, WeatherConfig config)
        {
            if (string.IsNullOrEmpty(dataDir) || config == null || !config.IsConfigured) return null;
            string cachePath = Path.Combine(dataDir, "weather-cache.txt");
            try
            {
                if (!File.Exists(cachePath))
                {
                    return null;
                }
                string[] lines = File.ReadAllLines(cachePath, Encoding.UTF8);
                Dictionary<string, string> map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
                for (int i = 0; i < lines.Length; i++)
                {
                    int eq = lines[i].IndexOf('=');
                    if (eq > 0)
                    {
                        map[lines[i].Substring(0, eq).Trim()] = lines[i].Substring(eq + 1).Trim();
                    }
                }

                string dateStr;
                DateTime dt;
                if (!map.TryGetValue("date", out dateStr)
                    || !DateTime.TryParseExact(dateStr, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out dt)
                    || dt.Date != DateTime.Today)
                {
                    return null;
                }

                WeatherSnapshot s = new WeatherSnapshot();
                s.Date = dt.Date;
                s.CacheKey = GetMap(map, "scope", "");
                if (s.CacheKey != config.CacheKey) return null;
                s.CityDisplay = GetMap(map, "city", config.CityName);
                s.WeatherType = GetMap(map, "type", "");
                if (string.IsNullOrWhiteSpace(s.WeatherType)) return null;
                s.CurrentTemp = ParseNullableDouble(GetMap(map, "current", string.Empty));
                if (!TryParseDoubleInvariant(GetMap(map, "low", string.Empty), out s.TodayLow)) return null;
                if (!TryParseDoubleInvariant(GetMap(map, "high", string.Empty), out s.TodayHigh)) return null;
                if (!ValidRange(s.TodayLow, s.TodayHigh) ||
                    (s.CurrentTemp.HasValue && !ValidRange(s.CurrentTemp.Value, s.CurrentTemp.Value))) return null;

                double yLow, yHigh;
                if (TryParseDoubleInvariant(GetMap(map, "y_low", string.Empty), out yLow)
                    && TryParseDoubleInvariant(GetMap(map, "y_high", string.Empty), out yHigh) && ValidRange(yLow, yHigh))
                {
                    s.HasYesterday = true;
                    s.YesterdayLow = yLow;
                    s.YesterdayHigh = yHigh;
                    s.YesterdayType = GetMap(map, "y_type", string.Empty);
                }

                s.Humidity = ParseNullableInt(GetMap(map, "humidity", string.Empty));
                s.WindDir = GetMap(map, "wind_dir", string.Empty);
                s.WindLevelText = GetMap(map, "wind_level", string.Empty);
                int wl;
                s.WindMaxLevel = int.TryParse(GetMap(map, "wind_max", "0"), out wl) ? wl : 0;
                s.Aqi = ParseNullableInt(GetMap(map, "aqi", string.Empty));
                s.AirQuality = GetMap(map, "air_quality", string.Empty);
                s.Pm25 = ParseNullableDouble(GetMap(map, "pm25", string.Empty));
                s.SourceName = GetMap(map, "source", "cache");

                string fetchedStr = GetMap(map, "fetched_at", string.Empty);
                DateTime fetchedAt;
                if (!DateTime.TryParseExact(fetchedStr, "o", CultureInfo.InvariantCulture,
                        DateTimeStyles.RoundtripKind, out fetchedAt)) return null;
                if (fetchedAt.Kind == DateTimeKind.Utc) fetchedAt = fetchedAt.ToLocalTime();
                if (fetchedAt.Date != s.Date || fetchedAt > DateTime.Now) return null;
                s.FetchedAt = fetchedAt;
                s.IsFromCache = true;
                return s;
            }
            catch
            {
                return null;
            }
        }

        public WeatherSnapshot FetchLive(WeatherConfig config, string dataDir)
        {
            if (config == null || !config.IsConfigured) return null;

            WeatherSnapshot snapshot = config.CanUseCode ? TryFetchItboy(config, dataDir) : null;
            if (snapshot == null && config.CanUseCoordinates) snapshot = TryFetchWttr(config, dataDir);
            if (snapshot == null || snapshot.Date != DateTime.Today || snapshot.FetchedAt.Date != snapshot.Date) return null;
            if (snapshot.CurrentTemp.HasValue && !ValidRange(snapshot.CurrentTemp.Value, snapshot.CurrentTemp.Value))
                snapshot.CurrentTemp = null;
            if (!string.IsNullOrEmpty(dataDir) && snapshot.CacheKey != WeatherConfig.Load(dataDir).CacheKey) return null;
            if (!string.IsNullOrEmpty(dataDir))
            {
                SaveHistory(dataDir, snapshot);
                SaveCache(dataDir, snapshot);
            }
            return snapshot;
        }

        private WeatherSnapshot TryFetchItboy(WeatherConfig config, string dataDir)
        {
            try
            {
                string url = "https://t.weather.itboy.net/api/weather/city/" + Uri.EscapeDataString(config.CityCode);
                string json = get(url, 5000);
                if (string.IsNullOrEmpty(json))
                {
                    return null;
                }

                Dictionary<string, object> root = ParsePayload(json);
                if (root == null)
                {
                    return null;
                }
                int status;
                if (!TryGetInt(root, "status", out status) || status != 200)
                {
                    return null;
                }

                Dictionary<string, object> cityInfo = GetDict(root, "cityInfo");
                Dictionary<string, object> data = GetDict(root, "data");
                if (data == null)
                {
                    return null;
                }

                object[] forecast = GetArray(data, "forecast");
                if (forecast == null || forecast.Length == 0)
                {
                    return null;
                }

                string todayKey = DateTime.Today.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
                Dictionary<string, object> todayObj = null;
                for (int i = 0; i < forecast.Length; i++)
                {
                    Dictionary<string, object> item = forecast[i] as Dictionary<string, object>;
                    if (item != null && string.Equals(GetString(item, "ymd"), todayKey, StringComparison.Ordinal))
                    {
                        todayObj = item;
                        break;
                    }
                }
                if (todayObj == null)
                {
                    return null;
                }

                double todayLow;
                double todayHigh;
                if (!TryExtractNumber(GetString(todayObj, "low"), out todayLow)
                    || !TryExtractNumber(GetString(todayObj, "high"), out todayHigh))
                {
                    return null;
                }

                WeatherSnapshot s = new WeatherSnapshot();
                if (!ValidRange(todayLow, todayHigh)) return null;
                string issueDate = GetString(root, "date");
                if (issueDate.Length > 0 && !IsForDay(issueDate, DateTime.Today)) return null;
                string cityId = GetString(cityInfo, "citykey");
                if (cityId.Length > 0 && cityId != config.CityCode) return null;
                s.CacheKey = config.CacheKey;
                s.Date = DateTime.Today;
                s.TodayLow = Math.Min(todayLow, todayHigh);
                s.TodayHigh = Math.Max(todayLow, todayHigh);
                s.WeatherType = GetString(todayObj, "type");
                if (string.IsNullOrWhiteSpace(s.WeatherType)) return null;

                s.WindDir = GetString(todayObj, "fx");
                s.WindLevelText = GetString(todayObj, "fl");
                s.WindMaxLevel = ParseWindMaxLevel(s.WindLevelText);

                double curTemp;
                if (TryExtractNumber(GetString(data, "wendu"), out curTemp))
                {
                    s.CurrentTemp = curTemp;
                }

                double hum;
                if (TryExtractNumber(GetString(data, "shidu"), out hum))
                {
                    s.Humidity = (int)Math.Round(hum);
                }

                int aqiVal;
                if (TryGetInt(todayObj, "aqi", out aqiVal))
                {
                    s.Aqi = aqiVal;
                }
                s.AirQuality = GetString(data, "quality");

                double pm25Val;
                if (TryGetDouble(data, "pm25", out pm25Val))
                {
                    s.Pm25 = pm25Val;
                }

                if (config.HasCustomCityName)
                {
                    s.CityDisplay = config.CityName;
                }
                else
                {
                    string city = TrimRegionSuffix(GetString(cityInfo, "city"));
                    string parent = TrimRegionSuffix(GetString(cityInfo, "parent"));
                    if (!string.IsNullOrEmpty(parent) && !string.IsNullOrEmpty(city) && !string.Equals(parent, city, StringComparison.Ordinal))
                    {
                        s.CityDisplay = parent + "·" + city;
                    }
                    else if (!string.IsNullOrEmpty(city))
                    {
                        s.CityDisplay = city;
                    }
                    else
                    {
                        s.CityDisplay = config.CityName;
                    }
                }

                Dictionary<string, object> yest = GetDict(data, "yesterday");
                double yLow, yHigh;
                if (yest != null
                    && IsForDay(GetString(yest, "ymd"), s.Date.AddDays(-1))
                    && TryExtractNumber(GetString(yest, "low"), out yLow)
                    && TryExtractNumber(GetString(yest, "high"), out yHigh) && ValidRange(yLow, yHigh))
                {
                    s.HasYesterday = true;
                    s.YesterdayLow = Math.Min(yLow, yHigh);
                    s.YesterdayHigh = Math.Max(yLow, yHigh);
                    s.YesterdayType = GetString(yest, "type");
                }
                else
                {
                    TryFillYesterdayFromHistory(dataDir, s);
                }

                s.FetchedAt = DateTime.Now;
                s.IsFromCache = false;
                s.SourceName = "itboy";
                return s;
            }
            catch
            {
                return null;
            }
        }

        private WeatherSnapshot TryFetchWttr(WeatherConfig config, string dataDir)
        {
            try
            {
                string url = "https://wttr.in/" + config.Lat + "," + config.Lon + "?format=j1&lang=zh-cn";
                string json = get(url, 6000);
                if (string.IsNullOrEmpty(json))
                {
                    return null;
                }

                Dictionary<string, object> root = ParsePayload(json);
                if (root == null)
                {
                    return null;
                }

                object[] currentArr = GetArray(root, "current_condition");
                object[] weatherArr = GetArray(root, "weather");
                if (weatherArr == null || weatherArr.Length == 0)
                {
                    return null;
                }

                Dictionary<string, object> day0 = null;
                foreach (object day in weatherArr)
                {
                    var forecast = day as Dictionary<string, object>;
                    if (IsForDay(GetString(forecast, "date"), DateTime.Today)) { day0 = forecast; break; }
                }
                if (day0 == null)
                {
                    return null;
                }

                double tLow, tHigh;
                if (!TryExtractNumber(GetString(day0, "mintempC"), out tLow)
                    || !TryExtractNumber(GetString(day0, "maxtempC"), out tHigh))
                {
                    return null;
                }

                WeatherSnapshot s = new WeatherSnapshot();
                if (!ValidRange(tLow, tHigh)) return null;
                s.CacheKey = config.CacheKey;
                s.Date = DateTime.Today;
                s.CityDisplay = config.CityName;
                s.TodayLow = Math.Min(tLow, tHigh);
                s.TodayHigh = Math.Max(tLow, tHigh);

                if (currentArr != null && currentArr.Length > 0)
                {
                    Dictionary<string, object> cur = currentArr[0] as Dictionary<string, object>;
                    if (cur != null)
                    {
                        string observed = GetString(cur, "localObsDateTime");
                        if (observed.Length > 0 && !observed.StartsWith(s.Date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture), StringComparison.Ordinal)) return null;
                        double ct;
                        if (TryExtractNumber(GetString(cur, "temp_C"), out ct)) s.CurrentTemp = ct;
                        double hum;
                        if (TryExtractNumber(GetString(cur, "humidity"), out hum)) s.Humidity = (int)Math.Round(hum);

                        double windKmph;
                        if (TryExtractNumber(GetString(cur, "windspeedKmph"), out windKmph))
                        {
                            s.WindMaxLevel = KmphToBeaufort(windKmph);
                            s.WindLevelText = s.WindMaxLevel.ToString(CultureInfo.InvariantCulture) + "级";
                        }

                        string desc = ReadWttrDesc(cur);
                        if (string.IsNullOrWhiteSpace(desc)) return null;
                        s.WeatherType = NormalizeWttrDesc(desc);
                    }
                }
                if (string.IsNullOrWhiteSpace(s.WeatherType)) return null;

                TryFillYesterdayFromHistory(dataDir, s);
                s.FetchedAt = DateTime.Now;
                s.IsFromCache = false;
                s.SourceName = "wttr";
                return s;
            }
            catch
            {
                return null;
            }
        }

        private static string ReadWttrDesc(Dictionary<string, object> cur)
        {
            object[] zh = GetArray(cur, "lang_zh-cn");
            if (zh != null && zh.Length > 0)
            {
                Dictionary<string, object> d = zh[0] as Dictionary<string, object>;
                string v = GetString(d, "value");
                if (!string.IsNullOrEmpty(v)) return v;
            }
            object[] en = GetArray(cur, "weatherDesc");
            if (en != null && en.Length > 0)
            {
                Dictionary<string, object> d = en[0] as Dictionary<string, object>;
                string v = GetString(d, "value");
                if (!string.IsNullOrEmpty(v)) return v;
            }
            return string.Empty;
        }

        private static string NormalizeWttrDesc(string raw)
        {
            if (string.IsNullOrWhiteSpace(raw)) return string.Empty;
            string lower = raw.ToLowerInvariant();
            if (lower.Contains("thunder") || raw.Contains("雷")) return "雷阵雨";
            if (lower.Contains("sleet") || raw.Contains("雨夹雪") || raw.Contains("冻雨")) return "雨夹雪";
            if (lower.Contains("heavy snow") || raw.Contains("暴雪") || raw.Contains("大雪")) return "大雪";
            if (lower.Contains("snow") || raw.Contains("雪")) return "小雪";
            if (lower.Contains("heavy rain") || raw.Contains("暴雨") || raw.Contains("大雨")) return "大雨";
            if (lower.Contains("rain") || lower.Contains("drizzle") || lower.Contains("shower") || raw.Contains("雨")) return "小雨";
            if (lower.Contains("fog") || lower.Contains("mist") || raw.Contains("雾")) return "雾";
            if (lower.Contains("haze") || lower.Contains("smoke") || lower.Contains("dust") || raw.Contains("霾") || raw.Contains("沙")) return "霾";
            if (lower.Contains("overcast") || raw.Contains("阴")) return "阴";
            if (lower.Contains("cloud") || lower.Contains("云")) return "多云";
            if (lower.Contains("sunny") || lower.Contains("clear") || raw.Contains("晴")) return "晴";
            return raw;
        }

        private static int KmphToBeaufort(double kmph)
        {
            if (kmph < 1) return 0;
            if (kmph <= 5) return 1;
            if (kmph <= 11) return 2;
            if (kmph <= 19) return 3;
            if (kmph <= 28) return 4;
            if (kmph <= 38) return 5;
            if (kmph <= 49) return 6;
            if (kmph <= 61) return 7;
            if (kmph <= 74) return 8;
            return 9;
        }

        private static int ParseWindMaxLevel(string fl)
        {
            if (string.IsNullOrEmpty(fl)) return 0;
            int maxVal = 0;
            int cur = 0;
            bool inDigits = false;
            for (int i = 0; i < fl.Length; i++)
            {
                char ch = fl[i];
                if (ch >= '0' && ch <= '9')
                {
                    cur = cur * 10 + (ch - '0');
                    inDigits = true;
                }
                else if (inDigits)
                {
                    if (cur > maxVal) maxVal = cur;
                    cur = 0;
                    inDigits = false;
                }
            }
            if (inDigits && cur > maxVal) maxVal = cur;
            if (fl.Contains("<") && maxVal == 3)
            {
                return 2;
            }
            return maxVal;
        }

        private static string TrimRegionSuffix(string name)
        {
            if (string.IsNullOrEmpty(name)) return string.Empty;
            string s = name.Trim();
            if (s.Length > 2 && (s.EndsWith("市", StringComparison.Ordinal) || s.EndsWith("区", StringComparison.Ordinal) || s.EndsWith("县", StringComparison.Ordinal)))
            {
                return s.Substring(0, s.Length - 1);
            }
            return s;
        }

        private static string HttpGetString(string url, int timeoutMs)
        {
            Uri target = new Uri(url);
            if (target.Scheme != Uri.UriSchemeHttps)
                throw new InvalidOperationException("Only HTTPS weather requests are allowed.");
            ServicePointManager.SecurityProtocol = SecurityProtocolType.SystemDefault;
            HttpWebRequest req = (HttpWebRequest)WebRequest.Create(target);
            req.Method = "GET";
            req.Timeout = timeoutMs;
            req.ReadWriteTimeout = timeoutMs;
            req.UserAgent = "DailyWeight/0.0.0.5";
            req.AllowAutoRedirect = false;
            req.AutomaticDecompression = DecompressionMethods.GZip | DecompressionMethods.Deflate;
            const int limit = 512 * 1024;
            var elapsed = Stopwatch.StartNew();
            HttpWebResponse response;
            try { response = (HttpWebResponse)req.GetResponse(); }
            catch (WebException error)
            {
                if (error.Response != null) error.Response.Close();
                throw;
            }
            using (HttpWebResponse resp = response)
            {
                if (resp.StatusCode != HttpStatusCode.OK || resp.ContentLength > limit) return null;
                using (Stream stream = resp.GetResponseStream())
                {
                    if (stream == null) return null;
                    using (var bytes = new MemoryStream())
                    {
                        byte[] chunk = new byte[8192];
                        int read;
                        while ((read = stream.Read(chunk, 0, chunk.Length)) > 0)
                        {
                            if (elapsed.ElapsedMilliseconds > timeoutMs || bytes.Length + read > limit) return null;
                            bytes.Write(chunk, 0, read);
                        }
                        return new UTF8Encoding(false, true).GetString(bytes.ToArray()).TrimStart('\uFEFF');
                    }
                }
            }
        }

        private static void TryFillYesterdayFromHistory(string dataDir, WeatherSnapshot s)
        {
            if (string.IsNullOrEmpty(dataDir)) return;
            string path = Path.Combine(dataDir, "weather-history.csv");
            try
            {
                if (!File.Exists(path)) return;
                string yestKey = s.Date.AddDays(-1).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
                string[] lines = File.ReadAllLines(path, Encoding.UTF8);
                for (int i = lines.Length - 1; i >= 0; i--)
                {
                    string line = lines[i].Trim();
                    if (!line.StartsWith(yestKey + ",", StringComparison.Ordinal)) continue;
                    string[] parts = line.Split(',');
                    double yLow, yHigh;
                    if (parts.Length == 6 && parts[5] == s.CacheKey
                        && TryParseDoubleInvariant(parts[1], out yLow)
                        && TryParseDoubleInvariant(parts[2], out yHigh) && ValidRange(yLow, yHigh))
                    {
                        s.HasYesterday = true;
                        s.YesterdayLow = yLow;
                        s.YesterdayHigh = yHigh;
                        s.YesterdayType = parts[3];
                        return;
                    }
                }
            }
            catch
            {
            }
        }

        private static void SaveHistory(string dataDir, WeatherSnapshot s)
        {
            string path = Path.Combine(dataDir, "weather-history.csv");
            try
            {
                Directory.CreateDirectory(dataDir);
                // 同一天可以切换地点。按日期和配置标识共同查找，避免覆盖另一处的观测。
                var rows = new SortedDictionary<string, string[]>(StringComparer.Ordinal);
                var otherLines = new List<string>();
                if (File.Exists(path))
                {
                    foreach (string raw in File.ReadAllLines(path, Encoding.UTF8))
                    {
                        string line = raw.Trim();
                        if (line.Length == 0 || line.StartsWith("date,", StringComparison.OrdinalIgnoreCase)) continue;
                        string[] parts = line.Split(',');
                        if (parts.Length == 6) rows[parts[0].Trim() + "," + parts[5].Trim()] = parts;
                        else otherLines.Add(raw);
                    }
                }

                if (s.HasYesterday)
                {
                    string yesterday = s.Date.AddDays(-1).ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
                    string key = yesterday + "," + s.CacheKey;
                    // 昨日预报没有昨日实测温度，只补缺失的整条记录。
                    if (!rows.ContainsKey(key))
                        rows[key] = HistoryRow(yesterday, s.YesterdayLow, s.YesterdayHigh, s.YesterdayType, "", s.CacheKey);
                }

                string today = s.Date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture);
                string todayKey = today + "," + s.CacheKey;
                string[] prior;
                string current = s.CurrentTemp.HasValue ? s.CurrentTemp.Value.ToString("0.#", CultureInfo.InvariantCulture)
                    : rows.TryGetValue(todayKey, out prior) ? prior[4] : string.Empty;
                rows[todayKey] = HistoryRow(today, s.TodayLow, s.TodayHigh, s.WeatherType, current, s.CacheKey);

                StringBuilder sb = new StringBuilder();
                sb.AppendLine("date,low,high,type,current,scope");
                foreach (string[] row in rows.Values) sb.AppendLine(string.Join(",", row));
                foreach (string line in otherLines) sb.AppendLine(line);
                WriteFileAtomic(path, sb.ToString());
            }
            catch
            {
            }
        }

        private static string[] HistoryRow(string date, double low, double high, string type, string current, string scope)
        {
            return new[] { date, low.ToString("0.#", CultureInfo.InvariantCulture),
                high.ToString("0.#", CultureInfo.InvariantCulture), SanitizeLine(type).Replace(',', ' '), current, scope };
        }

        private static void SaveCache(string dataDir, WeatherSnapshot s)
        {
            string path = Path.Combine(dataDir, "weather-cache.txt");
            try
            {
                Directory.CreateDirectory(dataDir);
                StringBuilder sb = new StringBuilder();
                sb.AppendLine("date=" + s.Date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture));
                sb.AppendLine("scope=" + s.CacheKey);
                sb.AppendLine("city=" + SanitizeLine(s.CityDisplay));
                sb.AppendLine("type=" + SanitizeLine(s.WeatherType));
                sb.AppendLine("current=" + (s.CurrentTemp.HasValue ? s.CurrentTemp.Value.ToString("0.#", CultureInfo.InvariantCulture) : string.Empty));
                sb.AppendLine("low=" + s.TodayLow.ToString("0.#", CultureInfo.InvariantCulture));
                sb.AppendLine("high=" + s.TodayHigh.ToString("0.#", CultureInfo.InvariantCulture));
                if (s.HasYesterday)
                {
                    sb.AppendLine("y_low=" + s.YesterdayLow.ToString("0.#", CultureInfo.InvariantCulture));
                    sb.AppendLine("y_high=" + s.YesterdayHigh.ToString("0.#", CultureInfo.InvariantCulture));
                    sb.AppendLine("y_type=" + SanitizeLine(s.YesterdayType));
                }
                sb.AppendLine("humidity=" + (s.Humidity.HasValue ? s.Humidity.Value.ToString(CultureInfo.InvariantCulture) : string.Empty));
                sb.AppendLine("wind_dir=" + SanitizeLine(s.WindDir));
                sb.AppendLine("wind_level=" + SanitizeLine(s.WindLevelText));
                sb.AppendLine("wind_max=" + s.WindMaxLevel.ToString(CultureInfo.InvariantCulture));
                sb.AppendLine("aqi=" + (s.Aqi.HasValue ? s.Aqi.Value.ToString(CultureInfo.InvariantCulture) : string.Empty));
                sb.AppendLine("air_quality=" + SanitizeLine(s.AirQuality));
                sb.AppendLine("pm25=" + (s.Pm25.HasValue ? s.Pm25.Value.ToString("0.#", CultureInfo.InvariantCulture) : string.Empty));
                sb.AppendLine("fetched_at=" + s.FetchedAt.ToString("o", CultureInfo.InvariantCulture));
                sb.AppendLine("source=" + SanitizeLine(s.SourceName));
                WriteFileAtomic(path, sb.ToString());
            }
            catch
            {
            }
        }

        private static string SanitizeLine(string s)
        {
            if (string.IsNullOrEmpty(s)) return string.Empty;
            return s.Replace('\r', ' ').Replace('\n', ' ').Trim();
        }

        private static void WriteFileAtomic(string targetPath, string content)
        {
            string dir = Path.GetDirectoryName(targetPath);
            string tmp = Path.Combine(dir, Path.GetFileName(targetPath) + "." + Guid.NewGuid().ToString("N") + ".tmp");
            try
            {
                using (FileStream fs = File.Open(tmp, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                using (StreamWriter writer = new StreamWriter(fs, new UTF8Encoding(false)))
                {
                    writer.Write(content);
                    writer.Flush();
                    fs.Flush(true);
                }
                if (File.Exists(targetPath))
                {
                    File.Replace(tmp, targetPath, null);
                }
                else
                {
                    File.Move(tmp, targetPath);
                }
            }
            finally
            {
                if (File.Exists(tmp))
                {
                    File.Delete(tmp);
                }
            }
        }

        private static Dictionary<string, object> GetDict(Dictionary<string, object> parent, string key)
        {
            if (parent == null) return null;
            object val;
            if (parent.TryGetValue(key, out val))
            {
                return val as Dictionary<string, object>;
            }
            return null;
        }

        private static object[] GetArray(Dictionary<string, object> parent, string key)
        {
            if (parent == null) return null;
            object val;
            if (!parent.TryGetValue(key, out val) || val == null) return null;
            object[] arr = val as object[];
            if (arr != null) return arr;
            List<object> list = val as List<object>;
            if (list != null) return list.ToArray();
            return null;
        }

        private static string GetString(Dictionary<string, object> parent, string key)
        {
            if (parent == null) return string.Empty;
            object val;
            if (!parent.TryGetValue(key, out val) || val == null) return string.Empty;
            return Convert.ToString(val, CultureInfo.InvariantCulture) ?? string.Empty;
        }

        private static bool TryGetInt(Dictionary<string, object> parent, string key, out int result)
        {
            result = 0;
            if (parent == null) return false;
            object val;
            if (!parent.TryGetValue(key, out val) || val == null) return false;
            try
            {
                result = Convert.ToInt32(val, CultureInfo.InvariantCulture);
                return true;
            }
            catch
            {
                return int.TryParse(Convert.ToString(val, CultureInfo.InvariantCulture), NumberStyles.Integer, CultureInfo.InvariantCulture, out result);
            }
        }

        private static bool TryGetDouble(Dictionary<string, object> parent, string key, out double result)
        {
            result = 0;
            if (parent == null) return false;
            object val;
            if (!parent.TryGetValue(key, out val) || val == null) return false;
            try
            {
                result = Convert.ToDouble(val, CultureInfo.InvariantCulture);
                return true;
            }
            catch
            {
                return double.TryParse(Convert.ToString(val, CultureInfo.InvariantCulture), NumberStyles.Float, CultureInfo.InvariantCulture, out result);
            }
        }

        internal static bool TryExtractNumber(string text, out double value)
        {
            value = 0;
            if (string.IsNullOrEmpty(text)) return false;
            StringBuilder sb = new StringBuilder();
            bool started = false;
            bool hasDot = false;
            for (int i = 0; i < text.Length; i++)
            {
                char ch = text[i];
                if (!started)
                {
                    if ((ch >= '0' && ch <= '9') || ch == '-')
                    {
                        sb.Append(ch);
                        started = true;
                    }
                }
                else
                {
                    if (ch >= '0' && ch <= '9')
                    {
                        sb.Append(ch);
                    }
                    else if (ch == '.' && !hasDot)
                    {
                        sb.Append(ch);
                        hasDot = true;
                    }
                    else
                    {
                        break;
                    }
                }
            }
            if (sb.Length == 0 || (sb.Length == 1 && sb[0] == '-')) return false;
            return double.TryParse(sb.ToString(), NumberStyles.Float, CultureInfo.InvariantCulture, out value);
        }

        private static string GetMap(Dictionary<string, string> map, string key, string fallback)
        {
            string v;
            return map.TryGetValue(key, out v) && !string.IsNullOrEmpty(v) ? v : fallback;
        }

        private static bool TryParseDoubleInvariant(string text, out double val)
        {
            return double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out val);
        }

        private static double? ParseNullableDouble(string text)
        {
            double v;
            if (!string.IsNullOrEmpty(text) && double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out v))
            {
                return v;
            }
            return null;
        }

        private static int? ParseNullableInt(string text)
        {
            int v;
            if (!string.IsNullOrEmpty(text) && int.TryParse(text, NumberStyles.Integer, CultureInfo.InvariantCulture, out v))
            {
                return v;
            }
            return null;
        }
    }
}
