import argparse
import codecs
import csv
import ctypes
from datetime import datetime
import hashlib
import msvcrt
import os
from pathlib import Path
import queue
import struct
import subprocess
import tempfile
import threading
import time
import tkinter as tk
from tkinter import messagebox
import zipfile

try:
    import pythoncom
    import win32api
    import win32clipboard
    import win32con
    import win32event
    import win32file
    import win32gui

    from power_sensors import FIELDS, Meters
except ImportError as error:
    if __name__ == "__main__":
        messagebox.showerror("无法启动功耗助手", "请确认已安装 psutil、pywin32，且 power_sensors.py 在同一目录。\n" + str(error))
        raise SystemExit(1)
    raise

TITLE = "功耗助手"
HOME = Path(__file__).resolve().parent
FOLDER = HOME / "功耗记录"
INK, MUTED, TEAL, PAPER = "#152e39", "#556e79", "#006d62", "#f3f7f7"


def output_path(output=None):
    path = Path(output).absolute() if output else FOLDER / datetime.now().strftime("功耗_%Y%m%d_%H%M%S_%f.csv")
    if path.suffix.lower() != ".csv":
        raise ValueError("输出文件名应以 .csv 结尾。")
    if path.exists():
        raise FileExistsError(f"文件已存在，请换一个输出路径。\n{path}")
    path.parent.mkdir(exist_ok=True, parents=True)
    return path


def guarded_csv(path):
    # 在核验和改名期间拒绝其他写入者，允许读和改名。
    try:
        handle = win32file.CreateFile(str(path), win32con.GENERIC_READ,
                                      win32con.FILE_SHARE_READ | win32con.FILE_SHARE_DELETE,
                                      None, win32con.OPEN_EXISTING, 0, None)
    except win32api.error as error:
        raise OSError("记录表已被移走、占用或无法读取，已停止扩列。") from error
    fd = msvcrt.open_osfhandle(int(handle), os.O_RDONLY | os.O_BINARY)
    handle.Detach()
    return os.fdopen(fd, "r", encoding="utf-8-sig", newline="")


class CsvWriter:
    """跟踪实际生成的 CSV 字节，只有扩列时才需读回整张表。"""

    def __init__(self, stream):
        self.stream = stream
        self.identity = os.fstat(stream.fileno())
        self.digest = hashlib.sha256(codecs.BOM_UTF8)
        self.writerow = csv.writer(self).writerow

    def write(self, text):
        self.stream.write(text)
        self.digest.update(text.encode("utf-8"))

    def check_path(self, path):
        if not self.identity.st_ino or not os.path.samestat(self.identity, path.lstat()):
            raise ValueError("记录表路径已指向其他文件，已停止扩列。")

    def verify(self, stream):
        info = os.fstat(stream.fileno())
        if not os.path.samestat(self.identity, info):
            raise ValueError("记录表被其他文件替换，已停止扩列。")
        if not info.st_size:
            raise ValueError("记录表已被清空，已停止扩列。")
        actual = hashlib.sha256()
        for chunk in iter(lambda: stream.buffer.read(1024 * 1024), b""):
            actual.update(chunk)
        if actual.digest() != self.digest.digest():
            raise ValueError("记录表内容已被其他程序改动，已停止扩列。")
        stream.seek(0)


class SensorLog:
    def __init__(self, path):
        self.path = path
        self.fields = list(FIELDS)
        self.known = set(FIELDS)
        self.output = None

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, traceback):
        if self.output is not None:
            self.output.close()

    def extend(self, additions):
        self.output.close()
        with guarded_csv(self.path) as previous:
            self.writer.verify(previous)
            rows = csv.reader(previous)
            header = next(rows, None)
            if header is None:
                raise ValueError("记录表没有表头，已停止扩列。")
            if header != self.fields:
                raise ValueError("记录表表头已被改动，已停止扩列。")
            stage = tempfile.NamedTemporaryFile(mode="w", encoding="utf-8-sig", newline="", dir=self.path.parent,
                                                suffix=".part", delete=False)
            temporary = Path(stage.name)
            candidate = CsvWriter(stage)
            try:
                with stage:
                    candidate.writerow(self.fields + additions)
                    blanks = [""] * len(additions)
                    for row in rows:
                        candidate.writerow(row + blanks)
                    stage.flush()
                    os.fsync(stage.fileno())
                self.install(temporary, candidate)
            finally:
                if temporary.exists() and os.path.samestat(candidate.identity, temporary.lstat()):
                    temporary.unlink()

    def install(self, temporary, candidate):
        # Windows 的 rename 拒绝覆盖同名文件。先保留旧表，再核对实际移走的文件，
        # 即使在两次改名之间有程序抢占路径，也不会用新表覆盖它。
        backup = temporary.with_suffix(".bak")
        original = self.writer
        with guarded_csv(temporary) as ready:
            candidate.verify(ready)
            original.check_path(self.path)
            self.path.rename(backup)
            try:
                original.check_path(backup)
                candidate.check_path(temporary)
                temporary.rename(self.path)
            except BaseException:
                try:
                    backup.rename(self.path)
                except OSError as error:
                    raise OSError(f"记录路径冲突，移出的文件已保留在 {backup}") from error
                raise
        try:
            self.output = self.path.open("r+", encoding="utf-8", newline="")
            candidate.verify(self.output)
            self.output.seek(0, os.SEEK_END)
            candidate.stream = self.output
            self.writer = candidate
        except Exception as error:
            raise OSError(f"新表无法继续写入，原表已保留在 {backup}") from error
        original.check_path(backup)
        backup.unlink()

    def append(self, row):
        additions = [name for name in row if name not in self.known]
        if self.output is None:
            self.output = self.path.open("x", newline="", encoding="utf-8-sig")
            self.writer = CsvWriter(self.output)
            self.writer.writerow(self.fields + additions)
        elif additions:
            self.extend(additions)
        elif os.fstat(self.output.fileno()).st_size != self.output.tell():
            raise ValueError("记录表长度已被其他程序改动。")
        self.fields.extend(additions)
        self.known.update(additions)
        self.writer.writerow(row.get(name) for name in self.fields)
        self.output.flush()
        os.fsync(self.output.fileno())


def record(path, stop, messages):
    initialized = False
    meters = None
    try:
        pythoncom.CoInitialize()
        initialized = True
        with SensorLog(path) as output:
            meters = Meters()
            due = time.monotonic() + 0.3
            count = 0
            while not stop.wait(max(0, due - time.monotonic())):
                stamp = datetime.now().isoformat(sep=" ", timespec="milliseconds")
                row = meters.sample()
                row["时间"] = stamp
                output.append(row)
                count += 1
                messages.put(("row", (count, {name: row.get(name) for name in FIELDS})))
                due = max(due + 1, time.monotonic() + 0.05)
    except Exception as error:
        messages.put(("error", str(error).strip() or type(error).__name__))
    finally:
        try:
            if meters:
                meters.close()
        finally:
            if initialized:
                pythoncom.CoUninitialize()
            messages.put(("done", None))


def file_drop(path):
    return struct.pack("<IiiII", 20, 0, 0, 0, 1) + (str(path) + "\0\0").encode("utf-16le")


def archive_csv(path):
    with tempfile.NamedTemporaryFile(dir=path.parent, suffix=".part", delete=False) as stage:
        temporary = Path(stage.name)
    try:
        with zipfile.ZipFile(temporary, "w", zipfile.ZIP_DEFLATED, compresslevel=4) as archive:
            archive.write(path, arcname=path.name)
        target = path.with_suffix(".zip")
        if target.exists():
            target = path.with_name(path.stem + "_" + str(time.time_ns()) + ".zip")
        temporary.rename(target)
        return target
    finally:
        temporary.unlink(missing_ok=True)


def reveal(path):
    subprocess.Popen([str(Path(os.environ["WINDIR"]) / "explorer.exe"), "/select,", str(path)])


class Recorder:
    def __init__(self, window, path):
        self.window = window
        self.stop = threading.Event()
        self.messages = queue.Queue()
        self.count = 0
        self.failure = ""
        self.hint = "需要更多指标时，请手动打开 HWiNFO 传感器并启用共享内存支持。"
        self.full_rows = 0
        self.max_sensors = 0
        self.finished = False
        self.closing = False
        self.copy_on_stop = False
        self.path = path
        window.title(TITLE)
        window.resizable(False, False)
        window.configure(bg=PAPER)
        window.protocol("WM_DELETE_WINDOW", self.close)
        panel = tk.Frame(window, bg=PAPER, padx=22, pady=18)
        panel.pack(fill="both", expand=True)

        def label(parent, title, size=10, color=INK, bold=False):
            return tk.Label(parent, text=title, bg=parent["bg"], fg=color, anchor="w", justify="left",
                            font=("Microsoft YaHei UI", size, "bold" if bold else "normal"))

        self.state = label(panel, "●  正在连接传感器", 14, TEAL, True)
        self.state.pack(anchor="w")
        self.status = label(panel, "约每秒保存一行  ·  本机 CSV", 10, MUTED)
        self.status.pack(anchor="w", pady=(3, 12))
        strip = tk.Frame(panel, bg="white", pady=12)
        strip.pack(fill="x")
        self.metrics = []
        for column, name in enumerate(("电量", "电池放电", "CPU 封装")):
            strip.columnconfigure(column, weight=1, uniform="value")
            label(strip, name, 9, MUTED).grid(row=0, column=column, sticky="w", padx=12)
            metric = label(strip, "—", 13, INK, True)
            metric.grid(row=1, column=column, sticky="w", padx=12)
            self.metrics.append(metric)
        self.source = label(panel, "等待 HWiNFO  ·  暂时只记录 Windows 基础指标", 9, "#995100", True)
        self.source.pack(anchor="w", pady=(12, 2))
        self.note = label(panel, self.hint, 9, MUTED)
        self.note.pack(anchor="w")
        label(panel, self.path.name, 9, MUTED).pack(anchor="w", pady=(2, 14))
        actions = tk.Frame(panel, bg=PAPER)
        actions.pack(fill="x")

        def button(title, callback, primary):
            return tk.Button(actions, text=title, command=callback, relief="flat", padx=14, pady=7,
                             cursor="hand2", font=("Microsoft YaHei UI", 10, "bold"), bd=0,
                             bg=TEAL if primary else "#dce9e9", fg="white" if primary else INK,
                             activebackground="#09594e", activeforeground="white")

        self.main = button("停止并复制文件", lambda: self.finish(copy=True), True)
        self.main.pack(side="left", fill="x", expand=True)
        self.main.configure(state="disabled")
        self.extra = button("停止并定位文件", self.finish, False)
        self.extra.configure(state="disabled")
        self.extra.pack(side="right", padx=(10, 0))
        self.pack_button = button("复制压缩包", self.compress, False)
        self.archive = None
        window.update_idletasks()
        width = max(window.winfo_reqwidth(), int(window.winfo_fpixels("1i") * 4.65))
        self.note.configure(wraplength=width - 52)
        window.update_idletasks()
        window.minsize(width, window.winfo_reqheight())
        self.worker = threading.Thread(target=record, args=(self.path, self.stop, self.messages), daemon=True)
        self.worker.start()
        self.window.after(100, self.refresh)

    def update_row(self, count, row):
        self.count = count
        sensors = row["传感器项数"]
        if sensors:
            self.full_rows += 1
            self.max_sensors = max(self.max_sensors, sensors)
        if count == 1 and not self.stop.is_set():
            self.main.configure(state="normal")
            self.extra.configure(state="normal")
        if self.stop.is_set():
            return
        self.state.configure(text="●  记录中  ·  " + (row.get("供电") or "未知供电"))
        self.status.configure(text=f"{row['时间'][11:19]}   /   {count} 条已写入磁盘")
        for widget, key, unit in zip(self.metrics, ("电量(%)", "电池放电(W)", "CPU封装(W)"), ("%", " W", " W")):
            value = row.get(key)
            widget.configure(text="—" if value is None else f"{round(value, 1):g}{unit}")
        shared = row["共享数据"]
        if sensors:
            self.source.configure(text=f"HWiNFO 已连接  ·  正在记录 {sensors} 项传感器", fg=TEAL)
        else:
            self.source.configure(text=f"HWiNFO {shared}  ·  当前仅 Windows 基础数据", fg="#995100")
        note = "包含每项的当前、最小、最大和平均值。" if sensors else self.hint
        self.note.configure(text=note if row["采样状态"] == "正常" else row["采样状态"])

    def refresh(self):
        while not self.messages.empty():
            kind, payload = self.messages.get_nowait()
            if kind == "row":
                self.update_row(*payload)
            elif kind == "error":
                self.failure = payload or "记录发生未知错误。"
            elif kind == "done":
                self.finished = True
                self.saved()
                return
        self.window.after(100, self.refresh)

    def finish(self, copy=False):
        self.copy_on_stop = copy
        self.stop.set()
        self.main.configure(state="disabled")
        self.extra.configure(state="disabled")
        self.state.configure(text="正在保存最后一条…")

    def saved(self):
        self.window.event_generate("<<RecordingStopped>>")
        if self.failure:
            self.state.configure(text="记录已中止", fg="#995100")
            self.status.configure(text=f"中止前曾写入 {self.count} 条，请检查磁盘上的文件。")
            self.source.configure(text="无法确认记录完整性，已停用复制和压缩。", fg="#995100")
            self.note.configure(text=self.failure)
            self.main.configure(text="复制 CSV", state="disabled")
            self.extra.configure(text="定位文件", state="normal", command=self.locate)
            messagebox.showerror("记录已中止", self.failure, parent=self.window)
            if self.closing or not self.count:
                self.window.destroy()
            return
        if self.closing or not self.count:
            self.window.destroy()
            return
        self.state.configure(text="已停止  ·  " + str(self.count) + " 条已保存")
        self.status.configure(text="请先核对数据再分享，传感器名称可能包含设备信息。")
        if self.full_rows:
            self.source.configure(text=f"HWiNFO  ·  最多 {self.max_sensors} 项  ·  {self.full_rows}/{self.count} 行含传感器", fg=TEAL)
            self.note.configure(text="已保存到本机，没有自动上传。")
        else:
            self.source.configure(text="本次没有收到 HWiNFO 数据，仅保存了 Windows 指标。", fg="#995100")
            self.note.configure(text=self.hint)
        self.main.configure(text="复制 CSV", command=self.copy, state="normal")
        self.extra.configure(text="定位文件", state="normal", command=self.locate)
        self.pack_button.pack(side="left", padx=(10, 0))
        if self.copy_on_stop:
            self.copy()
        else:
            self.locate()

    def locate(self):
        try:
            reveal(self.path)
        except OSError:
            messagebox.showinfo("文件位置", str(self.path), parent=self.window)

    def compress(self):
        if self.archive and self.archive.is_file():
            self.copy(self.archive)
            return
        self.pack_button.configure(state="disabled")
        self.note.configure(text="正在压缩，原始 CSV 会保留。")

        def pack():
            try:
                self.messages.put(("zip", archive_csv(self.path)))
            except Exception as error:
                self.messages.put(("zip_error", str(error)))

        def check():
            try:
                kind, result = self.messages.get_nowait()
            except queue.Empty:
                kind = None
            if kind not in ("zip", "zip_error"):
                self.window.after(100, check)
                return
            self.pack_button.configure(state="normal")
            if kind == "zip":
                self.archive = result
                self.copy(result)
            else:
                self.note.configure(text="压缩失败，仍可复制原始 CSV。")

        threading.Thread(target=pack, daemon=False).start()
        self.window.after(100, check)

    def copy(self, path=None):
        path = path or self.path
        try:
            if not path.is_file():
                raise FileNotFoundError()
            win32clipboard.OpenClipboard(self.window.winfo_id())
            try:
                win32clipboard.EmptyClipboard()
                win32clipboard.SetClipboardData(win32con.CF_HDROP, file_drop(path))
            finally:
                win32clipboard.CloseClipboard()
            self.note.configure(text=f"已复制 {path.suffix[1:].upper()} 文件，可在目标文件夹按 Ctrl + V 粘贴。")
        except (OSError, win32api.error):
            self.note.configure(text="复制失败，请点「定位文件」查看 CSV。")

    def close(self):
        if self.finished:
            self.window.destroy()
        else:
            self.closing = True
            self.finish()


def run():
    parser = argparse.ArgumentParser(description="约每秒记录一次功耗，默认在脚本旁的功耗记录目录新建 CSV。")
    parser.add_argument("--output", type=Path, metavar="FILE.csv", help="新建 CSV 文件的路径，不能覆盖已有文件")
    args = parser.parse_args()
    ctypes.windll.user32.SetProcessDPIAware()
    mutex = win32event.CreateMutex(None, False, r"Local\BatteryMonitor-PowerLog")
    if win32api.GetLastError() == 183:
        existing = win32gui.FindWindow(None, TITLE)
        if existing:
            win32gui.ShowWindow(existing, win32con.SW_RESTORE)
            try:
                win32gui.SetForegroundWindow(existing)
            except win32gui.error:
                win32gui.FlashWindow(existing, True)
        return
    window = tk.Tk()
    try:
        recorder = Recorder(window, output_path(args.output))

        def release_on_stop(event):
            result = "记录已中止" if recorder.failure else "已保存"
            window.title(result + "  ·  " + recorder.path.name)
            mutex.Close()

        window.bind("<<RecordingStopped>>", release_on_stop)
        window.mainloop()
        return 1 if recorder.failure else 0
    except Exception as error:
        messagebox.showerror("无法启动记录", str(error), parent=window)
        window.destroy()
        return 1
    finally:
        if int(mutex):
            mutex.Close()


if __name__ == "__main__":
    raise SystemExit(run())
