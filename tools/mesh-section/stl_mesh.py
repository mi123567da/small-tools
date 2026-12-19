"""读取 STL 三角面，合并相同顶点，按共享边分析连通分量。"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import BinaryIO

import numpy as np


# 二进制 STL 每个三角面依次包含法向、三个顶点和两个属性字节。
FACET = np.dtype([("normal", "<f4", 3), ("vertices", "<f4", (3, 3)), ("attr", "<u2")])


def _ascii_triangles(stream: BinaryIO) -> np.ndarray:
    lines = (line.split() for line in stream if line.strip())
    faces = []
    for start in lines:
        if start[0].lower() != b"solid":
            raise ValueError("无法识别 STL 格式，请检查文件是否完整。")
        while True:
            row = next(lines, [])
            if row and row[0].lower() == b"endsolid":
                break
            if len(row) != 5 or [w.lower() for w in row[:2]] != [b"facet", b"normal"]:
                raise ValueError("缺少 facet normal 或 endsolid。")
            if [w.lower() for w in next(lines, [])] != [b"outer", b"loop"]:
                raise ValueError("缺少 outer loop。")
            triangle = []
            for _ in range(3):
                row = next(lines, [])
                if len(row) != 4 or row[0].lower() != b"vertex":
                    raise ValueError("每个 STL 三角面需要三个顶点。")
                try:
                    triangle.append([float(v) for v in row[1:]])
                except ValueError:
                    raise ValueError("顶点坐标必须是数字。") from None
            for keyword in (b"endloop", b"endfacet"):
                if [w.lower() for w in next(lines, [])] != [keyword]:
                    raise ValueError(f"缺少 {keyword.decode()}。")
            faces.append(triangle)
    return np.asarray(faces, dtype=float)


def read_stl(source: Path) -> np.ndarray:
    if source.suffix.lower() != ".stl" or not source.is_file():
        raise ValueError("请提供存在的 .stl 文件。")
    with source.open("rb") as stream:
        size = stream.seek(0, 2)
        stream.seek(0)
        header = stream.read(84)
        count = int.from_bytes(header[80:84], "little")
        # 某些二进制文件也以 solid 开头，先核对面数和文件大小。
        if size == 84 + count * FACET.itemsize:
            records = np.fromfile(stream, dtype=FACET, count=count)
            if len(records) != count:
                raise ValueError("二进制 STL 数据不完整。")
            faces = records["vertices"].astype(float)
        else:
            stream.seek(3 if header.startswith(b"\xef\xbb\xbf") else 0)
            faces = _ascii_triangles(stream)
    if not faces.size:
        raise ValueError("STL 中没有三角面。")
    if not np.isfinite(faces).all():
        raise ValueError("顶点坐标必须是有限数值。")
    return faces


@dataclass
class Mesh:
    vertices: np.ndarray
    faces: np.ndarray
    raw_faces: int
    degenerate: int
    duplicates: int

    @property
    def bounds(self) -> np.ndarray:
        return np.array([self.vertices.min(axis=0), self.vertices.max(axis=0)])


def load_mesh(source: Path) -> Mesh:
    raw = read_stl(source)
    normals = np.cross(raw[:, 1] - raw[:, 0], raw[:, 2] - raw[:, 0])
    valid = np.any(normals != 0, axis=1)
    if not valid.any():
        raise ValueError("所有三角面均退化，无法分析。")
    vertices, indices = np.unique(raw[valid].reshape(-1, 3), axis=0, return_inverse=True)
    faces = indices.reshape(-1, 3)
    _, keep = np.unique(np.sort(faces, axis=1), axis=0, return_index=True)
    return Mesh(vertices, faces[np.sort(keep)], len(raw), len(raw) - len(faces), len(faces) - len(keep))


def _topology(faces: np.ndarray) -> tuple[list[np.ndarray], np.ndarray, np.ndarray, np.ndarray]:
    """按无向边分组，并查集合并共享边的三角面。"""
    directed = faces[:, [[0, 1], [1, 2], [2, 0]]].reshape(-1, 2)
    edges = np.sort(directed, axis=1)
    order = np.lexsort((edges[:, 1], edges[:, 0]))
    same = np.all(edges[order[1:]] == edges[order[:-1]], axis=1)
    face_ids = order // 3
    parents = list(range(len(faces)))

    def root(index: int) -> int:
        while parents[index] != index:
            parents[index] = parents[parents[index]]
            index = parents[index]
        return index

    for left, right in zip(face_ids[:-1][same].tolist(), face_ids[1:][same].tolist()):
        parents[root(left)] = root(right)
    roots = np.fromiter((root(i) for i in range(len(faces))), dtype=np.intp)
    by_root = np.argsort(roots, kind="stable")
    cuts = np.flatnonzero(np.diff(roots[by_root])) + 1
    groups = sorted(np.split(by_root, cuts), key=lambda group: group[0])

    # 每条边只计一次，归到共享这条边的首个面上。
    first = np.flatnonzero(np.r_[True, ~same])
    counts = np.diff(np.r_[first, len(order)])
    paired = first[counts == 2]
    aligned = directed[order[paired], 0] == directed[order[paired + 1], 0]

    def per_face(starts: np.ndarray) -> np.ndarray:
        return np.bincount(face_ids[starts], minlength=len(faces))

    return groups, per_face(first[counts == 1]), per_face(first[counts > 2]), per_face(paired[aligned])


def _component(triangles: np.ndarray, boundary: int, nonmanifold: int, conflicts: int) -> dict:
    low, high = triangles.min(axis=(0, 1)), triangles.max(axis=(0, 1))
    center = low + (high - low) / 2
    a, b, c = (triangles - center).transpose(1, 0, 2)
    normals = np.cross(b - a, c - a)
    area = np.linalg.norm(normals, axis=1).sum() / 2
    closed = boundary == nonmanifold == 0
    consistent = conflicts == nonmanifold == 0
    volume = mass_center = None
    if closed and consistent:
        # 以包围盒中心为参考点，通过有向四面体计算体积和均匀密度质心。
        weights = np.einsum("ij,ij->i", a, normals)
        total = weights.sum()
        volume = float(total / 6)
        if total != 0:
            mass_center = (center + (weights @ (a + b + c)) / (4 * total)).tolist()
    return {
        "faces": len(triangles),
        "bounds": [low.tolist(), high.tolist()],
        "surface_area": float(area),
        "boundary_edges": boundary,
        "nonmanifold_edges": nonmanifold,
        "winding_conflicts": conflicts,
        "watertight": closed,
        "winding_consistent": consistent,
        "signed_volume": volume,
        "volume": abs(volume) if volume is not None else None,
        "center_mass": mass_center,
    }


def analyze(mesh: Mesh) -> dict:
    groups, boundary, nonmanifold, conflicts = _topology(mesh.faces)
    components = [
        _component(mesh.vertices[mesh.faces[group]], int(boundary[group].sum()),
                   int(nonmanifold[group].sum()), int(conflicts[group].sum()))
        for group in groups
    ]
    low, high = mesh.bounds
    return {
        "faces_raw": mesh.raw_faces,
        "vertices_raw": mesh.raw_faces * 3,
        "removed_degenerate": mesh.degenerate,
        "removed_duplicates": mesh.duplicates,
        "vertices": len(mesh.vertices),
        "faces": len(mesh.faces),
        "bounds": [low.tolist(), high.tolist()],
        "extents": (high - low).tolist(),
        "surface_area": sum(item["surface_area"] for item in components),
        "watertight": all(item["watertight"] for item in components),
        "winding_consistent": all(item["winding_consistent"] for item in components),
        "component_count": len(components),
        "components": components,
    }
