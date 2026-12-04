import json
import os
from http.server import BaseHTTPRequestHandler, HTTPServer

# Intentionally fail at startup when APP_SECRET is not provided
APP_SECRET = os.environ["APP_SECRET"]


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(
            json.dumps({"status": "healthy", "secret_loaded": bool(APP_SECRET)}).encode()
        )


if __name__ == "__main__":
    print("Starting Scenario A service on http://0.0.0.0:8000", flush=True)
    HTTPServer(("0.0.0.0", 8000), Handler).serve_forever()
