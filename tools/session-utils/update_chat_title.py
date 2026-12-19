"""通过本地 Codex 代理检查当前会话，或将其改为用户指定的标题。"""

import argparse
import base64
import contextlib
import hashlib
import json
import os
from pathlib import Path
import queue
import struct
import subprocess
import sys
import threading
import uuid


def checked_title(text):
    if not text or text != text.strip() or not text.isprintable():
        raise ValueError("请输入单行可打印标题，首尾不要留空白。")
    return text


def current_id():
    target = os.environ.get("CODEX_THREAD_ID", "")
    try:
        parsed = uuid.UUID(target)
    except ValueError:
        raise ValueError("当前终端缺少有效的 CODEX_THREAD_ID。") from None
    if not parsed.int or str(parsed) != target.lower():
        raise ValueError("当前会话标识无效。")
    session = os.environ.get("CODEX_SESSION_ID")
    if session and session.lower() != str(parsed):
        raise ValueError("环境中的会话标识不一致，已停止。")
    return str(parsed)


def data_home():
    configured = os.environ.get("CODEX_HOME")
    home = Path(configured) if configured else Path.home() / ".codex"
    if not home.is_absolute() or not home.is_dir():
        raise ValueError("找不到当前 Codex 数据目录。")
    return home.resolve()


def executable():
    # 只在 PATH 的绝对目录里找程序，避免自动执行工作目录里的同名文件。
    for entry in os.get_exec_path():
        folder = Path(entry)
        if folder.is_absolute() and folder != Path.cwd():
            candidate = folder / "codex.exe"
            if candidate.is_file():
                return str(candidate)
    raise ValueError("请确认可信的 codex.exe 已在 PATH 中。")


class AppServer:
    """仅使用本地 app-server proxy 的标准输入输出，不另启独立服务。"""

    def __init__(self):
        self.lock = threading.Lock()
        self.box = queue.Queue()
        self.seq = 0

    def __enter__(self):
        home = data_home()
        self.proc = subprocess.Popen(
            [executable(), "app-server", "proxy"], cwd=home,
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        try:
            threading.Thread(target=self.reader, daemon=True).start()
            if self.box.get(timeout=5) is not True:
                raise ConnectionError()
            result = self.call("initialize", {
                "clientInfo": {"name": "thread_title", "version": "1.0.0"},
                "capabilities": {"experimentalApi": True},
            })
            reported = result.get("codexHome") if isinstance(result, dict) else None
            if not isinstance(reported, str) or not Path(reported).is_absolute() or Path(reported).resolve() != home:
                raise ValueError("无法确认代理使用同一数据目录，已停止。")
            self.send({"method": "initialized"})
            return self
        except BaseException:
            self.close()
            raise

    def __exit__(self, *unused):
        self.close()

    def close(self):
        with contextlib.suppress(OSError, ValueError):
            self.frame(b"", 8)
        with contextlib.suppress(OSError):
            self.proc.stdin.close()
        try:
            self.proc.wait(timeout=1)
        except subprocess.TimeoutExpired:
            self.proc.terminate()
            self.proc.wait(timeout=2)
        self.proc.stdout.close()

    def connect_proxy(self):
        # WebSocket 握手只写入代理的管道。
        key = base64.b64encode(os.urandom(16)).decode("ascii")
        request = ("GET / HTTP/1.1\r\nHost: localhost\r\nConnection: Upgrade\r\n"
                   f"Upgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: {key}\r\n\r\n")
        self.write(request.encode("ascii"))
        reader = self.proc.stdout
        if not reader.readline(4096).startswith(b"HTTP/1.1 101 "):
            raise ConnectionError()
        headers = {}
        for _ in range(64):
            line = reader.readline(4096)
            if line == b"\r\n":
                break
            field, value = line.decode("ascii").split(":", 1)
            headers[field.lower()] = value.strip()
        else:
            raise ConnectionError()
        # RFC 6455 规定的固定握手常量。
        expected = hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode("ascii")).digest()
        if headers.get("sec-websocket-accept") != base64.b64encode(expected).decode("ascii"):
            raise ConnectionError()

    def write(self, data):
        with self.lock:
            self.proc.stdin.write(data)
            self.proc.stdin.flush()

    def frame(self, body, op=1):
        n = len(body)
        if n < 126:
            size = bytes([128 + n])
        elif n <= 65535:
            size = b"\xfe" + struct.pack(">H", n)
        else:
            size = b"\xff" + struct.pack(">Q", n)
        key = os.urandom(4)
        data = bytes(x ^ key[i % 4] for i, x in enumerate(body))
        self.write(bytes([128 + op]) + size + key + data)

    def messages(self):
        source = self.proc.stdout
        parts = bytearray()
        while header := source.read(2):
            a, b = header
            op, n = a & 15, b & 127
            if n >= 126:
                n = int.from_bytes(source.read(2 if n == 126 else 8), "big")
            if op == 8 or b & 128 or len(parts) + n > 2**25:
                return
            body = source.read(n)
            if len(body) != n:
                return
            if op == 9:
                self.frame(body, 10)
            elif op in (0, 1, 2):
                parts.extend(body)
                if a & 128:
                    yield bytes(parts)
                    parts.clear()

    def reader(self):
        try:
            self.connect_proxy()
            self.box.put(True)
            for line in self.messages():
                response = json.loads(line)
                if not isinstance(response, dict):
                    return
                if "id" in response and "method" not in response:
                    self.box.put(response)
        except (OSError, ValueError):
            pass
        finally:
            self.box.put(None)

    def send(self, data):
        self.frame(json.dumps(data, ensure_ascii=False).encode("utf-8"))

    def call(self, method, params):
        self.seq += 1
        self.send({"method": method, "id": self.seq, "params": params})
        res = self.box.get(timeout=8)
        if not res or res.get("id") != self.seq or "error" in res or "result" not in res:
            raise ConnectionError()
        return res["result"]


def operate(client, target, name):
    def read():
        result = client.call("thread/read", {"threadId": target, "includeTurns": False})
        thread = result.get("thread") if isinstance(result, dict) else None
        if not isinstance(thread, dict) or thread.get("id") != target:
            raise ValueError("无法确认当前会话，已停止。")
        return thread

    obj = read()
    if obj.get("ephemeral") is not False or obj.get("parentThreadId") is not None:
        return "skipped"
    # 只接受明确列出的交互来源。新增或结构化来源一律跳过。
    if obj.get("source") not in ("cli", "vscode", "appServer"):
        return "skipped"
    if obj.get("threadSource") not in (None, "user"):
        return "skipped"
    if name is None:
        return "readable"
    if obj.get("name") == name:
        return "unchanged"
    try:
        client.call("thread/name/set", {"threadId": target, "name": name})
        if read().get("name") != name:
            raise ValueError()
    except (OSError, ValueError, queue.Empty):
        raise ValueError("未能确认改名结果，请先在客户端查看标题。工具没有重试。") from None
    return "updated"


class TitleParser(argparse.ArgumentParser):
    def error(self, message):
        # 不在参数错误中回显输入的标题或标识。
        self.print_usage(sys.stderr)
        self.exit(2, "请单独使用 --check 或传入一个完整标题。\n")


def main():
    parser = TitleParser(description=__doc__, allow_abbrev=False)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("title", nargs="?", help="要设置的完整标题")
    mode.add_argument("--check", action="store_true", help="只检查，不改名")
    args = parser.parse_args()
    try:
        name = None if args.check else checked_title(args.title)
        target = current_id()
        with AppServer() as client:
            status = operate(client, target, name)
        print(status)
        return 0
    except ValueError as err:
        print(err, file=sys.stderr)
    except (OSError, queue.Empty, subprocess.TimeoutExpired):
        print("无法确认本地代理响应，请检查客户端是否运行并支持 app-server proxy。", file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main())
