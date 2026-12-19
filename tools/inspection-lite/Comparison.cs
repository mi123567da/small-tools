using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;

namespace InspectionLite
{
    internal sealed class Comparison
    {
        internal sealed class Row
        {
            internal string[] Cells;
            internal int Direction;
        }

        internal readonly List<Row> Rows = new List<Row>();
        internal readonly string[] Headers;
        internal readonly string Title;
        internal readonly string Note;
        internal readonly Record First, Second;
        private readonly bool cleaning;

        internal Comparison(Record first, Record second, bool cleaning)
        {
            if (first == null || second == null) throw new InvalidDataException("请选择两份完整的验机记录。");
            if (first.IsExample != second.IsExample) throw new InvalidDataException("请用自己的记录替换两份示例。");
            if (first.RecordId == second.RecordId) throw new InvalidDataException("两份记录编号相同，请更换其中一份。");
            if (cleaning && !first.SameSetup(second))
                throw new InvalidDataException("设备、工具版本或测试参数不同。可切换到“全部对比”查看数值。");
            if (cleaning && first.Time >= second.Time)
                throw new InvalidDataException("清灰前的记录应当更早。请核对时间或交换两份记录。");

            First = first;
            Second = second;
            this.cleaning = cleaning;
            Title = (first.IsExample ? "模拟示例 · " : "") + (cleaning ? "清灰前后对比" : "验机记录对比");
            Headers = new[] { "项目", cleaning ? "清灰前" : "记录 A", cleaning ? "清灰后" : "记录 B", "变化" };

            Add("CPU 单核均分", "分", first.Cpu.SingleCoreIterations, second.Cpu.SingleCoreIterations, 1, 0.03);
            Add("CPU 多核均分", "分", first.Cpu.MultiCoreIterations, second.Cpu.MultiCoreIterations, 1, 0);
            Add("GPU 平均帧率", "FPS", first.Gpu.AvgFps, second.Gpu.AvgFps, 1, 0);
            Add("GPU 平均温度", "℃", first.Gpu.AverageTemperatureC, second.Gpu.AverageTemperatureC, -1, 0);
            Note = cleaning
                ? (Rows.Count == 0 ? "没有符合条件的改善项。" : "") + "仅列改善项，单核须提升超过 3%。请核对电源、性能模式和环境。"
                : "以 A 为基准。请留意两次测试的设备和条件是否一致。";
            Add("GPU 平均功耗", "W", first.Gpu.AveragePowerW, second.Gpu.AveragePowerW, 0, 0);
        }

        private static string Value(double? number, string unit)
        {
            return number.HasValue && Record.Positive(number.Value)
                ? number.Value.ToString("0.0", CultureInfo.InvariantCulture) + " " + unit
                : "未获取";
        }

        private void Add(string label, string unit, double? a, double? b, int better, double threshold)
        {
            string change = "数据不全";
            int direction = 0;
            if (a.HasValue && b.HasValue && Record.Positive(a.Value) && Record.Positive(b.Value))
            {
                double difference = b.Value - a.Value;
                direction = Math.Sign(difference) * better;
                if (cleaning && better != 0 && (direction <= 0 ||
                    (threshold > 0 && difference <= a.Value * threshold + 1e-9))) return;
                change = difference == 0 ? "持平" : difference.ToString("+0.0;-0.0;0.0", CultureInfo.InvariantCulture) + " " + unit;
                if (difference != 0 && better > 0)
                {
                    double percent = 100 * (difference / a.Value);
                    if (!Double.IsInfinity(percent))
                        change += "  (" + percent.ToString("+0.00;-0.00;0.00", CultureInfo.InvariantCulture) + "%)";
                }
            }
            else if (cleaning && better != 0) return;

            Rows.Add(new Row {
                Cells = new[] { label, Value(a, unit), Value(b, unit), change },
                Direction = direction
            });
        }
    }
}
