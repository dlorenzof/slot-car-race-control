"""Serves this folder on http://localhost:8137 (PORT overrides), like `python3 -m http.server`.

The difference: it tells the browser not to keep copies. Otherwise a reload can mix new files with
old ones the browser still holds, and the page ends up with, say, a new game but the old phrases.
"""
import os
import socket
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer


class Handler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()


class Server(ThreadingHTTPServer):
    """Answers on IPv6 and IPv4, as `localhost` can mean either."""

    address_family = socket.AF_INET6

    def server_bind(self):
        self.socket.setsockopt(socket.IPPROTO_IPV6, socket.IPV6_V6ONLY, 0)
        super().server_bind()


port = int(os.environ.get("PORT", "8137"))
print(f"Serving on http://localhost:{port}", flush=True)
Server(("::", port), Handler).serve_forever()
