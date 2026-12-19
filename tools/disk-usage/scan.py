"""按指定目录汇总文件大小。仅访问目录项和文件元数据。"""

import argparse
import heapq
import json
import os
from pathlib import Path, PureWindowsPath
import stat
import sys


# Windows 重解析点、脱机文件以及访问时需要从云端取回的占位项。
REPARSE = 0x400
OFFLINE_OR_RECALL = 0x1000 | 0x40000 | 0x400000


class UsageError(Exception):
    """可直接展示给使用者的诊断，消息中不含本机路径。"""


class Parser(argparse.ArgumentParser):
    def error(self, message):
        # argparse 的默认诊断可能回显含绝对路径的参数。
        self.exit(2, "请指定一个目录并检查选项，运行 scan.py --help 查看用法。\n")


def local_drive(anchor):
    import ctypes

    get_type = ctypes.WinDLL("kernel32").GetDriveTypeW
    get_type.argtypes = [ctypes.c_wchar_p]
    get_type.restype = ctypes.c_uint
    return get_type(anchor) in {2, 3, 5, 6}  # 可移动介质、本地盘、光盘、内存盘


def local_path(raw):
    if not raw.strip() or raw.replace("\\", "/").startswith("//"):
        raise UsageError("请使用本地路径，不支持网络路径或设备路径。")
    path = Path(raw)
    if path.drive and not path.root:
        raise UsageError("请使用完整路径或相对路径。")
    path = Path(os.path.abspath(path))
    if os.name == "nt":
        if path.drive.startswith("\\\\") or not local_drive(path.anchor):
            raise UsageError("请使用本地磁盘上的路径。")
        for part in path.parts[1:]:
            reserved = (os.path.isreserved(part) if hasattr(os.path, "isreserved")
                        else PureWindowsPath(part).is_reserved())
            if ":" in part or part.endswith((" ", ".")) or reserved:
                raise UsageError("路径包含设备名、数据流或无效名称。")
    return path


def excluded_paths(values):
    result = set()
    for value in values:
        path = Path(value)
        if (not path.parts or path.anchor or PureWindowsPath(value).anchor
                or ".." in path.parts):
            raise UsageError("--exclude 需要相对于目标目录的子路径，不能包含 ..。")
        result.add(path)
    return result


def skip_reason(info):
    attrs = getattr(info, "st_file_attributes", 0)
    if stat.S_ISLNK(info.st_mode) or attrs & REPARSE:
        return "links"
    if attrs & OFFLINE_OR_RECALL:
        return "offline"
    if not (stat.S_ISDIR(info.st_mode) or stat.S_ISREG(info.st_mode)):
        return "other"
    return None


def check_directory(path):
    # 确认每一级后才检查下一级，避免解析链接后意外进入别处。
    for current in (*reversed(path.parents), path):
        info = current.lstat()
        if skip_reason(info) or not stat.S_ISDIR(info.st_mode):
            raise UsageError("目录必须已存在，路径中不能含链接、重解析点或脱机项。")
    return info.st_dev


def entry_info(entry):
    info = entry.stat(follow_symlinks=False)
    # Windows 目录项的缓存信息没有可靠的硬链接数和文件 ID。
    if os.name == "nt" and stat.S_ISREG(info.st_mode) and not skip_reason(info):
        return os.lstat(entry.path)
    return info


def walk(root, excluded, skipped, error_paths):
    """逐个返回成功打开的目录和普通文件，不跟随链接。"""
    device = check_directory(root)

    def note_error(relative):
        skipped["errors"] += 1
        if len(error_paths) < 10:
            error_paths.append(relative.as_posix())

    pending = [Path(".")]
    while pending:
        directory = pending.pop()
        try:
            # 入栈后目录可能已被替换，打开前再次检查。
            current = (root / directory).lstat()
            reason = skip_reason(current)
            if reason or not stat.S_ISDIR(current.st_mode) or current.st_dev != device:
                skipped[reason or "other"] += 1
                continue
            with os.scandir(root / directory) as entries:
                yield directory, current
                for entry in entries:
                    relative = directory / entry.name
                    if relative in excluded:
                        skipped["excluded"] += 1
                        continue
                    try:
                        info = entry_info(entry)
                    except OSError:
                        note_error(relative)
                        continue
                    reason = skip_reason(info)
                    if reason:
                        skipped[reason] += 1
                    elif stat.S_ISDIR(info.st_mode):
                        pending.append(relative)
                    elif info.st_dev != device:
                        skipped["other"] += 1
                    else:
                        yield relative, info
        except OSError:
            if not directory.parts:
                raise
            note_error(directory)


def scan(root, excluded, top):
    skipped = dict(excluded=0, links=0, offline=0, other=0, errors=0)
    report = dict(directories=0, files=0, bytes=0, unique_files=0, unique_bytes=0,
                  skipped=skipped, error_paths=[])
    groups = {".": dict(path=".", files=0, bytes=0)}
    seen_links = set()

    def files():
        for relative, info in walk(root, excluded, skipped, report["error_paths"]):
            parts = relative.parts
            if stat.S_ISDIR(info.st_mode):
                report["directories"] += 1
                if len(parts) == 1:
                    groups[parts[0]] = dict(path=parts[0], files=0, bytes=0)
                continue

            group = parts[0] if len(parts) > 1 else "."
            for totals in (report, groups[group]):
                totals["files"] += 1
                totals["bytes"] += info.st_size
            duplicate = False
            if info.st_nlink > 1 and info.st_ino:
                identity = (info.st_dev, info.st_ino)
                duplicate = identity in seen_links
                seen_links.add(identity)
            if not duplicate:
                report["unique_files"] += 1
                report["unique_bytes"] += info.st_size
            yield -info.st_size, relative.as_posix()

    # 只保留前 N 项。相同大小按相对路径排序，结果不依赖目录枚举顺序。
    report["largest"] = [
        dict(path=name, bytes=-negative) for negative, name in heapq.nsmallest(top, files())
    ]
    if not groups["."]["files"]:
        del groups["."]
    report["groups"] = heapq.nsmallest(top, groups.values(), key=lambda row: (-row["bytes"], row["path"]))
    return report


def readable(size):
    for unit in ("B", "KiB", "MiB", "GiB", "TiB", "PiB"):
        if size < 1024 or unit == "PiB":
            return f"{size} B" if unit == "B" else f"{size:.2f} {unit}"
        size /= 1024


def render(report):
    def quoted(path):
        return json.dumps(path, ensure_ascii=False)

    s = report["skipped"]
    lines = [
        f"目录 {report['directories']} 个，文件 {report['files']} 个，合计 {report['bytes']} 字节",
        f"硬链接去重后 {report['unique_files']} 个文件，合计 {report['unique_bytes']} 字节",
        f"跳过：指定排除 {s['excluded']}，链接或重解析点 {s['links']}，"
        f"脱机 {s['offline']}，其他 {s['other']}，读取失败 {s['errors']}",
    ]
    if report["groups"]:
        lines.append("\n一级目录排行（. 只含根目录直属文件）")
        for row in report["groups"]:
            lines.append(f"{readable(row['bytes']):>12}  {row['files']:>6} 个  {quoted(row['path'])}")
    if report["largest"]:
        lines.append("\n文件排行")
        for row in report["largest"]:
            lines.append(f"{readable(row['bytes']):>12}  {quoted(row['path'])}")
    if s["errors"]:
        lines.append("\n结果不完整，以下路径读取失败（最多列出 10 项）")
        lines.extend(quoted(path) for path in report["error_paths"])
    return "\n".join(lines)


def main():
    parser = Parser(prog="scan.py", description=__doc__, allow_abbrev=False)
    parser.add_argument("directory", metavar="目录", help="要统计的本地子目录")
    parser.add_argument("--exclude", action="append", default=[], metavar="子路径",
                        help="跳过指定文件或目录，路径相对扫描目录，可重复使用")
    parser.add_argument("--top", type=int, default=10, metavar="N", help="每个排行保留前 N 项，默认 10")
    parser.add_argument("--json", action="store_true", help="使用 JSON 格式")
    parser.add_argument("--output", metavar="文件", help="新建 UTF-8 报告，默认仅打印")
    args = parser.parse_args()
    try:
        if args.top < 1:
            raise UsageError("--top 必须是正整数。")
        root = local_path(args.directory)
        if root == root.parent:
            raise UsageError("请指定一个子目录，不能扫描整个卷。")
        excluded = excluded_paths(args.exclude)
        output = None
        if args.output is not None:
            output = local_path(args.output)
            check_directory(output.parent)
            if os.path.lexists(output):
                raise UsageError("输出路径已存在，请指定新文件。")
        report = scan(root, excluded, args.top)
        body = json.dumps(report, ensure_ascii=False, indent=2) if args.json else render(report)
        if output is None:
            print(body)
        else:
            with output.open("x", encoding="utf-8", errors="backslashreplace", newline="\n") as stream:
                stream.write(body + "\n")
        return 1 if report["skipped"]["errors"] else 0
    except UsageError as exc:
        print(exc, file=sys.stderr)
    except (OSError, ValueError):
        print("无法读取目录或写入报告，请检查路径、权限和可用空间。", file=sys.stderr)
    return 2


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="backslashreplace")
    raise SystemExit(main())
