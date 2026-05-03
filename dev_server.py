"""
開発用 HTTP サーバー (キャッシュ無効化ヘッダ付き)
ブラウザに古い JS / JSON を掴まれないように、全レスポンスに
Cache-Control: no-store を付ける。
"""
from http.server import HTTPServer, SimpleHTTPRequestHandler
import sys


class NoCacheHandler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    server = HTTPServer(("", port), NoCacheHandler)
    print(f"BB dev server (no-cache) on http://localhost:{port}")
    server.serve_forever()
