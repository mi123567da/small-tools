using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Globalization;
using System.Windows.Forms;

namespace DailyWeight
{
    internal enum ChartRange
    {
        Days7 = 7,
        Days14 = 14,
        Days30 = 30,
        All = 0
    }

    internal sealed class WeightChartPanel : Control
    {
        private static readonly Color CardBg = Color.White;
        private static readonly Color CardBorder = Color.FromArgb(0xDC, 0xE3, 0xF0);
        private static readonly Color Ink = Color.FromArgb(0x1A, 0x1F, 0x2F);
        private static readonly Color MutedInk = Color.FromArgb(0x54, 0x60, 0x79);
        private static readonly Color AxisInk = Color.FromArgb(0x7C, 0x88, 0x9E);
        private static readonly Color GridLine = Color.FromArgb(0xE8, 0xED, 0xF5);
        private static readonly Color Accent = Color.FromArgb(0x32, 0x49, 0xA4);
        private static readonly Color AccentSoft = Color.FromArgb(0xE8, 0xEE, 0xFA);
        private static readonly Color MeanLineColor = Color.FromArgb(0x3B, 0x9A, 0x8C);
        private static readonly Color PreviewColor = Color.FromArgb(0x4A, 0x6F, 0xE3);
        private static readonly Color DownColor = Color.FromArgb(0x1F, 0x8A, 0x5B);
        private static readonly Color UpColor = Color.FromArgb(0xB9, 0x4A, 0x3E);
        private static readonly Color PillHoverBg = Color.FromArgb(0xF1, 0xF4, 0xFA);
        private static readonly Color TooltipBg = Color.FromArgb(242, 0x1E, 0x24, 0x33);

        private readonly float scale;
        private readonly List<WeightEntry> allEntries;
        private readonly RectangleF[] pillBounds = new RectangleF[4];
        private readonly ChartRange[] pillRanges = new ChartRange[]
        {
            ChartRange.Days7,
            ChartRange.Days14,
            ChartRange.Days30,
            ChartRange.All
        };
        private readonly string[] pillLabels = new string[] { "7天", "14天", "30天", "全部" };

        private ChartRange selectedRange = ChartRange.Days30;
        private bool hasPreview;
        private decimal previewKg;
        private int hoverIndex = -1;
        private int forcedHoverIndex = -1;
        private int hoverPillIndex = -1;

        private struct RenderedPoint
        {
            public DateTime Date;
            public decimal Kg;
            public double? Mean7;
            public PointF Screen;
            public bool IsPreview;
            public decimal? DeltaFromPrev;
        }

        private readonly List<RenderedPoint> renderedPoints = new List<RenderedPoint>();
        private RectangleF currentPlotRect;

        public WeightChartPanel(List<WeightEntry> entries, float scale)
        {
            this.scale = scale;
            allEntries = entries ?? new List<WeightEntry>();

            SetStyle(
                ControlStyles.OptimizedDoubleBuffer |
                ControlStyles.AllPaintingInWmPaint |
                ControlStyles.UserPaint |
                ControlStyles.ResizeRedraw,
                true);
            BackColor = Color.FromArgb(0xF5, 0xF7, 0xFB);
            TabStop = false;
        }

        public void SetPreviewToday(decimal kg)
        {
            if (kg <= 0m)
            {
                ClearPreviewToday();
                return;
            }
            if (hasPreview && previewKg == kg)
            {
                return;
            }
            hasPreview = true;
            previewKg = kg;
            Invalidate();
        }

        public void ClearPreviewToday()
        {
            if (!hasPreview)
            {
                return;
            }
            hasPreview = false;
            previewKg = 0m;
            Invalidate();
        }

        internal void SetForcedHoverIndex(int index)
        {
            forcedHoverIndex = index;
            Invalidate();
        }

        protected override void OnMouseMove(MouseEventArgs e)
        {
            base.OnMouseMove(e);

            int newPill = -1;
            for (int i = 0; i < pillBounds.Length; i++)
            {
                if (pillBounds[i].Contains(e.Location))
                {
                    newPill = i;
                    break;
                }
            }

            int newHover = -1;
            if (newPill < 0 && renderedPoints.Count > 0 && currentPlotRect.Width > 0f && currentPlotRect.Height > 0f)
            {
                RectangleF expanded = new RectangleF(
                    currentPlotRect.X - 18f * scale,
                    currentPlotRect.Y - 12f * scale,
                    currentPlotRect.Width + 36f * scale,
                    currentPlotRect.Height + 24f * scale);
                if (expanded.Contains(e.Location))
                {
                    float bestDist = float.MaxValue;
                    int bestIdx = -1;
                    for (int i = 0; i < renderedPoints.Count; i++)
                    {
                        float dx = Math.Abs(e.X - renderedPoints[i].Screen.X);
                        if (dx < bestDist)
                        {
                            bestDist = dx;
                            bestIdx = i;
                        }
                    }

                    float hitThreshold = renderedPoints.Count == 1
                        ? 40f * scale
                        : Math.Max(28f * scale, currentPlotRect.Width / Math.Max(2f, renderedPoints.Count));
                    if (bestIdx >= 0 && bestDist <= hitThreshold)
                    {
                        newHover = bestIdx;
                    }
                }
            }

            Cursor = newPill >= 0 ? Cursors.Hand : Cursors.Default;
            if (newPill != hoverPillIndex || newHover != hoverIndex)
            {
                hoverPillIndex = newPill;
                hoverIndex = newHover;
                Invalidate();
            }
        }

        protected override void OnMouseLeave(EventArgs e)
        {
            base.OnMouseLeave(e);
            if (hoverPillIndex != -1 || hoverIndex != -1)
            {
                hoverPillIndex = -1;
                hoverIndex = -1;
                Cursor = Cursors.Default;
                Invalidate();
            }
        }

        protected override void OnMouseDown(MouseEventArgs e)
        {
            base.OnMouseDown(e);
            if (e.Button != MouseButtons.Left)
            {
                return;
            }
            for (int i = 0; i < pillBounds.Length; i++)
            {
                if (pillBounds[i].Contains(e.Location))
                {
                    if (selectedRange != pillRanges[i])
                    {
                        selectedRange = pillRanges[i];
                        hoverIndex = -1;
                        forcedHoverIndex = -1;
                        Invalidate();
                    }
                    return;
                }
            }
        }

        private float S(float v)
        {
            return v * scale;
        }

        private List<WeightEntry> GetVisibleEntries()
        {
            List<WeightEntry> visible = new List<WeightEntry>();
            if (allEntries.Count == 0)
            {
                return visible;
            }
            // 预览以今天为截止日，全部范围也要排除未来记录。清除预览后仍可查看原始历史。
            DateTime latestDate = hasPreview ? DateTime.Today : allEntries[allEntries.Count - 1].Date;
            for (int i = 0; i < allEntries.Count; i++)
            {
                DateTime date = allEntries[i].Date;
                if (date > latestDate) continue;
                if (selectedRange == ChartRange.All || (latestDate - date).Days < (int)selectedRange)
                    visible.Add(allEntries[i]);
            }
            return visible;
        }

        private bool ShouldAppendPreview()
        {
            if (!hasPreview || previewKg <= 0m)
            {
                return false;
            }
            DateTime today = DateTime.Today;
            for (int i = allEntries.Count - 1; i >= 0; i--)
            {
                if (allEntries[i].Date == today)
                {
                    return false;
                }
            }
            return true;
        }

        private double? ComputeRollingMean7(DateTime targetDate, bool includePreview, decimal todayKg)
        {
            DateTime start = targetDate < DateTime.MinValue.AddDays(6) ? DateTime.MinValue : targetDate.AddDays(-6);
            // 图表均值使用 double 累加，避免多个有效 decimal 相加超出其取值范围。
            double sum = 0.0;
            int count = 0;
            for (int i = 0; i < allEntries.Count; i++)
            {
                DateTime d = allEntries[i].Date;
                if (d >= start && d <= targetDate)
                {
                    sum += (double)allEntries[i].Kg;
                    count++;
                }
            }
            if (includePreview && DateTime.Today >= start && DateTime.Today <= targetDate)
            {
                sum += (double)todayKg;
                count++;
            }
            if (count <= 0)
            {
                return null;
            }
            return sum / count;
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);

            Graphics g = e.Graphics;
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;
            g.PixelOffsetMode = PixelOffsetMode.HighQuality;

            RectangleF cardRect = new RectangleF(0.5f, 0.5f, Math.Max(1f, Width - 1.5f), Math.Max(1f, Height - 1.5f));
            float radius = S(12f);

            using (GraphicsPath cardPath = CreateRoundedRectPath(cardRect, radius))
            {
                using (SolidBrush bgBrush = new SolidBrush(CardBg))
                {
                    g.FillPath(bgBrush, cardPath);
                }
                using (Pen borderPen = new Pen(CardBorder, 1f))
                {
                    g.DrawPath(borderPen, cardPath);
                }
            }

            List<WeightEntry> visibleReal = GetVisibleEntries();
            bool appendPreview = ShouldAppendPreview();
            bool showMeanLine = visibleReal.Count >= 4;

            // 先布局右上角时间范围胶囊，拿到左侧可用空间以防摘要重叠
            float pillsLeft = DrawRangePills(g);
            float headerRightLimit = pillsLeft - S(14f);
            DrawHeaderLeft(g, visibleReal, showMeanLine, headerRightLimit);

            float topBarHeight = S(66f);
            float plotLeft = S(54f);
            float plotRight = Width - S(26f);
            float plotTop = topBarHeight + S(28f);
            float plotBottom = Height - S(36f);
            currentPlotRect = new RectangleF(
                plotLeft,
                plotTop,
                Math.Max(10f, plotRight - plotLeft),
                Math.Max(10f, plotBottom - plotTop));

            renderedPoints.Clear();

            if (visibleReal.Count == 0 && !appendPreview)
            {
                using (Font emptyFont = new Font("Microsoft YaHei UI", 10.5f))
                using (SolidBrush emptyBrush = new SolidBrush(AxisInk))
                using (StringFormat sf = new StringFormat())
                {
                    sf.Alignment = StringAlignment.Center;
                    sf.LineAlignment = StringAlignment.Center;
                    g.DrawString("暂无历史记录，保存今天后将展示体重变化折线图", emptyFont, emptyBrush, currentPlotRect, sf);
                }
                return;
            }

            // 组装绘制点序列（真实历史点 + 可选实时预览点）
            for (int i = 0; i < visibleReal.Count; i++)
            {
                RenderedPoint rp = new RenderedPoint();
                rp.Date = visibleReal[i].Date;
                rp.Kg = visibleReal[i].Kg;
                rp.IsPreview = false;
                rp.Mean7 = showMeanLine ? ComputeRollingMean7(rp.Date, false, 0m) : null;
                rp.DeltaFromPrev = i > 0 ? (decimal?)(visibleReal[i].Kg - visibleReal[i - 1].Kg) : FindPreviousRealDelta(visibleReal[i].Date, visibleReal[i].Kg);
                renderedPoints.Add(rp);
            }

            if (appendPreview)
            {
                RenderedPoint pp = new RenderedPoint();
                pp.Date = DateTime.Today;
                pp.Kg = previewKg;
                pp.IsPreview = true;
                pp.Mean7 = showMeanLine ? ComputeRollingMean7(pp.Date, true, previewKg) : null;
                pp.DeltaFromPrev = FindPreviousRealDelta(pp.Date, pp.Kg);
                renderedPoints.Add(pp);
            }

            // 计算 Y 轴范围
            double dataMin = double.MaxValue;
            double dataMax = double.MinValue;
            for (int i = 0; i < renderedPoints.Count; i++)
            {
                double val = (double)renderedPoints[i].Kg;
                if (val < dataMin) dataMin = val;
                if (val > dataMax) dataMax = val;
                if (renderedPoints[i].Mean7.HasValue)
                {
                    double mv = renderedPoints[i].Mean7.Value;
                    if (mv < dataMin) dataMin = mv;
                    if (mv > dataMax) dataMax = mv;
                }
            }

            double yMin;
            double yMax;
            double yStep;
            ComputeNiceYScale(dataMin, dataMax, out yMin, out yMax, out yStep);

            // 绘制 Y 轴单位 "kg" 与水平网格线
            DrawYAxisAndGrid(g, topBarHeight, yMin, yMax, yStep);

            // 映射坐标
            DateTime xMinDate = renderedPoints[0].Date;
            DateTime xMaxDate = renderedPoints[renderedPoints.Count - 1].Date;
            double totalDays = (xMaxDate - xMinDate).TotalDays;

            for (int i = 0; i < renderedPoints.Count; i++)
            {
                RenderedPoint rp = renderedPoints[i];
                float sx;
                if (renderedPoints.Count == 1 || totalDays <= 0.0001)
                {
                    sx = currentPlotRect.Left + currentPlotRect.Width * 0.5f;
                }
                else
                {
                    double ratio = (rp.Date - xMinDate).TotalDays / totalDays;
                    sx = currentPlotRect.Left + (float)(ratio * currentPlotRect.Width);
                }

                double yRatio = ((double)rp.Kg - yMin) / Math.Max(0.0001, yMax - yMin);
                float sy = currentPlotRect.Bottom - (float)(yRatio * currentPlotRect.Height);
                rp.Screen = new PointF(sx, sy);
                renderedPoints[i] = rp;
            }

            // 绘制 X 轴日期标签
            DrawXAxisLabels(g);

            // 拆出真实点与预览点
            int realCount = appendPreview ? renderedPoints.Count - 1 : renderedPoints.Count;

            // 面积渐变填充（仅真实折线，至少 2 个点）
            if (realCount >= 2)
            {
                using (GraphicsPath areaPath = new GraphicsPath())
                {
                    areaPath.AddLine(renderedPoints[0].Screen.X, currentPlotRect.Bottom, renderedPoints[0].Screen.X, renderedPoints[0].Screen.Y);
                    for (int i = 1; i < realCount; i++)
                    {
                        areaPath.AddLine(renderedPoints[i - 1].Screen, renderedPoints[i].Screen);
                    }
                    areaPath.AddLine(renderedPoints[realCount - 1].Screen.X, renderedPoints[realCount - 1].Screen.Y, renderedPoints[realCount - 1].Screen.X, currentPlotRect.Bottom);
                    areaPath.CloseFigure();

                    RectangleF gradRect = new RectangleF(
                        currentPlotRect.X,
                        currentPlotRect.Y,
                        Math.Max(1f, currentPlotRect.Width),
                        Math.Max(1f, currentPlotRect.Height));
                    using (LinearGradientBrush areaBrush = new LinearGradientBrush(
                        gradRect,
                        Color.FromArgb(36, Accent.R, Accent.G, Accent.B),
                        Color.FromArgb(0, Accent.R, Accent.G, Accent.B),
                        LinearGradientMode.Vertical))
                    {
                        g.FillPath(areaBrush, areaPath);
                    }
                }
            }

            // 7 日滚动均值虚线
            if (showMeanLine && realCount >= 2)
            {
                List<PointF> meanPts = new List<PointF>();
                for (int i = 0; i < realCount; i++)
                {
                    if (renderedPoints[i].Mean7.HasValue)
                    {
                        double mv = renderedPoints[i].Mean7.Value;
                        double ratio = (mv - yMin) / Math.Max(0.0001, yMax - yMin);
                        float my = currentPlotRect.Bottom - (float)(ratio * currentPlotRect.Height);
                        meanPts.Add(new PointF(renderedPoints[i].Screen.X, my));
                    }
                }
                if (meanPts.Count >= 2)
                {
                    using (Pen meanPen = new Pen(MeanLineColor, S(1.6f)))
                    {
                        meanPen.DashPattern = new float[] { 4f, 3f };
                        meanPen.LineJoin = LineJoin.Round;
                        g.DrawLines(meanPen, meanPts.ToArray());
                    }
                }
            }

            // 主折线（真实点）
            if (realCount >= 2)
            {
                PointF[] mainPts = new PointF[realCount];
                for (int i = 0; i < realCount; i++)
                {
                    mainPts[i] = renderedPoints[i].Screen;
                }
                using (Pen linePen = new Pen(Accent, S(2.3f)))
                {
                    linePen.LineJoin = LineJoin.Round;
                    linePen.StartCap = LineCap.Round;
                    linePen.EndCap = LineCap.Round;
                    g.DrawLines(linePen, mainPts);
                }
            }

            // 实时预览虚线连接
            if (appendPreview && realCount >= 1)
            {
                PointF p1 = renderedPoints[realCount - 1].Screen;
                PointF p2 = renderedPoints[renderedPoints.Count - 1].Screen;
                using (Pen previewPen = new Pen(PreviewColor, S(2.0f)))
                {
                    previewPen.DashPattern = new float[] { 4f, 3f };
                    previewPen.StartCap = LineCap.Round;
                    previewPen.EndCap = LineCap.Round;
                    g.DrawLine(previewPen, p1, p2);
                }
            }

            int activeHover = forcedHoverIndex >= 0 && forcedHoverIndex < renderedPoints.Count
                ? forcedHoverIndex
                : hoverIndex;

            // 绘制数据点
            float dotRadius = S(3.3f);
            for (int i = 0; i < realCount; i++)
            {
                PointF pt = renderedPoints[i].Screen;
                bool isLastReal = (i == realCount - 1) && !appendPreview;
                if (isLastReal)
                {
                    float glowR = S(7.5f);
                    using (SolidBrush glowBrush = new SolidBrush(Color.FromArgb(42, Accent.R, Accent.G, Accent.B)))
                    {
                        g.FillEllipse(glowBrush, pt.X - glowR, pt.Y - glowR, glowR * 2f, glowR * 2f);
                    }
                    float lastR = S(4.2f);
                    using (SolidBrush accentBrush = new SolidBrush(Accent))
                    {
                        g.FillEllipse(accentBrush, pt.X - lastR, pt.Y - lastR, lastR * 2f, lastR * 2f);
                    }
                    float innerR = S(1.6f);
                    using (SolidBrush whiteBrush = new SolidBrush(Color.White))
                    {
                        g.FillEllipse(whiteBrush, pt.X - innerR, pt.Y - innerR, innerR * 2f, innerR * 2f);
                    }
                }
                else
                {
                    using (SolidBrush whiteBrush = new SolidBrush(Color.White))
                    using (Pen dotPen = new Pen(Accent, S(1.8f)))
                    {
                        g.FillEllipse(whiteBrush, pt.X - dotRadius, pt.Y - dotRadius, dotRadius * 2f, dotRadius * 2f);
                        g.DrawEllipse(dotPen, pt.X - dotRadius, pt.Y - dotRadius, dotRadius * 2f, dotRadius * 2f);
                    }
                }
            }

            // 最新真实点静态数值小标（无预览且未悬停在末尾附近时显示）
            if (realCount > 0 && !appendPreview && activeHover < 0)
            {
                bool preferBelow = realCount >= 2 && renderedPoints[realCount - 2].Screen.Y < renderedPoints[realCount - 1].Screen.Y;
                DrawEndPointBadge(g, renderedPoints[realCount - 1].Screen, renderedPoints[realCount - 1].Kg.ToString("0.##", CultureInfo.InvariantCulture), Accent, preferBelow);
            }

            // 实时输入预览点与标签
            if (appendPreview)
            {
                RenderedPoint pp = renderedPoints[renderedPoints.Count - 1];
                float pr = S(4.6f);
                float pGlow = S(8.5f);
                using (SolidBrush glowBrush = new SolidBrush(Color.FromArgb(42, PreviewColor.R, PreviewColor.G, PreviewColor.B)))
                {
                    g.FillEllipse(glowBrush, pp.Screen.X - pGlow, pp.Screen.Y - pGlow, pGlow * 2f, pGlow * 2f);
                }
                using (SolidBrush whiteBrush = new SolidBrush(Color.White))
                using (Pen pPen = new Pen(PreviewColor, S(2.2f)))
                {
                    g.FillEllipse(whiteBrush, pp.Screen.X - pr, pp.Screen.Y - pr, pr * 2f, pr * 2f);
                    g.DrawEllipse(pPen, pp.Screen.X - pr, pp.Screen.Y - pr, pr * 2f, pr * 2f);
                }
                bool preferBelow = realCount >= 1 && renderedPoints[realCount - 1].Screen.Y < pp.Screen.Y;
                DrawEndPointBadge(g, pp.Screen, "今天 " + pp.Kg.ToString("0.##", CultureInfo.InvariantCulture), PreviewColor, preferBelow);
            }

            // 鼠标悬停指示线与 Tooltip
            if (activeHover >= 0 && activeHover < renderedPoints.Count)
            {
                DrawHoverTooltip(g, activeHover);
            }
        }

        private decimal? FindPreviousRealDelta(DateTime date, decimal currentKg)
        {
            for (int i = allEntries.Count - 1; i >= 0; i--)
            {
                if (allEntries[i].Date < date)
                {
                    return currentKg - allEntries[i].Kg;
                }
            }
            return null;
        }

        private float DrawRangePills(Graphics g)
        {
            float pillHeight = S(26f);
            float padX = S(Width < S(450) ? 5f : 11f);
            float gap = S(5f);
            float top = S(16f);
            float rightEdge = Width - S(Width < S(400) ? 10 : 20);

            using (Font normalFont = new Font("Microsoft YaHei UI", 8.8f))
            using (Font boldFont = new Font("Microsoft YaHei UI", 8.8f, FontStyle.Bold))
            {
                float[] widths = new float[pillLabels.Length];
                float totalWidth = 0f;
                for (int i = 0; i < pillLabels.Length; i++)
                {
                    SizeF sz = g.MeasureString(pillLabels[i], boldFont);
                    widths[i] = (float)Math.Ceiling(sz.Width) + padX * 2f;
                    totalWidth += widths[i];
                }
                totalWidth += gap * (pillLabels.Length - 1);

                float x = rightEdge - totalWidth;
                float leftMost = x;

                for (int i = 0; i < pillLabels.Length; i++)
                {
                    RectangleF rect = new RectangleF(x, top, widths[i], pillHeight);
                    pillBounds[i] = rect;
                    bool isSelected = selectedRange == pillRanges[i];
                    bool isHover = hoverPillIndex == i;

                    if (isSelected || isHover)
                    {
                        using (GraphicsPath p = CreateRoundedRectPath(rect, S(6f)))
                        using (SolidBrush b = new SolidBrush(isSelected ? AccentSoft : PillHoverBg))
                        {
                            g.FillPath(b, p);
                        }
                    }

                    using (SolidBrush tb = new SolidBrush(isSelected ? Accent : (isHover ? Ink : MutedInk)))
                    using (StringFormat sf = new StringFormat())
                    {
                        sf.Alignment = StringAlignment.Center;
                        sf.LineAlignment = StringAlignment.Center;
                        g.DrawString(pillLabels[i], isSelected ? boldFont : normalFont, tb, rect, sf);
                    }

                    x += widths[i] + gap;
                }

                return leftMost;
            }
        }

        private void DrawHeaderLeft(Graphics g, List<WeightEntry> visibleReal, bool showMeanLine, float rightLimit)
        {
            float left = S(22f);
            float titleTop = S(15f);

            float legendX;
            using (Font titleFont = new Font("Microsoft YaHei UI", 12.5f, FontStyle.Bold))
            using (SolidBrush inkBrush = new SolidBrush(Ink))
            {
                string title = "体重变化";
                g.DrawString(title, titleFont, inkBrush, left, titleTop);
                SizeF titleSize = g.MeasureString(title, titleFont);
                legendX = left + titleSize.Width + S(12f);
            }

            // 迷你图例
            using (Font legendFont = new Font("Microsoft YaHei UI", 8.5f))
            using (SolidBrush mutedBrush = new SolidBrush(MutedInk))
            {
                float lineY = titleTop + S(10f);
                if (legendX + S(62f) < rightLimit)
                {
                    using (Pen p = new Pen(Accent, S(2.2f)))
                    {
                        g.DrawLine(p, legendX, lineY, legendX + S(14f), lineY);
                    }
                    g.DrawString("每日", legendFont, mutedBrush, legendX + S(18f), titleTop + S(3f));
                    legendX += S(54f);
                }

                if (showMeanLine && legendX + S(76f) < rightLimit)
                {
                    using (Pen mp = new Pen(MeanLineColor, S(1.8f)))
                    {
                        mp.DashPattern = new float[] { 3.5f, 2.5f };
                        g.DrawLine(mp, legendX, lineY, legendX + S(14f), lineY);
                    }
                    g.DrawString("7日均值", legendFont, mutedBrush, legendX + S(18f), titleTop + S(3f));
                }
            }

            // 统计摘要行
            float subTop = S(46f);
            rightLimit = Width - S(12);
            if (visibleReal.Count == 0)
            {
                using (Font subFont = new Font("Microsoft YaHei UI", 9.0f))
                using (SolidBrush mutedBrush = new SolidBrush(MutedInk))
                {
                    string message = allEntries.Count == 0 ? "记录首笔体重后将自动生成趋势统计" : "此时段内暂无已保存的记录";
                    g.DrawString(message, subFont, mutedBrush, left, subTop);
                }
                return;
            }

            WeightEntry first = visibleReal[0];
            WeightEntry latest = visibleReal[visibleReal.Count - 1];
            decimal minKg = first.Kg;
            decimal maxKg = first.Kg;
            for (int i = 1; i < visibleReal.Count; i++)
            {
                if (visibleReal[i].Kg < minKg) minKg = visibleReal[i].Kg;
                if (visibleReal[i].Kg > maxKg) maxKg = visibleReal[i].Kg;
            }

            decimal diff = latest.Kg - first.Kg;
            string latestText = "最新 " + latest.Kg.ToString("0.##", CultureInfo.InvariantCulture) + " kg";
            string deltaPrefix = "  ·  变化 ";
            string deltaValue = (diff > 0m ? "+" : string.Empty) + diff.ToString("0.##", CultureInfo.InvariantCulture) + " kg";
            Color deltaColor = diff < 0m ? DownColor : (diff > 0m ? UpColor : MutedInk);

            double? mean7Latest = visibleReal.Count >= 3 ? ComputeRollingMean7(latest.Date, false, 0m) : null;
            string meanText = mean7Latest.HasValue
                ? "  ·  7日均 " + mean7Latest.Value.ToString("0.0", CultureInfo.InvariantCulture) + " kg"
                : string.Empty;
            string rangeText = "  ·  范围 " + minKg.ToString("0.##", CultureInfo.InvariantCulture) + "–" + maxKg.ToString("0.##", CultureInfo.InvariantCulture) + " kg";

            using (Font subFont = new Font("Microsoft YaHei UI", 9.0f))
            using (Font subBoldFont = new Font("Microsoft YaHei UI", 9.0f, FontStyle.Bold))
            using (SolidBrush inkBrush = new SolidBrush(Ink))
            using (SolidBrush mutedBrush = new SolidBrush(MutedInk))
            using (SolidBrush deltaBrush = new SolidBrush(deltaColor))
            {
                float curX = left;
                curX += DrawSegment(g, latestText, subBoldFont, inkBrush, curX, subTop, rightLimit);
                if (visibleReal.Count >= 2)
                {
                    curX += DrawSegment(g, deltaPrefix, subFont, mutedBrush, curX, subTop, rightLimit);
                    curX += DrawSegment(g, deltaValue, subBoldFont, deltaBrush, curX, subTop, rightLimit);
                }
                if (meanText.Length > 0)
                {
                    curX += DrawSegment(g, meanText, subFont, mutedBrush, curX, subTop, rightLimit);
                }
                if (visibleReal.Count >= 2)
                {
                    DrawSegment(g, rangeText, subFont, mutedBrush, curX, subTop, rightLimit);
                }
            }
        }

        private float DrawSegment(Graphics g, string text, Font font, Brush brush, float x, float y, float maxX)
        {
            SizeF sz = g.MeasureString(text, font, 1000, StringFormat.GenericTypographic);
            if (x + sz.Width > maxX)
            {
                return 0f;
            }
            g.DrawString(text, font, brush, x, y, StringFormat.GenericTypographic);
            return sz.Width;
        }

        private static void ComputeNiceYScale(double dataMin, double dataMax, out double yMin, out double yMax, out double step)
        {
            double span = dataMax - dataMin;
            if (span < 0.2)
            {
                double mid = (dataMin + dataMax) * 0.5;
                yMin = Math.Floor((mid - 1.0) * 2.0) / 2.0;
                yMax = Math.Ceiling((mid + 1.0) * 2.0) / 2.0;
                step = 0.5;
                return;
            }

            double paddedMin = dataMin - span * 0.16;
            double paddedMax = dataMax + span * 0.16;
            double rawStep = (paddedMax - paddedMin) / 4.0;

            double[] steps = new double[] { 0.5, 1.0, 2.0, 5.0, 10.0, 20.0 };
            step = steps[steps.Length - 1];
            for (int i = 0; i < steps.Length; i++)
            {
                if (rawStep <= steps[i])
                {
                    step = steps[i];
                    break;
                }
            }

            yMin = Math.Floor(paddedMin / step) * step;
            yMax = Math.Ceiling(paddedMax / step) * step;
            if (yMax - yMin < step * 2.0)
            {
                yMax = yMin + step * 2.0;
            }
        }

        private void DrawYAxisAndGrid(Graphics g, float topBarHeight, double yMin, double yMax, double step)
        {
            using (Font axisFont = new Font("Microsoft YaHei UI", 8.5f))
            using (SolidBrush axisBrush = new SolidBrush(AxisInk))
            using (Pen gridPen = new Pen(GridLine, 1f))
            using (StringFormat rightFmt = new StringFormat())
            {
                gridPen.DashPattern = new float[] { 3f, 3f };
                rightFmt.Alignment = StringAlignment.Far;
                rightFmt.LineAlignment = StringAlignment.Center;

                g.DrawString("kg", axisFont, axisBrush, new RectangleF(S(6f), topBarHeight + S(2f), currentPlotRect.Left - S(14f), S(16f)), rightFmt);

                int count = (int)Math.Round((yMax - yMin) / step);
                if (count < 2) count = 2;
                if (count > 8) count = 8;

                string fmt = step < 1.0 ? "0.0" : "0.#";
                for (int i = 0; i <= count; i++)
                {
                    double val = yMin + i * step;
                    double ratio = (val - yMin) / Math.Max(0.0001, yMax - yMin);
                    float y = currentPlotRect.Bottom - (float)(ratio * currentPlotRect.Height);

                    g.DrawLine(gridPen, currentPlotRect.Left, y, currentPlotRect.Right, y);
                    RectangleF labelRect = new RectangleF(S(6f), y - S(10f), currentPlotRect.Left - S(14f), S(20f));
                    g.DrawString(val.ToString(fmt, CultureInfo.InvariantCulture), axisFont, axisBrush, labelRect, rightFmt);
                }
            }
        }

        private void DrawXAxisLabels(Graphics g)
        {
            if (renderedPoints.Count == 0)
            {
                return;
            }

            using (Font axisFont = new Font("Microsoft YaHei UI", 8.5f))
            using (SolidBrush axisBrush = new SolidBrush(AxisInk))
            using (StringFormat centerFmt = new StringFormat())
            {
                centerFmt.Alignment = StringAlignment.Center;
                centerFmt.LineAlignment = StringAlignment.Near;

                float y = currentPlotRect.Bottom + S(9f);
                List<int> indices = new List<int>();
                if (renderedPoints.Count == 1)
                {
                    indices.Add(0);
                }
                else
                {
                    float minGap = S(58f);
                    int lastIdx = renderedPoints.Count - 1;
                    float lastX = renderedPoints[lastIdx].Screen.X;

                    indices.Add(0);
                    float prevAcceptedX = renderedPoints[0].Screen.X;

                    for (int i = 1; i < lastIdx; i++)
                    {
                        float x = renderedPoints[i].Screen.X;
                        if (x - prevAcceptedX >= minGap && lastX - x >= minGap)
                        {
                            indices.Add(i);
                            prevAcceptedX = x;
                        }
                    }

                    if (lastX - prevAcceptedX >= S(42f))
                    {
                        indices.Add(lastIdx);
                    }
                    else if (indices.Count > 1)
                    {
                        indices[indices.Count - 1] = lastIdx;
                    }
                    else
                    {
                        indices.Add(lastIdx);
                    }
                }

                float halfLabel = S(24f);
                for (int k = 0; k < indices.Count; k++)
                {
                    int idx = indices[k];
                    string txt = renderedPoints[idx].IsPreview
                        ? "今天"
                        : renderedPoints[idx].Date.ToString("MM-dd", CultureInfo.InvariantCulture);
                    float cx = renderedPoints[idx].Screen.X;
                    if (cx - halfLabel < S(12f))
                    {
                        cx = S(12f) + halfLabel;
                    }
                    if (cx + halfLabel > Width - S(10f))
                    {
                        cx = Width - S(10f) - halfLabel;
                    }
                    RectangleF r = new RectangleF(cx - halfLabel, y, halfLabel * 2f, S(20f));
                    g.DrawString(txt, axisFont, axisBrush, r, centerFmt);
                }
            }
        }

        private void DrawEndPointBadge(Graphics g, PointF pt, string text, Color color, bool preferBelow)
        {
            using (Font badgeFont = new Font("Microsoft YaHei UI", 8.5f, FontStyle.Bold))
            {
                SizeF sz = g.MeasureString(text, badgeFont);
                float bw = sz.Width + S(10f);
                float bh = sz.Height + S(4f);
                float bx = pt.X - bw * 0.5f;
                float by = preferBelow ? (pt.Y + S(12f)) : (pt.Y - bh - S(12f));

                if (bx + bw > currentPlotRect.Right + S(10f))
                {
                    bx = currentPlotRect.Right + S(10f) - bw;
                }
                if (bx < currentPlotRect.Left)
                {
                    bx = currentPlotRect.Left;
                }
                if (preferBelow && by + bh > currentPlotRect.Bottom - S(4f))
                {
                    by = pt.Y - bh - S(12f);
                }
                else if (!preferBelow && by < currentPlotRect.Top - S(12f))
                {
                    by = pt.Y + S(12f);
                }

                RectangleF rect = new RectangleF(bx, by, bw, bh);
                using (GraphicsPath p = CreateRoundedRectPath(rect, S(5f)))
                using (SolidBrush bg = new SolidBrush(Color.FromArgb(245, 255, 255, 255)))
                using (Pen border = new Pen(Color.FromArgb(90, color.R, color.G, color.B), 1f))
                using (SolidBrush tb = new SolidBrush(color))
                using (StringFormat sf = new StringFormat())
                {
                    sf.Alignment = StringAlignment.Center;
                    sf.LineAlignment = StringAlignment.Center;
                    g.FillPath(bg, p);
                    g.DrawPath(border, p);
                    g.DrawString(text, badgeFont, tb, rect, sf);
                }
            }
        }

        private void DrawHoverTooltip(Graphics g, int index)
        {
            RenderedPoint rp = renderedPoints[index];

            // 纵向参考虚线
            using (Pen guidePen = new Pen(Color.FromArgb(0xC2, 0xCD, 0xE0), 1f))
            {
                guidePen.DashPattern = new float[] { 3f, 3f };
                g.DrawLine(guidePen, rp.Screen.X, currentPlotRect.Top, rp.Screen.X, currentPlotRect.Bottom);
            }

            // 放大高亮点
            Color ptColor = rp.IsPreview ? PreviewColor : Accent;
            float outerR = S(8.5f);
            float innerR = S(5.0f);
            using (SolidBrush glow = new SolidBrush(Color.FromArgb(55, ptColor.R, ptColor.G, ptColor.B)))
            using (SolidBrush core = new SolidBrush(ptColor))
            using (Pen whiteRing = new Pen(Color.White, S(2f)))
            {
                g.FillEllipse(glow, rp.Screen.X - outerR, rp.Screen.Y - outerR, outerR * 2f, outerR * 2f);
                g.FillEllipse(core, rp.Screen.X - innerR, rp.Screen.Y - innerR, innerR * 2f, innerR * 2f);
                g.DrawEllipse(whiteRing, rp.Screen.X - innerR, rp.Screen.Y - innerR, innerR * 2f, innerR * 2f);
            }

            string[] weekNames = new string[] { "周日", "周一", "周二", "周三", "周四", "周五", "周六" };
            string dateStr = rp.Date.ToString("yyyy-MM-dd", CultureInfo.InvariantCulture) + " " + weekNames[(int)rp.Date.DayOfWeek] + (rp.IsPreview ? " (预览)" : string.Empty);
            string weightStr = "体重  " + rp.Kg.ToString("0.##", CultureInfo.InvariantCulture) + " kg";
            string deltaStr;
            Color deltaColor;
            if (!rp.DeltaFromPrev.HasValue)
            {
                deltaStr = "较上次  首条记录";
                deltaColor = Color.FromArgb(0xCB, 0xD5, 0xE1);
            }
            else
            {
                decimal d = rp.DeltaFromPrev.Value;
                deltaStr = "较上次  " + (d > 0m ? "+" : string.Empty) + d.ToString("0.##", CultureInfo.InvariantCulture) + " kg";
                deltaColor = d < 0m
                    ? Color.FromArgb(0x6E, 0xE7, 0xB7)
                    : (d > 0m ? Color.FromArgb(0xFC, 0xA5, 0xA5) : Color.FromArgb(0xCB, 0xD5, 0xE1));
            }
            string meanStr = rp.Mean7.HasValue
                ? "7日均值  " + rp.Mean7.Value.ToString("0.0", CultureInfo.InvariantCulture) + " kg"
                : null;

            using (Font dateFont = new Font("Microsoft YaHei UI", 8.5f))
            using (Font mainFont = new Font("Microsoft YaHei UI", 10.0f, FontStyle.Bold))
            using (Font subFont = new Font("Microsoft YaHei UI", 8.8f))
            {
                float padX = S(12f);
                float padY = S(9f);
                float lineGap = S(3f);

                SizeF s1 = g.MeasureString(dateStr, dateFont);
                SizeF s2 = g.MeasureString(weightStr, mainFont);
                SizeF s3 = g.MeasureString(deltaStr, subFont);
                SizeF s4 = meanStr != null ? g.MeasureString(meanStr, subFont) : SizeF.Empty;

                float tipW = Math.Max(Math.Max(s1.Width, s2.Width), Math.Max(s3.Width, s4.Width)) + padX * 2f;
                float tipH = padY * 2f + s1.Height + lineGap + s2.Height + lineGap + s3.Height + (meanStr != null ? lineGap + s4.Height : 0f);

                float tipX = rp.Screen.X + S(14f);
                if (tipX + tipW > Width - S(12f))
                {
                    tipX = rp.Screen.X - S(14f) - tipW;
                }
                if (tipX < S(12f))
                {
                    tipX = S(12f);
                }

                float tipY = rp.Screen.Y - tipH * 0.5f;
                if (tipY < currentPlotRect.Top)
                {
                    tipY = currentPlotRect.Top;
                }
                if (tipY + tipH > currentPlotRect.Bottom)
                {
                    tipY = Math.Max(currentPlotRect.Top, currentPlotRect.Bottom - tipH);
                }

                RectangleF tipRect = new RectangleF(tipX, tipY, tipW, tipH);
                using (GraphicsPath p = CreateRoundedRectPath(tipRect, S(8f)))
                using (SolidBrush bg = new SolidBrush(TooltipBg))
                {
                    g.FillPath(bg, p);
                }

                float cy = tipY + padY;
                float cx = tipX + padX;
                using (SolidBrush dateBrush = new SolidBrush(Color.FromArgb(0xA9, 0xB6, 0xCE)))
                using (SolidBrush whiteBrush = new SolidBrush(Color.White))
                using (SolidBrush deltaBrush = new SolidBrush(deltaColor))
                using (SolidBrush meanBrush = new SolidBrush(Color.FromArgb(0x8C, 0xD8, 0xCE)))
                {
                    g.DrawString(dateStr, dateFont, dateBrush, cx, cy);
                    cy += s1.Height + lineGap;
                    g.DrawString(weightStr, mainFont, whiteBrush, cx, cy);
                    cy += s2.Height + lineGap;
                    g.DrawString(deltaStr, subFont, deltaBrush, cx, cy);
                    if (meanStr != null)
                    {
                        cy += s3.Height + lineGap;
                        g.DrawString(meanStr, subFont, meanBrush, cx, cy);
                    }
                }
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
