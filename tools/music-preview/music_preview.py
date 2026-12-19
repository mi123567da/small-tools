"""把显式指定的本地音频打包成单个离线 HTML 试听页。"""

import argparse
import base64
import html
import os
import struct
import sys
import tempfile
import wave
from pathlib import Path


TEMPLATE = Path(__file__).with_name("player.html.in")
CHUNK = 3 * 65536  # 每个非末尾块编码后都不会有 Base64 补位。


def check_wave(stream):
    """检查 PCM 参数和最后一帧，避免把常见的截断文件打包进去。"""
    try:
        with wave.open(stream, "rb") as pcm:
            frames = pcm.getnframes()
            size = pcm.getsampwidth() * pcm.getnchannels()
            if frames < 1 or pcm.getframerate() < 1 or pcm.getsampwidth() > 4:
                raise ValueError("需要非空的 8/16/24/32 位 PCM WAV")
            pcm.setpos(frames - 1)
            if len(pcm.readframes(1)) != size:
                raise ValueError("WAV 缺少音频帧")
    except (wave.Error, EOFError, RuntimeError, struct.error) as exc:
        raise ValueError("WAV 损坏或不是支持的 PCM 格式") from exc


def check_ogg(stream):
    header = stream.read(27)
    if len(header) == 27 and header[:5] == b"OggS\x00" and header[26]:
        # 只读取首个 Ogg 页，确认段表和音频标识包都存在。
        segments = stream.read(header[26])
        payload = stream.read(sum(segments))
        if len(segments) == header[26] and len(payload) == sum(segments):
            if payload.startswith(b"\x01vorbis") and len(payload) >= 30:
                return
            if payload.startswith(b"OpusHead") and len(payload) >= 19:
                return
    raise ValueError("需要 Ogg Vorbis 或 Ogg Opus 音频")


def check_mp3(stream):
    header = stream.read(10)
    if header[:3] == b"ID3":
        if len(header) < 10 or any(b & 128 for b in header[6:]):
            raise ValueError("MP3 的 ID3 标签头损坏")
        size = 0
        for byte in header[6:]:
            size = (size << 7) | byte
        stream.seek(size, os.SEEK_CUR)
        header = stream.read(4)
    # MPEG Layer III 的同步位、版本、层、码率索引和采样率索引。
    if (
        len(header) < 4 or header[0] != 0xFF or header[1] & 0xE6 != 0xE2
        or header[1] & 0x18 == 0x08 or header[2] >> 4 == 15
        or header[2] & 0x0C == 0x0C or not stream.read(1)
    ):
        raise ValueError("未找到有效的 MP3 音频帧头")


FORMATS = {
    ".wav": ("audio/wav", check_wave),
    ".ogg": ("audio/ogg", check_ogg),
    ".mp3": ("audio/mpeg", check_mp3),
}


def write_track(out, path, number):
    suffix = path.suffix.lower()
    if suffix not in FORMATS:
        raise ValueError(f"{path.name} 的格式不支持，请选择 .wav、.ogg 或 .mp3")
    if not path.is_file():
        raise ValueError(f"{path.name} 不存在或不是普通文件")
    mime, check = FORMATS[suffix]
    with path.open("rb") as stream:
        try:
            check(stream)
        except ValueError as exc:
            raise ValueError(f"{path.name}　{exc}") from exc
        stream.seek(0)
        name = html.escape(path.stem)
        label = suffix[1:].upper()
        prefix = f'<li><button type="button" class="track" data-src="data:{mime};base64,'
        out.write(prefix.encode("ascii"))
        while block := stream.read(CHUNK):
            out.write(base64.b64encode(block))
        details = (
            f'"><span class="num">{number:02d}</span>'
            f'<span class="name">{name}</span><span class="format">{label}</span>'
            '</button></li>\n'
        )
        out.write(details.encode("utf-8"))


def build(inputs, output, title):
    if not inputs:
        raise ValueError("请至少指定一首音频")
    if output.suffix.lower() not in {".html", ".htm"}:
        raise ValueError("输出文件名需以 .html 或 .htm 结尾")
    if not output.parent.is_dir():
        raise ValueError("输出目录不存在，请先创建目录")
    if os.path.lexists(output):
        raise FileExistsError("输出已存在，请更换文件名")
    if not title.strip():
        raise ValueError("页面标题不能为空")

    if not TEMPLATE.is_file():
        raise ValueError("请将 player.html.in 和程序放在同一目录")
    template = TEMPLATE.read_text(encoding="utf-8")
    start, marker, end = template.partition("<!-- TRACKS -->")
    if not marker:
        raise ValueError("页面模板缺少曲目插入位置")
    start = start.replace("{{count}}", str(len(inputs)))
    start = start.replace("{{title}}", html.escape(title.strip()))

    # 同目录暂存，完整写入后才发布。发布操作本身拒绝覆盖，含并发创建的文件。
    temporary = tempfile.NamedTemporaryFile(dir=output.parent, suffix=".tmp", delete=False)
    tmp = Path(temporary.name)
    try:
        with temporary as out:
            out.write(start.encode("utf-8"))
            for number, path in enumerate(inputs, 1):
                write_track(out, path, number)
            out.write(end.encode("utf-8"))
        if os.name == "nt":
            os.rename(tmp, output)
        else:
            os.link(tmp, output)
    finally:
        tmp.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    parser.add_argument("audio", type=Path, nargs="+", metavar="音频",
                        help="按试听顺序列出 WAV、OGG 或 MP3 文件")
    parser.add_argument("-o", "--output", type=Path, required=True, metavar="页面.html",
                        help="新建的 HTML 文件，拒绝覆盖")
    parser.add_argument("-t", "--title", default="音乐试听", metavar="标题",
                        help="页面标题，默认使用“音乐试听”")
    args = parser.parse_args()
    try:
        build(args.audio, args.output, args.title)
    except (OSError, ValueError) as exc:
        print(f"生成失败　{exc}", file=sys.stderr)
        return 1
    print(f"已生成 {args.output}（{len(args.audio)} 首）")
    return 0


if __name__ == "__main__":
    sys.exit(main())
