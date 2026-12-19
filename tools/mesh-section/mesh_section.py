"""分析 STL 网格，按轴向平面导出等比例 PNG 剖面。"""

from __future__ import annotations

import argparse
import json
import math
import sys
from collections import Counter, defaultdict
from contextlib import ExitStack
from pathlib import Path
from typing import BinaryIO

try:
    import numpy as np
except ModuleNotFoundError:
    if __name__ != "__main__":
        raise
    raise SystemExit("缺少 NumPy，请按 README.md 中的步骤安装依赖。") from None

from stl_mesh import Mesh, analyze, load_mesh


AXES = "XYZ"
# 交点按网格边的两个顶点编号识别，(i, i) 表示交点恰好是顶点 i。
Node = tuple[int, int]
Segment = tuple[Node, Node]


def _ordered(a, b):
    return (a, b) if a < b else (b, a)


def _segments(mesh: Mesh, axis: int, offset: float) -> set[Segment]:
    values = mesh.vertices[:, axis]
    coords = values[mesh.faces]
    candidates = (coords.min(axis=1) <= offset) & (offset <= coords.max(axis=1))
    segments = set()
    coplanar = Counter()
    for i, j, k in mesh.faces[candidates].tolist():
        edges = ((i, j), (j, k), (k, i))
        if values[i] == values[j] == values[k] == offset:
            coplanar.update(_ordered((a, a), (b, b)) for a, b in edges)
            continue
        hits = []
        for a, b in edges:
            if values[a] == offset:
                hits.append((a, a))
            elif values[a] < offset < values[b] or values[b] < offset < values[a]:
                hits.append(_ordered(a, b))
        if len(hits) == 2:
            segments.add(_ordered(*hits))

    # 平面沿着三角面时，只取共面区域的边界，略去内部对角线。
    segments.update(edge for edge, count in coplanar.items() if count == 1)
    return segments


def section_paths(mesh: Mesh, axis: int, offset: float) -> list[np.ndarray]:
    adjacency = defaultdict(set)
    for a, b in _segments(mesh, axis, offset):
        adjacency[a].add(b)
        adjacency[b].add(a)

    def point(node: Node) -> np.ndarray:
        i, j = node
        a, b = mesh.vertices[i], mesh.vertices[j]
        if i == j:
            return a
        fraction = (offset - a[axis]) / (b[axis] - a[axis])
        xyz = a + fraction * (b - a)
        xyz[axis] = offset
        return xyz

    # 开放路径先从端点或分叉出发。剩下的闭环从编号最小的点开始。
    stops = {v for v, neighbors in adjacency.items() if len(neighbors) != 2}
    paths = []
    for start in sorted(stops) + sorted(adjacency.keys() - stops):
        for neighbor in sorted(adjacency[start]):
            # 闭环回到同一分叉点时，返回边也已被消费。
            if neighbor not in adjacency[start]:
                continue
            path = [point(start)]
            a, b = start, neighbor
            while True:
                adjacency[a].remove(b)
                adjacency[b].remove(a)
                path.append(point(b))
                if b in stops or not adjacency[b]:
                    break
                a, b = b, next(iter(adjacency[b]))
            paths.append(np.array(path))
    return paths


def draw_section(paths: list[np.ndarray], axis: int, offset: float, unit: str, file: BinaryIO) -> None:
    from matplotlib.backends.backend_agg import FigureCanvasAgg
    from matplotlib.collections import LineCollection
    from matplotlib.figure import Figure

    horizontal, vertical = [i for i in range(3) if i != axis]
    fig = Figure(figsize=(9, 6), dpi=160, layout="constrained")
    FigureCanvasAgg(fig)
    ax = fig.add_subplot()
    curves = [path[:, [horizontal, vertical]] for path in paths]
    ax.add_collection(LineCollection(curves, colors="#006B70", linewidths=1.6))
    ax.autoscale_view()
    ax.set_aspect("equal", adjustable="box")
    ax.set_axisbelow(True)
    ax.grid(True, alpha=0.25)
    ax.set_xlabel(f"{AXES[horizontal]} ({unit})")
    ax.set_ylabel(f"{AXES[vertical]} ({unit})")
    ax.set_title(f"{AXES[axis]} = {offset:.15g} {unit}")
    fig.savefig(file, format="png", metadata={"Software": None})


def export(mesh: Mesh, source: Path, output: Path, planes: list[tuple[int, float]], unit: str) -> dict:
    report = {"source": source.name, "unit": unit, "mesh": analyze(mesh), "sections": []}
    # 只创建新目录，写入中断时只撤销本次新建的文件。
    with ExitStack() as rollback:
        output.mkdir(parents=True, exist_ok=False)
        rollback.callback(output.rmdir)

        def create(filename: str) -> BinaryIO:
            path = output / filename
            file = path.open("xb")
            rollback.callback(path.unlink)
            return file

        for index, (axis, offset) in enumerate(planes, 1):
            paths = section_paths(mesh, axis, offset)
            image = None
            if paths:
                image = f"{index:03d}_{AXES[axis]}.png"
                with create(image) as file:
                    draw_section(paths, axis, offset, unit, file)
            report["sections"].append({
                "axis": AXES[axis],
                "offset": offset,
                "paths": len(paths),
                "closed_paths": sum(np.array_equal(p[0], p[-1]) for p in paths),
                "path_bounds": [[p.min(axis=0).tolist(), p.max(axis=0).tolist()] for p in paths],
                "image": image,
            })

        with create("report.json") as file:
            data = json.dumps(report, ensure_ascii=False, allow_nan=False, indent=2)
            file.write((data + "\n").encode("utf-8"))
        rollback.pop_all()
    return report


def parse_plane(value: str) -> tuple[int, float]:
    axis, _, number = value.upper().partition("=")
    try:
        index = AXES.index(axis.strip())
        offset = float(number)
        if len(axis.strip()) != 1 or not math.isfinite(offset):
            raise ValueError
        return index, offset
    except ValueError:
        raise argparse.ArgumentTypeError("请输入轴和有限坐标，例如 Z=-1.5。") from None


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="输入的 ASCII 或二进制 STL 文件")
    parser.add_argument("-o", "--output", type=Path, help="新建结果目录，默认在输入文件旁创建 <文件名>_sections")
    parser.add_argument("--unit", choices=("mm", "cm", "m", "in"), default="mm", help="标记单位，不缩放坐标")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("-p", "--plane", type=parse_plane, action="append", metavar="AXIS=VALUE",
                      help="轴向剖面，可多次指定。默认取 X、Y、Z 包围盒中点")
    mode.add_argument("--analyze-only", action="store_true", help="只输出网格分析报告")
    args = parser.parse_args()
    source = args.source
    output = args.output or source.parent / (source.stem + "_sections")

    try:
        if output.exists() or output.is_symlink():
            raise FileExistsError
        with np.errstate(over="raise", divide="raise", invalid="raise"):
            mesh = load_mesh(source)
            planes = args.plane or []
            if not args.analyze_only and not planes:
                low, high = mesh.bounds
                planes = list(enumerate((low + (high - low) / 2).tolist()))
            report = export(mesh, source, output, planes, args.unit)
    except FileExistsError:
        print("输出目录已存在，请用 -o 另选新目录。", file=sys.stderr)
        return 1
    except FloatingPointError:
        print("坐标数值超出计算范围，请检查模型尺度。", file=sys.stderr)
        return 1
    except (OSError, ValueError, ImportError) as exc:
        print(f"处理失败，{exc}", file=sys.stderr)
        return 1

    print(f"网格含 {len(mesh.faces)} 个三角面，{report['mesh']['component_count']} 个连通分量。")
    for entry in report["sections"]:
        status = entry["image"] or "空截面，无图片"
        print(f"{entry['axis']}={entry['offset']:.15g}，{entry['paths']} 条路径，{status}")
    print(f"报告已写入 {output / 'report.json'}")
    return 0


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(errors="backslashreplace")
    raise SystemExit(main())
