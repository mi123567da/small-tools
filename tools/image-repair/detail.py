"""局部增强与同字跳位跟踪。帧缓存只存在内存中。"""
from collections import deque
from fractions import Fraction

import cv2
import numpy as np


def sharpen(pixels, mask):
    # 仅回写选区，限制过冲，避免白边。
    soft = cv2.GaussianBlur(pixels, (0,0), 1.1)
    detail = np.clip(pixels.astype(np.int16) - soft, -16, 16)
    improved = np.clip(pixels + 0.52 * detail, 0, 255).astype(np.uint8)
    pixels[mask] = improved[mask]


def features(gray):
    blurred = cv2.GaussianBlur(gray, (0,0), 2.0)
    return cv2.subtract(gray, blurred, dtype=cv2.CV_32F)


class Locator:
    def __init__(self, boxes, reference=None):
        self.boxes = boxes
        self.templates = []
        if reference is not None:
            gray = cv2.cvtColor(np.asarray(reference.convert('RGB')), cv2.COLOR_RGB2GRAY)
            edge = features(gray)
            for x,y,r,b in boxes:
                template = edge[y:b,x:r].copy()
                if template.std() < 3:
                    raise ValueError('选区缺少清晰笔画，请在字符最清楚的一帧重新框选。')
                self.templates.append(template)

    def locate(self, gray):
        if not self.templates:
            return self.boxes
        target = features(gray)
        boxes = []
        for template in self.templates:
            h,w = template.shape
            scores = cv2.matchTemplate(target, template, cv2.TM_CCOEFF_NORMED)
            _, best, _, (x,y) = cv2.minMaxLoc(scores)
            if best >= 0.52:
                boxes.append((x,y,x+w,y+h))
        return boxes


def align(current, other, box):
    # 用选区外的角点估计局部平移。邻帧选区、画面外区域不参与填充。
    frame,gray,blocked = current
    src,src_gray,src_blocked = other
    x,y,r,b = box
    h,w = gray.shape
    left,top = max(0,x-55), max(0,y-55)
    right,bottom = min(w,r+55), min(h,b+55)
    area = np.s_[top:bottom,left:right]
    a = gray[area]
    other_gray = src_gray[area]
    safe = cv2.dilate(blocked[area], np.ones((9,9),np.uint8)) == 0
    if np.count_nonzero(safe) < 50:
        return None
    shifts = [(0,0)]
    points = cv2.goodFeaturesToTrack(a, 60, 0.02, 5, mask=safe.astype(np.uint8))
    if points is not None and len(points) >= 4:
        moved, ok, error = cv2.calcOpticalFlowPyrLK(a,other_gray,points,None,winSize=(15,15),maxLevel=2)
        valid = (ok.ravel()>0) & (error.ravel()<16)
        if valid.sum() >= 4:
            delta = np.median((moved-points)[valid,0,:], axis=0)
            shifts.insert(0,tuple(np.rint(delta).astype(int)))
    for dx,dy in shifts:
        if not (0<=x+dx<r+dx<=w and 0<=y+dy<b+dy<=h):
            continue
        available = src_blocked[y+dy:b+dy,x+dx:r+dx]==0
        if not available.any():
            continue
        l,t = max(left,-dx),max(top,-dy)
        u,v = min(right,w-dx),min(bottom,h-dy)
        dst_area = np.s_[t:v,l:u]
        src_area = np.s_[t+dy:v+dy,l+dx:u+dx]
        visible = (blocked[dst_area]==0) & (src_blocked[src_area]==0)
        if visible.sum()<50:
            continue
        diff = cv2.absdiff(frame[dst_area],src[src_area])[visible]
        if diff.mean()<7 and np.percentile(diff,90)<18:
            return src[y+dy:b+dy,x+dx:r+dx],available
    return None


def describe(pixels,locator):
    gray = cv2.cvtColor(pixels,cv2.COLOR_BGR2GRAY)
    boxes = locator.locate(gray)
    mask = np.zeros(gray.shape,np.uint8)
    for x,y,r,b in boxes:
        mask[y:b,x:r]=255
    return (pixels,gray,mask),boxes


def restore(current, boxes, neighbors, enhance):
    frame,gray,mask=current
    if not boxes:
        return frame
    output = frame.copy()
    missing = mask.copy()
    if enhance:
        for box in boxes:
            x,y,r,b=box
            region=output[y:b,x:r]
            todo=missing[y:b,x:r]
            for other in neighbors:
                match=align(current,other,box)
                if match is None:
                    continue
                data,valid=match
                usable=valid & (todo!=0)
                region[usable]=data[usable]
                todo[usable]=0
                if not todo.any():
                    break
    if missing.any():
        output=cv2.inpaint(output,missing,3,cv2.INPAINT_TELEA)
    if enhance:
        for x,y,r,b in boxes:
            sharpen(output[y:b,x:r],mask[y:b,x:r]!=0)
    return output


def decode(container, stream, locator):
    for raw in container.decode(stream):
        rgb=raw.to_ndarray(format='bgr24')
        if raw.rotation:
            rgb=np.ascontiguousarray(np.rot90(rgb, round(raw.rotation/90)))
        current,boxes=describe(rgb,locator)
        yield raw.pts, current,boxes


def windows(frames, distance):
    previous=deque(maxlen=distance)
    future=deque()
    for item in frames:
        future.append(item)
        if len(future)>distance:
            now=future.popleft()
            yield now, previous, future
            previous.append(now)
    while future:
        now=future.popleft()
        yield now, previous, future
        previous.append(now)


def candidates(previous,future):
    for gap in (1,4,8):
        if len(previous)>=gap:
            yield previous[-gap][1]
        if len(future)>=gap:
            yield future[gap-1][1]


def encode(path,dest,locator,enhance,preview_time=None):
    try:
        import av
    except ImportError as exc:
        raise RuntimeError('视频增强和移动字符跟踪需要 PyAV。请安装 av，或取消勾选“局部增强”和“移动字符”。') from exc
    hits=total=0
    with av.open(str(path), options={'protocol_whitelist': 'file'}) as source:
        stream=next(s for s in source.streams.video if not s.disposition.attached_pic & s.disposition)
        rate=stream.average_rate or Fraction(30,1)
        start=stream.start_time or 0
        distance=0
        if enhance:
            distance=8 if stream.width*stream.height<=2200000 else 4
        if preview_time is not None:
            target=start+int(preview_time/float(stream.time_base))
            source.seek(max(start,target-int((distance+2)/rate/stream.time_base)),stream=stream)
        frames=windows(decode(source,stream,locator),distance)
        output=None
        try:
            for (pts,current,boxes),previous,future in frames:
                if preview_time is not None and pts is not None and pts<target:
                    continue
                restored=restore(current,boxes,list(candidates(previous,future)),enhance)
                if preview_time is not None:
                    return restored,bool(boxes)
                if output is None:
                    output=av.open(str(dest),'w')
                    video=output.add_stream('libx264',rate=rate)
                    video.height,video.width=restored.shape[:2]
                    video.pix_fmt='yuv420p' if video.height%2==video.width%2==0 else 'yuv444p'
                    video.time_base=stream.time_base
                    video.codec_context.time_base=stream.time_base
                    video.options={'crf':'16','preset':'fast'}
                result=av.VideoFrame.from_ndarray(restored,format='bgr24')
                result.pts=pts-start if pts is not None else round(total/rate/stream.time_base)
                result.time_base=stream.time_base
                output.mux(video.encode(result))
                hits+=bool(boxes)
                total+=1
            if output is None:
                raise ValueError('未读到视频画面，尝试更早的一帧。')
            output.mux(video.encode())
        finally:
            if output:
                output.close()
    if not hits:
        raise ValueError('没有匹配到字符，请在笔画清楚时紧贴字符重新框选。')
    return hits,total
