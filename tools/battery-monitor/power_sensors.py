import ctypes
import math
import re
import struct
import time
from ctypes import wintypes

import pythoncom
import psutil
import win32com.client

STATS = ("当前", "最小", "最大", "平均")
FIELDS = ("时间", "电量(%)", "供电", "电池放电(W)", "电池充电(W)", "CPU封装(W)", "剩余电量(mWh)",
          "电池电压(V)", "CPU使用率(%)", "共享数据", "传感器项数", "HWiNFO刷新时间", "采样状态")
PACKAGE = re.compile(r"(?:^|[\s_.-])(?:package|pkg)(?:[\s_#-]*\d+)?$", re.IGNORECASE)
MAP_NAME = r"Global\HWiNFO_SENS_SM2"
HEADER = struct.Struct("<4sIIq6I")
kernel = ctypes.WinDLL("kernel32", use_last_error=True)
kernel.OpenFileMappingW.argtypes = (wintypes.DWORD, wintypes.BOOL, wintypes.LPCWSTR)
kernel.OpenFileMappingW.restype = wintypes.HANDLE
kernel.MapViewOfFile.argtypes = (wintypes.HANDLE, wintypes.DWORD, wintypes.DWORD, wintypes.DWORD, ctypes.c_size_t)
kernel.MapViewOfFile.restype = ctypes.c_void_p
kernel.UnmapViewOfFile.argtypes = (ctypes.c_void_p,)
kernel.CloseHandle.argtypes = (wintypes.HANDLE,)


def read_section(handle, length):
    address = kernel.MapViewOfFile(handle, 4, 0, 0, length)
    if not address:
        raise ctypes.WinError(ctypes.get_last_error())
    try:
        return ctypes.string_at(address, length)
    finally:
        kernel.UnmapViewOfFile(address)


def layout(header):
    signature, version, revision, stamp, groups, stride, count, readings, size, total = HEADER.unpack_from(header)
    if signature not in (b"HWiS", b"SiWH") or not 1 <= version <= 3 or abs(time.time() - stamp) > 15:
        raise ValueError("共享区未刷新")
    if not (HEADER.size <= groups and 264 <= stride <= 4096 and 316 <= size <= 8192
            and 1 <= count <= 4096 and 1 <= total <= 65536 and groups + stride * count <= readings
            and readings + size * total <= 32 * 1024 * 1024):
        raise ValueError("共享区格式不支持")
    return groups, stride, count, readings, size, total


def sensor_values(data):
    groups, stride, count, readings, size, total = layout(data)
    if len(data) < readings + size * total:
        raise ValueError("传感器数据不完整")

    def label(offset, length=128, encoding="mbcs"):
        raw = data[offset:offset + length].split(b"\0", 1)[0]
        return " ".join(raw.decode(encoding, "replace").split())

    devices = []
    for index in range(count):
        offset = groups + index * stride
        sensor_id, instance = struct.unpack_from("<II", data, offset)
        name = label(offset + 264, encoding="utf-8") if stride >= 392 else ""
        name = name or label(offset + 136) or label(offset + 8) or "未命名设备"
        devices.append((name, sensor_id, instance))

    values = {}
    duplicates = {}
    for index in range(total):
        offset = readings + index * size
        kind, group, reading_id = struct.unpack_from("<III", data, offset)
        if group >= count:
            raise ValueError("设备索引越界")
        device, sensor_id, instance = devices[group]
        title = label(offset + 316, encoding="utf-8") if size >= 460 else ""
        unit = label(offset + 444, 16, "utf-8") if size >= 460 else ""
        title = title or label(offset + 140) or label(offset + 12) or "未命名读数"
        unit = unit or label(offset + 268, 16)
        if unit in ("\ufffdC", "\ufffdF"):
            unit = "°" + unit[-1]
        key = f"HW | {device} | {title}"
        if unit:
            key += f" [{unit}]"
        key += f" ({sensor_id:X}:{instance}:{kind}:{reading_id:X})"
        duplicates[key] = duplicates.get(key, 0) + 1
        if duplicates[key] > 1:
            key += f" #{duplicates[key]}"
        for stat, value in zip(STATS, struct.unpack_from("<4d", data, offset + 284)):
            values[f"{key} {stat}"] = value if math.isfinite(value) else None
    return values


def shared_data():
    handle = kernel.OpenFileMappingW(4, False, MAP_NAME)
    if not handle:
        return ("无读取权限" if ctypes.get_last_error() == 5 else "未连接"), {}
    try:
        head = read_section(handle, HEADER.size)
        groups, stride, count, readings, size, total = layout(head)
        data = read_section(handle, readings + size * total)
        if data[:HEADER.size] != head or read_section(handle, HEADER.size) != head:
            return "刷新中", {}
        values = sensor_values(data)
        values["传感器项数"] = total
        values["HWiNFO刷新时间"] = time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(HEADER.unpack(head)[3]))
        return "已连接", values
    except ValueError as error:
        return str(error), {}
    except (OSError, struct.error):
        return "暂不可用", {}
    finally:
        kernel.CloseHandle(handle)


def battery_value(raw, divisor):
    try:
        value = int(raw)
    except (TypeError, ValueError, OverflowError):
        return None
    if not 0 <= value < 0x7fffffff:
        return None
    return round(value / divisor, 3) if divisor != 1 else value


def package_watts(counters):
    # 只接受唯一的封装计数器，避免把核心、显卡或多个封装的读数相加。
    packages = [counter for counter in counters if PACKAGE.search(str(counter.Name))]
    if len(packages) == 1:
        return battery_value(packages[0].Power, 1000) or None
    return None


class Meters:
    def __init__(self):
        self.wmi = None
        self.energy = None
        psutil.cpu_percent()

    def sample(self):
        row = {}
        status = []
        try:
            if self.wmi is None:
                self.wmi = win32com.client.GetObject("winmgmts:root/wmi")
            battery = next(iter(self.wmi.ExecQuery("SELECT * FROM BatteryStatus WHERE Active=True")))
            online = battery.PowerOnline
            if online is not None:
                row["供电"] = "插电" if online else "电池"
            row.update({"电池放电(W)": battery_value(battery.DischargeRate, 1000),
                        "电池充电(W)": battery_value(battery.ChargeRate, 1000),
                        "剩余电量(mWh)": battery_value(battery.RemainingCapacity, 1),
                        "电池电压(V)": battery_value(battery.Voltage, 1000)})
            if online is not None and not online and row["电池放电(W)"] == 0:
                row["电池放电(W)"] = None
            if row["电池放电(W)"] is None and row["电池充电(W)"] is None:
                status.append("电池功率不可用")
            elif row["电池放电(W)"] is None:
                status.append("放电读数不可用")
            elif row["电池充电(W)"] is None:
                status.append("充电读数不可用")
        except (StopIteration, AttributeError, pythoncom.com_error, OSError):
            self.wmi = None
            status.append("电池功率不可用")
        try:
            level = psutil.sensors_battery()
        except (OSError, psutil.Error):
            level = None
        if level and isinstance(level.percent, (int, float)) and 0 <= level.percent <= 100:
            row["电量(%)"] = round(level.percent, 1)
            if level.power_plugged is not None:
                row.setdefault("供电", "插电" if level.power_plugged else "电池")
        else:
            status.append("电量不可用")
        row["CPU使用率(%)"] = psutil.cpu_percent()
        try:
            if self.energy is None:
                self.energy = win32com.client.GetObject("winmgmts:root/cimv2")
            counters = self.energy.ExecQuery("SELECT Name, Power FROM Win32_PerfFormattedData_PowerMeterCounter_EnergyMeter")
            row["CPU封装(W)"] = package_watts(counters)
        except (AttributeError, pythoncom.com_error, OSError):
            self.energy = None
        if row.get("CPU封装(W)") is None:
            status.append("CPU计数器不可用")
        row["共享数据"], readings = shared_data()
        row["传感器项数"] = 0
        row.update(readings)
        row["采样状态"] = "、".join(status) or "正常"
        return row

    def close(self):
        self.wmi = self.energy = None
