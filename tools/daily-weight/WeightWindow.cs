using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Globalization;
using System.IO;
using System.Threading;
using System.Windows.Forms;

namespace DailyWeight
{
    internal sealed class WeightWindow : Form
    {
        private const string UiFont = "Microsoft YaHei UI";
        private static readonly Color Ink = Color.FromArgb(26, 31, 47);
        private static readonly Color MutedInk = Color.FromArgb(84, 96, 121);
        private static readonly Color Accent = Color.FromArgb(50, 73, 164);
        private static readonly Color ErrorInk = Color.FromArgb(155, 43, 54);

        private readonly WeightRecord record;
        private readonly bool viewMode;
        private readonly Panel content = new Panel();
        private readonly TextBox input = new TextBox();
        private readonly Label status = new Label();
        private WeatherBriefPanel weatherPanel;
        private WeightChartPanel chart;
        private volatile bool closingOrDisposed;
        private int fetchGeneration;

        private readonly bool demo;
        private readonly WeatherService weather;
        private readonly Label titleLabel = new Label();
        private readonly Label subLabel = new Label();
        private readonly Button closeButton = new Button();
        private readonly Button saveButton = new Button();
        private readonly Panel field = new Panel();
        private readonly Label unitLabel = new Label();
        private readonly System.Windows.Forms.Timer dateTimer = new System.Windows.Forms.Timer();
        private float factor;
        private bool arranging;
        private readonly VScrollBar scroll = new VScrollBar();
        private string approvedWeatherKey;
        private DateTime weatherDay;
        internal WeatherBriefPanel Weather { get { return weatherPanel; } }

        internal WeightWindow(WeightRecord record, bool viewMode, bool demo = false, WeatherService service = null)
        {
            this.record = record;
            this.viewMode = viewMode;
            this.demo = demo;
            weather = service ?? new WeatherService();
            Text = demo ? "体重记录 · 合成数据演示" : "体重记录";
            AccessibleName = Text;
            AutoScaleMode = AutoScaleMode.None;
            StartPosition = FormStartPosition.CenterScreen;
            FormBorderStyle = FormBorderStyle.Sizable;
            BackColor = Color.FromArgb(245, 247, 251);
            ForeColor = Ink;
            KeyPreview = true;
            DoubleBuffered = true;
            // WinForms AutoScroll can leave both bars behind after a native resize.
            // Reserve only the width of a real vertical scrollbar on short screens.
            AutoScroll = false;
            scroll.Visible = false;
            scroll.TabStop = false;
            scroll.ValueChanged += delegate { if (!arranging && scroll.Visible) content.Top = -scroll.Value; };
            Controls.Add(scroll);
            using (Graphics g = Graphics.FromHwnd(IntPtr.Zero)) factor = g.DpiX / 96f;
            Rectangle area = Screen.PrimaryScreen.WorkingArea;
            MinimumSize = SizeFromClientSize(new Size(S(330), S(330)));
            ClientSize = new Size(Math.Min(S(982), area.Width - S(32)), Math.Min(S(viewMode ? 714 : 788), area.Height - S(72)));
        }

        protected override void OnLoad(EventArgs e)
        {
            using (Graphics g = CreateGraphics()) factor = g.DpiX / 96f;
            CreateContent();
            Controls.Add(content);
            ClientSizeChanged += delegate { ArrangeContent(); };
            ArrangeContent();
            if (!viewMode) ActiveControl = input;
            StartInitialWeatherLoad();
            if (!demo)
            {
                dateTimer.Interval = 30000;
                dateTimer.Tick += delegate { if (DateTime.Today != weatherDay) StartInitialWeatherLoad(); };
                dateTimer.Start();
            }
            base.OnLoad(e);
        }

        protected override void OnKeyDown(KeyEventArgs e)
        {
            if (e.KeyCode == Keys.F5) { e.SuppressKeyPress = true; weatherPanel.RequestRefresh(); }
            if (e.KeyCode == Keys.Escape) { e.SuppressKeyPress = true; Close(); }
            base.OnKeyDown(e);
        }

        protected override void OnFormClosing(FormClosingEventArgs e)
        {
            base.OnFormClosing(e);
            if (!e.Cancel) closingOrDisposed = true;
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing) { closingOrDisposed = true; dateTimer.Dispose(); }
            base.Dispose(disposing);
        }

        private void StartInitialWeatherLoad()
        {
            Interlocked.Increment(ref fetchGeneration);
            weatherDay = DateTime.Today;
            if (demo)
            {
                weatherPanel.Configure(true, false, false);
                ArrangeContent();
                weatherPanel.SetSnapshot(new WeatherSnapshot {
                    Date = weatherDay, WeatherType = "小雨", TodayLow = 9, TodayHigh = 20, CurrentTemp = 14,
                    HasYesterday = true, YesterdayLow = 11, YesterdayHigh = 22
                });
                return;
            }

            approvedWeatherKey = null;
            WeatherConfig config = WeatherConfig.Load(record.Folder);
            weatherPanel.Configure(false, config.IsConfigured, config.AutoRefresh);
            ArrangeContent();
            WeatherSnapshot cached = WeatherService.LoadTodayCache(record.Folder, config);
            weatherPanel.SetSnapshot(cached);
            if (!config.AutoRefresh) return;
            if (cached != null && (DateTime.Now - cached.FetchedAt).TotalMinutes <= 20) return;
            TriggerWeatherRefresh(config);
        }

        private void OnRefreshRequested(object sender, EventArgs e)
        {
            if (demo || closingOrDisposed || weatherPanel.IsLoading) return;
            WeatherConfig config = WeatherConfig.Load(record.Folder);
            string key = config.IsConfigured ? config.CacheKey : null;
            if (approvedWeatherKey != key) approvedWeatherKey = null;
            bool allowed = config.AutoRefresh || approvedWeatherKey != null;
            weatherPanel.Configure(false, config.IsConfigured, allowed);
            if (key == null || (weatherPanel.Snapshot != null && weatherPanel.Snapshot.CacheKey != key))
                weatherPanel.SetSnapshot(null);
            ArrangeContent();
            if (!config.IsConfigured) return;

            if (!allowed)
            {
                string details = config.CanUseCode ? "将向 t.weather.itboy.net 发送城市代码。" : "";
                if (config.CanUseCoordinates)
                    details += (config.CanUseCode ? "若查询失败，" : "") + "将向 wttr.in 发送经纬度。";
                var answer = MessageBox.Show(this,
                    "本次打开期间，允许用当前配置联网查询天气吗？\n\n" + details + "体重记录仅保存在本机。",
                    "允许本次联网", MessageBoxButtons.YesNo, MessageBoxIcon.Question, MessageBoxDefaultButton.Button2);
                if (answer != DialogResult.Yes) return;
                approvedWeatherKey = key;
                weatherPanel.Configure(false, true, true);
            }
            TriggerWeatherRefresh(config);
        }

        private void TriggerWeatherRefresh(WeatherConfig config)
        {
            int generation = Interlocked.Increment(ref fetchGeneration);
            weatherPanel.SetLoading(true);
            ThreadPool.QueueUserWorkItem(delegate
            {
                WeatherSnapshot result = weather.FetchLive(config, record.Folder);
                if (closingOrDisposed || Thread.VolatileRead(ref fetchGeneration) != generation || !IsHandleCreated) return;
                try
                {
                    BeginInvoke((MethodInvoker)delegate
                    {
                        if (closingOrDisposed || IsDisposed || Thread.VolatileRead(ref fetchGeneration) != generation) return;
                        if (result != null && result.Date == DateTime.Today) weatherPanel.SetSnapshot(result);
                        else weatherPanel.SetError();
                    });
                }
                catch (InvalidOperationException) { /* Window closed between the handle check and BeginInvoke. */ }
            });
        }

        private int S(int units) { return (int)Math.Round(units * factor); }

        private void CreateContent()
        {
            List<WeightEntry> entries;
            if (demo)
            {
                entries = new List<WeightEntry>();
                const int days = 14;
                DateTime firstDay = DateTime.Today.AddDays(1 - days);
                for (int i = 0; i < days; i++)
                {
                    // 用波形生成演示曲线，不读取或写入本地记录。
                    decimal kg = 60m + (decimal)Math.Sin(i * Math.PI / 3) - i / 10m;
                    entries.Add(new WeightEntry(firstDay.AddDays(i), Math.Round(kg, 1)));
                }
            }
            else entries = record.ReadEntries();
            titleLabel.TextAlign = ContentAlignment.MiddleLeft;
            titleLabel.ForeColor = Ink;
            titleLabel.Font = new Font(UiFont, viewMode ? 24f : 26f, FontStyle.Bold);
            if (viewMode)
            {
                decimal todayKg = 0;
                bool hasToday = !demo && record.TryGetToday(out todayKg);
                titleLabel.Text = demo ? "体重记录演示" : hasToday
                    ? "今日已记录 " + todayKg.ToString("0.##", CultureInfo.InvariantCulture) + " kg" : "体重记录";
                subLabel.Text = DateTime.Today.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture)
                    + " · " + (demo ? "合成数据" : "本地记录") + " · " + entries.Count + " 天";
                subLabel.Font = new Font(UiFont, 10f);
                subLabel.ForeColor = MutedInk;
                subLabel.TextAlign = ContentAlignment.MiddleLeft;
                closeButton.Text = "关闭";
                closeButton.AccessibleName = "关闭";
                closeButton.UseVisualStyleBackColor = false;
                closeButton.BackColor = Accent;
                closeButton.ForeColor = Color.White;
                closeButton.FlatStyle = FlatStyle.Flat;
                closeButton.Font = new Font(UiFont, 12f, FontStyle.Bold);
                closeButton.TabIndex = 0;
                closeButton.FlatAppearance.BorderSize = 0;
                closeButton.Click += delegate { Close(); };
                AcceptButton = closeButton;
                CancelButton = closeButton;

                content.Controls.AddRange(new Control[] { titleLabel, subLabel, closeButton });
            }
            else
            {
                titleLabel.Text = "输入今天的体重";
                SetupEntry();
            }

            weatherPanel = new WeatherBriefPanel(factor);
            weatherPanel.RefreshRequested += OnRefreshRequested;
            chart = new WeightChartPanel(entries, factor);
            content.Controls.Add(weatherPanel);
            content.Controls.Add(chart);
        }

        private void SetupEntry()
        {
            field.BackColor = Color.White;
            field.TabIndex = 0;
            input.Name = "weight";
            input.AccessibleName = "体重，单位 kg";
            input.BorderStyle = BorderStyle.None;
            input.Font = new Font(UiFont, 27f);
            input.BackColor = Color.White;
            input.ForeColor = Ink;
            input.TextChanged += OnInputTextChanged;
            input.GotFocus += delegate { field.Invalidate(); };
            input.LostFocus += delegate { field.Invalidate(); };
            field.Paint += delegate(object sender, PaintEventArgs args)
            {
                Color c = input.Focused ? Accent : Color.FromArgb(183, 194, 216);
                using (Pen p = new Pen(c))
                {
                    args.Graphics.DrawRectangle(p, 0, 0, field.Width - 1, field.Height - 1);
                }
            };
            field.Controls.Add(input);

            unitLabel.Text = "kg";
            unitLabel.ForeColor = Color.FromArgb(84, 96, 121);
            unitLabel.Font = new Font(UiFont, 15f);
            unitLabel.TextAlign = ContentAlignment.MiddleCenter;
            field.Controls.Add(unitLabel);

            saveButton.Text = "保存";
            saveButton.AccessibleName = "保存体重";
            saveButton.UseVisualStyleBackColor = false;
            saveButton.BackColor = Accent;
            saveButton.ForeColor = Color.White;
            saveButton.FlatStyle = FlatStyle.Flat;
            saveButton.Font = new Font(UiFont, 13f, FontStyle.Bold);
            saveButton.TabIndex = 1;
            saveButton.FlatAppearance.BorderSize = 0;
            saveButton.Click += delegate { Save(); };
            AcceptButton = saveButton;

            status.Font = new Font(UiFont, 11f);
            status.ForeColor = ErrorInk;
            status.TextAlign = ContentAlignment.MiddleLeft;

            content.Controls.AddRange(new Control[] { titleLabel, field, saveButton, status });
        }

        protected override void OnMouseWheel(MouseEventArgs e)
        {
            base.OnMouseWheel(e);
            if (scroll.Visible)
                scroll.Value = Math.Max(0, Math.Min(scroll.Maximum - scroll.LargeChange + 1,
                    scroll.Value - Math.Sign(e.Delta) * S(52)));
        }

        private void ArrangeContent()
        {
            if (arranging || weatherPanel == null || WindowState == FormWindowState.Minimized) return;
            arranging = true;
            try
            {
                int width = Math.Min(S(940), ClientSize.Width);
                if (width <= 0 || ClientSize.Height <= 0) return;
                int head = S(viewMode ? 75 : 192);
                int weatherHeight = weatherPanel.HeightFor(width);
                int chartTop = head + S(28) + weatherHeight;
                bool overflow = chartTop + S(223) > ClientSize.Height;
                int usable = ClientSize.Width - (overflow ? SystemInformation.VerticalScrollBarWidth : 0);
                if (overflow)
                {
                    width = Math.Min(S(940), usable);
                    weatherHeight = weatherPanel.HeightFor(width);
                    chartTop = head + S(28) + weatherHeight;
                }
                int chartHeight = Math.Max(S(223), Math.Min(S(viewMode ? 380 : 320), ClientSize.Height - chartTop - S(28)));
                int height = chartTop + chartHeight;
                scroll.Visible = overflow;
                if (overflow)
                {
                    scroll.Bounds = new Rectangle(usable, 0, ClientSize.Width - usable, ClientSize.Height);
                    scroll.Maximum = height - 1;
                    scroll.LargeChange = ClientSize.Height;
                    scroll.SmallChange = S(20);
                    scroll.Value = Math.Min(scroll.Value, height - ClientSize.Height);
                }
                else scroll.Value = 0;
                int y = overflow ? -scroll.Value : (ClientSize.Height - height) / 2;
                int pad = S(14);
                bool compact = width < S(490);
                float titleSize = viewMode ? (compact ? 15 : 23) : (compact ? 23 : 26);
                if (titleLabel.Font.Size != titleSize)
                {
                    Font old = titleLabel.Font;
                    titleLabel.Font = new Font(UiFont, titleSize, FontStyle.Bold);
                    old.Dispose();
                }
                if (viewMode)
                {
                    int buttonWidth = S(compact ? 63 : 92);
                    titleLabel.Bounds = new Rectangle(pad, S(2), width - 2 * pad - buttonWidth - S(6), S(46));
                    subLabel.Bounds = new Rectangle(pad, S(49), width - 2 * pad, S(25));
                    closeButton.Bounds = new Rectangle(width - pad - buttonWidth, S(6), buttonWidth, S(38));
                }
                else
                {
                    int ew = Math.Min(width - 2 * pad, S(460));
                    int x = (width - ew) / 2;
                    titleLabel.Bounds = new Rectangle(x, 0, ew, S(55));
                    field.Bounds = new Rectangle(x, S(60), ew, S(72));
                    input.Bounds = new Rectangle(S(18), (field.Height - input.PreferredHeight) / 2, ew - S(92), input.PreferredHeight);
                    unitLabel.Bounds = new Rectangle(ew - S(68), S(2), S(49), field.Height - S(4));
                    saveButton.Bounds = new Rectangle(x + ew - S(106), S(146), S(106), S(44));
                    status.Bounds = new Rectangle(x, S(146), ew - S(115), S(44));
                }
                weatherPanel.Bounds = new Rectangle(0, head + S(14), width, weatherHeight);
                chart.Bounds = new Rectangle(0, chartTop, width, chartHeight);
                content.Bounds = new Rectangle(Math.Max(0, (usable - width) / 2), y, width, height);
            }
            finally { arranging = false; }
        }

        private void OnInputTextChanged(object sender, EventArgs e)
        {
            status.Text = string.Empty;
            if (chart != null)
            {
                decimal preview;
                if (WeightRecord.TryParseWeight(input.Text, out preview))
                {
                    chart.SetPreviewToday(preview);
                }
                else
                {
                    chart.ClearPreviewToday();
                }
            }
        }

        private void Save()
        {
            decimal kg;
            if (!WeightRecord.TryParseWeight(input.Text, out kg))
            {
                status.Text = "请输入大于 0 的数字。";
                input.Focus();
                input.SelectAll();
                return;
            }

            try
            {
                SaveResult result = record.SaveToday(kg);
                if (result != SaveResult.Saved)
                {
                    status.Text = result == SaveResult.AlreadyRecorded ? "今天已有记录，请重新打开核对。"
                        : result == SaveResult.CheckBackup ? "检测到同时写入，请核对 data\\backups。"
                        : "文件已变动，未保存。请重新打开核对。";
                    saveButton.Enabled = false;
                    input.ReadOnly = true;
                    input.Focus();
                    input.SelectAll();
                    return;
                }
            }
            catch (IOException)
            {
                ShowSaveError();
                return;
            }
            catch (UnauthorizedAccessException)
            {
                ShowSaveError();
                return;
            }

            Close();
        }

        private void ShowSaveError()
        {
            status.Text = "保存失败，请检查占用或权限后重试。";
            input.Focus();
        }
    }
}
