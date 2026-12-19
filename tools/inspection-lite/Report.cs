using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Drawing.Text;
using System.IO;
using System.Net;
using System.Text;

namespace InspectionLite
{
    internal static class Report
    {
        internal const string Footer = "CPU 分数取三轮平均值。功耗仅供参考。缺失的读数不按零处理。";

        internal static string Settings(Record item)
        {
            return item.Gpu.Width + " × " + item.Gpu.Height + "  ·  " + item.Gpu.RequestedSeconds + " 秒";
        }

        private static string Conditions(Comparison report)
        {
            return report.Headers[1] + "  " + Settings(report.First) + "      /      "
                + report.Headers[2] + "  " + Settings(report.Second);
        }

        internal static void Save(Comparison report, string path)
        {
            string file = Record.LocalPath(path, newReport: true);
            string ext = Path.GetExtension(file).ToLowerInvariant();
            if (ext != ".html" && ext != ".jpg" && ext != ".jpeg")
                throw new InvalidDataException("报告文件名须以 .html、.jpg 或 .jpeg 结尾。");
            foreach (Record record in new[] { report.First, report.Second })
            {
                if (record.Archive == null) continue;
                string folder = record.Archive.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
                if (file.StartsWith(folder, StringComparison.OrdinalIgnoreCase))
                    throw new IOException("请将报告保存到两份原始记录的文件夹以外。");
            }
            // 临时文件与目标同目录。完整写入后再移动，遇到重名时保留旧文件。
            string pending = Path.Combine(Path.GetDirectoryName(file), Path.GetRandomFileName());
            bool created = false;
            try
            {
                using (var stream = new FileStream(pending, FileMode.CreateNew, FileAccess.Write, FileShare.None))
                {
                    created = true;
                    if (ext == ".html")
                    {
                        byte[] text = Encoding.UTF8.GetBytes(Html(report));
                        stream.Write(text, 0, text.Length);
                    }
                    else Jpeg(report, stream);
                }
                File.Move(pending, file);
                created = false;
            }
            finally
            {
                if (created) File.Delete(pending);
            }
        }

        private static string Html(Comparison report)
        {
            string title = WebUtility.HtmlEncode(report.Title);
            var body = new StringBuilder("<!doctype html><html lang='zh-CN'><meta charset='utf-8'>");
            body.Append("<meta name='viewport' content='width=device-width,initial-scale=1'><title>").Append(title);
            body.Append(@"</title><style>
body{margin:0 auto;padding:4vw;max-width:960px;color:#15304b;font:16px/1.65 system-ui,sans-serif}
h1{margin:0;color:#12344b;font-size:1.7rem}p{color:#425970}main{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
th,td{padding:14px 12px;text-align:right;border-bottom:1px solid #d8e3ea}
th:first-child{text-align:left}thead{background:#143852;color:white}
tbody tr:nth-child(even){background:#f1f6f8}td:last-child{font-weight:700}
.gain{color:#006b51}.loss{color:#983925}
@media(max-width:600px){body{font-size:14px}th,td{padding:9px 4px;font-size:13px}}
@media print{thead{color:black;background:white}tr{break-inside:avoid}main{overflow:visible}}
</style><body><h1>").Append(title).Append("</h1><p>");
            body.Append(WebUtility.HtmlEncode(Conditions(report))).Append("</p><p>")
                .Append(WebUtility.HtmlEncode(report.Note)).Append("</p><main><table><thead><tr>");
            foreach (string header in report.Headers)
                body.Append("<th scope='col'>").Append(WebUtility.HtmlEncode(header)).Append("</th>");
            body.Append("</tr></thead><tbody>");
            foreach (var row in report.Rows)
            {
                string style = row.Direction == 1 ? "gain" : row.Direction == -1 ? "loss" : "";
                body.Append("<tr><th scope='row'>").Append(WebUtility.HtmlEncode(row.Cells[0])).Append("</th>");
                for (int i = 1; i < row.Cells.Length; i++)
                    body.Append(i == 3 ? "<td class='" + style + "'>" : "<td>")
                        .Append(WebUtility.HtmlEncode(row.Cells[i])).Append("</td>");
                body.Append("</tr>");
            }
            return body.Append("</tbody></table></main><p>").Append(Footer).Append("</p></body></html>").ToString();
        }

        private static void Jpeg(Comparison report, Stream output)
        {
            const int width = 1600, pad = 64, rowHeight = 100, top = 304;
            int[] columns = { pad, 426, 712, 998, width - pad };
            int bottom = top + report.Rows.Count * rowHeight;
            var family = SystemFonts.MessageBoxFont.FontFamily;
            using (var picture = new Bitmap(width, bottom + 118))
            using (var canvas = Graphics.FromImage(picture))
            using (var title = new Font(family, 48, FontStyle.Bold, GraphicsUnit.Pixel))
            using (var body = new Font(family, 29, FontStyle.Regular, GraphicsUnit.Pixel))
            using (var small = new Font(family, 24, FontStyle.Regular, GraphicsUnit.Pixel))
            using (var navy = new SolidBrush(Color.FromArgb(20, 56, 82)))
            using (var muted = new SolidBrush(Color.FromArgb(66, 89, 112)))
            using (var pale = new SolidBrush(Color.FromArgb(241, 246, 248)))
            using (var gain = new SolidBrush(Color.FromArgb(0, 107, 81)))
            using (var loss = new SolidBrush(Color.FromArgb(152, 57, 37)))
            using (var format = new StringFormat { LineAlignment = StringAlignment.Center })
            {
                canvas.Clear(Color.White);
                canvas.TextRenderingHint = TextRenderingHint.AntiAliasGridFit;
                canvas.DrawString(report.Title, title, navy, pad, 34);
                canvas.DrawString(Conditions(report), small, muted, pad, 112);
                canvas.DrawString(report.Note, small, muted, pad, 160);
                canvas.FillRectangle(navy, pad, top - 80, width - 2 * pad, 80);
                for (int i = -1; i < report.Rows.Count; i++)
                {
                    int y = i < 0 ? top - 80 : top + i * rowHeight;
                    if (i >= 0 && i % 2 == 0) canvas.FillRectangle(pale, pad, y, width - 2 * pad, rowHeight);
                    var row = i < 0 ? null : report.Rows[i];
                    for (int c = 0; c < 4; c++)
                    {
                        string value = row == null ? report.Headers[c] : row.Cells[c];
                        Brush brush = row == null ? Brushes.White : navy;
                        if (row != null && c == 3 && row.Direction != 0) brush = row.Direction > 0 ? gain : loss;
                        var bounds = new RectangleF(columns[c] + 18, y, columns[c + 1] - columns[c] - 36, i < 0 ? 80 : rowHeight);
                        if (canvas.MeasureString(value, body, (int)bounds.Width, format).Height > bounds.Height)
                            throw new InvalidDataException("数值太长，请导出网页查看完整结果。");
                        canvas.DrawString(value, body, brush, bounds, format);
                    }
                }
                canvas.DrawLine(Pens.LightGray, pad, bottom, width - pad, bottom);
                canvas.DrawString(Footer, small, muted, pad, bottom + 38);
                picture.Save(output, ImageFormat.Jpeg);
            }
        }
    }
}
