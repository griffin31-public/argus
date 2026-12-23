"""Run as the synthetic installation owner inside the qualification guest."""
from contextlib import closing
import hashlib
import json
import os
from pathlib import Path
import signal
import socket
import sqlite3
import ssl
import subprocess
import sys
import urllib.request

source, target, port, mode = sys.argv[1:]
project = "q" + port
if (not __debug__ or os.getuid() != 1000 or not socket.gethostname().startswith("colima-argus-qa-")
        or Path.cwd() != Path("/var/lib/argus-qa") / project):
    sys.exit("Guest only")
update = ["./install.sh", "update", "--yes"]
state = Path(".argus-state")
db = Path("data/argus.db")


def run(*cmd):
    return subprocess.check_output(cmd, text=True).strip()


def doctor():
    result = subprocess.run(["./install.sh", "doctor"], text=True, stdout=subprocess.PIPE)
    print(result.stdout, flush=True)
    assert result.returncode in (0, 2)
    report = json.loads(result.stdout)
    assert report["cliEligible"] and report["project"] == project
    return report


def container(*args):
    return run("docker", "compose", "exec", "-T", "argus", *args)


def api(path, body=None):
    headers = {"Content-Type": "application/json"}
    if path != "auth/login":
        headers["Authorization"] = "Bearer " + container("bun", "run", "--silent", "auth:access-key")
    request = urllib.request.Request("https://localhost:" + port + "/api/" + path,
        headers=headers,
        data=None if body is None else json.dumps(body).encode())
    with urllib.request.urlopen(request, context=ssl.create_default_context(cafile="data/tls/cert.pem"),
                                timeout=60) as response:
        return json.load(response)["data"]


def peers():
    ids = run("docker", "ps", "-aq", "--no-trunc").split()
    rows = json.loads(run("docker", "inspect", *ids))
    # Docker returns mounts in arbitrary order. Compare every field, not the order.
    result = {}
    for row in rows:
        owner = row["Config"]["Labels"].get("com.docker.compose.project")
        if owner == project:
            continue
        mounts = sorted(json.dumps(m, sort_keys=True) for m in row["Mounts"])
        marker = None
        if owner and owner.startswith("q") and owner[1:].isdigit():
            path = Path.cwd().parent / owner / "data/argus.db"
            with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as conn:
                marker = conn.execute("select id from jobs where name=?", (owner,)).fetchone()
                assert marker, owner
        result[row["Id"]] = dict(image=row["Image"], started=row["State"]["StartedAt"],
                                 running=row["State"]["Running"], mounts=mounts, marker=marker)
    return result


def records(path):
    with closing(sqlite3.connect("file:" + str(path) + "?mode=ro", uri=True)) as conn:
        assert conn.execute("pragma integrity_check").fetchall() == [("ok",)]
        assert not conn.execute("pragma foreign_key_check").fetchall()
        # Our own login probe updates last_login_at, and daily maintenance may re-encrypt the
        # vault (check() decrypts it separately). Compare every other original field.
        skip = {("users", "last_login_at"), ("vault", "value"), ("vault", "iv"), ("vault", "tag")}
        rows = {}
        for table in ("users", "jobs", "executions", "vault", "run_queue"):
            query = conn.execute("select * from " + table)
            names = [column[0] for column in query.description]
            rows[table] = {tuple((k, v) for k, v in zip(names, row)
                                 if (table, k) not in skip) for row in query}
        return rows


def check(sha):
    assert run("git", "rev-parse", "HEAD") == sha == doctor()["runningCommit"]
    current = peers()
    assert current.keys() == before.keys(), "Peer container IDs changed"
    for cid, expected in before.items():
        for field, value in expected.items():
            assert current[cid][field] == value, f"Peer {cid[:12]} changed: {field}"
    assert not Path("data/update/maintenance").exists()
    live = records(db)
    for table, rows in original.items():
        assert rows and rows <= live[table], table
    for path, digest in backups.items():
        assert hashlib.sha256(path.read_bytes()).digest() == digest
    container("bun", "-e", vault + 'if(v.get("qualification")!==process.argv[1])process.exit(1)', project)
    health = api("health")
    assert health["build"]["commit"] == sha and health["db"]["connected"]
    assert api("auth/login", dict(username="admin",
        password=Path("secrets/argus_admin_password").read_text().strip()))["authenticated"]
    print("Verified", sha, {k: len(v) for k, v in live.items()}, flush=True)


def fault(kind):
    # Subscribe before launch. No shell wrappers around git, docker or the updater.
    import ctypes
    import selectors
    libc = ctypes.CDLL(None)
    fd = libc.inotify_init1(os.O_CLOEXEC)
    assert fd >= 0 and libc.inotify_add_watch(fd, b"data/update", 0x80) >= 0
    with selectors.DefaultSelector() as events:
        events.register(fd, selectors.EVENT_READ)
        proc = subprocess.Popen(update, start_new_session=True)
        try:
            while events.select(180):
                if b"update-status.json\0" not in os.read(fd, 65536):
                    continue
                phase = json.loads(Path("data/update/update-status.json").read_text())
                if phase["state"] != "running":
                    raise RuntimeError(phase["message"])
                if kind == "interrupt" and phase["message"] in ("build", "image"):
                    os.killpg(proc.pid, signal.SIGKILL)
                    assert proc.wait(timeout=10) == -signal.SIGKILL
                    return
                if kind == "health" and phase["message"] == "verify":
                    cid = run("docker", "compose", "ps", "-q", "argus")
                    assert run("docker", "inspect", "-f",
                               '{{index .Config.Labels "org.opencontainers.image.revision"}}', cid) == target
                    run("docker", "stop", "--time", "10", cid)
                    assert proc.wait(timeout=330) == 2
                    result = json.loads(Path("data/update/update-status.json").read_text())
                    assert result["state"] == "rolled-back", result["message"]
                    return
            raise TimeoutError(kind)
        finally:
            os.close(fd)
            if proc.poll() is None:
                os.killpg(proc.pid, signal.SIGKILL)
                proc.wait()


before = peers()
initial = doctor()
assert initial["branch"] == mode and initial["runningCommit"] == source
vault = ('import {loadMasterKeyFile} from "./src/config/master-key-file";loadMasterKeyFile();'
         'const {vaultService:v}=await import("./src/services/vault/vault");')
container("bun", "-e", vault + 'v.set("qualification",process.argv[1])', project)
job = api("jobs", dict(name=project, reportType="sign-in-anomalies", scheduleType="cron", cronExpression="* * * * *"))
api("jobs/" + job["id"] + "/run", {})
container("bun", "-e", 'import {createDbBackup} from "./src/services/db-backup";createDbBackup("manual")')
backups = {path: hashlib.sha256(path.read_bytes()).digest() for path in Path("backups").glob("*manual.db")}
assert backups
original = records(db)
check(source)
fault("interrupt")
check(source)
result = subprocess.run(update, timeout=900)
if result.returncode:
    status = json.loads(Path("data/update/update-status.json").read_text())
    if status["state"] == "rolled-back":
        check(source)
        print("Unexpected rollback: original data and service verified", flush=True)
    images = run("docker", "image", "ls", "--filter",
                 "reference=argus-" + project + ":candidate-*", "--format", "{{.ID}}").split()
    for image in set(images):
        if run("docker", "image", "inspect", "--format",
               '{{index .Config.Labels "org.opencontainers.image.revision"}}', image) == target:
            subprocess.run(["docker", "run", "--rm", "--network", "none", "--read-only",
                            "--entrypoint", "sh", image, "-c",
                            'id; ls -ld package.json src scripts; test -r package.json && test -r src/db/migrate.ts || echo "Candidate unreadable by runtime user"'],
                           check=True)
    raise RuntimeError("Unexpected update result: " + status["state"])
check(target)
receipt = json.loads((state / "previous.json").read_text())["backup"]
assert hashlib.sha256(Path(receipt["path"]).read_bytes()).hexdigest() == receipt["sha"]
assert all(original[k] <= rows for k, rows in records(receipt["path"]).items())
subprocess.run(["script", "-qec", "./install.sh rollback", "/dev/null"],
               input="RESTORE " + source + "\n", text=True, check=True, timeout=360)
check(source)
fault("health")
check(source)
print(project, "CLI rehearsal passed; independent review required", flush=True)


def portal():
    import ctypes
    import datetime
    import selectors
    import shutil
    import tempfile
    import urllib.error

    unit = doctor()["unit"]
    assert run("systemctl", "is-active", unit + ".path") == "active"
    # The qa owner writes the stock registration only after verifying the real unit.
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    Path("data/update/updater.json").write_text(json.dumps(dict(protocol=2, unit=unit, installedAt=stamp)))
    # Extend only the guest's source image with the test CA. No app code changes.
    lab = Path.cwd().parent
    bridge = (lab / "bridge-ip").read_text().strip()
    socket.inet_pton(socket.AF_INET, bridge)
    image = "argus-" + project + ":local"
    with tempfile.TemporaryDirectory() as scratch:
        shutil.copyfile(lab / "cert.pem", Path(scratch) / "cert.pem")
        (Path(scratch) / "Dockerfile").write_text(
            f"FROM {image}\nCOPY --chmod=0644 cert.pem /qa.pem\nENV NODE_EXTRA_CA_CERTS=/qa.pem\n")
        run("docker", "build", "-q", "-t", image, scratch)
    env = Path(".env")
    env.write_text(env.read_text().replace("ARGUS_UPDATE_CHECK=off", "ARGUS_UPDATE_CHECK=on")
                   + f"\nHTTPS_PROXY=http://{bridge}:18443\n")
    services = ["argus", "argus-worker"] if mode == "HEAD" else ["argus"]
    run("docker", "compose", "up", "--force-recreate", "--wait", "--wait-timeout", "120",
        "--no-build", "--pull", "never", *services)
    assert doctor()["eligible"]
    view = api("system/update", dict(action="setCheck", enabled=True))
    assert view["canUpdate"], view.get("block")
    last = view["check"]["last"]
    assert last["latestCommit"] == target
    approval = dict(action="update", notesRead=True, expectedCommit=target,
                    expectedVersion=last["latestVersion"], expectedNotesHash=last["notesHash"])
    try:
        api("system/update", dict(approval, expectedNotesHash="0" * 64))
        raise AssertionError("Stale approval accepted")
    except urllib.error.HTTPError as exc:
        assert exc.code == 409
    assert not Path("data/update/update-request.json").exists()
    libc = ctypes.CDLL(None)
    fd = libc.inotify_init1(os.O_CLOEXEC)
    assert fd >= 0 and libc.inotify_add_watch(fd, b"data/update", 0x80) >= 0
    try:
        with selectors.DefaultSelector() as events:
            events.register(fd, selectors.EVENT_READ)
            api("system/update", approval)
            while events.select(240):
                if b"update-status.json\0" not in os.read(fd, 65536):
                    continue
                info = json.loads(Path("data/update/update-status.json").read_text())
                assert info["source"] == "portal" and info["from"] == source and info["to"] == target
                if info["state"] != "running":
                    assert info["state"] == "succeeded", info["message"]
                    break
            else:
                raise TimeoutError(run("systemctl", "show", "-p", "Result", unit + ".service"))
    finally:
        os.close(fd)
    check(target)
    print(project, "portal Update now passed", flush=True)


portal()
