"""Single-user loopback editor. Only the configured web and media files are served."""
import argparse
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import threading
import time
import traceback
import webbrowser
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from media import Cancelled, check, executable
from model import Conflict, Library, Store, read_json
from render import plan_csv, render

WEB = Path(__file__).resolve().parents[1] / "web"
MIMES = {
    ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8", ".jpg": "image/jpeg",
    ".mp4": "video/mp4", ".svg": "image/svg+xml",
}
RUN_ID = r"[0-9]{8}-[0-9]{6}-[0-9a-f]{6}"


@contextmanager
def exclusive_workspace(root):
    """Release the OS lock on normal exit and after an interrupted process."""
    with (root / "data" / "instance.lock").open("a+b") as handle:
        try:
            if os.name == "nt":
                import msvcrt
                handle.seek(0)
                msvcrt.locking(handle.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            raise ValueError("该工作目录已打开或不可写。请检查权限，或使用正在运行的服务。") from None
        yield


def open_folder(path):
    if os.name == "nt":
        os.startfile(path)
    else:
        command = "open" if sys.platform == "darwin" else "xdg-open"
        check(shutil.which(command), "请在工作目录的 exports 子目录查看成片。")
        subprocess.Popen([command, str(path)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


class Session:
    def __init__(self, library, port):
        self.library = library
        self.store = Store(library)
        self.folder = library.root / "exports"
        self.folder.mkdir(exist_ok=True)
        self.host = f"127.0.0.1:{port}"
        self.token = "/" + secrets.token_urlsafe(24) + "/"
        self.lock = threading.Lock()
        self.cancel = threading.Event()
        self.job = dict(state="idle")
        self.worker = None

    def note(self):
        try:
            with (self.library.data / "errors.log").open("a", encoding="utf-8") as handle:
                handle.write(time.strftime("%Y-%m-%d %H:%M:%S") + " " + traceback.format_exc() + "\n")
        except OSError:
            pass

    def result_dir(self, key):
        check(type(key) is str and re.fullmatch(RUN_ID, key), "目录不存在")
        path = self.folder / key
        check(path.resolve() == path and (path / "成片.mp4").is_file(), "成片已移动或删除")
        return path

    def saved_project(self, path):
        item = read_json(path / "草稿.json")
        check(item["library"] == self.library.id, "对应的素材库不同。")
        return self.library.project(item)

    def history(self):
        result = []
        for path in sorted(self.folder.iterdir(), reverse=True):
            if not re.fullmatch(RUN_ID, path.name):
                continue
            try:
                folder = self.result_dir(path.name)
                project = self.saved_project(folder)
                result.append(dict(key=path.name, name=project["name"], size=(folder / "成片.mp4").stat().st_size))
            except (OSError, ValueError, KeyError):
                continue
            if len(result) >= 80:
                break
        return result

    def start(self, payload):
        item = self.library.project(payload.get("project"))
        mode = payload.get("mode")
        sound = payload.get("sound")
        check(item["clips"], "时间线为空")
        check(mode in ("hd", "proxy") and type(sound) is bool, "导出参数错误")
        with self.lock:
            check(self.job["state"] != "busy", "已有导出任务")
            self.cancel = threading.Event()
            self.job = dict(state="busy", percent=0, details="正在准备", name=item["name"])
            self.worker = threading.Thread(target=self.export, args=(item, mode, sound))
            self.worker.start()
            return self.job

    def export(self, item, mode, sound):
        def update(n, text):
            with self.lock:
                self.job = dict(self.job, percent=n, details=text)

        try:
            key = render(self.library, item, mode, sound, update, self.cancel)
            result = dict(state="ok", percent=100, key=key, name=item["name"])
        except Cancelled:
            result = dict(state="cancel")
        except ValueError as exc:
            result = dict(state="error", details=str(exc))
        except Exception:
            self.note()
            result = dict(state="error", details="导出失败。请检查工作目录下的 data/errors.log。")
        with self.lock:
            self.job = result


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(15)
        self.app = self.server.app

    def log_message(self, *args):
        # The session URL is intentionally omitted from request logs.
        pass

    def headers_for(self, code, mime, size, extra=None):
        self.send_response(code)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(size))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Content-Security-Policy", "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; "
                         "object-src 'none'; style-src 'self' 'unsafe-inline'; form-action 'none'")
        for key, value in (extra or {}).items():
            self.send_header(key, value)
        self.end_headers()

    def send_bytes(self, data, mime, code=200):
        self.headers_for(code, mime, len(data))
        if self.command != "HEAD":
            self.wfile.write(data)

    def reply(self, obj, code=200):
        self.send_bytes(json.dumps(obj, ensure_ascii=False).encode("utf-8"), "application/json; charset=utf-8", code)

    def stream(self, path, download=False):
        if not path.is_file() or path.resolve() != path:
            return self.reply({"error": "找不到本地文件"}, 404)
        length = path.stat().st_size
        first, last = 0, length - 1
        headers = {"Accept-Ranges": "bytes"}
        if download:
            headers["Content-Disposition"] = 'attachment; filename="clip-desk.mp4"'
        requested = self.headers.get("Range", "")
        if requested:
            match = re.fullmatch(r"bytes=(\d{0,15})-(\d{0,15})", requested.strip())
            if match and any(match.groups()):
                start, end = match.groups()
                first = int(start) if start else max(0, length - int(end))
                last = min(int(end), last) if end and start else last
            else:
                first = length
            if first > last:
                return self.headers_for(416, "text/plain", 0, {"Content-Range": f"bytes */{length}"})
            headers["Content-Range"] = f"bytes {first}-{last}/{length}"
        left = last - first + 1
        with path.open("rb") as handle:
            self.headers_for(206 if requested else 200, MIMES[path.suffix], left, headers)
            if self.command == "HEAD":
                return
            handle.seek(first)
            while left:
                block = handle.read(min(262144, left))
                if not block:
                    break
                self.wfile.write(block)
                left -= len(block)

    def get(self, route):
        app, library = self.app, self.app.library
        if route in ("", "index.html", "theme.css", "desk.js", "mark.svg"):
            return self.stream(WEB / (route or "index.html"))
        if route in library.assets:
            return self.stream(library.root / route)
        if route == "api/boot":
            return self.reply(dict(sources=library.sources_for_ui(), state=app.store.get(),
                                   examples=[library.example()], notice=app.store.notice, job=app.job))
        if route == "api/job":
            return self.reply(app.job)
        if route == "api/history":
            return self.reply(app.history())
        match = re.fullmatch(r"(movie|download|project)/(" + RUN_ID + ")", route)
        if match:
            folder = app.result_dir(match[2])
            if match[1] == "project":
                return self.reply(app.saved_project(folder))
            return self.stream(folder / "成片.mp4", match[1] == "download")
        self.reply({"error": "路径不存在"}, 404)

    def post(self, route):
        app = self.app
        if self.headers.get("Origin") != "http://" + app.host:
            return self.reply({"error": "仅接受本机编辑页操作"}, 403)
        size = int(self.headers.get("Content-Length", "0"))
        check(0 < size <= 2_000_000, "请求大小无效")
        obj = json.loads(self.rfile.read(size))
        check(type(obj) is dict, "表单格式错误")
        if route == "api/save":
            return self.reply(dict(revision=app.store.put(obj)))
        if route == "api/export":
            return self.reply(app.start(obj))
        if route == "api/cancel":
            app.cancel.set()
            return self.reply(dict(ok=True))
        if route == "api/csv":
            data = plan_csv(app.library, app.library.project(obj))
            return self.send_bytes(data, "text/csv; charset=utf-8")
        if route == "api/folder":
            open_folder(app.result_dir(obj["key"]) if obj.get("key") else app.folder)
            return self.reply(dict(ok=True))
        self.reply({"error": "路径不存在"}, 404)

    def dispatch(self):
        try:
            path = urlsplit(self.path).path
            if self.headers.get("Host") != self.app.host or not path.startswith(self.app.token):
                return self.reply({"error": "链接已失效，请打开终端中的本地网址。"}, 404)
            route = path[len(self.app.token):]
            if self.command == "POST":
                self.post(route)
            else:
                self.get(route)
        except (ConnectionError, TimeoutError):
            pass
        except Conflict as exc:
            self.reply({"error": str(exc)}, 409)
        except (ValueError, RecursionError) as exc:
            self.reply({"error": str(exc)[:180]}, 400)
        except Exception:
            self.app.note()
            self.reply({"error": "本地读写失败，请检查工作目录和磁盘剩余空间。"}, 500)

    do_GET = do_HEAD = do_POST = dispatch


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--no-browser", action="store_true", help="仅打印本地网址")
    parser.add_argument("--workspace", type=Path, default=Path("work"), help="已初始化的工作目录")
    args = parser.parse_args()
    executable("ffmpeg")
    executable("ffprobe")
    library = Library(args.workspace.resolve())
    with exclusive_workspace(library.root), ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        app = server.app = Session(library, server.server_port)
        url = "http://" + app.host + app.token
        print(url, flush=True)
        print("按 Ctrl+C 停止服务。请勿转发此临时网址。", flush=True)
        if not args.no_browser:
            webbrowser.open(url)
        try:
            server.serve_forever()
        except KeyboardInterrupt:
            app.cancel.set()
            if app.worker:
                app.worker.join()


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError) as exc:
        raise SystemExit(f"启动失败 · {exc}") from None
