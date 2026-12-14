# -*- coding: utf-8 -*-
"""
InkMark — Offline-first Academic Markdown & LaTeX Desktop Reader
Inspired by Typora, Obsidian, and Bear.

Runtime priority:
  1. Edge WebView2 native desktop window via pywebview (fast, lightweight, modern Chromium)
  2. PyQt5 QtWebEngineWidgets fallback (if pywebview unavailable)
  3. Default system browser (--web or headless fallback)

Supports PyInstaller single-file frozen bundling (sys._MEIPASS), Windows drag & drop,
CLI file arguments (`InkMark.exe path/to/doc.md`), and "Open With" file association.
"""
from __future__ import annotations

import argparse
import json
import mimetypes
import os
import queue
import sys
import threading
import urllib.parse
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

APP_VERSION = "1.0.0"

if getattr(sys, "frozen", False):
    BUNDLE_DIR = Path(getattr(sys, "_MEIPASS", Path(sys.executable).resolve().parent))
    EXE_DIR = Path(sys.executable).resolve().parent
else:
    BUNDLE_DIR = Path(__file__).resolve().parent
    EXE_DIR = BUNDLE_DIR

STATIC_DIR = BUNDLE_DIR / "static"
VENDOR_DIR = BUNDLE_DIR / "vendor"
ASSETS_DIR = BUNDLE_DIR / "assets"
WELCOME_DOC = ASSETS_DIR / "Welcome.md"
CONFIG_FILE = Path.home() / ".inkmark_reader.json"

MD_EXTS = {".md", ".markdown", ".mdown", ".mkd", ".mdx"}
SKIP_DIRS = {
    ".git", ".svn", ".hg", "node_modules", "__pycache__", ".venv", "venv",
    ".mypy_cache", ".pytest_cache", ".idea", ".vscode", "dist", "build",
    ".system_generated", "vendor",
}

mimetypes.add_type("font/woff2", ".woff2")
mimetypes.add_type("font/woff", ".woff")
mimetypes.add_type("font/ttf", ".ttf")
mimetypes.add_type("application/javascript", ".js")
mimetypes.add_type("text/css", ".css")
mimetypes.add_type("image/svg+xml", ".svg")
mimetypes.add_type("image/webp", ".webp")


def load_config() -> dict[str, Any]:
    if CONFIG_FILE.exists():
        try:
            return json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
        except Exception:
            pass
    return {"recent": [], "last_dir": str(Path.home())}


def save_config(cfg: dict[str, Any]) -> None:
    try:
        CONFIG_FILE.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")
    except Exception:
        pass


def record_recent(file_path: Path) -> list[str]:
    cfg = load_config()
    p_str = str(file_path.resolve())
    # Do not pollute recent history with bundled temporary Welcome.md inside _MEIPASS
    if getattr(sys, "frozen", False):
        try:
            file_path.resolve().relative_to(BUNDLE_DIR.resolve())
            return [x for x in cfg.get("recent", []) if Path(x).exists()]
        except ValueError:
            pass
    recent = [x for x in cfg.get("recent", []) if x != p_str and Path(x).exists()]
    recent.insert(0, p_str)
    recent = recent[:15]
    cfg["recent"] = recent
    cfg["last_dir"] = str(file_path.resolve().parent)
    save_config(cfg)
    return recent


def read_text_smart(path: Path) -> str:
    raw = path.read_bytes()
    for enc in ("utf-8-sig", "utf-8", "gb18030", "gbk", "latin-1"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")


def build_md_tree(root: Path, max_depth: int = 4) -> list[dict[str, Any]]:
    root = root.resolve()

    def walk(cur: Path, depth: int) -> list[dict[str, Any]]:
        if depth > max_depth:
            return []
        try:
            entries = sorted(cur.iterdir(), key=lambda p: (not p.is_dir(), p.name.lower()))
        except OSError:
            return []
        nodes: list[dict[str, Any]] = []
        for p in entries:
            name = p.name
            if name.startswith(".") and name not in (".", ".."):
                continue
            if p.is_dir():
                if name in SKIP_DIRS:
                    continue
                children = walk(p, depth + 1)
                if children:
                    nodes.append({
                        "type": "dir",
                        "name": name,
                        "path": str(p),
                        "children": children,
                    })
            elif p.suffix.lower() in MD_EXTS:
                nodes.append({
                    "type": "file",
                    "name": name,
                    "path": str(p),
                })
        return nodes

    return walk(root, 0)


class DesktopBridge:
    """Thread-safe bridge supporting pywebview, PyQt5, or tkinter fallback."""

    def __init__(self, mode: str = "web") -> None:
        self.mode = mode  # "webview" | "qt" | "web"
        self.is_desktop = mode in ("webview", "qt")
        self._wv_window: Any = None
        self._qt_signal: Any = None

    def attach_webview(self, window: Any) -> None:
        self._wv_window = window

    def attach_qt(self, signal: Any) -> None:
        self._qt_signal = signal

    def _run_on_qt(self, action: str, payload: dict[str, Any]) -> Any:
        result_q: queue.Queue[Any] = queue.Queue(maxsize=1)
        self._qt_signal.emit(action, payload, result_q)
        return result_q.get(timeout=120)

    def pick_file(self, start_dir: str) -> str | None:
        if self.mode == "webview" and self._wv_window is not None:
            import webview
            dlg_type = getattr(webview, "FileDialog", None)
            open_const = dlg_type.OPEN if dlg_type is not None else webview.OPEN_DIALOG
            res = self._wv_window.create_file_dialog(
                open_const,
                directory=start_dir if Path(start_dir).is_dir() else "",
                allow_multiple=False,
                file_types=("Markdown 文档 (*.md;*.markdown;*.mdx;*.txt)", "所有文件 (*.*)"),
            )
            if res and len(res) > 0:
                return str(res[0])
            return None
        if self._qt_signal is not None:
            return self._run_on_qt("pick_file", {"dir": start_dir})
        try:
            import tkinter as tk
            from tkinter import filedialog
            root = tk.Tk()
            root.withdraw()
            root.attributes("-topmost", True)
            p = filedialog.askopenfilename(
                initialdir=start_dir,
                title="打开 Markdown 文档",
                filetypes=[("Markdown 文档", "*.md *.markdown *.mdx *.txt"), ("所有文件", "*.*")],
            )
            root.destroy()
            return p or None
        except Exception:
            return None

    def pick_folder(self, start_dir: str) -> str | None:
        if self.mode == "webview" and self._wv_window is not None:
            import webview
            dlg_type = getattr(webview, "FileDialog", None)
            folder_const = dlg_type.FOLDER if dlg_type is not None else webview.FOLDER_DIALOG
            res = self._wv_window.create_file_dialog(
                folder_const,
                directory=start_dir if Path(start_dir).is_dir() else "",
            )
            if res and len(res) > 0:
                return str(res[0])
            return None
        if self._qt_signal is not None:
            return self._run_on_qt("pick_folder", {"dir": start_dir})
        try:
            import tkinter as tk
            from tkinter import filedialog
            root = tk.Tk()
            root.withdraw()
            root.attributes("-topmost", True)
            p = filedialog.askdirectory(initialdir=start_dir, title="选择文档目录")
            root.destroy()
            return p or None
        except Exception:
            return None

    def export_pdf(self, suggested_name: str, start_dir: str) -> dict[str, Any]:
        if self._qt_signal is not None:
            return self._run_on_qt("export_pdf", {"name": suggested_name, "dir": start_dir})
        # Edge WebView2 and modern browsers support crisp native window.print() -> Save as PDF
        return {"ok": False, "fallback_print": True}

    def set_title(self, title: str) -> None:
        if self.mode == "webview" and self._wv_window is not None:
            try:
                self._wv_window.set_title(title)
            except Exception:
                pass
        elif self._qt_signal is not None:
            try:
                self._run_on_qt("set_title", {"title": title})
            except Exception:
                pass

    def toggle_fullscreen(self) -> None:
        if self.mode == "webview" and self._wv_window is not None:
            try:
                self._wv_window.toggle_fullscreen()
            except Exception:
                pass
        elif self._qt_signal is not None:
            try:
                self._run_on_qt("toggle_fullscreen", {})
            except Exception:
                pass


class ReaderState:
    def __init__(self, initial_file: Path | None, root_dir: Path, bridge: DesktopBridge) -> None:
        self.initial_file = initial_file
        self.root_dir = root_dir
        self.bridge = bridge


def make_handler(state: ReaderState):
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:
            pass

        def _send_bytes(self, data: bytes, content_type: str, status: int = 200, cache: str = "no-cache") -> None:
            self.send_response(status)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", cache)
            self.end_headers()
            self.wfile.write(data)

        def _send_json(self, obj: Any, status: int = 200) -> None:
            raw = json.dumps(obj, ensure_ascii=False).encode("utf-8")
            self._send_bytes(raw, "application/json; charset=utf-8", status=status)

        def _read_json_body(self) -> dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0") or 0)
            if length <= 0:
                return {}
            raw = self.rfile.read(length)
            try:
                return json.loads(raw.decode("utf-8"))
            except Exception:
                return {}

        def _serve_static_under(self, base_dir: Path, rel_path: str, cache: str = "no-cache") -> None:
            clean = urllib.parse.unquote(rel_path).lstrip("/")
            target = (base_dir / clean).resolve()
            try:
                target.relative_to(base_dir.resolve())
            except ValueError:
                self._send_json({"error": "forbidden"}, 403)
                return
            if not target.is_file():
                self._send_json({"error": "not found"}, 404)
                return
            ctype, _ = mimetypes.guess_type(str(target))
            if not ctype:
                ctype = "application/octet-stream"
            elif ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
                ctype += "; charset=utf-8"
            self._send_bytes(target.read_bytes(), ctype, cache=cache)

        def do_GET(self) -> None:
            parsed = urllib.parse.urlsplit(self.path)
            path = parsed.path
            qs = urllib.parse.parse_qs(parsed.query)

            if path == "/" or path == "/index.html":
                self._serve_static_under(STATIC_DIR, "index.html")
                return
            if path.startswith("/static/"):
                self._serve_static_under(STATIC_DIR, path[len("/static/"):])
                return
            if path.startswith("/vendor/"):
                self._serve_static_under(VENDOR_DIR, path[len("/vendor/"):], cache="public, max-age=86400")
                return

            if path == "/api/init":
                cfg = load_config()
                recent = [x for x in cfg.get("recent", []) if Path(x).exists()]
                init_f = str(state.initial_file.resolve()) if (state.initial_file and state.initial_file.exists()) else None
                self._send_json({
                    "initialFile": init_f,
                    "rootDir": str(state.root_dir.resolve()),
                    "recent": recent,
                    "isDesktop": state.bridge.is_desktop,
                    "version": APP_VERSION,
                })
                return

            if path == "/api/file":
                raw_p = (qs.get("path") or [""])[0]
                if not raw_p:
                    self._send_json({"error": "missing path"}, 400)
                    return
                p = Path(raw_p).resolve()
                if not p.is_file():
                    self._send_json({"error": f"文件不存在: {p}"}, 404)
                    return
                try:
                    content = read_text_smart(p)
                    st = p.stat()
                    recent = record_recent(p)
                    state.bridge.set_title(f"{p.name} — InkMark")
                    self._send_json({
                        "path": str(p),
                        "name": p.name,
                        "dir": str(p.parent),
                        "content": content,
                        "mtime": st.st_mtime,
                        "size": st.st_size,
                        "recent": recent,
                    })
                except Exception as exc:
                    self._send_json({"error": str(exc)}, 500)
                return

            if path == "/api/stat":
                raw_p = (qs.get("path") or [""])[0]
                if not raw_p:
                    self._send_json({"exists": False, "mtime": 0})
                    return
                p = Path(raw_p)
                if p.is_file():
                    self._send_json({"exists": True, "mtime": p.stat().st_mtime})
                else:
                    self._send_json({"exists": False, "mtime": 0})
                return

            if path == "/api/tree":
                raw_d = (qs.get("dir") or [str(state.root_dir)])[0]
                d = Path(raw_d).resolve()
                if not d.is_dir():
                    self._send_json({"error": "not a directory"}, 400)
                    return
                state.root_dir = d
                self._send_json({
                    "rootDir": str(d),
                    "rootName": d.name or str(d),
                    "tree": build_md_tree(d),
                })
                return

            if path == "/api/local":
                raw_p = (qs.get("path") or [""])[0]
                base_d = (qs.get("base") or [""])[0]
                if not raw_p:
                    self._send_json({"error": "missing path"}, 400)
                    return
                cand = Path(raw_p)
                if not cand.is_absolute() and base_d:
                    cand = Path(base_d) / raw_p
                try:
                    target = cand.resolve()
                except Exception:
                    self._send_json({"error": "invalid path"}, 400)
                    return
                if not target.is_file():
                    self._send_json({"error": "not found"}, 404)
                    return
                ctype, _ = mimetypes.guess_type(str(target))
                self._send_bytes(target.read_bytes(), ctype or "application/octet-stream")
                return

            self._send_json({"error": "not found"}, HTTPStatus.NOT_FOUND)

        def do_POST(self) -> None:
            parsed = urllib.parse.urlsplit(self.path)
            path = parsed.path
            body = self._read_json_body()

            if path == "/api/pick-file":
                start_dir = body.get("dir") or str(state.root_dir)
                picked = state.bridge.pick_file(start_dir)
                self._send_json({"path": picked})
                return

            if path == "/api/pick-folder":
                start_dir = body.get("dir") or str(state.root_dir)
                picked = state.bridge.pick_folder(start_dir)
                if picked:
                    state.root_dir = Path(picked).resolve()
                self._send_json({"path": picked})
                return

            if path == "/api/open-external":
                target = body.get("target") or ""
                if not target:
                    self._send_json({"ok": False, "error": "empty target"}, 400)
                    return
                try:
                    if target.startswith(("http://", "https://", "mailto:")):
                        webbrowser.open(target)
                    else:
                        p = Path(target)
                        if not p.exists():
                            self._send_json({"ok": False, "error": f"路径不存在: {p}"}, 404)
                            return
                        os.startfile(str(p))
                    self._send_json({"ok": True})
                except Exception as exc:
                    self._send_json({"ok": False, "error": str(exc)}, 500)
                return

            if path == "/api/export-pdf":
                name = body.get("name") or "document.pdf"
                start_dir = body.get("dir") or str(state.root_dir)
                res = state.bridge.export_pdf(name, start_dir)
                self._send_json(res)
                return

            if path == "/api/toggle-fullscreen":
                state.bridge.toggle_fullscreen()
                self._send_json({"ok": True})
                return

            self._send_json({"error": "not found"}, 404)

    return Handler


def start_server(state: ReaderState, port: int = 0) -> tuple[ThreadingHTTPServer, int]:
    server = ThreadingHTTPServer(("127.0.0.1", port), make_handler(state))
    actual_port = server.server_address[1]
    t = threading.Thread(target=server.serve_forever, daemon=True)
    t.start()
    return server, actual_port


def run_webview_desktop(url: str, bridge: DesktopBridge) -> int:
    import webview
    from webview.dom import DOMEventHandler

    window = webview.create_window(
        "InkMark — Markdown & LaTeX 阅读器",
        url=url,
        width=1380,
        height=880,
        min_size=(820, 560),
        text_select=True,
    )
    bridge.attach_webview(window)

    def bind_native_drop() -> None:
        def on_drop(e: dict[str, Any]) -> None:
            try:
                files = e.get("dataTransfer", {}).get("files", [])
                for f in files:
                    full_path = f.get("pywebviewFullPath")
                    if full_path and Path(full_path).is_file():
                        js_p = json.dumps(full_path)
                        window.evaluate_js(f"window.inkmarkOpenPath && window.inkmarkOpenPath({js_p})")
                        return
            except Exception:
                pass

        try:
            window.dom.document.events.drop += DOMEventHandler(on_drop, True, True)
        except Exception:
            pass

    window.events.loaded += bind_native_drop
    icon_path = ASSETS_DIR / "inkmark.ico"
    kwargs: dict[str, Any] = {"gui": "edgechromium"}
    if icon_path.is_file():
        kwargs["icon"] = str(icon_path)
    try:
        webview.start(**kwargs)
    except TypeError:
        # Older pywebview versions may not accept icon kwarg on Windows
        kwargs.pop("icon", None)
        webview.start(**kwargs)
    return 0


def run_qt_desktop(url: str, bridge: DesktopBridge) -> int:
    from PyQt5.QtCore import Qt, QUrl, pyqtSignal
    from PyQt5.QtGui import QIcon, QKeySequence
    from PyQt5.QtWebEngineWidgets import QWebEnginePage, QWebEngineProfile, QWebEngineSettings, QWebEngineView
    from PyQt5.QtWidgets import QApplication, QFileDialog, QMainWindow, QShortcut

    QApplication.setAttribute(Qt.AA_EnableHighDpiScaling, True)
    QApplication.setAttribute(Qt.AA_UseHighDpiPixmaps, True)

    app = QApplication(sys.argv)
    app.setApplicationName("InkMark")
    icon_path = ASSETS_DIR / "inkmark.ico"
    if icon_path.is_file():
        app.setWindowIcon(QIcon(str(icon_path)))

    class CustomPage(QWebEnginePage):
        def acceptNavigationRequest(self, qurl: QUrl, nav_type: int, is_main_frame: bool) -> bool:
            if is_main_frame and qurl.scheme() in ("http", "https") and qurl.host() not in ("127.0.0.1", "localhost"):
                webbrowser.open(qurl.toString())
                return False
            return super().acceptNavigationRequest(qurl, nav_type, is_main_frame)

    class InkMarkWindow(QMainWindow):
        bridge_signal = pyqtSignal(str, dict, object)

        def __init__(self) -> None:
            super().__init__()
            self.setWindowTitle("InkMark — Markdown & LaTeX 阅读器")
            self.resize(1380, 880)
            self.setAcceptDrops(True)

            self.view = QWebEngineView(self)
            self.page = CustomPage(QWebEngineProfile.defaultProfile(), self.view)
            self.view.setPage(self.page)
            self.view.setAcceptDrops(False)

            settings = self.view.settings()
            settings.setAttribute(QWebEngineSettings.LocalContentCanAccessRemoteUrls, True)
            settings.setAttribute(QWebEngineSettings.ScrollAnimatorEnabled, True)
            settings.setAttribute(QWebEngineSettings.FullScreenSupportEnabled, True)

            self.setCentralWidget(self.view)
            self.bridge_signal.connect(self._handle_bridge)
            bridge.attach_qt(self.bridge_signal)

            QShortcut(QKeySequence("F11"), self, activated=self._toggle_fs)
            QShortcut(QKeySequence("Ctrl+="), self, activated=lambda: self.view.setZoomFactor(min(2.0, self.view.zoomFactor() + 0.1)))
            QShortcut(QKeySequence("Ctrl+-"), self, activated=lambda: self.view.setZoomFactor(max(0.6, self.view.zoomFactor() - 0.1)))
            QShortcut(QKeySequence("Ctrl+0"), self, activated=lambda: self.view.setZoomFactor(1.0))
            QShortcut(QKeySequence("F5"), self, activated=lambda: self.page.runJavaScript("window.inkmarkReload && window.inkmarkReload()"))

            self.view.load(QUrl(url))

        def _toggle_fs(self) -> None:
            self.showNormal() if self.isFullScreen() else self.showFullScreen()

        def dragEnterEvent(self, event) -> None:
            if event.mimeData().hasUrls():
                for u in event.mimeData().urls():
                    if u.isLocalFile() and Path(u.toLocalFile()).suffix.lower() in MD_EXTS | {".txt"}:
                        event.acceptProposedAction()
                        return
            event.ignore()

        def dropEvent(self, event) -> None:
            for u in event.mimeData().urls():
                if u.isLocalFile():
                    fp = u.toLocalFile()
                    if Path(fp).suffix.lower() in MD_EXTS | {".txt"}:
                        js_path = json.dumps(fp)
                        self.page.runJavaScript(f"window.inkmarkOpenPath && window.inkmarkOpenPath({js_path})")
                        event.acceptProposedAction()
                        return
            event.ignore()

        def _handle_bridge(self, action: str, payload: dict[str, Any], result_q: queue.Queue) -> None:
            try:
                if action == "pick_file":
                    p, _ = QFileDialog.getOpenFileName(
                        self, "打开 Markdown 文档", payload.get("dir", ""),
                        "Markdown 文档 (*.md *.markdown *.mdx *.txt);;所有文件 (*.*)",
                    )
                    result_q.put(p or None)
                elif action == "pick_folder":
                    p = QFileDialog.getExistingDirectory(self, "选择文档目录", payload.get("dir", ""))
                    result_q.put(p or None)
                elif action == "set_title":
                    self.setWindowTitle(payload.get("title", "InkMark"))
                    result_q.put(True)
                elif action == "toggle_fullscreen":
                    self._toggle_fs()
                    result_q.put(True)
                elif action == "export_pdf":
                    default_out = str(Path(payload.get("dir", "")) / payload.get("name", "document.pdf"))
                    out_p, _ = QFileDialog.getSaveFileName(self, "导出 PDF", default_out, "PDF 文档 (*.pdf)")
                    if not out_p:
                        result_q.put({"ok": False, "cancelled": True})
                        return
                    self.page.printToPdf(out_p)
                    result_q.put({"ok": True, "path": out_p})
                else:
                    result_q.put(None)
            except Exception as exc:
                result_q.put({"error": str(exc)})

    win = InkMarkWindow()
    win.show()
    return app.exec_()


def pick_runtime_mode(force_web: bool, force_qt: bool, no_open: bool) -> str:
    if force_web or no_open:
        return "web"
    if not force_qt:
        try:
            import webview  # noqa: F401
            return "webview"
        except Exception:
            pass
    try:
        import PyQt5.QtWebEngineWidgets  # noqa: F401
        return "qt"
    except Exception:
        return "web"


def main() -> int:
    parser = argparse.ArgumentParser(description="InkMark — Offline Academic Markdown & LaTeX Reader")
    parser.add_argument("target", nargs="?", default=None, help="Markdown file or directory to open")
    parser.add_argument("--web", action="store_true", help="Open in default browser instead of desktop window")
    parser.add_argument("--qt", action="store_true", help="Use PyQt5 QtWebEngine backend instead of WebView2")
    parser.add_argument("--no-open", action="store_true", help="Start HTTP server without opening UI")
    parser.add_argument("--port", type=int, default=0, help="Optional fixed HTTP port")
    args = parser.parse_args()

    initial_file: Path | None = None
    root_dir: Path = EXE_DIR

    if args.target:
        t = Path(args.target).resolve()
        if t.is_file():
            initial_file = t
            root_dir = t.parent
        elif t.is_dir():
            root_dir = t
    else:
        cfg = load_config()
        for r in cfg.get("recent", []):
            rp = Path(r)
            if rp.exists():
                initial_file = rp
                root_dir = rp.parent
                break
        if initial_file is None and WELCOME_DOC.exists():
            initial_file = WELCOME_DOC
            root_dir = EXE_DIR

    mode = pick_runtime_mode(args.web, args.qt, args.no_open)
    bridge = DesktopBridge(mode=mode)
    state = ReaderState(initial_file=initial_file, root_dir=root_dir, bridge=bridge)
    server, port = start_server(state, port=args.port)
    url = f"http://127.0.0.1:{port}/"

    try:
        if mode == "webview":
            return run_webview_desktop(url, bridge)
        if mode == "qt":
            return run_qt_desktop(url, bridge)
        if not args.no_open:
            webbrowser.open(url)
        print(f"InkMark running at {url}")
        threading.Event().wait()
    except KeyboardInterrupt:
        pass
    finally:
        server.shutdown()
    return 0


if __name__ == "__main__":
    sys.exit(main())
