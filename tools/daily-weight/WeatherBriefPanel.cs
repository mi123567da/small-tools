using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Globalization;
using System.Windows.Forms;

namespace DailyWeight
{
    internal sealed class WeatherBriefPanel : Control
    {
        private static readonly Color CardBg = Color.White;
        private static readonly Color CardBorder = Color.FromArgb(0xDC, 0xE3, 0xF0);
        private static readonly Color DividerColor = Color.FromArgb(0xE8, 0xED, 0xF5);
        private static readonly Color Ink = Color.FromArgb(0x1A, 0x1F, 0x2F);
        private static readonly Color MutedInk = Color.FromArgb(0x54, 0x60, 0x79);
        private static readonly Color Accent = Color.FromArgb(0x32, 0x49, 0xA4);

        private readonly float scale;
        private WeatherSnapshot snapshot;
        private WeatherAdvice advice;
        private bool isLoading;
        private bool hasError;
        private readonly Button refresh = new Button();
        private bool demo;
        private bool configured;
        private bool enabledForSession;
        internal event Action<string, RectangleF, SizeF> TextMeasured;

        internal WeatherSnapshot Snapshot { get { return snapshot; } }
        internal bool IsLoading { get { return isLoading; } }
        internal bool HasError { get { return hasError; } }
        internal bool Compact { get { return Width < S(550); } }

        internal string StatusLine
        {
            get
            {
                if (demo) return "演示天气 · 合成数据";
                if (snapshot == null) return hasError ? "天气刷新失败" : isLoading ? "正在刷新天气" : "天气 · 离线模式";
                string state = snapshot.IsFromCache ? "缓存" : "获取";
                if (hasError) state = "刷新失败 · 缓存";
                string stamp = snapshot.FetchedAt.ToString("HH:mm", CultureInfo.InvariantCulture);
                return state + " " + stamp + (string.IsNullOrEmpty(snapshot.CityDisplay) ? "" : " · " + snapshot.CityDisplay);
            }
        }

        public event EventHandler RefreshRequested;

        public WeatherBriefPanel(float scale)
        {
            this.scale = scale;
            SetStyle(
                ControlStyles.OptimizedDoubleBuffer |
                ControlStyles.AllPaintingInWmPaint |
                ControlStyles.UserPaint |
                ControlStyles.ResizeRedraw,
                true);
            BackColor = Color.FromArgb(0xF5, 0xF7, 0xFB);
            TabStop = false;
            refresh.Name = "refresh";
            refresh.TabIndex = 0;
            refresh.FlatStyle = FlatStyle.Flat;
            refresh.FlatAppearance.BorderSize = 0;
            refresh.BackColor = Color.FromArgb(236, 241, 253);
            refresh.ForeColor = Accent;
            refresh.Font = new Font("Microsoft YaHei UI", 9f, FontStyle.Bold);
            refresh.Click += delegate { RequestRefresh(); };
            Controls.Add(refresh);
            SyncState();
        }

        internal void RequestRefresh()
        {
            if (demo || isLoading) return;
            EventHandler handler = RefreshRequested;
            if (handler != null) handler(this, EventArgs.Empty);
        }

        internal void Configure(bool sample, bool hasLocation, bool online)
        {
            demo = sample;
            configured = hasLocation;
            enabledForSession = online;
            SyncState();
        }

        private void SyncState()
        {
            refresh.Visible = !demo && configured;
            refresh.Enabled = !isLoading;
            refresh.Text = isLoading ? "获取中…" : !enabledForSession ? "联网刷新" : hasError ? "重试" : "刷新";
            refresh.AccessibleName = refresh.Text + "天气";
            AccessibleName = StatusLine;
            AccessibleDescription = advice == null ? "" : string.Join("，", advice.CompareBadgeText,
                advice.ClothingMain, advice.AlertTitle, advice.AlertSub);
            Invalidate();
        }

        protected override void OnResize(EventArgs e)
        {
            base.OnResize(e);
            if (refresh == null || scale <= 0) return;
            refresh.Bounds = Rectangle.Round(new RectangleF(Width - S(95), S(9), S(80), S(29)));
        }

        public void SetLoading(bool loading)
        {
            isLoading = loading;
            if (loading) hasError = false;
            SyncState();
        }

        public void SetSnapshot(WeatherSnapshot snap)
        {
            snapshot = snap;
            advice = snap != null ? WeatherAdvisor.Analyze(snap) : null;
            isLoading = false;
            hasError = false;
            SyncState();
        }

        public void SetError()
        {
            if (snapshot != null && snapshot.Date == DateTime.Today) snapshot.IsFromCache = true;
            else { snapshot = null; advice = null; }
            isLoading = false;
            hasError = true;
            SyncState();
        }

        private float S(float units) { return scale * units; }

        internal int HeightFor(int width)
        {
            if (!demo && !configured) return (int)Math.Round(S(78));
            return (int)Math.Round(S(width < S(550) ? 239 : 196));
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;

            RectangleF cardRect = new RectangleF(0.5f, 0.5f, Math.Max(1f, Width - 1.5f), Math.Max(1f, Height - 1.5f));
            using (GraphicsPath cardPath = CreateRoundedRectPath(cardRect, S(14f)))
            using (SolidBrush bgBrush = new SolidBrush(CardBg))
            using (Pen borderPen = new Pen(CardBorder, 1f))
            {
                g.FillPath(bgBrush, cardPath);
                g.DrawPath(borderPen, cardPath);
            }

            float pad = S(Compact ? 15 : 21);
            float right = Width - pad;
            if (!demo && !configured)
            {
                float icon = S(34);
                DrawWeatherIcon(g, WeatherClimateKind.PartlyCloudy,
                    new RectangleF(pad, (Height - icon) / 2, icon, icon), true);
                float x = pad + icon + S(12);
                LabelText(g, StatusLine, new RectangleF(x, S(9), right - x, S(28)), 12, Ink, false);
                LabelText(g, "如需天气，按 README 配置后按 F5", new RectangleF(x, S(38), right - x, S(26)), 10, MutedInk, false);
                return;
            }
            LabelText(g, StatusLine, new RectangleF(pad, S(8), (demo ? right : refresh.Left - S(8)) - pad, S(30)),
                10.5f, hasError ? Color.FromArgb(160, 57, 30) : MutedInk, false);

            if (advice == null || snapshot == null)
            {
                float icon = S(Compact ? 37 : 56);
                DrawWeatherIcon(g, WeatherClimateKind.PartlyCloudy,
                    new RectangleF(pad, (Height - icon) / 2 + S(14), icon, icon), true);
                float x = pad + icon + S(14);
                float middle = (Height + S(34)) * 0.5f;
                string title = hasError ? "暂时无法获取今日天气" : isLoading ? "正在获取今日天气…" : "天气尚未联网";
                string hint = hasError ? "稍后可重试，体重仍可正常保存" :
                    isLoading ? "可以先记录体重" : "点「联网刷新」查看天气和穿衣建议";
                LabelText(g, title, new RectangleF(x, middle - S(38), right - x, S(37)), 17, Ink, false);
                LabelText(g, hint, new RectangleF(x, middle + S(6), right - x, S(30)), 11, MutedInk, false);
                return;
            }

            bool wide = Width >= S(832);
            bool stacked = Compact && advice.HasRedAlert;
            float limit = right;
            if (advice.HasRedAlert)
            {
                float width = stacked ? right - pad : Math.Min(S(211), Math.Max(S(164), Width * 0.255f));
                RectangleF box = stacked ? new RectangleF(pad, S(177), width, S(48)) :
                    new RectangleF(right - width, S(52), width, S(126));
                DrawAlert(g, box, stacked);
                if (!stacked) limit = box.Left - S(16);
            }

            string range = Math.Round(snapshot.TodayLow).ToString("0", CultureInfo.InvariantCulture)
                + "° ~ " + Math.Round(snapshot.TodayHigh).ToString("0", CultureInfo.InvariantCulture) + "°";
            string condition = snapshot.WeatherType;
            if (snapshot.CurrentTemp.HasValue)
                condition += (snapshot.IsFromCache ? " · 当时 " : " · 现 ") + snapshot.CurrentTemp.Value.ToString("0.#", CultureInfo.InvariantCulture) + "°";

            // Three columns for wide cards, two for medium, a separate alert row for narrow windows.
            float iconSize = S(wide ? 56 : Compact ? 33 : 40);
            float inset = Compact && !stacked ? S(23) : 0;
            DrawWeatherIcon(g, advice.ClimateKind,
                new RectangleF(pad, S(wide ? 85 : Compact ? 46 : 43) + inset, iconSize, iconSize), false);
            float tempX = pad + iconSize + S(wide ? 13 : 8);
            float tempW = wide ? S(184) : Math.Min(S(149), (limit - tempX) * 0.49f);
            float lineX = wide ? tempX : tempX + tempW + S(5);
            float lineW = wide ? tempW : limit - lineX;
            LabelText(g, range, new RectangleF(tempX, S(wide ? 65 : 41) + inset, tempW, S(wide ? 51 : 43)),
                wide ? 25 : 21, Ink, false);
            LabelText(g, condition, new RectangleF(lineX, S(wide ? 116 : 44) + inset, lineW, S(37)),
                14, GetClimateAccentColor(advice.ClimateKind), false);

            float mainX = pad;
            if (wide)
            {
                float divider = tempX + tempW + S(10);
                using (var pen = new Pen(DividerColor, S(1)))
                    g.DrawLine(pen, divider, S(53), divider, Height - S(19));
                mainX = divider + S(20);
            }
            float compareY = S(wide ? 60 : 85) + inset;
            LabelText(g, advice.CompareBadgeText, new RectangleF(mainX, compareY, limit - mainX, S(42)),
                wide ? 21 : 19, GetCompareTextColor(advice.CompareKind), false);

            float clothingY = S(wide ? 116 : 129) + inset;
            RectangleF badge = new RectangleF(mainX, clothingY + S(4), S(32), S(30));
            using (GraphicsPath path = CreateRoundedRectPath(badge, S(7)))
            using (SolidBrush fill = new SolidBrush(Accent)) g.FillPath(fill, path);
            LabelText(g, "穿", badge, 12, Color.White, true);
            float clothingX = badge.Right + S(10);
            LabelText(g, advice.ClothingMain, new RectangleF(clothingX, clothingY, limit - clothingX, S(38)),
                wide ? 18.5f : 17, Ink, false);
        }

        private void DrawAlert(Graphics g, RectangleF box, bool horizontal)
        {
            using (GraphicsPath border = CreateRoundedRectPath(box, S(10)))
            using (var fill = new SolidBrush(Color.FromArgb(255, 243, 241)))
            using (var pen = new Pen(Color.FromArgb(241, 150, 144), S(1.4f)))
            {
                g.FillPath(fill, border);
                g.DrawPath(pen, border);
            }
            float pad = S(7);
            RectangleF top = horizontal ? new RectangleF(box.X + pad, box.Y, box.Width * 0.46f - pad, box.Height) :
                new RectangleF(box.X + pad, box.Y + S(23), box.Width - pad * 2, S(42));
            RectangleF sub = horizontal ? new RectangleF(top.Right + pad, box.Y, box.Right - top.Right - 2*pad, box.Height) :
                new RectangleF(top.X, box.Y + S(69), top.Width, S(30));
            LabelText(g, advice.AlertTitle, top, horizontal ? 15 : 20, Color.FromArgb(197, 37, 37), true);
            LabelText(g, advice.AlertSub, sub, 12, Color.FromArgb(159, 32, 32), true);
        }

        private void LabelText(Graphics g, string text, RectangleF box, float maxPt, Color ink, bool center)
        {
            if (string.IsNullOrEmpty(text) || box.Width <= 0 || box.Height <= 0) return;
            using (var sf = new StringFormat(StringFormat.GenericTypographic))
            using (var brush = new SolidBrush(ink))
            {
                sf.Alignment = center ? StringAlignment.Center : StringAlignment.Near;
                sf.LineAlignment = StringAlignment.Center;
                sf.FormatFlags = StringFormatFlags.NoWrap;
                sf.Trimming = StringTrimming.EllipsisCharacter;
                for (float pt = maxPt; pt >= 8f; pt -= 0.5f)
                {
                    using (var font = new Font("Microsoft YaHei UI", S(pt * 96f / 72f), FontStyle.Bold, GraphicsUnit.Pixel))
                    {
                        SizeF extent = g.MeasureString(text, font, 4096, sf);
                        if (pt > 8f && (extent.Width + S(4) > box.Width || extent.Height > box.Height)) continue;
                        if (TextMeasured != null) TextMeasured(text, box, extent);
                        g.DrawString(text, font, brush, box, sf);
                        return;
                    }
                }
            }
        }

        private static Color GetClimateAccentColor(WeatherClimateKind kind)
        {
            switch (kind)
            {
                case WeatherClimateKind.Sunny: return Color.FromArgb(0xC9, 0x6A, 0x16);
                case WeatherClimateKind.Thunderstorm:
                case WeatherClimateKind.HeavyRain: return Color.FromArgb(0x2B, 0x57, 0xB8);
                case WeatherClimateKind.LightRain: return Color.FromArgb(0x3B, 0x6D, 0xC6);
                case WeatherClimateKind.Sleet:
                case WeatherClimateKind.Snow: return Color.FromArgb(0x2F, 0x7A, 0xB5);
                case WeatherClimateKind.HazeDust: return Color.FromArgb(0xA6, 0x6A, 0x26);
                default: return Accent;
            }
        }

        private static Color GetCompareTextColor(TempCompareKind kind)
        {
            switch (kind)
            {
                case TempCompareKind.MuchColder:
                    return Color.FromArgb(0x1D, 0x4E, 0xD8);
                case TempCompareKind.SlightlyColder:
                    return Color.FromArgb(0x25, 0x63, 0xEB);
                case TempCompareKind.MuchWarmer:
                    return Color.FromArgb(0xC2, 0x41, 0x0C);
                case TempCompareKind.SlightlyWarmer:
                    return Color.FromArgb(0xEA, 0x58, 0x0C);
                case TempCompareKind.SplitCoolMorning:
                case TempCompareKind.SplitCoolNoon:
                    return Color.FromArgb(0x32, 0x49, 0xA4);
                default:
                    return Color.FromArgb(0x33, 0x41, 0x55);
            }
        }

        private void DrawWeatherIcon(Graphics g, WeatherClimateKind kind, RectangleF box, bool muted)
        {
            float cx = box.X + box.Width * 0.5f;
            float cy = box.Y + box.Height * 0.5f;
            float u = box.Width / 42f;

            Color sunColor = muted ? Color.FromArgb(0xB8, 0xC2, 0xD4) : Color.FromArgb(0xF5, 0x9E, 0x0B);
            Color cloudColor = muted ? Color.FromArgb(0xD0, 0xD7, 0xE5) : Color.FromArgb(0x8E, 0xA4, 0xC8);
            Color darkCloud = muted ? Color.FromArgb(0xC4, 0xCC, 0xDC) : Color.FromArgb(0x64, 0x7A, 0x9E);
            Color rainColor = Color.FromArgb(0x3B, 0x82, 0xF6);
            Color snowColor = Color.FromArgb(0x38, 0xBD, 0xF8);

            if (kind == WeatherClimateKind.Sunny)
            {
                DrawSun(g, cx, cy, 8.5f * u, 14.5f * u, sunColor);
                return;
            }
            if (kind == WeatherClimateKind.PartlyCloudy)
            {
                DrawSun(g, cx - 5.5f * u, cy - 4.5f * u, 6.2f * u, 10.5f * u, sunColor);
                DrawCloud(g, cx + 2.5f * u, cy + 4.5f * u, 1.0f * u, cloudColor);
                return;
            }
            if (kind == WeatherClimateKind.Overcast)
            {
                DrawCloud(g, cx - 2f * u, cy - 2.5f * u, 0.85f * u, Color.FromArgb(0xB2, 0xC0, 0xD8));
                DrawCloud(g, cx + 1.5f * u, cy + 2.5f * u, 1.05f * u, darkCloud);
                return;
            }
            if (kind == WeatherClimateKind.LightRain || kind == WeatherClimateKind.HeavyRain)
            {
                DrawCloud(g, cx, cy - 3.5f * u, 1.0f * u, darkCloud);
                int drops = kind == WeatherClimateKind.HeavyRain ? 3 : 2;
                using (Pen rp = new Pen(rainColor, 2.0f * u))
                {
                    rp.StartCap = LineCap.Round;
                    rp.EndCap = LineCap.Round;
                    float startX = drops == 3 ? cx - 7f * u : cx - 4f * u;
                    for (int i = 0; i < drops; i++)
                    {
                        float rx = startX + i * 7f * u;
                        g.DrawLine(rp, rx, cy + 6f * u, rx - 2.5f * u, cy + 13f * u);
                    }
                }
                return;
            }
            if (kind == WeatherClimateKind.Thunderstorm)
            {
                DrawCloud(g, cx, cy - 4f * u, 1.0f * u, darkCloud);
                PointF[] bolt = new PointF[]
                {
                    new PointF(cx + 1f * u, cy + 3f * u),
                    new PointF(cx - 4f * u, cy + 10f * u),
                    new PointF(cx + 0.5f * u, cy + 10f * u),
                    new PointF(cx - 2.5f * u, cy + 17f * u),
                    new PointF(cx + 5f * u, cy + 8.5f * u),
                    new PointF(cx + 0.5f * u, cy + 8.5f * u)
                };
                using (SolidBrush bb = new SolidBrush(sunColor))
                {
                    g.FillPolygon(bb, bolt);
                }
                return;
            }
            if (kind == WeatherClimateKind.Sleet || kind == WeatherClimateKind.Snow)
            {
                DrawCloud(g, cx, cy - 4f * u, 1.0f * u, cloudColor);
                using (SolidBrush sb = new SolidBrush(snowColor))
                {
                    float r = 2.1f * u;
                    g.FillEllipse(sb, cx - 7f * u - r, cy + 9.5f * u - r, r * 2f, r * 2f);
                    g.FillEllipse(sb, cx + 7f * u - r, cy + 9.5f * u - r, r * 2f, r * 2f);
                    if (kind == WeatherClimateKind.Snow)
                    {
                        g.FillEllipse(sb, cx - r, cy + 13.5f * u - r, r * 2f, r * 2f);
                    }
                    else
                    {
                        using (Pen rp = new Pen(rainColor, 2.0f * u))
                        {
                            rp.StartCap = LineCap.Round;
                            rp.EndCap = LineCap.Round;
                            g.DrawLine(rp, cx + 0.5f * u, cy + 6f * u, cx - 1.5f * u, cy + 13.5f * u);
                        }
                    }
                }
                return;
            }
            if (kind == WeatherClimateKind.Fog)
            {
                DrawCloud(g, cx, cy - 4f * u, 0.92f * u, cloudColor);
                using (Pen fp = new Pen(Color.FromArgb(0x94, 0xA3, 0xB8), 2.0f * u))
                {
                    fp.StartCap = LineCap.Round;
                    fp.EndCap = LineCap.Round;
                    g.DrawLine(fp, cx - 11f * u, cy + 6.5f * u, cx + 11f * u, cy + 6.5f * u);
                    g.DrawLine(fp, cx - 8f * u, cy + 11.5f * u, cx + 9f * u, cy + 11.5f * u);
                }
                return;
            }
            if (kind == WeatherClimateKind.HazeDust)
            {
                Color dust = Color.FromArgb(0xD9, 0x77, 0x06);
                using (Pen hp = new Pen(dust, 2.0f * u))
                {
                    hp.StartCap = LineCap.Round;
                    hp.EndCap = LineCap.Round;
                    g.DrawLine(hp, cx - 11f * u, cy - 6f * u, cx + 7f * u, cy - 6f * u);
                    g.DrawLine(hp, cx - 9f * u, cy, cx + 11f * u, cy);
                    g.DrawLine(hp, cx - 11f * u, cy + 6f * u, cx + 6f * u, cy + 6f * u);
                }
                using (SolidBrush db = new SolidBrush(dust))
                {
                    float r = 1.6f * u;
                    g.FillEllipse(db, cx + 10f * u - r, cy - 6f * u - r, r * 2f, r * 2f);
                    g.FillEllipse(db, cx + 9.5f * u - r, cy + 6f * u - r, r * 2f, r * 2f);
                }
                return;
            }

            // Windy
            using (Pen wp = new Pen(Color.FromArgb(0x4A, 0x6F, 0xE3), 2.2f * u))
            {
                wp.StartCap = LineCap.Round;
                wp.EndCap = LineCap.Round;
                g.DrawLine(wp, cx - 12f * u, cy - 6f * u, cx + 6f * u, cy - 6f * u);
                g.DrawArc(wp, cx + 2f * u, cy - 12f * u, 8f * u, 6f * u, 270f, 180f);
                g.DrawLine(wp, cx - 10f * u, cy + 1f * u, cx + 11f * u, cy + 1f * u);
                g.DrawLine(wp, cx - 12f * u, cy + 8f * u, cx + 4f * u, cy + 8f * u);
            }
        }

        private static void DrawSun(Graphics g, float cx, float cy, float coreR, float rayOuter, Color color)
        {
            using (SolidBrush b = new SolidBrush(color))
            using (Pen p = new Pen(color, Math.Max(1.6f, coreR * 0.24f)))
            {
                p.StartCap = LineCap.Round;
                p.EndCap = LineCap.Round;
                g.FillEllipse(b, cx - coreR, cy - coreR, coreR * 2f, coreR * 2f);
                float rayInner = coreR * 1.32f;
                for (int i = 0; i < 8; i++)
                {
                    double ang = i * Math.PI / 4.0;
                    float x1 = cx + (float)(Math.Cos(ang) * rayInner);
                    float y1 = cy + (float)(Math.Sin(ang) * rayInner);
                    float x2 = cx + (float)(Math.Cos(ang) * rayOuter);
                    float y2 = cy + (float)(Math.Sin(ang) * rayOuter);
                    g.DrawLine(p, x1, y1, x2, y2);
                }
            }
        }

        private static void DrawCloud(Graphics g, float cx, float cy, float unit, Color color)
        {
            using (SolidBrush b = new SolidBrush(color))
            {
                g.FillEllipse(b, cx - 12f * unit, cy - 3f * unit, 11f * unit, 10f * unit);
                g.FillEllipse(b, cx - 6f * unit, cy - 9f * unit, 13f * unit, 13f * unit);
                g.FillEllipse(b, cx + 2f * unit, cy - 3f * unit, 10f * unit, 10f * unit);
                g.FillRectangle(b, cx - 7f * unit, cy + 1f * unit, 14f * unit, 6f * unit);
            }
        }

        private static GraphicsPath CreateRoundedRectPath(RectangleF rect, float radius)
        {
            GraphicsPath path = new GraphicsPath();
            float d = radius * 2f;
            if (d > rect.Width) d = rect.Width;
            if (d > rect.Height) d = rect.Height;
            if (d <= 0.5f)
            {
                path.AddRectangle(rect);
                return path;
            }
            path.AddArc(rect.X, rect.Y, d, d, 180f, 90f);
            path.AddArc(rect.Right - d, rect.Y, d, d, 270f, 90f);
            path.AddArc(rect.Right - d, rect.Bottom - d, d, d, 0f, 90f);
            path.AddArc(rect.X, rect.Bottom - d, d, d, 90f, 90f);
            path.CloseFigure();
            return path;
        }
    }
}
