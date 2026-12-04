import json
from http.server import BaseHTTPRequestHandler, HTTPServer

# Intentionally fails with ModuleNotFoundError until pyyaml is added to requirements.txt
import yaml


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        payload = yaml.safe_dump({"status": "healthy", "yaml_version": yaml.__version__})
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.end_headers()
        self.wfile.write(json.dumps({"status": "healthy", "config": payload}).encode())


if __name__ == "__main__":
    print("Starting Scenario C service on http://0.0.0.0:8000", flush=True)
    HTTPServer(("0.0.0.0", 8000), Handler).serve_forever()
