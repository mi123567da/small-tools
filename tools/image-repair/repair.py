from pathlib import Path
from functools import lru_cache
import io
import json
import os
import subprocess
import tempfile

from detail import Locator, encode, sharpen
import cv2
import numpy as np
from PIL import Image, ImageOps

MODEL = Path(__file__).with_name('lama_fp32.onnx')
VIDEO = {'.mp4', '.mov', '.mkv', '.avi', '.webm', '.m4v', '.ts'}
PICTURES = {'.jpg', '.jpeg', '.png', '.webp', '.bmp', '.tif', '.tiff'}
HIDDEN = getattr(subprocess, "CREATE_NO_WINDOW", 0)


def command(args):
    try:
        result = subprocess.run(args, capture_output=True, creationflags=HIDDEN)
    except FileNotFoundError as exc:
        raise RuntimeError(f'找不到 {args[0]}。请安装 FFmpeg 并将 ffmpeg 和 ffprobe 加入 PATH。') from exc
    if result.returncode:
        raise RuntimeError(result.stderr.decode('utf8', 'replace')[-800:])
    return result.stdout


def probe(path):
    data = command(['ffprobe', '-v', 'error', '-protocol_whitelist', 'file',
                    '-show_streams', '-show_format', '-of', 'json', path])
    return json.loads(data)


def read_picture(path):
    with Image.open(path) as image:
        if getattr(image, 'is_animated', False):
            raise ValueError('请使用静态图片或视频文件')
        mode = 'RGBA' if image.has_transparency_data else 'RGB'
        return ImageOps.exif_transpose(image).convert(mode)


def corner(size):
    w, h = size
    scale = w / 640
    return max(0, round(w-57*scale)), max(0, round(h-33*scale)), round(w-7*scale), round(h-7*scale)


@lru_cache(maxsize=1)
def model():
    if not MODEL.is_file():
        raise FileNotFoundError('未找到 lama_fp32.onnx，请使用图片快速模式。')
    try:
        import onnxruntime as ort
    except ImportError as exc:
        raise RuntimeError('模型模式需要 onnxruntime。也可以勾选“图片快速模式”。') from exc
    options = ort.SessionOptions()
    options.intra_op_num_threads = 6
    return ort.InferenceSession(str(MODEL),
                                sess_options=options, providers=['CPUExecutionProvider'])


def validate(size, boxes):
    w, h = size
    if not boxes:
        raise ValueError('请先框选需要修复的区域')
    mask = np.zeros((h, w), np.uint8)
    for x, y, right, bottom in boxes:
        if not (0 <= x < right <= w and 0 <= y < bottom <= h):
            raise ValueError('选区超出画面，请重新框选')
        mask[y:bottom, x:right] = 255
    if cv2.countNonZero(mask) > w*h*0.9:
        raise ValueError('选区合计超过画面的 90%，请缩小范围，保留周围的参考画面')
    return mask


def repair_image(image, boxes, fast=True, enhance=False):
    mask = validate(image.size, boxes)
    w, h = image.size
    rgb = np.array(image.convert('RGB'))
    if fast:
        rgb = cv2.inpaint(rgb, mask, 3, cv2.INPAINT_TELEA)
    else:
        for x, y, right, bottom in boxes:
            side = max(240, 3 * max(right-x, bottom-y))
            left = max(0, min(w-side, (x+right-side)//2))
            top = max(0, min(h-side, (y+bottom-side)//2))
            patch = rgb[top:top+side, left:left+side]
            region = mask[top:top+side, left:left+side]
            ph, pw = region.shape
            padded = cv2.copyMakeBorder(patch, 0, max(ph,pw)-ph, 0, max(ph,pw)-pw, cv2.BORDER_REFLECT)
            matte = cv2.copyMakeBorder(region, 0, max(ph,pw)-ph, 0, max(ph,pw)-pw, cv2.BORDER_REFLECT)
            pixels = cv2.resize(padded, (512,512)).astype('float32') / 255
            alpha = cv2.resize(matte, (512,512), interpolation=cv2.INTER_NEAREST)
            alpha = cv2.dilate(alpha, np.ones((3,3), np.uint8))
            result = model().run(None, {'image': pixels.transpose(2,0,1)[None],
                                         'mask': (alpha[None,None] > 0).astype('float32')})[0]
            generated = result[0].transpose(1,2,0)
            restored = cv2.resize(generated, (max(ph,pw), max(ph,pw)), interpolation=cv2.INTER_AREA)
            area = restored[y-top:bottom-top, x-left:right-left]
            rgb[y:bottom,x:right] = np.clip(area.round(), 0, 255).astype(np.uint8)
    if enhance:
        sharpen(rgb, mask!=0)
    output = Image.fromarray(rgb)
    if image.mode == 'RGBA':
        output.putalpha(image.getchannel('A'))
    if image.info.get('icc_profile'):
        output.info['icc_profile'] = image.info['icc_profile']
    return output


def video_filter(size, boxes):
    validate(size, boxes)
    w, h = size
    filters = []
    for x,y,right,bottom in boxes:
        x, y = max(1,x), max(1,y)
        width, height = min(w-1,right)-x, min(h-1,bottom)-y
        if min(width,height) < 4:
            raise ValueError('视频选区太小，请多框几像素')
        filters.append(f'delogo=x={x}:y={y}:w={width}:h={height}')
    return ','.join(filters)


def video_frame(path, seconds=0, filters='null'):
    data = command(['ffmpeg','-nostdin','-v','error','-ss',str(seconds),
                    '-protocol_whitelist','file','-i',path,'-map','0:V:0',
                    '-vf',filters,'-frames:v','1','-f','image2pipe','-c:v','png','-'])
    if not data:
        raise ValueError('未取得这一帧，请把进度条往前移')
    return Image.open(io.BytesIO(data)).convert('RGB')


def video_preview(path, seconds, size, boxes, reference, enhance):
    if reference is None and not enhance:
        return video_frame(path,seconds,video_filter(size,boxes))
    validate(size,boxes)
    pixels,found = encode(path,None,Locator(boxes,reference),enhance,seconds)
    if not found:
        raise ValueError('这帧未匹配到字符。可换一帧或重新选择模板。')
    return Image.fromarray(cv2.cvtColor(pixels,cv2.COLOR_BGR2RGB))


def render_video(path, dest, size, boxes, reference, enhance, report):
    vf = video_filter(size, boxes)
    args = ['ffmpeg','-nostdin','-v','error','-protocol_whitelist','file',
            '-i',path,'-map','0:V:0','-map','0:a?',
            '-vf',vf,'-fps_mode','passthrough','-c:v','libx264','-preset','fast','-crf','16',
            '-pix_fmt','yuv420p' if all(n%2==0 for n in size) else 'yuv444p','-movflags','+faststart']
    streams = probe(path)['streams']
    audio = [s for s in streams if s['codec_type']=='audio']
    keep = all(s['codec_name'] in ('aac','mp3','alac','ac3','eac3') for s in audio)
    if reference is not None or enhance:
        silent = dest.with_name('frames.mp4')
        hits,count = encode(path,silent,Locator(boxes,reference),enhance)
        if report is not None:
            report.update(hits=hits,count=count)
        track = next(stream for stream in streams if stream['codec_type']=='video'
                     and not stream.get('disposition',{}).get('attached_pic'))
        start = float(track.get('start_time',0))
        args = ['ffmpeg','-nostdin','-v','error','-copyts','-i',silent,'-itsoffset',str(-start),
                '-protocol_whitelist','file','-i',path,'-map','0:v:0','-map','1:a?',
                '-c:v','copy','-movflags','+faststart']
    command(args + (['-c:a' ,'copy'] if keep else ['-c:a','aac','-b:a','192k']) + [dest])
    checks = probe(dest)['streams']
    if len([s for s in checks if s['codec_type']=='audio']) != len(audio):
        raise RuntimeError('导出音轨数不一致')


def output_directory(path):
    return Path(path).parent / '成品'


def export(path, boxes, fast=True, folder=None, name=None, reference=None, enhance=False, report=None):
    path = Path(path).resolve(strict=True)
    folder = Path(folder) if folder is not None else output_directory(path)
    video = path.suffix.lower() in VIDEO
    ext = '.mp4' if video else '.png'
    stem = name or path.stem + '-修复'
    if Path(stem).name != stem or ':' in stem:
        raise ValueError('成品名称不能包含路径')
    folder.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=folder) as tmp:
        work = Path(tmp) / ('result' + ext)
        if video:
            render_video(path, work, video_frame(path).size, boxes, reference, enhance, report)
        else:
            output = repair_image(read_picture(path), boxes, fast, enhance)
            output.save(work)
            with Image.open(work) as check:
                check.verify()
        index = 1
        while True:
            suffix = '' if index == 1 else f'-{index}'
            dest = folder / (stem + suffix + ext)
            try:
                # Windows 的 rename 拒绝同名目标，其他平台用硬链接避免静默覆盖。
                if os.name == 'nt':
                    work.rename(dest)
                else:
                    dest.hardlink_to(work)
                return dest
            except FileExistsError:
                index += 1
