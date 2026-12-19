"""Create a self-contained local workspace from videos or a generated demo."""
import argparse
import json
import math
import shutil
import tempfile
import uuid
from pathlib import Path

from media import COLOUR, CONTAINERS, FPS, PROXY, check, executable, ffmpeg, fit_canvas, local_input, probe, run


def generate_demo(folder):
    """Create short synthetic clips with different shapes, frame rates and audio layouts."""
    sources = [
        ("流动色卡", "testsrc2=size=450x800:rate=30", 440),
        ("旋转渐变", "gradients=s=480x480:r=25:c0=0x294fe2:c1=0xff8e77:speed=0.2", None),
        ("横屏测试", "testsrc=size=800x450:rate=24", 660),
    ]
    for name, pattern, frequency in sources:
        file = folder / (name + ".mp4")
        args = ffmpeg() + ["-f", "lavfi", "-i", pattern]
        if frequency:
            args += ["-f", "lavfi", "-i", f"sine=frequency={frequency}:sample_rate=48000", "-c:a", "aac"]
        run(args + ["-t", "4", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast", file])
        yield file


def inputs(path):
    if path.is_file():
        files = [path]
    else:
        check(path.is_dir(), "找不到输入文件或目录。")
        files = sorted((p for p in path.iterdir() if not p.name.startswith(".")
                        and p.is_file() and not p.is_symlink() and p.suffix.lower() in CONTAINERS),
                       key=lambda p: p.name.casefold())
    check(files, "没有找到可用的本地视频。")
    for path in files:
        check(not path.is_symlink() and path.suffix.lower() in CONTAINERS,
              "请选择常规视频文件，可用扩展名为 " + " ".join(CONTAINERS))
        yield path


def make_proxy(source, proxy, sound):
    filters = [f"fps={FPS}:start_time=0", *fit_canvas(PROXY)]
    args = ffmpeg() + local_input(source) + [
        "-map", "0:V:0", "-map_metadata", "-1", "-map_chapters", "-1", "-vf", ",".join(filters),
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-threads", "4", "-g", str(FPS), *COLOUR,
    ]
    if sound:
        args += ["-map", "0:a:0", "-af", "aresample=48000:async=1:first_pts=0,apad",
                 "-ac", "2", "-c:a", "aac", "-b:a", "96k", "-shortest"]
    run(args + ["-movflags", "+faststart", proxy])
    video, audio, _ = probe(proxy)
    frames = int(video.get("nb_frames", 0))
    check(frames >= 5, "每段视频需至少 0.2 秒。")
    check((video["width"], video["height"]) == PROXY and bool(audio) == sound, "预览文件生成失败。")
    return frames


def label(value):
    text = "".join(c if c.isprintable() else " " for c in value)
    return " ".join(text.split())[:80].strip()


def split_shots(sid, name, frames, chapters):
    # Chapters provide cut points only. Fill any gaps and keep all frames addressable.
    starts = {0: name}
    for chapter in chapters:
        try:
            start = round(float(chapter["start_time"]) * FPS)
        except (ValueError, KeyError, OverflowError):
            continue
        if 0 <= start <= frames - 5:
            starts[start] = label(chapter.get("tags", {}).get("title", "")) or name
    points = []
    for start in sorted(starts):
        if not points or start - points[-1] >= 5:
            points.append(start)
    shots = []
    for start, end in zip(points, points[1:] + [frames]):
        # Break long chapters into roughly one-minute sections for easier scrubbing.
        count = max(1, math.ceil((end - start) / (60 * FPS)))
        for i in range(count):
            left = start + (end - start) * i // count
            right = start + (end - start) * (i + 1) // count
            number = len(shots) + 1
            title = starts[start]
            if count > 1 or (len(points) > 1 and title == name):
                title += f" · {number:02}"
            shots.append(dict(id=f"{sid}-{number:02}", title=title, base=left, length=right - left))
    return shots


def make_stills(proxy, folder, shot):
    # Sample seven positions. A very short shot can reuse the same JPEG more than once.
    indices = [round((j + .5) * (shot["length"] - 1) / 7) for j in range(7)]
    unique = sorted(set(indices))
    selector = "+".join(f"eq(n,{i})" for i in unique)
    pattern = folder / (shot["id"] + "-%d.jpg")
    run(ffmpeg() + [
        "-ss", f'{shot["base"] / FPS:.3f}', *local_input(proxy),
        "-map", "0:v:0", "-vf", f"select='{selector}',scale=270:480",
        "-frames:v", str(len(unique)), "-fps_mode", "vfr", "-q:v", "3",
        "-start_number", "0", pattern,
    ])
    check(all((folder / f'{shot["id"]}-{j}.jpg').is_file() for j in range(len(unique))),
          "提取缩略图失败。")
    shot.update(frames=indices, stills=[unique.index(i) for i in indices], cover=3)


def prepare_source(root, source, index):
    sid = f"{index:02}"
    file = root / "media" / (sid + source.suffix.lower())
    shutil.copyfile(source, file)
    video, audio, chapters = probe(file)
    check(video.get("color_transfer") not in ("arib-std-b67", "smpte2084"),
          f"{source.name} 是 HDR 视频，请先转为 SDR。")
    width, height = video["width"], video["height"]
    rotation = next((v["rotation"] for v in video.get("side_data_list", []) if "rotation" in v), 0)
    if abs(rotation) % 180 == 90:
        width, height = height, width
    shape = "竖屏" if width < height else "横屏" if width > height else "方形"
    proxy = root / "assets" / (sid + ".mp4")
    frames = make_proxy(file, proxy, bool(audio))
    name = label(source.stem) or "视频 " + sid
    shots = split_shots(sid, name, frames, chapters)
    for shot in shots:
        make_stills(proxy, root / "assets" / "stills", shot)
    stat = file.stat()
    return dict(id=sid, name=name, title=source.name, file=file.name, size=stat.st_size,
                mtime=str(stat.st_mtime_ns), audio=bool(audio), shape=shape, shots=shots)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument("--demo", action="store_true", help="生成本地测试视频")
    group.add_argument("--input", type=Path, help="单个视频或视频所在目录（不递归）")
    parser.add_argument("--workspace", type=Path, default=Path("work"), help="新建的工作目录，默认 work")
    args = parser.parse_args()
    executable("ffmpeg")
    executable("ffprobe")
    target = args.workspace.absolute()
    check(not target.exists() and not target.is_symlink(), "工作目录已存在。请用 --workspace 指定一个新目录。")
    target.parent.mkdir(parents=True, exist_ok=True)
    # Publish only after all originals, proxies, stills and metadata have been validated.
    with tempfile.TemporaryDirectory(prefix=".clip-desk-", dir=target.parent) as temp:
        root = Path(temp) / "workspace"
        for folder in ("media", "assets/stills", "data", "exports"):
            (root / folder).mkdir(parents=True)
        files = generate_demo(Path(temp)) if args.demo else inputs(args.input)
        sources = []
        for index, source in enumerate(files, 1):
            print(f"预处理 {index} · {source.name}", flush=True)
            sources.append(prepare_source(root, source, index))
        catalog = dict(library=uuid.uuid4().hex, sources=sources)
        (root / "data" / "catalog.json").write_text(
            json.dumps(catalog, ensure_ascii=False, indent=2), encoding="utf-8")
        check(not target.exists(), "目标目录已被占用，请选择其他目录。")
        root.rename(target)
    print(f"已创建 {args.workspace}，共 {len(sources)} 份视频、"
          f"{sum(len(s['shots']) for s in sources)} 个镜头。")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, RuntimeError) as exc:
        raise SystemExit(f"初始化失败 · {exc}") from None
