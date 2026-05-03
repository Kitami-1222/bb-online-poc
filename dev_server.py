"""
開発用 HTTP サーバー (キャッシュ無効化ヘッダ付き、マルチスレッド)
ブラウザに古い JS / JSON を掴まれないように、全レスポンスに
Cache-Control: no-store を付ける。
複数タブ + preview を同時に捌けるよう ThreadingHTTPServer を使う。
"""
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
import sys


class NoCacheHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()

    def log_message(self, format, *args):
        # ログを抑制 (preview のコンソールが汚れるのを防ぐ)
        pass


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    server = ThreadingHTTPServer(("", port), NoCacheHandler)
    print(f"BB dev server (no-cache, threaded) on http://localhost:{port}", flush=True)
    server.serve_forever()
