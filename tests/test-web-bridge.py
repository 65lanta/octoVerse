#!/usr/bin/env python3
"""Studio bridge: the local app reports to a fake web octoVerse.

Checks: Access service-token headers, session / beat / delivery queue, pasted
share links, Octo answers, the key never reaching the UI or curl's argv, the
settings endpoints refusing other origins / non-JSON / other web addresses,
and the worker exiting with the app.
"""
import http.client
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SOURCE = Path(__file__).resolve().parents[1]
APP = SOURCE / "app"
SERVER = APP / "server.pl"
CLIENT_ID = "test-client.access"
SECRET = "s3cret-bridge-value-0123456789"
REQ_ID = "00000000-0000-4000-8000-0000000000aa"


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class FakeWeb(BaseHTTPRequestHandler):
    seen = []
    answered = False

    def log_message(self, *args):
        pass

    def _handle(self):
        length = int(self.headers.get("content-length") or 0)
        body = json.loads(self.rfile.read(length) or b"null") if length else None
        FakeWeb.seen.append({"method": self.command, "path": self.path, "headers": dict(self.headers), "body": body})
        if self.headers.get("CF-Access-Client-Secret") != SECRET or self.headers.get("CF-Access-Client-Id") != CLIENT_ID:
            return self._send(401, {"error": "Studio bridge not authorized."})
        if self.path == "/api/bridge/heartbeat":
            reqs = [] if FakeWeb.answered else [{"id": REQ_ID, "command": "storage", "askedAt": "2026-12-08T00:00:00Z"}]
            return self._send(200, {"ok": True, "requests": reqs})
        if self.path == f"/api/bridge/requests/{REQ_ID}/answer":
            FakeWeb.answered = True
            return self._send(200, {"ok": True})
        if self.path == "/api/bridge/deliveries" and body and body.get("kind") == "stems":
            return self._send(400, {"error": "kind: one of master, mix, rough."})
        return self._send(201, {"ok": True})

    def _send(self, code, data):
        raw = json.dumps(data).encode()
        self.send_response(code)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    do_GET = do_POST = do_PUT = _handle


def local(port, method, path, payload=None, headers=None):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=25)
    body = json.dumps(payload).encode() if payload is not None else None
    h = {"content-type": "application/json"} if body is not None else {}
    h.update(headers or {})
    if body is not None:
        h["content-length"] = str(len(body))
    conn.request(method, path, body=body, headers=h)
    r = conn.getresponse()
    raw = r.read()
    conn.close()
    try:
        return r.status, json.loads(raw)
    except json.JSONDecodeError:
        return r.status, raw


def wait_for(pred, what, timeout=12):
    end = time.time() + timeout
    while time.time() < end:
        found = pred()
        if found:
            return found
        time.sleep(0.1)
    raise AssertionError(f"timed out waiting for {what}; web saw {[(s['method'], s['path']) for s in FakeWeb.seen]}")


def sent(method, path_prefix):
    return [s for s in FakeWeb.seen if s["method"] == method and s["path"].startswith(path_prefix)]


def main():
    web = ThreadingHTTPServer(("127.0.0.1", free_port()), FakeWeb)
    threading.Thread(target=web.serve_forever, daemon=True).start()
    web_port = web.server_address[1]
    with tempfile.TemporaryDirectory(prefix="octoverse-bridge-") as tmp:
        tmp = Path(tmp)
        home = tmp / "Home"
        downloads = home / "Downloads"
        pcloud = home / "pCloud Drive" / "OCTOVERSE"
        artists = home / "Studio" / "Artist and Labels"
        session_dir = artists / "Raq Baby" / "Tape" / "Night Drive"
        for d in (downloads, pcloud, session_dir / "Bounced Files"):
            d.mkdir(parents=True)
        (downloads / "Hellcat.wav").write_bytes(b"RIFFbeat")
        bounce = session_dir / "Bounced Files" / "Night Drive MIX 1.wav"
        bounce.write_bytes(b"RIFFmix")
        data = tmp / "data"
        data.mkdir()
        port = free_port()
        env = {**os.environ, "HOME": str(home), "OCTOVERSE_HOST": "127.0.0.1", "OCTOVERSE_PORT": str(port),
               "OCTOVERSE_INSTANCE_TOKEN": "bridge-test", "OCTOVERSE_ARTISTS_ROOT": str(artists),
               "OCTOVERSE_WEB_URL": f"http://127.0.0.1:{web_port}", "OCTOVERSE_BRIDGE_CLIENT_ID": CLIENT_ID,
               "OCTOVERSE_BRIDGE_CLIENT_SECRET": SECRET, "OCTOVERSE_BRIDGE_ENABLED": "1", "OCTOVERSE_BRIDGE_INTERVAL": "1"}
        env.pop("PCLOUD_AUTH_TOKEN", None)
        proc = subprocess.Popen(["/usr/bin/perl", str(SERVER), "--root", str(APP), "--data", str(data)], env=env,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        try:
            def up():
                if proc.poll() is not None:
                    raise AssertionError(f"server exited: {proc.stderr.read()}")
                try:
                    return local(port, "GET", "/api/health")[0] == 200
                except OSError:
                    return False
            wait_for(up, "server")

            # Heartbeat with the service token headers, and Octo's storage question answered.
            hb = wait_for(lambda: sent("POST", "/api/bridge/heartbeat"), "heartbeat")[0]
            assert hb["headers"]["CF-Access-Client-Id"] == CLIENT_ID
            assert hb["body"]["appVersion"] and "proTools" in hb["body"]
            ans = wait_for(lambda: sent("POST", f"/api/bridge/requests/{REQ_ID}/answer"), "octo answer")[0]
            assert "text" in ans["body"]["answer"] and ans["body"]["answer"]["text"]

            # system() in the app must not wait on the worker (SIGCHLD is ignored there).
            t0 = time.time()
            status, _ = local(port, "GET", "/api/pro-tools/status?sessionActive=0")
            assert status == 200 and time.time() - t0 < 5, "pro tools status hung on the bridge worker"

            # The UI never sees the secret, and curl never had it on its command line.
            status, st = local(port, "GET", "/api/web-bridge/status")
            assert status == 200 and st["ready"] is True and st["hasSecret"] is True
            assert SECRET not in json.dumps(st)
            ps = subprocess.run(["/bin/ps", "-axww", "-o", "command="], capture_output=True, text=True).stdout
            assert SECRET not in ps

            # Manual links first (the web-made links are checked at the end).
            status, _ = local(port, "POST", "/api/web-bridge/config", {"linkMode": "manual"})
            assert status == 200

            # Session start -> PUT session (beat used, readiness), preserved beat waits for a link.
            start = {"sessionId": "session-test-1", "artist": "Raq Baby", "song": "Night Drive", "producer": "65lanta",
                     "engineer": "Obi", "startedAt": "2026-12-08T15:00:00Z", "beat": "Hellcat",
                     "beatPath": str(downloads / "Hellcat.wav"), "beatAsset": "WAV 32-bit float 48 kHz",
                     "producerBpm": "142", "producerKey": "F# min", "mainProducer": "65lanta"}
            status, out = local(port, "POST", "/api/session/start", start)
            assert status == 200 and out["preserved"] is True, out
            put = wait_for(lambda: sent("PUT", "/api/bridge/sessions/session-test-1"), "session PUT")[0]["body"]
            assert put["artist"] == "Raq Baby" and put["status"] == "open" and put["keySource"] == "producer"
            assert put["beats"] == [{"title": "Hellcat", "action": "used"}]
            assert put["readiness"]["ready"] is True

            st = wait_for(lambda: (lambda s: s if s["needsLink"] else None)(local(port, "GET", "/api/web-bridge/status")[1]), "beat needing a link")
            beat_item = st["needsLink"][0]
            assert beat_item["type"] == "beat"
            assert not sent("POST", "/api/bridge/beats"), "nothing sent without a link"
            status, err = local(port, "POST", "/api/web-bridge/link", {"id": beat_item["id"], "link": "https://evil.example/x"})
            assert status == 400
            status, _ = local(port, "POST", "/api/web-bridge/link", {"id": beat_item["id"], "link": "https://u.pcloud.link/publink/show?code=BEAT1"})
            assert status == 200
            beat = wait_for(lambda: sent("POST", "/api/bridge/beats"), "beat POST")[0]["body"]
            assert beat["title"] == "Hellcat" and beat["link"].endswith("BEAT1") and beat["producer"] == "65lanta"

            # Key confirmed -> session updated.
            status, _ = local(port, "POST", "/api/session/confirm-key", {"sessionId": "session-test-1", "key": "F# minor", "source": "mixed in key studio"})
            assert status == 200
            wait_for(lambda: any(s["body"].get("keySource") == "mixed in key" for s in sent("PUT", "/api/bridge/sessions/")), "key update")

            # Delivery -> copied into pCloud, waits for a link, then POST delivery.
            status, out = local(port, "POST", "/api/session/deliver", {"sessionId": "session-test-1", "artist": "Raq Baby", "song": "Night Drive",
                                "engineer": "Obi", "bounces": [{"id": "b1", "path": str(bounce), "versionLabel": "Mix 1", "lastModified": 1, "format": "wav"}]})
            assert status == 200, out
            st = wait_for(lambda: (lambda s: s if any(i["type"] == "delivery" for i in s["needsLink"]) else None)(local(port, "GET", "/api/web-bridge/status")[1]), "delivery needing link")
            item = next(i for i in st["needsLink"] if i["type"] == "delivery")
            local(port, "POST", "/api/web-bridge/link", {"id": item["id"], "link": "https://u.pcloud.link/publink/show?code=MIX1"})
            dl = wait_for(lambda: sent("POST", "/api/bridge/deliveries"), "delivery POST")[0]["body"]
            assert dl["kind"] == "mix" and dl["label"] == "Mix 1" and dl["sessionExternalId"] == "session-test-1"
            assert dl["artist"] == "Raq Baby" and dl["song"] == "Night Drive" and dl["link"].endswith("MIX1")
            assert dl["filename"] == "Night Drive MIX 1.wav"

            # Web mode: only the pCloud path travels, the web makes the link.
            status, _ = local(port, "POST", "/api/web-bridge/config", {"linkMode": "web"})
            assert status == 200
            bounce2 = session_dir / "Bounced Files" / "Night Drive MASTER.wav"
            bounce2.write_bytes(b"RIFFmaster")
            status, out = local(port, "POST", "/api/session/deliver", {"sessionId": "session-test-1", "artist": "Raq Baby", "song": "Night Drive",
                                "engineer": "Obi", "bounces": [{"id": "b2", "path": str(bounce2), "versionLabel": "Master 1", "lastModified": 2, "format": "wav"}]})
            assert status == 200, out
            dl2 = wait_for(lambda: [d for d in sent("POST", "/api/bridge/deliveries") if d["body"]["kind"] == "master"], "web-mode delivery")[0]["body"]
            assert "link" not in dl2 and dl2["pcloudPath"].startswith("/OCTOVERSE/") and dl2["pcloudPath"].endswith(".wav"), dl2
            assert str(home) not in dl2["pcloudPath"], "only the path inside pCloud travels"

            # Settings endpoints: same origin + JSON only; no other web address.
            status, _ = local(port, "POST", "/api/web-bridge/config", {"enabled": False}, {"Origin": "https://evil.example"})
            assert status == 403
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=5)
            conn.request("POST", "/api/web-bridge/config", body=b'{"enabled":false}', headers={"content-type": "text/plain", "content-length": "17"})
            assert conn.getresponse().status == 415
            conn.close()
            status, err = local(port, "POST", "/api/web-bridge/config", {"url": "https://evil.example"})
            assert status == 400 and "verse.octogvng.com" in err["error"]
            status, saved = local(port, "POST", "/api/web-bridge/config", {"studioName": "65 studio", "clientSecret": "bad value!"})
            assert status == 400

            # Temp request files are cleaned up; the key file is private.
            tmpdir = data / "web-bridge-tmp"
            assert not list(tmpdir.iterdir()) if tmpdir.exists() else True
            status, _ = local(port, "POST", "/api/web-bridge/config", {"studioName": "65 studio"})
            assert status == 200
            assert oct((data / "web-bridge.json").stat().st_mode & 0o777) == "0o600"
        finally:
            pid_file = data / "web-bridge-worker.pid"
            children = [str(json.loads(pid_file.read_text())["pid"])] if pid_file.exists() else []
            assert children, "worker pid file missing"
            proc.terminate()
            proc.wait(timeout=5)
            web.shutdown()
            web.server_close()
        # The worker leaves with the app.
        deadline = time.time() + 4
        while time.time() < deadline and any(subprocess.run(["/bin/kill", "-0", c], capture_output=True).returncode == 0 for c in children):
            time.sleep(0.2)
        assert not any(subprocess.run(["/bin/kill", "-0", c], capture_output=True).returncode == 0 for c in children), "bridge worker outlived the app"
    print("PASS studio bridge: token headers, sessions, beats, deliveries, links, Octo answers, origin/JSON checks, worker lifecycle")


if __name__ == "__main__":
    main()
