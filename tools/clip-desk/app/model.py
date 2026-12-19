"""Local catalog, frame-based edit decisions and recoverable drafts."""
import json
import os
import re
import shutil
import threading
import uuid
from copy import deepcopy
from pathlib import Path

from media import CONTAINERS, FPS, check

LIMIT = 80
LENGTH = 15 * 60 * FPS
DRAFT_FORMAT = "clip-desk-1"


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def atomic_write(path, data):
    temp = path.with_name(path.name + "." + uuid.uuid4().hex + ".tmp")
    try:
        with temp.open("x", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2, allow_nan=False)
            f.flush()
            os.fsync(f.fileno())
        os.replace(temp, path)
    finally:
        temp.unlink(missing_ok=True)


def clip_length(clip):
    return clip["end"] - clip["start"]


class Library:
    def __init__(self, root):
        self.root = root
        self.data = root / "data"
        catalog = self.data / "catalog.json"
        check(catalog.is_file(), "找不到工作目录。请先运行 python app/prepare.py --demo 或指定 --workspace。")
        info = read_json(catalog)
        self.id = info["library"]
        self.sources = {}
        self.shots = {}
        self.assets = set()
        for source in info["sources"]:
            sid = source["id"]
            check(re.fullmatch(r"[0-9]+", sid) and sid not in self.sources, "视频编号无效。")
            check(source["file"] in {sid + ext for ext in CONTAINERS}, "视频文件名无效。")
            self.sources[sid] = source
            self.assets.add(f"assets/{sid}.mp4")
            for shot in source["shots"]:
                key = shot["id"]
                check(re.fullmatch(sid + r"-[0-9]+", key) and key not in self.shots, "镜头编号无效。")
                self.shots[key] = dict(shot, source=sid)
                for i in shot["stills"]:
                    check(type(i) is int and 0 <= i <= 6, "缩略图索引无效。")
                    self.assets.add(f"assets/stills/{key}-{i}.jpg")
        check(self.shots, "镜头库为空，请重新初始化。")

    def original(self, source):
        file = self.root / "media" / source["file"]
        try:
            stat = file.stat()
            valid = (file.is_file() and file.resolve().parent == self.root / "media"
                     and stat.st_size == source["size"] and str(stat.st_mtime_ns) == source["mtime"])
        except OSError:
            valid = False
        check(valid, source["name"] + " 的工作副本已移动或改动，请恢复副本或使用预览版导出。")
        return file

    def sources_for_ui(self):
        rows = []
        for source in self.sources.values():
            try:
                self.original(source)
                online = True
            except ValueError:
                online = False
            rows.append({k: source[k] for k in ("id", "name", "shape", "audio", "shots")} | {"online": online})
        return rows

    def example(self):
        # Take up to two seconds per shot from the current library.
        selected = list(self.shots.values())[:6]
        clips = []
        for shot in selected:
            length = min(shot["length"], 2 * FPS)
            start = (shot["length"] - length) // 2
            clips.append(dict(shot=shot["id"], start=start, end=start + length))
        return dict(id="example", name="选片示例", clips=clips)

    def project(self, obj):
        check(type(obj) is dict, "草稿格式不正确")
        name = obj.get("name")
        check(type(name) is str and 0 < len(name.strip()) <= 40 and
              not re.search(r"[\x00-\x1f\ud800-\udfff]", name), "片名需为 1 至 40 个字")
        clips = obj.get("clips")
        check(type(clips) is list and len(clips) <= LIMIT, "每条时间线最多 80 个片段")
        clean = []
        for clip in clips:
            check(type(clip) is dict, "片段格式不正确")
            key, a, b = (clip.get(k) for k in ("shot", "start", "end"))
            check(type(key) is str and key in self.shots, "镜头不在本地素材库中")
            check(type(a) is type(b) is int and 0 <= a < b <= self.shots[key]["length"] and b - a >= 5,
                  "剪辑区间超出镜头或不足 0.2 秒")
            item = dict(shot=key, start=a, end=b)
            boxes = clip.get("masks", [])
            check(type(boxes) is list and len(boxes) <= 6, "每个片段最多 6 个遮挡框")
            for box in boxes:
                check(type(box) is list and len(box) == 4 and all(type(v) is int for v in box)
                      and 0 <= box[0] < box[2] <= 10000 and 0 <= box[1] < box[3] <= 10000, "遮挡框位置无效")
            if boxes:
                item["masks"] = deepcopy(boxes)
            crop = clip.get("framing", "")
            check(crop in ("", "top", "middle", "bottom", "detail"), "取景方式无效")
            if crop:
                item["framing"] = crop
            clean.append(item)
        check(sum(map(clip_length, clean)) <= LENGTH, "每条时间线最长 15 分钟")
        return dict(name=name.strip(), clips=clean)

    def state(self, obj):
        check(type(obj) is dict, "草稿数据不正确")
        favorites = obj.get("favorites")
        check(type(favorites) is list and len(favorites) <= len(self.shots) and
              all(type(k) is str and k in self.shots for k in favorites), "收藏数据异常")
        projects = obj.get("projects")
        check(type(projects) is list and 1 <= len(projects) <= 40, "请保留 1 至 40 份草稿")
        ids = set()
        data = []
        for item in projects:
            val = self.project(item)
            key = item.get("id")
            check(type(key) is str and re.fullmatch(r"[0-9a-zA-Z_-]{1,48}", key)
                  and key not in ids, "草稿编号重复或无效")
            ids.add(key)
            data.append(dict(id=key, **val))
        check(type(obj.get("active")) is str and obj["active"] in ids, "当前草稿已失效")
        return dict(projects=data, active=obj["active"], favorites=sorted(set(favorites)))


class Conflict(Exception):
    pass


class Store:
    def __init__(self, library):
        self.library = library
        self.path = library.data / "drafts.json"
        self.backup = library.data / "drafts.previous.json"
        self.lock = threading.Lock()
        self.notice = ""
        if not self.path.exists() and not self.backup.exists():
            self.rev = 0
            self.state = library.state(dict(active="example", projects=[library.example()], favorites=[]))
            return
        for candidate in (self.path, self.backup):
            try:
                item = read_json(candidate)
                check(item["library"] == library.id, "草稿属于不同的素材库")
                self.state = library.state(item)
                self.rev = int(item["revision"])
            except (OSError, ValueError, KeyError, TypeError, RecursionError):
                continue
            if candidate == self.backup:
                self.notice = "草稿异常，已读取上一个本地备份。"
                if self.path.exists():
                    shutil.copyfile(self.path, library.data / ("damaged-" + uuid.uuid4().hex + ".json"))
            return
        raise ValueError("两份草稿均无法读取，原文件已保留，请检查工作目录中的 data。")

    def snapshot(self):
        return dict(library=self.library.id, revision=self.rev, **deepcopy(self.state))

    def get(self):
        with self.lock:
            return self.snapshot()

    def put(self, payload):
        check(payload.get("library") == self.library.id, "草稿属于不同的素材库")
        new = self.library.state(payload)
        with self.lock:
            if new == self.state:
                return self.rev
            if payload.get("revision") != self.rev:
                raise Conflict("另一窗口已更新草稿，请先导出当前草稿 JSON，再刷新页面。")
            atomic_write(self.backup, self.snapshot())
            atomic_write(self.path, dict(library=self.library.id, revision=self.rev + 1, **new))
            self.state = new
            self.rev += 1
            return self.rev
