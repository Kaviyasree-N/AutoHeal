import json
from http.server import BaseHTTPRequestHandler, HTTPServer

# Intentionally listens on 8080 while Dockerfile declares EXPOSE 8000
LISTEN_PORT = 8080


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps({"status": "healthy", "port": LISTEN_PORT}).encode())


if __name__ == "__main__":
    print(f"Server listening on http://0.0.0.0:{LISTEN_PORT}", flush=True)
    HTTPServer(("0.0.0.0", LISTEN_PORT), Handler).serve_forever()
