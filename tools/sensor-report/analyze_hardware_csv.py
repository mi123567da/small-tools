"""把 CSV 传感器日志汇总成 UTF-8 JSON。只读取指定的输入文件。"""

import argparse
import codecs
import csv
import io
import json
import math
import re
import statistics
from collections import Counter
from contextlib import closing
from dataclasses import dataclass, field
from datetime import datetime
from decimal import Decimal
from pathlib import Path


MISSING = {"", "-", "--", "—", "n/a", "na", "nan", "null", "none", "无", "缺测"}
FLAGS = {"yes": True, "no": False, "是": True, "否": False, "true": True, "false": False}
LINE_LIMIT = 10


def decode_cell(cell):
    """混合编码模式下，Latin-1 只用于无损地把原始字节交给 CSV 解析器。"""
    if cell.isascii():
        return cell
    raw = cell.encode("latin-1")
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError:
        return raw.decode("gb18030")


def read_rows(source, encoding):
    with source.open("rb") as raw:
        prefix = raw.read(2)
        raw.seek(0)
        if encoding == "auto" and prefix.startswith((codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE)):
            encoding = "utf-16"
        mixed = encoding == "auto"
        codec = "latin-1" if mixed else encoding
        marker = codecs.BOM_UTF8.decode("latin-1") if mixed else "\ufeff"
        with io.TextIOWrapper(raw, encoding=codec, newline="") as stream:
            start = stream.tell()
            first = next((line for line in stream if line.removeprefix(marker).strip()), "")
            delimiter = next((c for c in first if c in ",;\t"), ",")
            stream.seek(start)
            # 在解析首列引号之前去掉 BOM，兼容拼接日志中的重复表头。
            lines = (line.removeprefix(marker) for line in stream)
            reader = csv.reader(lines, delimiter=delimiter, strict=True)
            try:
                for row in reader:
                    if not row or (len(row) == 1 and not row[0].strip()):
                        continue
                    if mixed:
                        row = [decode_cell(cell) for cell in row]
                    if any("\ufffd" in cell for cell in row):
                        raise ValueError(f"第 {reader.line_num} 行含乱码替换符，请检查导出编码。")
                    yield reader.line_num, [cell.strip() for cell in row]
            except csv.Error as exc:
                raise ValueError(f"第 {reader.line_num} 行附近的 CSV 格式错误。") from exc


def timestamp(row, line):
    date = row[0]
    if "." in date:
        fmt = "%d.%m.%Y"
    else:
        fmt = "%Y-%m-%d"
        date = date.replace("/", "-")
    time = row[1].replace(",", ".")
    fmt += " %H:%M:%S.%f" if "." in time else " %H:%M:%S"
    try:
        return datetime.strptime(f"{date} {time}", fmt)
    except ValueError as exc:
        raise ValueError(f"第 {line} 行日期或时间无效。") from exc


@dataclass
class Numbers:
    count: int = 0
    total: Decimal = Decimal(0)
    first: float | None = None
    last: float | None = None
    minimum: float | None = None
    maximum: float | None = None
    max_count: int = 0
    max_lines: list[int] = field(default_factory=list)

    def add(self, value, line):
        if self.count == 0:
            self.first = value
        self.last = value
        self.count += 1
        self.total += Decimal(str(value))
        if self.minimum is None or value < self.minimum:
            self.minimum = value
        if self.maximum is None or value > self.maximum:
            self.maximum = value
            self.max_count = 0
            self.max_lines.clear()
        if value == self.maximum:
            self.max_count += 1
            if len(self.max_lines) < LINE_LIMIT:
                self.max_lines.append(line)

    def summary(self):
        return {
            "count": self.count, "min": self.minimum, "max": self.maximum,
            "mean": float(self.total / self.count) if self.count else None,
            "first": self.first, "last": self.last,
            "max_count": self.max_count, "max_source_lines": self.max_lines,
        }


class Column:
    def __init__(self, index, name):
        self.index = index
        self.name = name
        self.flag = bool(re.search(r"\[\s*(?:yes\s*/\s*no|是\s*/\s*否)\s*\]", name, re.I))
        self.numbers = Numbers()
        self.high = Numbers()
        self.counts = {"yes": 0, "no": 0}
        self.yes_lines = []
        self.missing = self.invalid = 0

    def observe(self, cell, line):
        token = cell.casefold()
        if token in MISSING:
            self.missing += 1
            return None

        if not self.numbers.count and token in FLAGS:
            self.flag = True
        if self.flag:
            if token in FLAGS or token in ("0", "1"):
                yes = FLAGS.get(token, token == "1")
                self.counts["yes" if yes else "no"] += 1
                if yes and len(self.yes_lines) < LINE_LIMIT:
                    self.yes_lines.append(line)
            else:
                self.invalid += 1
            return None

        try:
            number = float(token.replace(",", "."))
        except ValueError:
            number = None
        if number is None or not math.isfinite(number):
            self.invalid += 1
            return None
        self.numbers.add(number, line)
        return number

    def identity(self, hide_names):
        info = {"index_zero_based": self.index}
        if not hide_names:
            info["name"] = self.name
        return info

    def summary(self, hide_names):
        info = self.identity(hide_names)
        info.update(missing=self.missing, invalid=self.invalid)
        if self.flag:
            info.update(counts=self.counts, yes_source_lines=self.yes_lines)
        else:
            info.update(self.numbers.summary())
        return info


def find_load_column(header, label):
    if label is None:
        return None
    if label.isdecimal():
        index = int(label)
        if 2 <= index < len(header) and header[index]:
            return index
    elif label:
        matches = [i for i, name in enumerate(header) if i >= 2 and name == label]
        if len(matches) == 1:
            return matches[0]
        if matches:
            raise ValueError("负载列存在重名，请改用从 0 开始的列号。")
    raise ValueError("找不到指定的负载列，请检查列名或列号。")


def summarize(rows, load_label, threshold, hide_names):
    _, header = next(rows, (None, []))
    labels = [cell.casefold() for cell in header[:2]]
    if len(header) < 3 or labels not in (["date", "time"], ["日期", "时间"]):
        raise ValueError("表头前两列应为 Date,Time 或 日期,时间，后面至少有一列传感器。")

    columns = [Column(i, name) for i, name in enumerate(header) if i >= 2]
    load = find_load_column(header, load_label)
    start = last = run_start = None
    intervals, runs = [], []
    observations = high_samples = repeated_headers = 0
    after_header = False
    footer_line = None

    for line, row in rows:
        if footer_line is not None:
            raise ValueError(f"第 {footer_line} 行疑似设备尾行，但后面还有内容。")
        if row == header:
            repeated_headers += 1
            after_header = True
            continue
        # 设备尾行可能含序列号和未加引号的逗号，不保留其内容。
        if after_header and row[:2] == ["", ""]:
            footer_line = line
            continue
        after_header = False
        if any(row[len(header):]):
            raise ValueError(f"第 {line} 行有多余字段，请检查分隔符和引号。")
        row.extend([""] * (len(header) - len(row)))
        now = timestamp(row, line)
        if last is not None:
            if now <= last:
                raise ValueError(f"第 {line} 行时间重复或倒序，请检查日志。")
            intervals.append((now - last).total_seconds())
        else:
            start = now
        last = now
        observations += 1

        values = [col.observe(row[col.index], line) for col in columns]
        value = values[load - 2] if load is not None else None
        if value is None or value < threshold:
            run_start = None
            continue
        high_samples += 1
        for col, sample in zip(columns, values):
            if sample is not None:
                col.high.add(sample, line)
        if run_start is None:
            run_start = now
            runs.append({"start": now.isoformat(), "first_source_line": line, "samples": 0})
        runs[-1]["samples"] += 1
        runs[-1].update(end=now.isoformat(), last_source_line=line,
                        span_seconds_between_samples=(now - run_start).total_seconds())

    if not observations:
        raise ValueError("没有可统计的采样行。")
    if load is not None and columns[load - 2].flag:
        raise ValueError("负载列应为数值列，不能使用是非状态列。")
    ignored = {col.index for col in columns if not col.name and col.missing == observations}
    active = [col for col in columns if col.index not in ignored]
    if not active:
        raise ValueError("没有可以汇总的传感器列。")
    numeric = [col for col in active if not col.flag]
    duplicates = Counter(name for name in header if name)
    return {
        "observations": observations, "columns_including_trailing_blank": len(header),
        "start": start.isoformat(), "end": last.isoformat(),
        "span_seconds": (last - start).total_seconds(),
        "sampling_interval_seconds": {
            "min": min(intervals), "mean": statistics.mean(intervals),
            "median": statistics.median(intervals), "max": max(intervals),
        } if intervals else None,
        "structural_notes": {
            "duplicate_header_count": repeated_headers, "device_footer_line": footer_line,
            "ignored_blank_indices": sorted(ignored),
            "duplicate_name_count": sum(n > 1 for n in duplicates.values()),
            "missing_cells": sum(col.missing for col in active),
            "invalid_cells": sum(col.invalid for col in active),
        },
        "numeric_columns": [c.summary(hide_names) for c in numeric],
        "flag_columns": [c.summary(hide_names) for c in active if c.flag],
        "high_load_definition": {
            "index_zero_based": load, "at_least": threshold,
        } if load is not None else None,
        "high_load_samples": high_samples, "high_load_runs": runs,
        "high_load_statistics": [
            {**c.identity(hide_names), **c.high.summary()} for c in numeric
        ] if high_samples else [],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("csv", type=Path, help="输入 CSV 路径")
    parser.add_argument("-o", "--output", required=True, type=Path, help="新建 JSON 路径，拒绝覆盖")
    parser.add_argument("--encoding", choices=("auto", "utf-8", "gb18030", "gbk", "utf-16"),
                        default="auto", help="输入编码，默认自动处理")
    parser.add_argument("--load-column", help="负载列名或从 0 开始的列号，默认不分析高负载")
    parser.add_argument("--threshold", type=float, help="高负载下限，含边界，默认 95")
    parser.add_argument("--hide-names", action="store_true", help="报告仅用列号标识传感器")
    args = parser.parse_args()
    if args.threshold is not None:
        if args.load_column is None or not math.isfinite(args.threshold):
            parser.error("--threshold 需要同时指定 --load-column，阈值必须为有限数值。")
    threshold = args.threshold if args.threshold is not None else 95
    try:
        with closing(read_rows(args.csv, args.encoding)) as rows:
            report = summarize(rows, args.load_column, threshold, args.hide_names)
        data = json.dumps(report, ensure_ascii=False, indent=2, allow_nan=False)
        with args.output.open("x", encoding="utf-8", newline="\n") as out:
            out.write(data + "\n")
    except FileExistsError:
        parser.exit(1, "输出文件已存在，请换一个新文件名。\n")
    except UnicodeError:
        parser.exit(1, "日志解码失败，请检查文件编码或指定 --encoding。\n")
    except OSError as exc:
        parser.exit(1, f"文件读写失败，请检查路径、目录和权限（错误号 {exc.errno}）。\n")
    except ValueError as exc:
        parser.exit(1, f"无法汇总。{exc}\n")
    notes = report["structural_notes"]
    print(f"已汇总 {report['observations']} 次采样，缺测 {notes['missing_cells']} 项，"
          f"无效 {notes['invalid_cells']} 项。")


if __name__ == "__main__":
    main()
