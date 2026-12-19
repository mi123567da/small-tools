using System;
using System.Drawing;
using System.IO;
using System.Windows.Forms;

namespace InspectionLite
{
    internal static class Program
    {
        [STAThread]
        private static int Main(string[] args)
        {
            if (args.Length == 0)
            {
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Application.Run(new CompareWindow());
                return 0;
            }
            if (args.Length != 5 || args[0] != "--export" || (args[1] != "all" && args[1] != "cleaning"))
            {
                Console.Error.WriteLine("InspectionLite.exe --export all|cleaning A.json B.json report.html|report.jpg");
                return 2;
            }
            try
            {
                var comparison = new Comparison(Record.Load(args[2]), Record.Load(args[3]), args[1] == "cleaning");
                Report.Save(comparison, args[4]);
                return 0;
            }
            catch (Exception error)
            {
                Console.Error.WriteLine(error.Message);
                return 1;
            }
        }
    }

    internal sealed class CompareWindow : Form
    {
        private readonly Record[] pair = new Record[2];
        private readonly Label[] descriptions = { new Label(), new Label() };
        private readonly RadioButton cleaning = new RadioButton();
        private readonly DataGridView grid = new DataGridView();
        private readonly Label message = new Label();
        private readonly Button html, jpg;
        private Comparison current;
        private static readonly Color Ink = Color.FromArgb(20, 56, 82);

        internal CompareWindow()
        {
            Text = "验机记录对比";
            AutoScaleMode = AutoScaleMode.Dpi;
            AutoScaleDimensions = new SizeF(96, 96);
            StartPosition = FormStartPosition.CenterScreen;
            Font = new Font(SystemFonts.MessageBoxFont.FontFamily, 10.5F);
            ClientSize = new Size(940, 650);
            MinimumSize = new Size(740, 530);
            BackColor = Color.FromArgb(241, 246, 248);
            ForeColor = Ink;

            var pane = new TableLayoutPanel {
                ColumnCount = 2, RowCount = 6, Dock = DockStyle.Fill, Padding = new Padding(18)
            };
            pane.ColumnStyles.Add(new ColumnStyle(SizeType.AutoSize));
            pane.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 100));
            for (int row = 0; row < 6; row++)
                pane.RowStyles.Add(new RowStyle(row == 4 ? SizeType.Percent : SizeType.AutoSize, 100));
            Controls.Add(pane);

            var bar = new FlowLayoutPanel { Dock = DockStyle.Fill, AutoSize = true };
            var all = new RadioButton { Text = "全部对比", Checked = true };
            cleaning.Text = "清灰前后";
            foreach (var choice in new[] { all, cleaning })
            {
                choice.AutoSize = true;
                choice.Margin = new Padding(3, 12, 14, 3);
                bar.Controls.Add(choice);
            }
            bar.Controls.Add(ActionButton("交换 A / B", delegate { SetPair(pair[1], pair[0]); }));
            bar.Controls.Add(ActionButton("查看示例", delegate { SetPair(Record.Example(false), Record.Example(true)); }));
            bar.Controls.Add(ActionButton("清空", delegate { SetPair(null, null); }));
            pane.Controls.Add(bar, 0, 0);
            pane.SetColumnSpan(bar, 2);

            for (int i = 0; i < 2; i++)
            {
                int index = i;
                string name = i == 0 ? "A" : "B";
                var choose = ActionButton("选择记录 " + name + "…", delegate { SelectRecord(index); });
                pane.Controls.Add(choose, 0, i + 1);
                var label = descriptions[i];
                label.Dock = DockStyle.Fill;
                label.AutoEllipsis = true;
                label.UseMnemonic = false;
                label.TextAlign = ContentAlignment.MiddleLeft;
                label.AccessibleName = "记录 " + name + " 信息";
                label.MinimumSize = new Size(0, Font.Height * 2 + 12);
                pane.Controls.Add(label, 1, i + 1);
            }
            message.AutoSize = true;
            message.Dock = DockStyle.Fill;
            message.Padding = new Padding(0, 10, 0, 10);
            message.UseMnemonic = false;
            pane.Controls.Add(message, 0, 3);
            pane.SetColumnSpan(message, 2);
            SetUpTable();
            pane.Controls.Add(grid, 0, 4);
            pane.SetColumnSpan(grid, 2);

            var bottom = new FlowLayoutPanel {
                FlowDirection = FlowDirection.RightToLeft, Dock = DockStyle.Fill, AutoSize = true, Padding = new Padding(0, 8, 0, 0)
            };
            html = ActionButton("导出网页…", delegate { Export(false); });
            jpg = ActionButton("导出图片…", delegate { Export(true); });
            bottom.Controls.Add(jpg);
            bottom.Controls.Add(html);
            bottom.Controls.Add(new Label {
                Text = "报告不含型号、时间、编号和路径。功耗仅供参考。",
                AutoSize = true, Margin = new Padding(4, 12, 14, 0)
            });
            pane.Controls.Add(bottom, 0, 5);
            pane.SetColumnSpan(bottom, 2);
            cleaning.CheckedChanged += delegate { UpdateResult(); };
            UpdateResult();
        }

        private static Button ActionButton(string text, EventHandler action)
        {
            var button = new Button {
                Text = text, AutoSize = true, Padding = new Padding(9, 4, 9, 4),
                FlatStyle = FlatStyle.Flat, BackColor = Color.White, ForeColor = Ink,
                Anchor = AnchorStyles.Left, Margin = new Padding(3, 3, 10, 3)
            };
            button.Click += action;
            return button;
        }

        private void SetUpTable()
        {
            grid.Dock = DockStyle.Fill;
            grid.AccessibleName = "对比结果";
            grid.AllowUserToAddRows = false;
            grid.AllowUserToDeleteRows = false;
            grid.ReadOnly = true;
            grid.RowHeadersVisible = false;
            grid.AutoSizeColumnsMode = DataGridViewAutoSizeColumnsMode.Fill;
            grid.AutoSizeRowsMode = DataGridViewAutoSizeRowsMode.AllCells;
            grid.BorderStyle = BorderStyle.None;
            grid.BackgroundColor = Color.White;
            grid.CellBorderStyle = DataGridViewCellBorderStyle.SingleHorizontal;
            grid.GridColor = Color.FromArgb(218, 230, 236);
            grid.EnableHeadersVisualStyles = false;
            grid.ColumnHeadersDefaultCellStyle.BackColor = Ink;
            grid.ColumnHeadersDefaultCellStyle.ForeColor = Color.White;
            grid.ColumnHeadersDefaultCellStyle.Padding = new Padding(8, 1, 8, 1);
            grid.ColumnHeadersHeight = Font.Height + 22;
            grid.DefaultCellStyle.Padding = new Padding(8, 10, 8, 10);
            grid.DefaultCellStyle.WrapMode = DataGridViewTriState.True;
            grid.AlternatingRowsDefaultCellStyle.BackColor = BackColor;
            foreach (string name in new[] { "项目", "记录 A", "记录 B", "变化" })
            {
                int i = grid.Columns.Add(name, name);
                grid.Columns[i].SortMode = DataGridViewColumnSortMode.NotSortable;
            }
            grid.Columns[3].FillWeight = 150;
        }

        private void SelectRecord(int index)
        {
            using (var picker = new OpenFileDialog {
                Title = "选择一份验机记录", Filter = "验机记录 (*.json)|*.json",
                CheckFileExists = true, RestoreDirectory = true
            })
            {
                if (picker.ShowDialog(this) != DialogResult.OK) return;
                try
                {
                    Record selected = Record.Load(picker.FileName);
                    if (pair[1 - index] != null && pair[1 - index].IsExample) pair[1 - index] = null;
                    pair[index] = selected;
                    UpdateResult();
                }
                catch (Exception error) { Warn(error); }
            }
        }

        private void SetPair(Record first, Record second)
        {
            pair[0] = first;
            pair[1] = second;
            UpdateResult();
        }

        private void UpdateResult()
        {
            for (int i = 0; i < 2; i++)
            {
                Record record = pair[i];
                descriptions[i].Text = record == null ? "请选择一份 result.json"
                    : record.CpuName + "  /  " + record.GpuName + Environment.NewLine
                    + record.Time.ToString("yyyy-MM-dd HH:mm:ss zzz") + "    " + Report.Settings(record);
            }
            grid.Rows.Clear();
            grid.Columns[1].HeaderText = cleaning.Checked ? "清灰前 (A)" : "记录 A";
            grid.Columns[2].HeaderText = cleaning.Checked ? "清灰后 (B)" : "记录 B";
            current = null;
            try
            {
                current = new Comparison(pair[0], pair[1], cleaning.Checked);
                foreach (var row in current.Rows)
                {
                    int i = grid.Rows.Add(row.Cells);
                    if (row.Direction != 0) grid.Rows[i].Cells[3].Style.ForeColor =
                        row.Direction > 0 ? Color.FromArgb(0, 107, 81) : Color.FromArgb(152, 57, 37);
                }
                grid.ClearSelection();
                message.Text = (pair[0].IsExample ? "模拟示例。 " : "") + current.Note;
                message.ForeColor = Ink;
            }
            catch (InvalidDataException error)
            {
                bool incomplete = pair[0] == null || pair[1] == null;
                message.Text = incomplete ? "先选择 A 和 B，或点击“查看示例”试用。程序只读取选中的文件。" : error.Message;
                message.ForeColor = incomplete ? Ink : Color.FromArgb(152, 57, 37);
            }
            html.Enabled = jpg.Enabled = current != null;
        }

        private void Export(bool photo)
        {
            if (current == null) return;
            using (var picker = new SaveFileDialog {
                Title = "另存报告到原始记录文件夹以外",
                FileName = current.Title + (photo ? ".jpg" : ".html"),
                Filter = photo ? "JPEG 图片 (*.jpg;*.jpeg)|*.jpg;*.jpeg" : "网页 (*.html)|*.html",
                AddExtension = true, DefaultExt = photo ? "jpg" : "html",
                OverwritePrompt = false, RestoreDirectory = true
            })
            {
                if (picker.ShowDialog(this) != DialogResult.OK) return;
                try
                {
                    string extension = Path.GetExtension(picker.FileName).ToLowerInvariant();
                    if (photo ? extension != ".jpg" && extension != ".jpeg" : extension != ".html")
                        throw new InvalidDataException("文件扩展名和所选报告格式不符。");
                    Report.Save(current, picker.FileName);
                    MessageBox.Show(this, "已保存到" + Environment.NewLine + picker.FileName,
                        "报告已保存", MessageBoxButtons.OK, MessageBoxIcon.Information);
                }
                catch (Exception error) { Warn(error); }
            }
        }

        private void Warn(Exception error)
        {
            MessageBox.Show(this, error.Message, "操作未完成", MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
    }
}
