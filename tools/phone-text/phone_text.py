#!/usr/bin/env python3
"""手机主动发送文字，电脑确认后手动复制。"""

import argparse
import ipaddress
import json
import secrets
import socketserver
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

try:
    import tkinter as tk
    from tkinter import ttk
except ImportError:
    tk = None


MAX_BODY = 1024 * 1024
LAN_RANGES = tuple(ipaddress.IPv4Network(net) for net in (
    "10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16",
))

HTML = r"""<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <title>发送文字到电脑</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg: #f6f7f8;
      --panel: #fff;
      --text: #171a1f;
      --muted: #505c68;
      --line: #adb8c3;
      --primary: #1262b3;
      --ok: #116b3a;
      --warn: #904500;
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: #111418;
        --panel: #1a1f26;
        --text: #f2f4f7;
        --muted: #b4c0cc;
        --line: #5f6f80;
        --primary: #1765b6;
        --ok: #5ac287;
        --warn: #ffc37a;
      }
    }
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--bg); color: var(--text);
      font-family: system-ui, sans-serif;
      padding: max(18px, env(safe-area-inset-top)) 16px max(20px, env(safe-area-inset-bottom)); }
    main { max-width: 640px; margin: 0 auto; }
    h1 { margin: 4px 0 10px; font-size: 23px; }
    p { margin: 8px 0; font-size: 15px; line-height: 1.5; color: var(--muted); }
    label { display: block; margin: 16px 0 6px; font-weight: 600; }
    input, textarea, button { width: 100%; min-height: 48px; padding: 10px 12px;
      background: var(--panel); color: var(--text); border: 1px solid var(--line);
      border-radius: 8px; font: inherit; font-size: 17px; }
    textarea { display: block; min-height: clamp(150px, 34vh, 420px);
      resize: vertical; line-height: 1.55; font-size: 19px; }
    :focus-visible { outline: 3px solid #489bf0; outline-offset: 2px; }
    .row { display: grid; grid-template-columns: 1fr 2fr; gap: 10px; }
    button { cursor: pointer; font-weight: 650; }
    button:disabled { opacity: .65; cursor: wait; }
    #send { background: var(--primary); border-color: var(--primary); color: white; }
    #status { min-height: 24px; margin: 12px 0; }
    .ok { color: var(--ok); }
    .warn { color: var(--warn); }
  </style>
</head>
<body>
  <main>
    <h1>发送文字到电脑</h1>
    <p class="warn">仅在可信网络使用。HTTP 明文传输，请勿发送密码、验证码或敏感信息。</p>
    <label for="code">电脑窗口里的配对码</label>
    <input id="code" autocomplete="off" autocorrect="off" autocapitalize="none"
           spellcheck="false" maxlength="24" placeholder="18 位，可省略空格">
    <label for="text">要发送的文字</label>
    <textarea id="text" autocomplete="off" spellcheck="false"
              placeholder="打字或使用手机输入法的语音输入"></textarea>
    <p id="status" role="status" aria-live="polite">发送后，请在电脑上确认接收。</p>
    <div class="row">
      <button type="button" id="clear">清空文字</button>
      <button type="button" id="send">发送到电脑</button>
    </div>
  </main>
  <script src="/app.js"></script>
</body>
</html>
"""

SCRIPT = r"""
const code = document.getElementById("code");
const text = document.getElementById("text");
const statusEl = document.getElementById("status");
const send = document.getElementById("send");

function setStatus(message, cls = "") {
  statusEl.className = cls;
  statusEl.textContent = message;
}

send.onclick = async () => {
  if (send.disabled) return;
  const token = code.value.replace(/ /g, "").toLowerCase();
  if (!/^[0-9a-f]{18}$/.test(token)) {
    setStatus("请输入电脑窗口里的完整配对码。", "warn");
    code.focus();
    return;
  }
  if (!text.value.trim()) {
    setStatus("请先输入文字。", "warn");
    text.focus();
    return;
  }
  const body = JSON.stringify({token, text: text.value});
  if (new Blob([body]).size > 1024 * 1024) {
    setStatus("内容过长，请分段发送。", "warn");
    return;
  }

  send.disabled = true;
  setStatus("正在发送…");
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 15000);
  try {
    const res = await fetch("/type", {
      method: "POST", mode: "same-origin", credentials: "omit", redirect: "error",
      cache: "no-store", signal: abort.signal,
      headers: {"Content-Type": "application/json"}, body
    });
    const data = await res.json();
    if (!res.ok || !data.ok) {
      setStatus(data.error || "发送失败，请检查电脑窗口。", "warn");
      return;
    }
    setStatus("已送达，请在电脑上确认接收并手动复制。", "ok");
  } catch {
    setStatus("未收到回执，请先查看电脑窗口，避免重复发送。", "warn");
  } finally {
    clearTimeout(timer);
    send.disabled = false;
  }
};

document.getElementById("clear").onclick = () => {
  text.value = "";
  text.focus();
  setStatus("已清空手机上的文字。");
};
window.addEventListener("pagehide", () => {
  code.value = text.value = "";
  setStatus("发送后，请在电脑上确认接收。");
});
"""


def lan_address(value):
    try:
        address = ipaddress.IPv4Address(value)
    except ValueError:
        address = None
    if address is None or not any(address in net for net in LAN_RANGES):
        raise argparse.ArgumentTypeError("请指定电脑在可信局域网中的私有 IPv4 地址")
    return str(address)


def parse_args(argv=None):
    parser = argparse.ArgumentParser(description="手机发文字，电脑确认后手动复制。",
                                     allow_abbrev=False)
    parser.add_argument("--lan", type=lan_address, metavar="IPv4",
                        help="仅监听指定的可信局域网地址，默认只允许本机访问")
    parser.add_argument("--port", type=int, default=8787, help="端口，默认为 8787")
    args = parser.parse_args(argv)
    if not 1 <= args.port <= 65535:
        parser.error("端口须在 1 到 65535 之间")
    return args


class Inbox:
    """只保留一条，电脑端拒收或清空前禁止后续请求覆盖。"""

    def __init__(self):
        self.token = secrets.token_hex(9)
        self._lock = threading.Lock()
        self._text = None

    def receive(self, payload):
        if not isinstance(payload, dict) or set(payload) != {"token", "text"}:
            return 400, "只接收配对码和文字，请刷新页面。"
        token = payload["token"]
        if (not isinstance(token, str) or not token.isascii()
                or not secrets.compare_digest(token, self.token)):
            return 403, "配对码不匹配，请查看当前电脑窗口。"

        text = payload["text"]
        if not isinstance(text, str) or not text.strip():
            return 400, "请发送非空文字。"
        if any((ch < " " and ch not in "\t\n\r") or "\ud800" <= ch <= "\udfff"
               for ch in text):
            return 400, "文字含有不支持的字符。"

        with self._lock:
            if self._text is not None:
                return 409, "电脑上还有一条文字，请先拒收或清空。"
            self._text = text
        return 202, None

    def peek(self):
        with self._lock:
            return self._text

    def clear(self):
        with self._lock:
            self._text = None


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def send_bytes(self, status, body, content_type):
        self.send_response_only(status)
        self.send_header("Content-Type", content_type + "; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Referrer-Policy", "same-origin")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Content-Security-Policy",
                         "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; "
                         "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def reply(self, status, error=None):
        payload = {"ok": error is None}
        if error is not None:
            payload["error"] = error
        self.send_bytes(status, json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                        "application/json")

    def send_error(self, code, message=None, explain=None):
        # 解析错误也不回显请求行、客户端地址或系统信息。
        self.close_connection = True
        self.reply(code, "请求无效或方法不受支持。")

    def valid_source(self):
        # 页面可以在地址栏直接打开。发送文字必须带有完全匹配的 Origin。
        host = self.server.authority
        origin = "http://" + host
        if self.headers.get_all("Host") != [host]:
            return False
        origins = self.headers.get_all("Origin", [])
        if self.command == "POST" or origins:
            if origins != [origin]:
                return False
        sites = self.headers.get_all("Sec-Fetch-Site", [])
        if sites and sites != ["same-origin"] and not (self.command == "GET" and sites == ["none"]):
            return False
        refs = self.headers.get_all("Referer", [])
        return not refs or (len(refs) == 1 and refs[0].startswith(origin + "/"))

    def do_GET(self):
        if not self.valid_source():
            self.reply(403, "请在浏览器地址栏打开电脑显示的地址。")
        elif self.path in ("/", "/index.html"):
            self.send_bytes(200, HTML.encode("utf-8"), "text/html")
        elif self.path == "/app.js":
            self.send_bytes(200, SCRIPT.encode("utf-8"), "text/javascript")
        elif self.path == "/health":
            self.reply(200)
        else:
            self.reply(404, "页面不存在。")

    def do_POST(self):
        if not self.valid_source():
            self.reply(403, "来源不匹配，请直接打开电脑显示的地址。")
            return
        if self.path != "/type":
            self.reply(404, "地址无效。")
            return
        if (len(self.headers.get_all("Content-Type", [])) != 1
                or self.headers.get_content_type() != "application/json"):
            self.reply(415, "仅支持 JSON。")
            return
        sizes = self.headers.get_all("Content-Length", [])
        if ("Transfer-Encoding" in self.headers or len(sizes) != 1
                or not sizes[0].isascii() or not sizes[0].isdigit()):
            self.reply(400, "请求长度无效。")
            return
        if len(sizes[0]) > 7 or int(sizes[0]) > MAX_BODY:
            self.reply(413, "内容过长，请分段发送。")
            return

        length = int(sizes[0])
        try:
            raw = self.rfile.read(length)
            if len(raw) != length:
                raise ValueError
            payload = json.loads(raw.decode("utf-8"))
        except (ValueError, RecursionError, TimeoutError):
            self.reply(400, "请求内容无效。")
            return
        self.reply(*self.server.inbox.receive(payload))


class PhoneServer(ThreadingHTTPServer):
    allow_reuse_address = False

    def server_bind(self):
        # 直接使用绑定的 IPv4 地址，跳过 HTTPServer 默认的主机名反查。
        socketserver.TCPServer.server_bind(self)
        ip, port = self.server_address
        self.authority = ip if port == 80 else f"{ip}:{port}"

    def get_request(self):
        connection, peer = super().get_request()
        connection.settimeout(10)
        return connection, peer

    def handle_error(self, request, client_address):
        # 客户端断开时不打印请求数据、堆栈或来源地址。
        pass


class Receiver:
    def __init__(self, root, server, lan):
        self.root = root
        self.inbox = server.inbox
        self.phase = "waiting"

        root.title("手机文字接收")
        root.minsize(480, 360)
        frame = ttk.Frame(root, padding=16)
        frame.pack(fill="both", expand=True)
        frame.columnconfigure(0, weight=1)
        frame.rowconfigure(4, weight=1)

        title = "可信局域网 · 仅传普通文字" if lan else "本机试用 · 仅这台电脑可访问"
        ttk.Label(frame, text=title).grid(row=0, column=0, sticky="w")
        token = self.inbox.token
        groups = " ".join(token[i:i + 6] for i in range(0, len(token), 6))
        ttk.Label(frame, text=f"http://{server.authority}/\n配对码  {groups}",
                  font=("TkFixedFont", 15)).grid(row=1, column=0, sticky="w", pady=8)
        ttk.Label(frame, text="HTTP 明文传输，勿发密码、验证码或敏感信息。关闭窗口即停止接收。"
                  ).grid(row=2, column=0, sticky="w")

        self.status = ttk.Label(frame)
        self.status.grid(row=3, column=0, sticky="w", pady=(16, 6))
        self.body = tk.Text(frame, width=68, height=14, wrap="char", padx=10, pady=8,
                            state="disabled", undo=False, exportselection=False)
        self.body.grid(row=4, column=0, sticky="nsew")
        scrollbar = ttk.Scrollbar(frame, orient="vertical", command=self.body.yview)
        scrollbar.grid(row=4, column=1, sticky="ns")
        self.body.configure(yscrollcommand=scrollbar.set)
        self.normal_tags = self.body.bindtags()

        controls = ttk.Frame(frame)
        controls.grid(row=5, column=0, sticky="ew", pady=(12, 0))
        self.accept = ttk.Button(controls, text="确认接收", command=self.confirm)
        self.accept.pack(side="left")
        self.select = ttk.Button(controls, text="全选文字", command=self.select_all)
        self.select.pack(side="left", padx=10)
        self.discard = ttk.Button(controls, command=self.clear)
        self.discard.pack(side="right")
        self.clear()
        self.poll()

    def clear(self):
        self.phase = "waiting"
        # 预览时移除 Text 的默认选择和复制绑定，仍可用旁边的滚动条阅读。
        self.body.bindtags((str(self.body),))
        self.body.configure(state="normal", cursor="arrow", takefocus=False)
        self.body.delete("1.0", "end")
        self.body.configure(state="disabled")
        self.status.configure(text="等待发送。收到文字后，请先核对内容。")
        self.accept.configure(state="disabled")
        self.select.configure(state="disabled")
        self.discard.configure(text="拒收", state="disabled")
        self.inbox.clear()

    def poll(self):
        if self.phase == "waiting":
            text = self.inbox.peek()
            if text is not None:
                self.phase = "preview"
                self.body.configure(state="normal")
                self.body.insert("1.0", text)
                self.body.configure(state="disabled")
                self.status.configure(text=f"待确认 · {len(text)} 个字符。请核对文字，不认识的内容请拒收。")
                self.accept.configure(state="normal")
                self.discard.configure(state="normal")
        self.root.after(200, self.poll)

    def confirm(self):
        if self.phase != "preview":
            return
        self.phase = "accepted"
        self.body.bindtags(self.normal_tags)
        self.body.configure(cursor="xterm", takefocus=True)
        self.status.configure(text="已接收。选中文字后按 Ctrl+C 手动复制，清空后可接收下一条。")
        self.accept.configure(state="disabled")
        self.select.configure(state="normal")
        self.discard.configure(text="清空")

    def select_all(self):
        if self.phase == "accepted":
            self.body.tag_add("sel", "1.0", "end-1c")
            self.body.focus_set()


def main(argv=None):
    args = parse_args(argv)
    if tk is None:
        raise SystemExit("需要带有 tkinter 的 Python 3 环境。")
    try:
        root = tk.Tk()
    except tk.TclError:
        raise SystemExit("无法打开接收窗口，请在有图形桌面的电脑上运行。") from None

    try:
        server = PhoneServer((args.lan or "127.0.0.1", args.port), Handler)
    except OSError:
        root.destroy()
        raise SystemExit("无法启动，请核对本机地址或用 --port 更换端口。") from None

    with server:
        server.inbox = Inbox()
        Receiver(root, server, bool(args.lan))
        worker = threading.Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            root.mainloop()
        finally:
            server.shutdown()
            worker.join()
            server.inbox.clear()


if __name__ == "__main__":
    main()
