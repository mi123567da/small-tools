"""K80 Pro 背板二维开孔确认图。长度用毫米，原点在背板中心。"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
from pathlib import Path


CASE_WIDTH = 77.5
CASE_HEIGHT = 162.8
CASE_CORNER_RADIUS = 7.5
PERIMETER_RIM = 5.0
WINDOW_RADIUS = 22.0
X_BRACE_WIDTH = 6.5
BRACE_AXES = (((-29.0, 69.0), (29.0, -69.0)), ((29.0, 69.0), (-29.0, -69.0)))
CAMERA_CENTER = (12.75, -54.4)
CAMERA_HOLE_RADIUS = 22.0
CAMERA_SAFE_RADIUS = 26.0


def arc(center, radius, angle, span, steps):
    cx, cy = center
    for i in range(steps + 1):
        a = angle + span * i / steps
        yield cx + radius * math.cos(a), cy + radius * math.sin(a)


def rounded_rectangle(width, height, radius, resolution=32):
    x, y = width / 2 - radius, height / 2 - radius
    if min(x, y, radius) <= 0:
        raise ValueError("请核对圆角半径与宽高。")
    corners = [(x, y), (-x, y), (-x, -y), (x, -y)]
    return [p for i, c in enumerate(corners)
            for p in arc(c, radius, i * math.pi / 2, math.pi / 2, resolution)]


def brace(a, b):
    # 两端都是半圆。沿中心线直接延长到外框会改变窗口角部的轮廓。
    angle = math.atan2(b[1] - a[1], b[0] - a[0])
    radius = X_BRACE_WIDTH / 2
    return [*arc(b, radius, angle - math.pi / 2, math.pi, 32),
            *arc(a, radius, angle + math.pi / 2, math.pi, 32)]


def edges(points):
    return zip(points, points[1:] + points[:1])


def side(a, b, p):
    return (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])


def inside_span(a, b, polygon):
    """求线段 a → b 位于逆时针凸多边形内的参数区间，端点对应 0 和 1。"""
    low, high = 0.0, 1.0
    for p, q in edges(polygon):
        start, end = side(p, q, a), side(p, q, b)
        if start < 0 and end < 0:
            return None
        if start < 0:
            low = max(low, start / (start - end))
        elif end < 0:
            high = min(high, start / (start - end))
        if low >= high:
            return None
    return low, high


def visible_parts(a, b, span, obstacles):
    """从一条边中扣除被其他保留区挡住的部分。"""
    start, end = span
    blocked = [inside_span(a, b, other) for other in obstacles]
    for left, right in sorted(s for s in blocked if s) + [(end, end)]:
        if start < min(left, end):
            # 以 DXF 的写入精度拼接交点。
            p, q = [tuple(round(x + (y - x) * t, 5) for x, y in zip(a, b))
                    for t in (start, min(left, end))]
            if p != q:
                yield p, q
        start = max(start, right)
        if start >= end:
            break


def cutout_rings(window, keep):
    """窗口减去两根 X 筋和相机保护区。仅用于此图的凸轮廓。"""
    following = {}
    for shape in [window, *keep]:
        others = [other for other in keep if other is not shape]
        for a, b in edges(shape):
            span = (0, 1) if shape is window else inside_span(a, b, window)
            if not span:
                continue
            for p, q in visible_parts(a, b, span, others):
                if shape is not window:
                    p, q = q, p  # 保留区的边界取反向
                if p in following:
                    raise ValueError("开孔边界有分叉。")
                following[p] = q

    rings = []
    while following:
        first = next(iter(following))
        ring = [first]
        while True:
            point = following.pop(ring[-1], None)
            if point is None:
                raise ValueError("开孔轮廓未闭合。")
            if point == first:
                break
            ring.append(point)
        rings.append(ring)
    return rings


def area(ring):
    return sum(x * v - y * u for (x, y), (u, v) in edges(ring)) / 2


def camera_distance(a, b):
    x, y = CAMERA_CENTER
    dx, dy = b[0] - a[0], b[1] - a[1]
    t = ((x - a[0]) * dx + (y - a[1]) * dy) / (dx * dx + dy * dy)
    t = min(1.0, max(0.0, t))
    return math.hypot(a[0] + t * dx - x, a[1] + t * dy - y)


def geometry():
    case = rounded_rectangle(CASE_WIDTH, CASE_HEIGHT, CASE_CORNER_RADIUS)
    window = rounded_rectangle(CASE_WIDTH - 2 * PERIMETER_RIM, CASE_HEIGHT - 2 * PERIMETER_RIM, WINDOW_RADIUS)
    # 外切多边形使弦段也避开保护圆，额外预留坐标取整误差。
    steps = 384
    radius = (CAMERA_SAFE_RADIUS + 0.00001) / math.cos(math.pi / steps)
    safe = list(arc(CAMERA_CENTER, radius, 0, math.tau, steps))[:-1]
    cutouts = cutout_rings(window, [brace(a, b) for a, b in BRACE_AXES] + [safe])
    return [(round(x, 5), round(y, 5)) for x, y in case], window, cutouts


def contains(ring, point):
    x, y = point
    crossings = sum((ay > y) != (by > y) and x < ax + (bx - ax) * (y - ay) / (by - ay)
                    for (ax, ay), (bx, by) in edges(ring))
    return crossings % 2 == 1


def verify(case, cutouts):
    if not 0 < CAMERA_HOLE_RADIUS < CAMERA_SAFE_RADIUS:
        raise ValueError("相机孔半径应大于零且小于保护半径。")
    # 完整的有向边界中，孤立材料会产生顺时针内环。
    components = 1 + sum(area(r) < 0 for r in cutouts)
    if components != 1 or len(cutouts) != 4 or any(len(r) < 3 or area(r) == 0 for r in cutouts):
        raise ValueError("预期四个独立开孔，不能有孤立材料。")
    for ring in cutouts:
        if any(contains(ring, other[0]) for other in cutouts if other is not ring):
            raise ValueError("开孔轮廓嵌套。")
    segments = [edge for ring in cutouts for edge in edges(ring)]
    for p, q in edges(case):
        if any(side(p, q, a) <= 0 for a, _ in segments):
            raise ValueError("开孔碰到外轮廓。")
        if side(p, q, CAMERA_CENTER) <= 0 or camera_distance(p, q) <= CAMERA_HOLE_RADIUS:
            raise ValueError("相机孔越过外轮廓。")
    for i, (a, b) in enumerate(segments):
        for p, q in segments[i + 1:]:
            if (side(a, b, p) * side(a, b, q) < 0 and
                    side(p, q, a) * side(p, q, b) < 0):
                raise ValueError("开孔边界交叉。")
    nearest = min(camera_distance(a, b) for a, b in segments)
    if nearest < CAMERA_SAFE_RADIUS or any(contains(ring, CAMERA_CENTER) for ring in cutouts):
        raise ValueError("开孔侵入相机保护区。")
    through = sum(map(area, cutouts)) + math.pi * CAMERA_HOLE_RADIUS ** 2
    return {
        "material_valid": True,
        "material_components": components,
        "window_openings": len(cutouts),
        "cutout_overlap_with_camera_protected_ring_mm2": 0.0,
        "min_camera_center_to_cutout_mm": round(nearest, 6),
        "material_area_mm2": round(area(case) - through, 4),
        "through_cut_area_mm2": round(through, 4),
    }


def dxf_polyline(lines, layer, coordinates):
    lines.extend(["0", "LWPOLYLINE", "100", "AcDbEntity", "8", layer,
                  "100", "AcDbPolyline", "90", str(len(coordinates)), "70", "1"])
    for x, y in coordinates:
        lines.extend(["10", f"{x:.5f}", "20", f"{y:.5f}"])


def dxf_line(lines, layer, start, end):
    lines.extend(["0", "LINE", "100", "AcDbEntity", "8", layer, "100", "AcDbLine",
                  "10", f"{start[0]:.5f}", "20", f"{start[1]:.5f}", "30", "0",
                  "11", f"{end[0]:.5f}", "21", f"{end[1]:.5f}", "31", "0"])


def make_dxf(case, window, cutouts):
    layers = [
        ("CASE_OUTLINE", 7),
        ("CUTOUT_BOUNDARY", 1),
        ("CAMERA_HOLE_D44", 3),
        ("CAMERA_SAFE_D52_NO_CUT", 4),
        ("X_BRACE_6P5", 5),
        ("CONSTRUCTION_R22", 6),
    ]
    lines = ["0", "SECTION", "2", "HEADER", "9", "$ACADVER", "1", "AC1015",
             "9", "$INSUNITS", "70", "4", "0", "ENDSEC", "0", "SECTION", "2", "TABLES",
             "0", "TABLE", "2", "LAYER", "100", "AcDbSymbolTable", "70", str(len(layers))]
    for name, color in layers:
        lines.extend(["0", "LAYER", "100", "AcDbSymbolTableRecord", "100", "AcDbLayerTableRecord",
                      "2", name, "70", "0", "62", str(color), "6", "CONTINUOUS"])
    lines.extend(["0", "ENDTAB", "0", "ENDSEC", "0", "SECTION", "2", "ENTITIES"])
    dxf_polyline(lines, "CASE_OUTLINE", case)
    dxf_polyline(lines, "CONSTRUCTION_R22", window)
    for ring in cutouts:
        dxf_polyline(lines, "CUTOUT_BOUNDARY", ring)
    for layer, radius in (("CAMERA_HOLE_D44", CAMERA_HOLE_RADIUS),
                          ("CAMERA_SAFE_D52_NO_CUT", CAMERA_SAFE_RADIUS)):
        lines.extend(["0", "CIRCLE", "100", "AcDbEntity", "8", layer, "100", "AcDbCircle",
                      "10", f"{CAMERA_CENTER[0]:.5f}", "20", f"{CAMERA_CENTER[1]:.5f}",
                      "30", "0", "40", f"{radius:.5f}"])
    for a, b in BRACE_AXES:
        dxf_line(lines, "X_BRACE_6P5", a, b)
    lines.extend(["0", "ENDSEC", "0", "EOF"])
    return "\n".join(lines) + "\n"


def svg_path(ring):
    return "M " + " L ".join(f"{x:.5f},{y:.5f}" for x, y in ring) + " Z"


def make_svg(case, window, cutouts):
    material = " ".join(svg_path(ring) for ring in [case, *cutouts])
    cx, cy = CAMERA_CENTER
    return f'''<svg xmlns="http://www.w3.org/2000/svg" width="160mm" height="188mm" viewBox="-54 -94 160 188">
<title>K80 Pro 背板开孔确认图</title>
<rect x="-54" y="-94" width="160" height="188" fill="#222830"/>
<g transform="scale(1,-1)">
  <path d="{material}" fill="#a45b49" stroke="#e7a28d" stroke-width="0.35" fill-rule="evenodd"/>
  <path d="{svg_path(window)}" fill="none" stroke="#ff7777" stroke-width="0.35" stroke-dasharray="1.4 1.1"/>
  <circle cx="{cx}" cy="{cy}" r="{CAMERA_SAFE_RADIUS}" fill="none" stroke="#42c7ff" stroke-width="0.45" stroke-dasharray="1.6 1.0"/>
  <circle cx="{cx}" cy="{cy}" r="{CAMERA_HOLE_RADIUS}" fill="#222830" stroke="#42c7ff" stroke-width="0.45"/>
</g>
<g font-family="sans-serif" fill="#edf1f5" font-size="3.2">
  <text x="45" y="-72" font-size="4.5" font-weight="bold">K80 Pro 背板开孔</text>
  <text x="45" y="-64">二维确认图 · 单位 mm</text>
  <text x="45" y="-48" fill="#e7a28d">珊瑚色　保留材料和 X 筋</text>
  <text x="45" y="-40">深色　　开孔</text>
  <text x="45" y="-32" fill="#ff9090">红虚线　窗口构造线</text>
  <text x="45" y="-24" fill="#42c7ff">青实线　相机孔 Ø{CAMERA_HOLE_RADIUS * 2:g}</text>
  <text x="45" y="-16" fill="#42c7ff">青虚线　保护区 Ø{CAMERA_SAFE_RADIUS * 2:g}</text>
  <text x="45" y="2">外角 R{CASE_CORNER_RADIUS:g}　边框 {PERIMETER_RIM:g}</text>
  <text x="45" y="10">窗口 R{WINDOW_RADIUS:g}　筋宽 {X_BRACE_WIDTH:g}</text>
  <text x="45" y="18">相机中心 ({cx:g}, {cy:g})</text>
  <text x="45" y="34">原点在背板中心</text>
  <text x="45" y="42">向右、向上为正</text>
  <text x="45" y="66" fill="#ff9090">加工前请实测并核对方向</text>
  <text x="0" y="91" text-anchor="middle">{CASE_WIDTH:g} mm</text>
  <text transform="translate(-47,0) rotate(-90)" text-anchor="middle">{CASE_HEIGHT:g} mm</text>
</g>
<g stroke="#edf1f5" stroke-width="0.28" fill="none">
  <path d="M -38.75,86 H 38.75 M -38.75,84.5 V 87.5 M 38.75,84.5 V 87.5"/>
  <path d="M -44,-81.4 V 81.4 M -45.5,-81.4 H -42.5 M -45.5,81.4 H -42.5"/>
</g>
</svg>
'''


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output_dir", nargs="?", type=Path,
                        default=Path("output/k80pro_back_cutout_cad_v1"), help="输出目录")
    parser.add_argument("--check", action="store_true", help="只检查几何，不写文件")
    args = parser.parse_args()
    try:
        case, window, cutouts = geometry()
        checks = verify(case, cutouts)
        if args.check:
            print(json.dumps({"status": "passed", "checks": checks}, indent=2))
            return

        files = {
            "K80pro_back_cutout_concept_v1_mm.dxf": make_dxf(case, window, cutouts).encode("ascii"),
            "K80pro_back_cutout_concept_v1.svg": make_svg(case, window, cutouts).encode("utf-8"),
        }
        report = {
            "status": "passed",
            "purpose": "2D confirmation only",
            "dimensions_mm": {"case": [CASE_WIDTH, CASE_HEIGHT], "perimeter_rim": PERIMETER_RIM,
                              "corner_radius": CASE_CORNER_RADIUS},
            "rounded_window_radius_mm": WINDOW_RADIUS,
            "x_brace_width_mm": X_BRACE_WIDTH,
            "camera": {"center_xz_mm": list(CAMERA_CENTER), "hole_diameter_mm": 2 * CAMERA_HOLE_RADIUS,
                       "protected_diameter_mm": 2 * CAMERA_SAFE_RADIUS},
            "checks": checks,
            "files": {name: {"bytes": len(data), "sha256": hashlib.sha256(data).hexdigest()}
                      for name, data in files.items()},
        }
        files["cad_verification_report.json"] = (json.dumps(report, indent=2) + "\n").encode("utf-8")

        args.output_dir.mkdir(parents=True, exist_ok=True)
        for name in files:
            path = args.output_dir / name
            if path.exists() or path.is_symlink():
                parser.error(f"{name} 已存在。请换一个输出目录，原文件保持不变。")
        for name, data in files.items():
            with (args.output_dir / name).open("xb") as handle:
                handle.write(data)
    except (ValueError, OSError) as exc:
        parser.error(str(exc))
    print(json.dumps(report, ensure_ascii=False))


if __name__ == "__main__":
    main()
