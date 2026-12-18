"""Static server with HTTP Range support (like GitHub Pages) for local development and e2e tests: python scripts/serve.py [port] [host]"""
import os
import re
import sys
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer


class RangeHandler(SimpleHTTPRequestHandler):
    protocol_version = "HTTP/1.1"          # keep-alive: a page start makes ~100 requests, one connection each is slow on a phone
    def send_head(self):
        rng = self.headers.get("Range")
        path = self.translate_path(self.path)
        if not rng or not os.path.isfile(path):
            return super().send_head()
        m = re.match(r"bytes=(\d*)-(\d*)", rng)
        size = os.path.getsize(path)
        start = int(m.group(1)) if m.group(1) else max(0, size - int(m.group(2)))
        end = min(int(m.group(2)), size - 1) if m.group(1) and m.group(2) else size - 1
        f = open(path, "rb")
        f.seek(start)
        self.send_response(206)
        self.send_header("Content-Type", self.guess_type(path))
        self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Content-Length", str(end - start + 1))
        self.send_header("Accept-Ranges", "bytes")
        self.end_headers()
        self.range = (start, end)
        return f

    def copyfile(self, source, outputfile):
        if getattr(self, "range", None):
            start, end = self.range
            self.range = None
            outputfile.write(source.read(end - start + 1))
        else:
            super().copyfile(source, outputfile)

    def end_headers(self):
        self.send_header("Accept-Ranges", "bytes")
        p = self.path.split("?")[0]
        # big files that never change under the same URL (DuckDB-WASM, hashed data folders) are cached, so a reload does not
        # download 35 MB again; the app's own files stay revalidated so edits show up straight away
        long = p.startswith("/vendor/") or (p.startswith("/data/") and not p.startswith("/data/news/") and p != "/data/latest.json")
        self.send_header("Cache-Control", "public, max-age=86400" if long else "no-cache")
        super().end_headers()

    def log_message(self, fmt, *args):
        if os.environ.get("SERVE_LOG"):
            super().log_message(fmt, *args)


if __name__ == "__main__":
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8765
    host = sys.argv[2] if len(sys.argv) > 2 else "127.0.0.1"          # pass 0.0.0.0 to serve on the network (static files from web/ only)
    os.chdir(os.path.join(os.path.dirname(__file__), "..", "web"))
    ThreadingHTTPServer((host, port), RangeHandler).serve_forever()
