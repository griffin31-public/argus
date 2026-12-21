"""Read-only release API and smart HTTP Git fixture. Loopback in a throwaway guest only."""
import json
import os
import pathlib
import socket
import ssl
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlsplit

ROOT = pathlib.Path("/var/lib/argus-qa")
REPO = "griffin31-public/argus"
GIT = ROOT / (REPO + ".git")


def git(*args):
    return subprocess.check_output(["git", "--git-dir", str(GIT), *args], text=True).strip()


def commit(tag):
    return git("rev-parse", "--verify", "refs/tags/" + tag + "^{commit}")


def compare(base, head):
    history = git("rev-list", "--reverse", base + ".." + head).splitlines()
    files = []
    for line in git("diff", "--name-status", "--no-renames", base, head).splitlines():
        status, name = line.split("\t", 1)
        item = {"filename": name, "status": {"A": "added", "D": "removed"}.get(status, "modified")}
        if name == "CHANGELOG.md":
            item["patch"] = git("diff", base, head, "--", name)
        files.append(item)
    ancestor = subprocess.run(["git", "--git-dir", str(GIT), "merge-base", "--is-ancestor", base, head])
    return dict(status="diverged" if ancestor.returncode else "ahead", ahead_by=len(history),
                total_commits=len(history), files=files[:300], commits=[
                    {"sha": sha, "commit": {"message": git("show", "-s", "--format=%s", sha)}}
                    for sha in history[:250]])


class Handler(BaseHTTPRequestHandler):
    def reply(self, data, kind="application/json"):
        self.send_response(200)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        url = urlsplit(self.path)
        if self.headers.get("Host") == "github.com" and self.path == f"/{REPO}.git/info/refs?service=git-upload-pack":
            return self.upload(url)
        if self.headers.get("Host") != "api.github.com":
            return self.send_error(404)
        prefix = f"/repos/{REPO}/"
        tags = (ROOT / "published").read_text().split()
        target = commit(tags[0])
        if self.path == prefix + "releases?per_page=20":
            data = [dict(tag_name=tag, draft=False, prerelease=False,
                         published_at=git("show", "-s", "--format=%cI", commit(tag)),
                         body=(ROOT / (tag + ".md")).read_text()) for tag in tags]
        elif self.path == prefix + "commits/" + tags[0]:
            data = {"sha": target}
        elif self.path == prefix + "contents/release/upgrade-paths.json?ref=" + target:
            data = json.loads(git("show", target + ":release/upgrade-paths.json"))
        elif self.path in [prefix + "compare/" + commit(tag) + "..." + target for tag in tags[1:]]:
            data = compare(self.path.split("/")[-1].split("...")[0], target)
        else:
            return self.send_error(404)
        self.reply(json.dumps(data).encode())

    def do_POST(self):
        if self.headers.get("Host") != "github.com" or self.path != f"/{REPO}.git/git-upload-pack":
            return self.send_error(404)
        self.upload(urlsplit(self.path))

    def upload(self, url):
        size = int(self.headers.get("Content-Length", 0))
        if not 0 <= size <= 2**20:
            return self.send_error(413)
        raw = subprocess.check_output(["git", "http-backend"], input=self.rfile.read(size), env={
            "PATH": "/usr/bin:/bin", "GIT_PROJECT_ROOT": str(ROOT), "GIT_HTTP_EXPORT_ALL": "1",
            "PATH_INFO": url.path, "QUERY_STRING": url.query, "REQUEST_METHOD": self.command,
            "CONTENT_TYPE": self.headers.get("Content-Type", ""), "CONTENT_LENGTH": str(size),
        })
        headers, body = raw.split(b"\r\n\r\n", 1)
        mime = next(h.split(": ", 1)[1] for h in headers.decode().splitlines() if h.startswith("Content-Type: "))
        self.reply(body, mime)


class PortalTunnel(BaseHTTPRequestHandler):
    # Terminate only GitHub API CONNECTs locally. Never forward any traffic.
    def do_CONNECT(self):
        if self.path != "api.github.com:443":
            return self.send_error(403)
        self.send_response_only(200, "Connection established")
        self.end_headers()
        with context.wrap_socket(self.connection, server_side=True) as conn:
            Handler(conn, self.client_address, self.server)


if __name__ == "__main__":
    if not socket.gethostname().startswith("colima-argus-qa-") or os.getuid() != 1000:
        sys.exit("Disposable qualification guest required")
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    context.load_cert_chain(ROOT / "cert.pem", ROOT / "key.pem")
    server = ThreadingHTTPServer(("127.0.0.1", 443), Handler)
    server.socket = context.wrap_socket(server.socket, server_side=True)
    tunnel = ThreadingHTTPServer(((ROOT / "bridge-ip").read_text().strip(), 18443), PortalTunnel)
    threading.Thread(target=tunnel.serve_forever, daemon=True).start()
    print("ready", flush=True)
    server.serve_forever()
