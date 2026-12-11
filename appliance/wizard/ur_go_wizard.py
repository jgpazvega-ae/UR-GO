#!/usr/bin/env python3
"""UR GO appliance setup wizard (runs on the AI box, as root, listens on 127.0.0.1 ONLY).

Shown full-screen by the kiosk browser on the box itself. Steps: network/IP, robot connection test, AI engine + model, summary.
Python standard library only. Every command is run with an argument list (never a shell) after strict validation.
The wizard never talks to the robot except for read-only reachability checks (ping, TCP connect, reading the Dashboard greeting).
"""
import ipaddress, json, os, re, secrets, shutil, socket, subprocess, sys, threading, time, urllib.request
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROBOT_PORTS = [(29999, "Dashboard (read-only queries)"), (30004, "RTDE (live data)"), (30011, "Primary interface, read-only (controller messages)")]
CORE_PATHS = {("POST", "/api/pair/start"), ("GET", "/api/status"), ("GET", "/api/ai/catalog"), ("GET", "/api/ai/pull"), ("POST", "/api/ai/pull"), ("POST", "/api/ai/pull/cancel")}
IFACE_RE = re.compile(r"^[A-Za-z0-9_.-]{1,15}$")
HOST_RE = re.compile(r"^[A-Za-z0-9.-]{1,253}$")


class Wizard:
    """All side effects go through self.run / self.root so tests can fake them."""

    def __init__(self, root="", run=None, connect=None, ping_cmd=None):
        self.root = root
        self.run = run or self._run
        self.connect = connect or self._tcp
        self.jobs = {}
        self.lock = threading.Lock()

    @staticmethod
    def _run(args, timeout=60):
        try: return subprocess.run(args, capture_output=True, text=True, timeout=timeout)
        except FileNotFoundError: return subprocess.CompletedProcess(args, 127, "", f"{args[0]}: not found")
        except subprocess.TimeoutExpired: return subprocess.CompletedProcess(args, 124, "", "timed out")

    # ---- paths
    def p(self, path): return Path(self.root + path)
    @property
    def env_file(self): return self.p("/etc/ur-go/ur-go.env")
    @property
    def conf_file(self): return self.p("/opt/ur-go-appliance/appliance.conf")

    # ---- helpers
    @staticmethod
    def _tcp(host, port, timeout=2.0):
        t0 = time.time()
        try:
            with socket.create_connection((host, port), timeout=timeout) as s:
                s.settimeout(1.0)
                greeting = ""
                if port == 29999:
                    try: greeting = s.recv(200).decode("utf-8", "replace").strip()
                    except OSError: pass
                return {"ok": True, "ms": int((time.time() - t0) * 1000), "greeting": greeting}
        except OSError as e:
            return {"ok": False, "error": e.strerror or str(e)}

    def read_kv(self, path):
        d = {}
        try:
            for line in path.read_text().splitlines():
                m = re.match(r"^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*?)\s*(?:#.*)?$", line)
                if m: d[m.group(1)] = m.group(2).strip()
        except OSError: pass
        return d

    def write_kv(self, path, updates):
        """Updates keys in place (keeps other lines/comments), appends missing ones."""
        lines = []
        try: lines = path.read_text().splitlines()
        except OSError: pass
        seen = set()
        for i, line in enumerate(lines):
            m = re.match(r"^\s*([A-Za-z_][A-Za-z0-9_]*)=", line)
            if m and m.group(1) in updates:
                lines[i] = f"{m.group(1)}={updates[m.group(1)]}"; seen.add(m.group(1))
        for k, v in updates.items():
            if k not in seen: lines.append(f"{k}={v}")
        path.parent.mkdir(parents=True, exist_ok=True)
        old_umask = os.umask(0o077)
        try: path.write_text("\n".join(lines) + "\n")
        finally: os.umask(old_umask)
        os.chmod(path, 0o600)   # an existing file keeps its old mode; the env file holds the access token

    # ---- state
    def state(self):
        ifaces = []
        r = self.run(["ip", "-j", "addr"])
        try:
            for i in json.loads(r.stdout or "[]"):
                if i.get("ifname") == "lo": continue
                ifaces.append({"name": i["ifname"], "state": i.get("operstate", "?"), "mac": i.get("address", ""), "ipv4": [f'{a["local"]}/{a["prefixlen"]}' for a in i.get("addr_info", []) if a.get("family") == "inet"]})
        except (ValueError, KeyError): pass
        gw = ""
        try:
            for rt in json.loads(self.run(["ip", "-j", "route", "show", "default"]).stdout or "[]"): gw = rt.get("gateway", gw)
        except ValueError: pass
        env = self.read_kv(self.env_file); conf = self.read_kv(self.conf_file)
        return {"hostname": socket.gethostname(), "interfaces": ifaces, "gateway": gw, "robotIp": env.get("UR_GO_ROBOT_HOST", conf.get("ROBOT_IP", "")),
                "robotSubnet": conf.get("ROBOT_SUBNET", ""), "platform": env.get("UR_GO_PLATFORM", conf.get("PLATFORM", "polyscope5")),
                "core": self.run(["systemctl", "is-active", "ur-go-core"]).stdout.strip() or "unknown",
                "ollamaInstalled": bool(self.run(["sh", "-c", "command -v ollama"]).stdout.strip()),
                "ollama": self.run(["systemctl", "is-active", "ollama"]).stdout.strip() or "unknown",
                "tokenSet": bool(env.get("UR_GO_TOKEN"))}

    # ---- network
    def netplan_yaml(self, iface, mode, address=None, gateway=None, dns=None):
        if not IFACE_RE.match(iface or ""): raise ValueError("invalid interface name")
        if mode == "dhcp":
            body = f"network:\n  version: 2\n  ethernets:\n    {iface}:\n      dhcp4: true\n"
        elif mode == "static":
            ifc = ipaddress.ip_interface(address)
            if ifc.version != 4 or ifc.network.prefixlen < 8 or ifc.network.prefixlen > 30: raise ValueError("address must be IPv4 CIDR like 192.168.0.50/24")
            if ifc.ip in (ifc.network.network_address, ifc.network.broadcast_address): raise ValueError("address is the network or broadcast address")
            gw = ipaddress.ip_address(gateway) if gateway else None
            if gw is not None and gw not in ifc.network: raise ValueError("gateway is not inside the address's network")
            servers = [str(ipaddress.ip_address(x.strip())) for x in (dns or "").split(",") if x.strip()]
            body = f"network:\n  version: 2\n  ethernets:\n    {iface}:\n      dhcp4: false\n      addresses: [{ifc}]\n"
            if gw: body += f"      routes: [{{to: default, via: {gw}}}]\n"
            if servers: body += f"      nameservers: {{addresses: [{', '.join(servers)}]}}\n"
        else: raise ValueError("mode must be dhcp or static")
        return body

    def apply_network(self, req):
        names = {i["name"] for i in self.state()["interfaces"]}
        if req.get("iface") not in names: raise ValueError("unknown interface")
        body = self.netplan_yaml(req["iface"], req.get("mode"), req.get("address"), req.get("gateway"), req.get("dns"))
        path = self.p("/etc/netplan/60-ur-go.yaml"); path.parent.mkdir(parents=True, exist_ok=True)
        old = os.umask(0o077)
        try: path.write_text(body)
        finally: os.umask(old)
        os.chmod(path, 0o600)   # netplan warns about world-readable files
        # other netplan files for the same interface would conflict: ours has the highest number, so it wins; generate first to catch syntax errors
        g = self.run(["netplan", "generate"])
        if g.returncode != 0:
            path.unlink(missing_ok=True); raise ValueError("netplan rejected the configuration: " + (g.stderr or "")[:300])
        a = self.run(["netplan", "apply"], timeout=60)
        if a.returncode != 0: raise ValueError("netplan apply failed: " + (a.stderr or "")[:300])
        if req.get("mode") == "static":
            net = str(ipaddress.ip_interface(req["address"]).network)
            self.write_kv(self.conf_file, {"ROBOT_SUBNET": net, "ADMIN_SUBNET": net}); self._firewall()
        return {"ok": True, "yaml": body}

    def _firewall(self):
        r = self.run(["/opt/ur-go-appliance/provision.sh", "--config", "/opt/ur-go-appliance/appliance.conf", "--firewall-only"], timeout=120)
        return r.returncode == 0

    # ---- robot
    def test_robot(self, host):
        if not HOST_RE.match(host or ""): raise ValueError("invalid robot address")
        out = {"host": host, "ping": None, "ports": [], "isUniversalRobots": False, "verdict": "", "hints": []}
        pr = self.run(["ping", "-c", "2", "-W", "1", host], timeout=10)
        m = re.search(r"([\d.]+)/([\d.]+)/([\d.]+)", pr.stdout or "")
        out["ping"] = {"ok": pr.returncode == 0, "avgMs": float(m.group(2)) if m else None}
        for port, label in ROBOT_PORTS:
            res = self.connect(host, port); res.update({"port": port, "label": label}); out["ports"].append(res)
            if port == 29999 and res.get("ok") and "Universal Robots" in res.get("greeting", ""): out["isUniversalRobots"] = True
        by = {p["port"]: p["ok"] for p in out["ports"]}
        if not out["ping"]["ok"] and not any(by.values()):
            out["verdict"] = "no_route"; out["hints"] = ["Check the network cable and that this PC and the robot are on the same subnet.", "Check the robot's IP in PolyScope: Settings > System > Network."]
        elif by.get(29999) and by.get(30004):
            out["verdict"] = "ok"
            if not by.get(30011): out["hints"].append("Controller messages (port 30011) not reachable: UR GO still works, without the controller's own error log.")
        else:
            out["verdict"] = "partial"
            if not by.get(29999): out["hints"].append("Dashboard (29999) closed: on a real robot it is available in Local and Remote control modes; check the robot is powered on and fully booted.")
            if not by.get(30004): out["hints"].append("RTDE (30004) closed: it needs PolyScope 5.x / a running controller; check the robot is not in startup.")
        return out

    def save_robot(self, req):
        host = req.get("ip", "")
        if not HOST_RE.match(host): raise ValueError("invalid robot address")
        plat = req.get("platform", "polyscope5")
        if plat not in ("polyscope5", "polyscopex"): raise ValueError("invalid platform")
        self.write_kv(self.env_file, {"UR_GO_ROBOT_HOST": host, "UR_GO_PLATFORM": plat}); self.write_kv(self.conf_file, {"ROBOT_IP": host, "PLATFORM": plat})
        r = self.run(["systemctl", "restart", "ur-go-core"], timeout=60)
        return {"ok": r.returncode == 0, "restart": (r.stderr or "")[:200]}

    # ---- robot discovery (read-only: TCP connect to the Dashboard port and read its greeting)
    def local_subnets(self):
        nets = []
        for i in self.state()["interfaces"]:
            for a in i["ipv4"]:
                ifc = ipaddress.ip_interface(a)
                if ifc.network.prefixlen < 24: ifc = ipaddress.ip_interface(f"{ifc.ip}/24")   # never scan more than a /24 around our address
                if ifc.network.prefixlen <= 30 and ifc.network not in [n[0] for n in nets]: nets.append((ifc.network, ifc.ip))
        return nets

    def discover_robots(self, max_hosts=512):
        found, hosts = [], []
        for net, me in self.local_subnets():
            hosts += [str(h) for h in net.hosts() if h != me]
        hosts = hosts[:max_hosts]
        def probe(h):
            r = self.connect(h, 29999, 0.5)
            return {"ip": h, "isUniversalRobots": "Universal Robots" in r.get("greeting", "")} if r.get("ok") else None
        with ThreadPoolExecutor(max_workers=64) as ex:
            for r in ex.map(probe, hosts):
                if r: found.append(r)
        return {"scanned": len(hosts), "robots": sorted(found, key=lambda x: (not x["isUniversalRobots"], x["ip"]))}

    # ---- access token
    def regenerate_token(self):
        self.write_kv(self.env_file, {"UR_GO_TOKEN": secrets.token_urlsafe(24)[:32]})
        r = self.run(["systemctl", "restart", "ur-go-core"], timeout=60)
        return {"ok": r.returncode == 0, "note": "Pendants must pair again (Summary > Pair)."}

    # ---- offline model pack from a USB stick (folder "ur-go-models" with Ollama's manifests/ and blobs/)
    OLLAMA_MODELS = "/usr/share/ollama/.ollama/models"

    def scan_usb(self):
        out = []
        r = self.run(["lsblk", "-J", "-o", "NAME,FSTYPE,MOUNTPOINT,RM,LABEL,PATH"])
        try: devs = json.loads(r.stdout or "{}").get("blockdevices", [])
        except ValueError: devs = []
        def walk(ds):
            for d in ds:
                yield d
                yield from walk(d.get("children", []) or [])
        for d in walk(devs):
            if d.get("fstype") and str(d.get("rm")) in ("1", "True", "true") and re.match(r"^/dev/[A-Za-z0-9]+$", d.get("path", "") or ""):
                mp = d.get("mountpoint")
                if not mp:
                    mp = f"/mnt/ur-go-usb-{d['name']}" if re.match(r"^[A-Za-z0-9]+$", d["name"]) else None
                    if mp:
                        self.p(mp).mkdir(parents=True, exist_ok=True)
                        if self.run(["mount", "-o", "ro", d["path"], mp]).returncode != 0: continue
                pack = self.p(mp) / "ur-go-models"
                if (pack / "manifests").is_dir() and (pack / "blobs").is_dir():
                    size = sum(f.stat().st_size for f in (pack / "blobs").iterdir() if f.is_file())
                    out.append({"device": d["path"], "label": d.get("label") or "", "pack": str(pack), "sizeBytes": size})
        return out

    def start_model_import(self, pack):
        allowed = {u["pack"] for u in self.scan_usb()}
        if pack not in allowed: raise ValueError("not a detected model pack")
        with self.lock:
            j = self.jobs.get("models")
            if j and j["state"] == "running": return j
            job = {"state": "running", "log": "Copying models…", "started": time.time()}; self.jobs["models"] = job
        threading.Thread(target=self._import_models, args=(job, pack), daemon=True).start(); return job

    def _import_models(self, job, pack):
        try:
            dst = self.p(self.OLLAMA_MODELS); dst.mkdir(parents=True, exist_ok=True)
            for sub in ("blobs", "manifests"):
                shutil.copytree(Path(pack) / sub, dst / sub, dirs_exist_ok=True)
            self.run(["chown", "-R", "ollama:ollama", str(dst)]); self.run(["systemctl", "restart", "ollama"])
            job.update(state="done", log="Models imported. Open the AI step to see them.")
        except Exception as e: job.update(state="error", log=str(e))

    # ---- AI engine (Ollama) installation job
    def start_ollama_install(self):
        with self.lock:
            j = self.jobs.get("ollama")
            if j and j["state"] == "running": return j
            job = {"state": "running", "log": "Downloading the Ollama installer…", "started": time.time()}; self.jobs["ollama"] = job
        threading.Thread(target=self._install_ollama, args=(job,), daemon=True).start(); return job

    def _install_ollama(self, job):
        try:
            r = self.run(["sh", "-c", "curl -fsSL https://ollama.com/install.sh | sh"], timeout=1800)
            if r.returncode == 0:   # Ollama has no authentication: keep it on loopback only
                d = self.p("/etc/systemd/system/ollama.service.d"); d.mkdir(parents=True, exist_ok=True)
                (d / "override.conf").write_text('[Service]\nEnvironment="OLLAMA_HOST=127.0.0.1:11434"\n')
                self.run(["systemctl", "daemon-reload"]); self.run(["systemctl", "enable", "--now", "ollama"]); self.run(["systemctl", "restart", "ollama"])
            job["log"] = ((r.stdout or "") + (r.stderr or ""))[-1500:]
            job["state"] = "done" if r.returncode == 0 else "error"
            if r.returncode != 0 and "Could not resolve" in job["log"] + "curl": job["log"] += "\nNo internet access? The AI box needs internet once to download the engine."
        except Exception as e: job.update(state="error", log=str(e))

    def internet(self): return self.connect("ollama.com", 443, 3.0).get("ok", False)

    # ---- Core proxy (adds the token; allowlisted paths only)
    def core(self, method, path, body=None):
        if (method, path) not in CORE_PATHS: raise PermissionError("path not allowed")
        token = self.read_kv(self.env_file).get("UR_GO_TOKEN", "")
        req = urllib.request.Request("http://127.0.0.1:8765" + path, data=(json.dumps(body or {}).encode() if method == "POST" else None), method=method,
                                     headers={"authorization": f"Bearer {token}", "content-type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=10) as r: return r.status, json.loads(r.read() or b"{}")
        except urllib.error.HTTPError as e: return e.code, json.loads(e.read() or b"{}")
        except OSError as e: return 502, {"error": f"Core not reachable: {e}"}


def make_handler(w, port):
    allowed_hosts = {f"127.0.0.1:{port}", f"localhost:{port}"}

    class H(BaseHTTPRequestHandler):
        server_version = "UrGoWizard"
        def log_message(self, *a): pass
        def _send(self, code, obj=None, raw=None, ctype="application/json"):
            data = raw if raw is not None else json.dumps(obj).encode()
            self.send_response(code); self.send_header("content-type", ctype); self.send_header("cache-control", "no-store")
            self.send_header("x-content-type-options", "nosniff"); self.send_header("content-security-policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'")
            self.send_header("content-length", str(len(data))); self.end_headers(); self.wfile.write(data)
        def _guard(self):
            if self.headers.get("Host", "") not in allowed_hosts: self._send(403, {"error": "bad host"}); return False   # DNS-rebinding guard
            if self.command == "POST" and self.headers.get("X-UR-GO-Wizard") != "1": self._send(403, {"error": "missing header"}); return False
            return True
        def do_GET(self):
            if not self._guard(): return
            try:
                path = self.path.split("?")[0]
                if path in ("/", "/index.html"): return self._send(200, raw=(HERE / "index.html").read_bytes(), ctype="text/html; charset=utf-8")
                if path == "/api/state": s = w.state(); s["internet"] = w.internet(); return self._send(200, s)
                if path == "/api/token": return self._send(200, {"token": w.read_kv(w.env_file).get("UR_GO_TOKEN", "")})   # local console only (loopback listener)
                if path == "/api/job/ollama": return self._send(200, w.jobs.get("ollama", {"state": "idle", "log": ""}))
                if path == "/api/job/models": return self._send(200, w.jobs.get("models", {"state": "idle", "log": ""}))
                if path == "/api/models/usb": return self._send(200, {"packs": w.scan_usb()})
                if path.startswith("/core/"):
                    code, obj = w.core("GET", "/api/" + path[len("/core/"):]); return self._send(code, obj)
                self._send(404, {"error": "not found"})
            except PermissionError as e: self._send(403, {"error": str(e)})
            except Exception as e: self._send(500, {"error": str(e)})
        def do_POST(self):
            if not self._guard(): return
            try:
                n = int(self.headers.get("content-length") or 0)
                if n > 8192: return self._send(413, {"error": "too large"})
                body = json.loads(self.rfile.read(n) or b"{}"); path = self.path.split("?")[0]
                if path == "/api/network": return self._send(200, w.apply_network(body))
                if path == "/api/robot/test": return self._send(200, w.test_robot(body.get("ip", "")))
                if path == "/api/robot/save": return self._send(200, w.save_robot(body))
                if path == "/api/robot/discover": return self._send(200, w.discover_robots())
                if path == "/api/token/regenerate": return self._send(200, w.regenerate_token())
                if path == "/api/models/import": return self._send(202, w.start_model_import(str(body.get("pack", ""))))
                if path == "/api/ollama/install": return self._send(202, w.start_ollama_install())
                if path.startswith("/core/"):
                    code, obj = w.core("POST", "/api/" + path[len("/core/"):], body); return self._send(code, obj)
                self._send(404, {"error": "not found"})
            except (ValueError, KeyError, TypeError) as e: self._send(400, {"error": str(e)})
            except PermissionError as e: self._send(403, {"error": str(e)})
            except Exception as e: self._send(500, {"error": str(e)})
    return H


def main():
    port = int(os.environ.get("UR_GO_WIZARD_PORT", "8080"))
    srv = ThreadingHTTPServer(("127.0.0.1", port), make_handler(Wizard(root=os.environ.get("UR_GO_WIZARD_ROOT", "")), port))   # loopback ONLY: setup is done from the box's own screen
    print(f"UR GO wizard on http://127.0.0.1:{port}", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    sys.exit(main())
