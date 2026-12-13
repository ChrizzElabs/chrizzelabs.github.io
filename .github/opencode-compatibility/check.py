"""Verify exact public OpenCode Desktop and extension packages on disposable Windows runners."""

import base64
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from zipfile import ZipFile


HERE = Path(__file__).resolve().parent
PLUGINS = {
    "opencode-shortcuts": ("zip", "opencode-shortcuts"),
    "opencode-project-images": ("zip", "opencode-project-images"),
    "opencode-desktop-diktat": ("tgz", "opencode-voice"),
}


def release(owner_repo, selector):
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "ChrizzElabs compatibility"}
    if token := os.environ.get("GH_TOKEN"):
        headers["Authorization"] = f"Bearer {token}"
    url = f"https://api.github.com/repos/{owner_repo}/releases/{selector}"
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=30) as response:
        info = json.load(response)
    if info["draft"] or info["prerelease"] or not re.fullmatch(r"v\d+\.\d+\.\d+", info["tag_name"]):
        raise RuntimeError(f"Expected a stable version for {owner_repo}")
    return info


def asset(info, name):
    [item] = [item for item in info["assets"] if item["name"] == name]
    digest = item.get("digest") or ""
    if not re.fullmatch(r"sha256:[0-9a-f]{64}", digest):
        raise RuntimeError(f"Missing SHA-256 for {name}")
    return {"version": info["tag_name"][1:], "name": name, "url": item["browser_download_url"],
            "sha256": digest.removeprefix("sha256:")}


def plan():
    desktop_repo = "anomalyco/opencode"
    desktops = {}
    for selector in ("tags/v2.5.0", "latest"):
        item = asset(release(desktop_repo, selector), "opencode-desktop-win-x64.exe")
        desktops[item["version"]] = item
    plugins = {}
    for name, (extension, _) in PLUGINS.items():
        info = release("ChrizzElabs/" + name, "latest")
        plugins[name] = asset(info, f"{name}-{info['tag_name'][1:]}.{extension}")
    content = json.dumps({"desktops": list(desktops.values()), "plugins": plugins}, separators=(",", ":"), sort_keys=True)
    fingerprint = hashlib.sha256(content.encode())
    for source in (HERE / "check.py", HERE / "probe.cjs", HERE.parent / "workflows/opencode-compatibility.yml"):
        fingerprint.update(source.read_bytes())
    result = f"key=opencode-compat-{fingerprint.hexdigest()}\nplan={content}\n"
    if destination := os.environ.get("GITHUB_OUTPUT"):
        with open(destination, "a", encoding="utf-8") as file:
            file.write(result)
    else:
        print(result, end="")


def download(item, folder):
    path = folder / item["name"]
    request = urllib.request.Request(item["url"], headers={"User-Agent": "ChrizzElabs compatibility"})
    with urllib.request.urlopen(request, timeout=60) as response, path.open("xb") as file:
        shutil.copyfileobj(response, file, length=1024 * 1024)
    with path.open("rb") as file:
        if hashlib.file_digest(file, "sha256").hexdigest() != item["sha256"]:
            raise RuntimeError(f"SHA-256 mismatch for {item['name']}")
    return path


def unpack_plugin(name, item, root):
    package = download(item, root)
    folder = root / name
    if package.suffix == ".zip":
        with ZipFile(package) as archive:
            archive.extractall(folder)
    else:
        with tarfile.open(package) as archive:
            archive.extractall(folder, filter="data")
    [manifest_path] = [p for p in folder.rglob("package.json")
                       if json.loads(p.read_bytes()).get("name") == name]
    manifest = json.loads(manifest_path.read_bytes())
    if manifest["version"] != item["version"]:
        raise RuntimeError(f"Wrong package version for {name}")
    return manifest_path.parent


def seven_zip(*args):
    seven = Path(os.environ["ProgramFiles"]) / "7-Zip/7z.exe"
    cmd = subprocess.run([seven, *args], capture_output=True, timeout=150)
    if cmd.returncode:
        raise RuntimeError(cmd.stdout[-1600:].decode(errors="replace"))


def windows_env(profile):
    env = {k: v for k, v in os.environ.items() if k.upper() in {
        "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT", "SYSTEMDRIVE",
        "PROCESSOR_ARCHITECTURE", "NUMBER_OF_PROCESSORS", "OS", "SESSIONNAME", "PROGRAMDATA", "PATH",
    }}
    home = profile / "home"
    for key, path in {"HOME": home, "USERPROFILE": home, "APPDATA": home / "AppData/Roaming",
                      "LOCALAPPDATA": home / "AppData/Local", "TEMP": profile / "tmp"}.items():
        path.mkdir(parents=True, exist_ok=True)
        env[key] = str(path)
    env.update(HOMEDRIVE=home.drive, HOMEPATH=str(home)[len(home.drive):], TMP=env["TEMP"],
               OPENCODE_TEST_HOME=str(home), OPENCODE_DESKTOP_TEST_ROOT=str(profile),
               XDG_CONFIG_HOME=str(profile / "config"), XDG_DATA_HOME=str(profile / "data"),
               XDG_CACHE_HOME=str(profile / "cache"), XDG_STATE_HOME=str(home / ".local/state"),
               OPENCODE_CONFIG_DIR=str(profile / "config/opencode"),
               OPENCODE_DISABLE_MODELS_FETCH="1", OPENCODE_DISABLE_FREE_MODELS="1",
               OPENCODE_DISABLE_AUTOUPDATE="1", OPENCODE_CONFIG_PROJECT_DISABLE="1",
               OPENCODE_DISABLE_CLAUDE_CODE="1", OPENCODE_DISABLE_FFF="1", OPENCODE_CLIENT="desktop")
    return env


def run_desktop(item, plugins, root):
    version = item["version"]
    root.mkdir()
    installer = download(item, root)
    seven_zip("x", installer, f"-o{root}", r"$PLUGINSDIR\app-64.7z", "-y")
    seven_zip("x", root / "$PLUGINSDIR/app-64.7z", f"-o{root / 'app'}", "-y")
    app = root / "app"
    work = root / "Sample"
    work.mkdir()
    subprocess.run(["git", "init", "-q", str(work)], check=True, timeout=15)
    subprocess.run(["git", "-C", str(work), "-c", "user.name=Compatibility Test",
                    "-c", "user.email=fixture@example.invalid", "commit", "--allow-empty", "-qm", "Fixture"],
                   check=True, timeout=15)
    probe = root / "compatibility-probe"
    probe.mkdir()
    (probe / "package.json").write_text(json.dumps({
        "name": "chrizzelabs-compatibility-probe", "version": "1.0.0",
        "exports": {"./gui-experimental": "./probe.cjs"},
    }), encoding="utf-8")
    shutil.copyfile(HERE / "probe.cjs", probe / "probe.cjs")
    profile = root / "profile"
    env = windows_env(profile)
    env.update(COMPAT_RESULT=str(root / "probe.json"), COMPAT_EXPECTED_VERSION=version)
    quick_version = json.loads((plugins["opencode-shortcuts"] / "package.json").read_bytes())["version"]
    quick_version_parts = tuple(map(int, quick_version.split("-", 1)[0].split(".")))
    check_insert = quick_version_parts >= (1, 2, 0)
    check_persistence = quick_version_parts >= (1, 2, 1)
    if check_insert:
        env["COMPAT_CHECK_INSERT"] = "1"
    config = Path(env["OPENCODE_CONFIG_DIR"])
    config.mkdir(parents=True)
    (config / "opencode.json").write_text(json.dumps({
        "update": "disable", "plugins": [path.as_uri() for path in (*plugins.values(), probe)],
    }), encoding="utf-8")
    (profile / "desktop").mkdir()
    (profile / "desktop/opencode.settings").write_text(
        json.dumps({"keepServiceRunning": check_persistence, "backgroundNoticeShown": True}), encoding="utf-8")
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

    def api(route, payload=None):
        request = urllib.request.Request(url + route,
                                         data=json.dumps(payload).encode() if payload is not None else None,
                                         headers={"Authorization": auth, "Content-Type": "application/json"})
        deadline = time.monotonic() + 15
        while True:
            try:
                with opener.open(request, timeout=10) as response:
                    result = json.load(response)
                break
            except urllib.error.HTTPError as error:
                if payload is not None or error.code != 503 or time.monotonic() >= deadline:
                    raise RuntimeError(f"{route}: HTTP {error.code} {error.reason}") from error
                time.sleep(0.25)
        return result.get("data", result) if isinstance(result, dict) else result

    with (root / "service.log").open("wb") as service_log, (root / "desktop.log").open("wb") as desktop_log:
        cli = app / "resources/opencode-cli.exe"
        service = subprocess.Popen([cli, "serve", "--service", "--hostname", "127.0.0.1", "--port", "0"],
                                   cwd=work, env=env, stdout=service_log, stderr=service_log)
        desktop = None
        try:
            registration = Path(env["XDG_STATE_HOME"]) / "opencode/service.json"
            deadline = time.monotonic() + 25
            while not registration.exists():
                if time.monotonic() >= deadline or service.poll() is not None:
                    raise RuntimeError("The isolated OpenCode service did not register")
                time.sleep(0.15)
            endpoint = json.loads(registration.read_text(encoding="utf-8-sig"))
            url = endpoint["url"].rstrip("/")
            address = urllib.parse.urlsplit(url)
            if address.scheme != "http" or address.hostname != "127.0.0.1" or endpoint["pid"] != service.pid:
                raise RuntimeError("Invalid isolated OpenCode service registration")
            auth = "Basic " + base64.b64encode(f"opencode:{endpoint['password']}".encode()).decode()
            info = api("/api/info")
            if (info["version"], info["pid"]) != (version, service.pid):
                raise RuntimeError("The test did not reach the isolated OpenCode version")
            expected_ids = {PLUGINS[name][1] for name in plugins}
            deadline = time.monotonic() + 20
            while True:
                statuses = {entry["id"]: entry for entry in api("/api/plugin")}
                if expected_ids <= statuses.keys():
                    break
                if time.monotonic() >= deadline:
                    missing = ", ".join(sorted(expected_ids - statuses.keys()))
                    raise RuntimeError(f"Plugins missing from the isolated inventory: {missing}")
                time.sleep(0.25)
            for name in plugins:
                plugin_id = PLUGINS[name][1]
                status = statuses[plugin_id]
                if status["state"]["status"] != "active" or not status["features"]["gui"]:
                    raise RuntimeError(f"{name} did not register a GUI: {status['state']}")
                if Path(status["source"]["path"]).resolve() != plugins[name].resolve():
                    raise RuntimeError(f"{name} was loaded from the wrong package")
                bundle = api("/api/plugin/gui?" + urllib.parse.urlencode({"id": plugin_id}))
                if bundle["code"].encode() != (plugins[name] / "dist/gui-experimental.cjs").read_bytes():
                    raise RuntimeError(f"{name} did not serve the verified GUI bundle")
            session = api("/api/session", {"title": "Compatibility test A", "location": {"directory": str(work)}})
            sessions = [session["id"]]
            if check_insert:
                other = api("/api/session", {"title": "Compatibility test B", "location": {"directory": str(work)}})
                sessions.append(other["id"])
                env["COMPAT_TEST_SESSIONS"] = json.dumps(sessions)
            def desktop_check(phase, report_name):
                nonlocal desktop
                answer = root / report_name
                desktop_env = dict(env, COMPAT_RESULT=str(answer), COMPAT_PERSISTENCE=phase)
                desktop = subprocess.Popen([app / "OpenCode.exe", "--disable-background-networking", "--no-first-run",
                                             f"opencode://session/{session['id']}"],
                                            cwd=work, env=desktop_env, stdout=desktop_log, stderr=desktop_log)
                for _ in range(240):
                    if answer.exists():
                        result = json.loads(answer.read_bytes())
                        if not result["ok"]:
                            raise RuntimeError(result["error"])
                        return result["checks"]
                    if desktop.poll() is not None:
                        raise RuntimeError(f"OpenCode Desktop exited: {desktop.returncode}")
                    time.sleep(0.25)
                renderer = list((profile / "desktop/logs").glob("*/renderer.log"))
                detail = renderer[-1].read_text(encoding="utf-8", errors="replace")[-1400:] if renderer else ""
                raise RuntimeError(f"No response from the stock desktop test window: {detail}")

            checks = desktop_check("save" if check_persistence else "", "probe.json")
            if check_persistence:
                if desktop.wait(timeout=25) != 0:
                    raise RuntimeError("Desktop did not close cleanly before the restart")
                checks += desktop_check("restore", "restart.json")
            if check_insert and any(api(f"/api/session/{sid}/{route}") for sid in sessions
                                    for route in ("message", "inbox")):
                raise RuntimeError("Insert only created a message or queued a model turn")
            return checks
        finally:
            if desktop and desktop.poll() is None:
                subprocess.run(["taskkill", "/PID", str(desktop.pid), "/T", "/F"], capture_output=True, timeout=15)
                desktop.wait(timeout=15)
            if service.poll() is None:
                service.terminate()
                service.wait(timeout=15)


def test():
    if os.name != "nt" or os.environ.get("GITHUB_ACTIONS") != "true" or os.environ.get("RUNNER_ENVIRONMENT") != "github-hosted":
        raise RuntimeError("Use a disposable GitHub-hosted Windows runner; packaged OpenCode registers opencode://.")
    inputs = json.loads(os.environ["COMPAT_PLAN"])
    report = ["### OpenCode Desktop compatibility", "",
              "Public extension packages: " + ", ".join(f"{n} {a['version']}" for n, a in inputs["plugins"].items()), ""]
    passed = True
    try:
        with tempfile.TemporaryDirectory(prefix="opencode-compat-") as directory:
            root = Path(directory)
            plugins = {name: unpack_plugin(name, item, root) for name, item in inputs["plugins"].items()}
            for desktop in inputs["desktops"]:
                version = desktop["version"]
                try:
                    checks = run_desktop(desktop, plugins, root / version)
                    report.append(f"- **{version}: passed.** " + "; ".join(checks))
                except Exception as error:
                    passed = False
                    report.append(f"- **{version}: failed.** `{error}`")
    except Exception as error:
        passed = False
        report.append(f"- **Could not prepare packages or clean the test directory:** `{error}`")
    text = "\n".join(report) + "\n"
    Path(".compat-result").write_text(text, encoding="utf-8")
    with open(os.environ["GITHUB_STEP_SUMMARY"], "a", encoding="utf-8") as file:
        file.write(text)
    print(text)
    return 0 if passed else 1


if __name__ == "__main__":
    raise SystemExit({"plan": plan, "test": test}[sys.argv[1]]())
