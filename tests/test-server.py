#!/usr/bin/env python3
import http.client
import hashlib
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import time

SOURCE = Path(__file__).resolve().parents[1]
APP = SOURCE / "app"
SERVER = APP / "server.pl"
LIFECYCLE = APP / "lifecycle.sh"
VERSION = "2.1.0"

def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]

def request(port, path):
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=2)
    conn.request("GET", path)
    response = conn.getresponse()
    body = response.read()
    headers = {k.lower(): v for k, v in response.getheaders()}
    conn.close()
    return response.status, headers, body

def post_json(port, path, payload):
    body = json.dumps(payload).encode()
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
    conn.request("POST", path, body=body, headers={"content-type": "application/json", "content-length": str(len(body))})
    response = conn.getresponse()
    data = response.read()
    conn.close()
    return response.status, json.loads(data)

def wait_health(port, token, proc):
    for _ in range(80):
        if proc.poll() is not None:
            raise AssertionError(f"server exited early: {proc.stderr.read()}")
        try:
            status, _, body = request(port, "/api/health")
            data = json.loads(body)
            if status == 200 and data.get("instanceToken") == token:
                return data
        except (OSError, json.JSONDecodeError):
            pass
        time.sleep(0.05)
    raise AssertionError("server did not become ready")

def main():
    canonical_assets = {
        "octogvng-mark-white.png": "c2f41f49a68f3d602b71f77311a8515838a9f09404b62cbc981d4816fb5e8b5e",
        "octogvng-wordmark-arched.png": "297629fcec014fa8779f7925710b94183d20a7e743ee5d5f5b0bb285ede53fd9",
        "atlanta-wordmark-arched.png": "46ff6d715f2457abfe9bb08db680a8ab809b3b24285f88ced671555bb831ef58",
    }
    for name, expected in canonical_assets.items():
        assert hashlib.sha256((APP / "public" / "assets" / name).read_bytes()).hexdigest() == expected
    with tempfile.TemporaryDirectory(prefix="octoverse-test-") as tmp:
        tmp = Path(tmp)
        home = tmp / "MacBookHome"
        downloads = home / "Downloads"
        pcloud = home / "pCloud Drive" / "OCTOVERSE"
        artists = home / "Studio SSD" / "Artist and Labels"
        mapped_session = artists / "Raq Baby" / "Young N Turnt" / "No Sleep"
        downloads.mkdir(parents=True)
        pcloud.mkdir(parents=True)
        mapped_session.mkdir(parents=True)
        (mapped_session / "No Sleep.ptx").write_bytes(b"")
        (downloads / "test beat.wav").write_bytes(b"RIFFtest")
        data = tmp / "net.octolabs.octoverse65lanta"
        data.mkdir()
        port = free_port()
        token = "test-token-170"
        env = os.environ.copy()
        env.update(HOME=str(home), OCTOVERSE_HOST="127.0.0.1", OCTOVERSE_PORT=str(port), OCTOVERSE_APP_VERSION=VERSION, OCTOVERSE_INSTANCE_TOKEN=token, OCTOVERSE_ARTISTS_ROOT=str(artists))
        proc = subprocess.Popen(["/usr/bin/perl", str(SERVER), "--root", str(APP), "--data", str(data)], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        try:
            health = wait_health(port, token, proc)
            assert health == {"app": "octoVerse", "appVersion": VERSION, "instanceToken": token, "isolatedFromOctobill": True, "ok": True, "port": port, "runtime": "macOS system Perl"}
            status, headers, body = request(port, "/")
            assert status == 200 and headers.get("cache-control") == "no-store"
            html = body.decode("utf-8")
            assert 'visual-flat.css' in html
            assert 'octoverse-contour.css' in html
            assert 'octoverse-contour-surface.css' in html
            assert 'contour-ui.js' in html
            assert 'manifest.webmanifest' in html
            assert 'id="global-player"' in html
            assert 'id="contour-session-toggle"' in html
            assert 'data-area="beats"' in html
            assert 'data-area="music"' in html
            assert 'data-area="gvng"' in html
            assert 'class="canonical-body"' in html
            assert 'src="./assets/octogvng-mark-white.png"' in html
            assert 'class="canonical-wordmark canonical-wordmark-top"' in html
            assert 'src="./assets/octogvng-wordmark-arched.png"' in html
            assert 'class="canonical-wordmark canonical-wordmark-bottom"' in html
            assert 'src="./assets/atlanta-wordmark-arched.png"' in html
            leg_positions = [html.index(f'data-area="{area}"') for area in ('beats', 'gvng', 'music')]
            assert leg_positions == sorted(leg_positions)
            assert '<h1>Library</h1>' in html
            assert '<b>Library</b>' in html
            assert 'data-view="records"' in html
            assert 'data-artist-beats="Raq Baby"' in html
            assert 'data-beat-filter="producer:65lanta"' in html
            assert 'data-view="people"' in html
            assert 'ProducerVerse' in html
            assert 'data-directory-type="client"' not in html
            assert 'data-directory-visibility="octogvng"' in html
            assert 'data-directory-visibility="ar"' in html
            assert 'data-directory-visibility="artist"' in html
            assert 'data-directory-visibility="producerverse"' in html
            assert 'data-directory-visibility="engineer"' in html
            assert 'data-directory-visibility="music_supervisor"' in html
            expected_filters = ['octogvng', 'ar', 'artist', 'producerverse']
            positions = [html.index(f'data-directory-visibility="{key}"') for key in expected_filters]
            assert positions == sorted(positions)
            assert 'id="producer-import-file"' in html and '.xlsx' in html
            assert 'OctoGVNG producers</span>' not in html
            assert 'id="select-user-data-root"' not in html
            assert 'id="connect-octobill-folder"' not in html
            assert 'Data setup &amp; imports' in html
            assert 'Octobill remains independent on OneDrive' in html
            assert 'id="pull-portable-state"' in html
            assert 'id="session-workspace-button"' in html
            assert '<button class="nav-item" data-view="sessions">' not in html
            assert 'default client / label' not in html.lower()
            assert 'id="library-search-metadata"' in html and 'id="library-title-only"' in html
            assert 'octoVerse Integrated Delivery System' in html
            assert "connect-src 'self'" in html
            for supported_port in (8081, 18081, 28081, 38081):
                assert f"http://127.0.0.1:{supported_port}" in html
            status, headers, body = request(port, "/visual-flat.css")
            assert status == 200 and headers.get("cache-control") == "no-store"
            assert b"flat, quiet, black and white" in body
            assert b"2.0.0 Library naming" in body
            assert b".view-titlebar h1{font-weight:400" in body
            for resource in ("/manifest.webmanifest", "/service-worker.js", "/people-domain.mjs", "/octoverse-contour.css", "/octoverse-contour-surface.css", "/contour-ui.js", "/assets/octogvng-mark-white.png", "/assets/octogvng-wordmark-arched.png", "/assets/atlanta-wordmark-arched.png", "/assets/octoverse-icon-192.png", "/assets/octoverse-icon-512.png", "/assets/demo/night-drive.wav", "/assets/demo/after-hours.wav", "/assets/demo/chrome-rain.wav"):
                status, _, body = request(port, resource)
                assert status == 200 and body, resource
            status, _, body = request(port, "/api/ready")
            ready = json.loads(body)
            assert status == 200 and ready["ready"] is True and ready["appVersion"] == VERSION
            status, _, body = request(port, "/api/settings")
            settings = json.loads(body)
            assert settings["beatIntakePath"] == str(downloads)
            assert settings["pcloudRootPath"] == str(pcloud)
            status, _, body = request(port, "/api/user-data/status")
            user_status = json.loads(body)
            assert status == 200 and user_status["available"] is True and user_status["octobillLiveLink"] is False
            producer_payload = {"format": "OCTOVERSE_PRODUCERVERSE_V2", "schemaVersion": 2, "entities": [{"id": "00000000-0000-5000-8000-000000000001", "displayName": "Test Producer", "roles": ["producer"], "producerGroup": "Community", "sourceReferences": []}]}
            status, saved = post_json(port, "/api/user-data/producerverse", producer_payload)
            assert status == 200 and saved["saved"] is True and saved["backup"] is None
            producer_payload["entities"][0]["producerGroup"] = "OctoGVNG"
            status, saved = post_json(port, "/api/user-data/producerverse", producer_payload)
            assert status == 200 and saved["backup"]
            status, _, body = request(port, "/api/user-data/producerverse")
            assert status == 200 and json.loads(body)["data"]["entities"][0]["producerGroup"] == "OctoGVNG"
            status, _, body = request(port, "/api/user-data/backups?kind=producerverse")
            backups = json.loads(body)["backups"]
            assert status == 200 and len(backups) == 1
            status, restored = post_json(port, "/api/user-data/restore", {"kind": "producerverse", "backup": backups[0]})
            assert status == 200 and restored["saved"] is True
            people_payload = {"format": "OCTOVERSE_PEOPLE_V2", "schemaVersion": 2, "entities": [{"id": "00000000-0000-5000-8000-000000000002", "entityType": "person", "displayName": "Artist", "roles": ["artist"], "sourceReferences": [{"system": "octobill", "collection": "artists", "sourceId": "a1"}], "status": "active"}]}
            status, saved_people = post_json(port, "/api/user-data/people", people_payload)
            assert status == 200 and saved_people["saved"] is True
            status, _, body = request(port, "/api/user-data/people")
            assert status == 200 and json.loads(body)["data"]["entities"][0]["sourceReferences"][0]["sourceId"] == "a1"
            status, rejected = post_json(port, "/api/user-data/people", {"format": "OCTOVERSE_PEOPLE_V2", "entities": [{"path": "/Users/example/private"}]})
            assert status == 409 and "absolute paths" in rejected["error"]
            assert (pcloud / "octoverse-sync" / "people-v2.json").exists()
            assert (pcloud / "octoverse-sync" / "producerverse-v2.json").exists()
            status, _, body = request(port, "/api/beats/intake")
            beats = json.loads(body)
            assert status == 200 and any(item["name"] == "test beat.wav" for item in beats["files"])
            status, _, body = request(port, "/api/beats/canonical")
            assert status == 200 and json.loads(body)["beats"] == []
            preserve_payload = {"beatPath": str(downloads / "test beat.wav"), "beat": "Test Beat", "mainProducer": "Test Producer", "additionalProducers": ["Second Producer"], "beatProvenance": {"intake": "Downloads", "originalFilename": "test beat.wav", "localTemporary": True}, "categories": {"classification": "Melodic", "mood": ["Focused"], "genre": ["Hip-hop"], "vibe": ["Studio session"]}}
            status, preserved = post_json(port, "/api/beats/preserve", preserve_payload)
            assert status == 201 and preserved["relativePath"].startswith("BEAT-LIBRARY/")
            status, reused = post_json(port, "/api/beats/preserve", preserve_payload)
            assert status == 201 and reused["id"] == preserved["id"] and reused["reused"] is True
            status, _, body = request(port, "/api/beats/canonical")
            canonical = json.loads(body)
            assert len(canonical["beats"]) == 1
            assert canonical["beats"][0]["provenance"]["intake"] == "Downloads"
            assert not canonical["beats"][0]["relativePath"].startswith("/")
            status, _, body = request(port, "/api/canonical/file?relative=" + canonical["beats"][0]["relativePath"].replace(" ", "%20"))
            assert status == 200 and body == b"RIFFtest"
            assert len(list((pcloud / "BEAT-LIBRARY").rglob("*.wav"))) == 1
            status, sync = post_json(port, "/api/sync/state", {"format": "OCTOVERSE_PORTABLE_STATE_V1", "schemaVersion": 1, "directoryEntries": [], "canonicalSessions": [{"canonicalSessionId": "canonical-test", "canonicalRecordId": "song-no-sleep"}]})
            assert status == 200 and sync["saved"] is True
            status, _, body = request(port, "/api/sync/state")
            portable = json.loads(body)
            assert status == 200 and portable["exists"] is True
            assert portable["state"]["canonicalSessions"][0]["canonicalRecordId"] == "song-no-sleep"
            assert str(mapped_session) not in json.dumps(portable["state"])
            status, mapping = post_json(port, "/api/session/path-mappings", {"canonicalSessionId": "canonical-test", "canonicalRecordId": "song-no-sleep", "artist": "Raq Baby", "project": "Young N Turnt", "song": "No Sleep", "localSessionPath": str(mapped_session), "ptxPath": str(mapped_session / "No Sleep.ptx"), "machineLabel": "test-mac"})
            assert status == 200 and mapping["localSessionPath"] == os.path.realpath(mapped_session)
            status, _, body = request(port, "/api/session/path-mappings")
            mappings = json.loads(body)
            assert mappings["mappings"][0]["canonicalSessionId"] == "canonical-test"
            assert str(mapped_session) in json.dumps(mappings)

            fake_lsof = tmp / "fake-lsof"
            pid_file = tmp / "listener.pid"
            pid_file.write_text(str(proc.pid))
            fake_lsof.write_text(f"#!/bin/sh\n/bin/cat '{pid_file}'\n")
            fake_lsof.chmod(0o755)
            lock = data / "backend-owner.lock"
            script = f'''
set -eu
export OCTOVERSE_PORT='{port}' OCTO_DATA_ROOT='{data}' OCTO_LOCK_FILE='{lock}' OCTOVERSE_LSOF_OVERRIDE='{fake_lsof}'
. '{LIFECYCLE}'
octo_set_port '{port}'
octo_write_lock '{proc.pid}' '{token}' '{VERSION}' '{APP}'
[ "$(octo_owned_listener_pid)" = "{proc.pid}" ]
[ "$(_oct_lock_value port)" = "{port}" ]
octo_stop_verified_pid '{proc.pid}'
'''
            result = subprocess.run(["/bin/sh", "-c", script], text=True, capture_output=True, timeout=12)
            assert result.returncode == 0, f"lifecycle rc={result.returncode}\nstdout={result.stdout}\nstderr={result.stderr}"
            proc.wait(timeout=2)
            assert not lock.exists()
        finally:
            if proc.poll() is None:
                proc.terminate()
                proc.wait(timeout=3)

        # Exact legacy defaults migrate to the current HOME; custom paths are not overwritten.
        legacy_data = tmp / "legacy-data"
        legacy_data.mkdir()
        (legacy_data / "settings.json").write_text(json.dumps({"beatIntakePath": "/Users/65lanta/Downloads", "pcloudRootPath": "/Users/65lanta/pCloud Drive/OCTOVERSE", "artistsRootPath": "/custom/artists", "defaultClient": "Alamo"}))
        port = free_port()
        legacy_env = env.copy()
        legacy_env.pop("OCTOVERSE_ARTISTS_ROOT", None)
        legacy_env.update(OCTOVERSE_PORT=str(port), OCTOVERSE_INSTANCE_TOKEN="legacy-migration")
        proc = subprocess.Popen(["/usr/bin/perl", str(SERVER), "--root", str(APP), "--data", str(legacy_data)], env=legacy_env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        try:
            wait_health(port, "legacy-migration", proc)
            _, _, body = request(port, "/api/settings")
            settings = json.loads(body)
            assert settings["beatIntakePath"] == str(downloads)
            assert settings["pcloudRootPath"] == str(pcloud)
            assert settings["artistsRootPath"] == "/custom/artists"
            _, _, body = request(port, "/api/user-data/status")
            metadata_status = json.loads(body)
            assert metadata_status["available"] is True and metadata_status["octobillLiveLink"] is False
        finally:
            proc.terminate(); proc.wait(timeout=3)

        refused = subprocess.run(["/usr/bin/perl", str(SERVER), "--root", str(APP), "--data", str(tmp / "reserved")], env={**env, "OCTOVERSE_PORT": "8080"}, text=True, capture_output=True, timeout=3)
        assert refused.returncode != 0 and "reserved for Octobill" in refused.stderr

        conflict_port = free_port()
        blocker = socket.socket(); blocker.bind(("127.0.0.1", conflict_port)); blocker.listen(1)
        try:
            conflict = subprocess.run(["/usr/bin/perl", str(SERVER), "--root", str(APP), "--data", str(tmp / "conflict")], env={**env, "OCTOVERSE_PORT": str(conflict_port)}, text=True, capture_output=True, timeout=3)
            assert conflict.returncode != 0 and "Could not bind octoVerse" in conflict.stderr
        finally:
            blocker.close()

    print("PASS server, visual resources, CSP, port, migration, and lifecycle tests")

if __name__ == "__main__":
    main()
