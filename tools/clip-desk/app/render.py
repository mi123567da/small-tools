"""Render cut ranges to H.264, concatenate without a second video encode, then verify."""
import csv
import io
import re
import shutil
import tempfile
import time
import uuid
from pathlib import Path

from media import (
    AUDIO_PER_FRAME, COLOUR, FPS, HD, PROXY, SAMPLE_RATE, Cancelled, check,
    ffmpeg, fit_canvas, local_input, probe, run,
)
from model import DRAFT_FORMAT, atomic_write, clip_length

FRAMING = {"top": "上部 1.5×", "middle": "居中 1.5×", "bottom": "下部 1.5×", "detail": "上部 2×"}


def csv_text(value):
    # Keep chapter and file names as text in spreadsheet programs.
    return "'" + value if value.lstrip().startswith(("=", "-", "+", "@")) else value


def plan_csv(library, project):
    output = io.StringIO(newline="")
    writer = csv.writer(output)
    writer.writerow(["顺序", "镜头编号", "画面", "来源视频", "源入点(秒)", "源出点(秒，不含)",
                     "时间线入点(帧)", "时间线出点(帧，不含)", "时长(秒)", "帧率", "遮挡框数", "取景"])
    cursor = 0
    for i, clip in enumerate(project["clips"], 1):
        shot = library.shots[clip["shot"]]
        src = library.sources[shot["source"]]
        first = shot["base"] + clip["start"]
        n = clip_length(clip)
        writer.writerow([i, shot["id"], csv_text(shot["title"]), csv_text(src["title"]),
                         f"{first / FPS:.2f}", f"{(first + n) / FPS:.2f}", cursor, cursor + n,
                         f"{n / FPS:.2f}", FPS, len(clip.get("masks", [])),
                         FRAMING.get(clip.get("framing"), "原画面")])
        cursor += n
    return output.getvalue().encode("utf-8-sig")


def framing_filters(clip, size):
    width, height = size
    filters = []
    framing = clip.get("framing")
    if framing:
        if framing == "detail":
            filters.append("crop=iw/2:ih/2:iw/4:0")
        else:
            y = {"top": "0", "middle": "ih/6", "bottom": "ih/3"}[framing]
            filters.append("crop=iw*2/3:ih*2/3:iw/6:" + y)
        filters.append(f"scale={width}:{height}:flags=lanczos")
    # Round outwards to even chroma boundaries so a mask covers its full requested area.
    for left, top, right, bottom in clip.get("masks", []):
        x = 2 * (left * width // 20000)
        y = 2 * (top * height // 20000)
        w = 2 * ((right * width + 19999) // 20000) - x
        h = 2 * ((bottom * height + 19999) // 20000) - y
        filters.append(f"drawbox=x={x}:y={y}:w={w}:h={h}:color=black:t=fill")
    return filters


def encode(library, clip, full, sound, output, cancel):
    shot = library.shots[clip["shot"]]
    src = library.sources[shot["source"]]
    source = library.original(src) if full else library.root / "assets" / (src["id"] + ".mp4")
    check(source.is_file(), "预览视频缺失，请在新工作目录中重新初始化。")
    size = HD if full else PROXY
    first = shot["base"] + clip["start"]
    frames = clip_length(clip)
    # Decode a short lead-in so frame-rate conversion can sample across the cut.
    lead = min(first, FPS)
    args = ffmpeg() + [
        "-ss", f"{(first - lead) / FPS:.3f}", "-t", f"{(lead + frames) / FPS + .25:.3f}",
        "-threads", "4", *local_input(source),
    ]
    if sound and not src["audio"]:
        args += ["-f", "lavfi", "-i", f"anullsrc=r={SAMPLE_RATE}:cl=stereo"]
    filters = [
        f"fps={FPS}:start_time=0", "tpad=stop_mode=clone:stop_duration=0.2",
        f"trim=start_frame={lead}:end_frame={lead + frames}", "setpts=PTS-STARTPTS",
    ]
    if full:
        filters += fit_canvas(size)
    filters += framing_filters(clip, size) + ["format=yuv420p", "setsar=1"]
    args += [
        "-map", "0:V:0", "-map_metadata", "-1", "-map_chapters", "-1", "-vf", ",".join(filters),
        "-c:v", "libx264", "-threads", "4", "-preset", "veryfast", "-crf", "18" if full else "19",
        "-g", str(FPS * 2), "-bf", "0", *COLOUR,
    ]
    if sound:
        af = [
            f"aresample={SAMPLE_RATE}:async=1:first_pts=0", "apad",
            f"atrim=start_sample={lead * AUDIO_PER_FRAME}:end_sample={(lead + frames) * AUDIO_PER_FRAME}",
            "asetpts=N/SR/TB", "afade=t=in:d=0.009", f"afade=t=out:st={frames / FPS - .009:.3f}:d=0.009",
        ]
        args += ["-map", "0:a:0" if src["audio"] else "1:a:0", "-af", ",".join(af),
                 "-c:a", "pcm_s16le", "-ar", str(SAMPLE_RATE), "-ac", "2"]
    else:
        args.append("-an")
    run(args + [output], cancel)


def chapter_title(library, index, clip):
    title = library.shots[clip["shot"]]["title"].encode("utf-8")[:240].decode("utf-8", "ignore").rstrip()
    return f"{index:02} {title}"


def verify(library, movie, frames, size, sound, clips, cancel):
    video, audio, chapters = probe(movie, cancel)
    check((video["width"], video["height"]) == size and video["codec_name"] == "h264"
          and video["pix_fmt"] == "yuv420p" and video["avg_frame_rate"] == f"{FPS}/1"
          and int(video["nb_frames"]) == frames and abs(float(video["duration"]) - frames / FPS) < .01
          and all(not entry.get("rotation") for entry in video.get("side_data_list", [])),
          "成片的画面或时长未通过检查。")
    check((not sound and not audio) or (sound and audio and audio["codec_name"] == "aac"
          and abs(float(audio["duration"]) - frames / FPS) < .04), "成片声音未通过检查。")
    check(len(chapters) == len(clips), "成片章节未通过检查。")
    cursor = 0
    for i, (mark, clip) in enumerate(zip(chapters, clips), 1):
        stop = cursor + clip_length(clip)
        check(mark.get("tags", {}).get("title") == chapter_title(library, i, clip)
              and abs(float(mark["start_time"]) - cursor / FPS) < .001
              and abs(float(mark["end_time"]) - stop / FPS) < .001, "章节标题或切点未通过检查。")
        cursor = stop


def render(library, project, mode, sound, status, cancel):
    project = library.project(project)
    check(mode in ("hd", "proxy") and type(sound) is bool, "导出设置无效")
    clips = project["clips"]
    check(clips, "请先加入至少一个镜头")
    full = mode == "hd"
    total = sum(map(clip_length, clips))
    folder = library.root / "exports"
    folder.mkdir(exist_ok=True)
    check(shutil.disk_usage(folder).free > 200e6 + total / FPS * (6e6 if full else 1e6),
          "剩余磁盘空间不足，请缩短时间线或改用预览版。")
    stamp = time.strftime("%Y%m%d-%H%M%S") + "-" + uuid.uuid4().hex[:6]
    with tempfile.TemporaryDirectory(prefix=".building-", dir=folder) as temp:
        work = Path(temp)
        deliver = work / "ready"
        deliver.mkdir()
        index = ["ffconcat version 1.0"]
        metadata = [";FFMETADATA1"]
        done = 0
        for i, clip in enumerate(clips, 1):
            n = clip_length(clip)
            title = chapter_title(library, i, clip)
            status(round(90 * done / total), f"{i} / {len(clips)}  {title}")
            part = work / f"{i}.mkv"
            encode(library, clip, full, sound, part, cancel)
            index += [f"file {part.name}", f"duration {n / FPS:.3f}"]
            escaped = re.sub(r"([\\=;#])", r"\\\1", title)
            metadata += ["[CHAPTER]", f"TIMEBASE=1/{FPS}", f"START={done}",
                         f"END={done + n}", "title=" + escaped]
            done += n
        (work / "list.ffconcat").write_text("\n".join(index) + "\n", encoding="utf-8")
        (work / "marks.txt").write_text("\n".join(metadata) + "\n", encoding="utf-8")
        status(92, "合并片段与章节")
        movie = deliver / "成片.mp4"
        args = ffmpeg() + [
            "-f", "concat", "-safe", "1", "-i", work / "list.ffconcat",
            "-f", "ffmetadata", "-i", work / "marks.txt",
            "-map", "0:v:0", "-map_metadata", "1", "-map_chapters", "1", "-c:v", "copy",
        ]
        if sound:
            args += ["-map", "0:a:0", "-c:a", "aac", "-b:a", "160k"]
        run(args + ["-movflags", "+faststart", movie], cancel)
        status(98, "校验画面、时长和章节")
        verify(library, movie, done, HD if full else PROXY, sound, clips, cancel)
        atomic_write(deliver / "草稿.json", dict(format=DRAFT_FORMAT, library=library.id, fps=FPS, **project))
        (deliver / "镜头清单.csv").write_bytes(plan_csv(library, project))
        if cancel.is_set():
            raise Cancelled
        deliver.rename(folder / stamp)
    return stamp
