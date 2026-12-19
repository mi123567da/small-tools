"""查询 Windows 物理显示器亮度。标准输出为 JSON，诊断写入标准错误。"""

import ctypes as c
from ctypes import wintypes as w
import json
import sys


class PhysicalMonitor(c.Structure):
    _fields_ = [("handle", w.HANDLE), ("description", w.WCHAR * 128)]


def query(user32, dxva2):
    """Return successful readings and per-display diagnostics without exposing IDs."""
    callback_type = c.WINFUNCTYPE(w.BOOL, w.HANDLE, w.HDC, c.POINTER(w.RECT), w.LPARAM)
    count_ptr = c.POINTER(w.DWORD)
    monitors_ptr = c.POINTER(PhysicalMonitor)
    signatures = [
        (user32.EnumDisplayMonitors, [w.HDC, c.POINTER(w.RECT), callback_type, w.LPARAM]),
        (dxva2.GetNumberOfPhysicalMonitorsFromHMONITOR, [w.HANDLE, count_ptr]),
        (dxva2.GetPhysicalMonitorsFromHMONITOR, [w.HANDLE, w.DWORD, monitors_ptr]),
        (dxva2.GetMonitorBrightness, [w.HANDLE, count_ptr, count_ptr, count_ptr]),
        (dxva2.DestroyPhysicalMonitors, [w.DWORD, monitors_ptr]),
    ]
    for function, arguments in signatures:
        function.argtypes = arguments
        function.restype = w.BOOL

    rows, errors = [], []
    display = 0

    def check(function, message, *args):
        c.set_last_error(0)
        if function(*args):
            return True
        code = c.get_last_error()
        errors.append(message + (f"（Windows 错误码 {code}）" if code else ""))
        return False

    def read_display(handle):
        label = f"逻辑屏 {display}"
        count = w.DWORD()
        if not check(dxva2.GetNumberOfPhysicalMonitorsFromHMONITOR,
                     f"{label} 无法获取物理屏数量", handle, c.byref(count)):
            return
        if not count.value:
            errors.append(f"{label} 未找到物理屏")
            return
        monitors = (PhysicalMonitor * count.value)()
        if not check(dxva2.GetPhysicalMonitorsFromHMONITOR,
                     f"{label} 无法获取物理屏列表", handle, count, monitors):
            return
        try:
            for index, monitor in enumerate(monitors, 1):
                low, current, high = w.DWORD(), w.DWORD(), w.DWORD()
                if check(dxva2.GetMonitorBrightness,
                         f"{label} 的物理屏 {index} 未能读取亮度",
                         monitor.handle, c.byref(low), c.byref(current), c.byref(high)):
                    rows.append({
                        "display": display, "monitor": index,
                        "current": current.value, "minimum": low.value, "maximum": high.value,
                    })
        finally:
            check(dxva2.DestroyPhysicalMonitors, f"{label} 释放句柄失败", count, monitors)

    @callback_type
    def visit(handle, dc, rect, data):
        nonlocal display
        display += 1
        try:
            read_display(handle)
        except Exception:
            # ctypes callbacks must not let exceptions escape into the Win32 enumerator.
            errors.append(f"逻辑屏 {display} 查询异常，已跳过该屏")
        return True

    check(user32.EnumDisplayMonitors, "Windows 枚举显示器失败", None, None, visit, 0)
    if not rows:
        errors.append("未找到可读取亮度的物理屏。")
    if errors:
        errors.append("请检查连接和驱动，确认外屏已开启 DDC/CI。部分内屏仅提供 WMI 亮度接口。")
    return rows, errors


def main(args):
    if args:
        print("用法  python read_brightness.py\n只查询物理屏亮度，输出 JSON 数组。")
        return 0 if args in (["--help"], ["-h"]) else 2
    if sys.platform != "win32":
        rows, errors = [], ["此工具仅支持 Windows。"]
    else:
        try:
            rows, errors = query(c.WinDLL("user32", use_last_error=True),
                                 c.WinDLL("dxva2", use_last_error=True))
        except (AttributeError, OSError):
            rows, errors = [], ["无法加载 Windows 显示器查询接口。请检查系统和驱动。"]
    print(json.dumps(rows))
    for message in errors:
        print(message, file=sys.stderr)
    return int(bool(errors))


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
