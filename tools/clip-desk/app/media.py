"""Shared FFmpeg settings for the local preview and the final render."""
import json
import shutil
import subprocess
from pathlib import Path

FPS = 25
PROXY = (432, 768)
HD = (1080, 1920)
SAMPLE_RATE = 48000
AUDIO_PER_FRAME = SAMPLE_RATE // FPS
CONTAINERS = {
    ".mp4": "mov", ".m4v": "mov", ".mov": "mov",
    ".mkv": "matroska", ".webm": "matroska", ".avi": "avi",
}
COLOUR = [
    "-color_primaries", "bt709", "-color_trc", "bt709",
    "-colorspace", "bt709", "-color_range", "tv",
]


class Cancelled(Exception):
    pass


def check(condition, message):
    if not condition:
        raise ValueError(message)


def executable(name):
    path = shutil.which(name)
    check(path, f"未找到 {name}，请将 FFmpeg 和 ffprobe 加入 PATH。")
    return path


def ffmpeg():
    return [
        executable("ffmpeg"), "-nostdin", "-hide_banner", "-loglevel", "error",
        "-n", "-filter_threads", "3",
    ]


def local_input(path: Path):
    # Restrict user inputs to regular local containers. Never open playlists or URLs.
    fmt = CONTAINERS.get(path.suffix.lower())
    check(fmt, "不支持此视频格式")
    return ["-protocol_whitelist", "file", "-f", fmt, "-i", path]


def run(args, cancel=None):
    if cancel is not None and cancel.is_set():
        raise Cancelled
    with subprocess.Popen(
        args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    ) as process:
        try:
            while True:
                try:
                    output, errors = process.communicate(timeout=.3 if cancel else None)
                    break
                except subprocess.TimeoutExpired:
                    if cancel.is_set():
                        raise Cancelled
        finally:
            if process.poll() is None:
                process.terminate()
                process.communicate()
        if process.returncode:
            raise RuntimeError(errors.decode("utf-8", "replace").strip()[-1400:] or "FFmpeg 执行失败。")
        return output


def probe(path, cancel=None):
    data = json.loads(run([
        executable("ffprobe"), "-v", "error", "-show_streams", "-show_chapters",
        "-of", "json", *local_input(path),
    ], cancel))
    streams = data.get("streams", [])
    video = next((s for s in streams if s["codec_type"] == "video"
                  and not s.get("disposition", {}).get("attached_pic")), None)
    check(video, f"{path.name} 没有可用的视频流。")
    audio = next((s for s in streams if s["codec_type"] == "audio"), None)
    return video, audio, data.get("chapters", [])


def fit_canvas(size):
    """Fit the full display aspect ratio inside a portrait canvas, after auto-rotation."""
    width, height = size
    return [
        f"scale=w='max(2,trunc(min({width},{height}*dar)/2)*2)'"
        f":h='max(2,trunc(min({height},{width}/dar)/2)*2)':flags=lanczos:out_color_matrix=bt709",
        "setsar=1", "format=yuv420p", f"pad={width}:{height}:(ow-iw)/2:(oh-ih)/2:black",
    ]
