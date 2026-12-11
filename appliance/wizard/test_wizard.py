import json, tempfile, threading, unittest, urllib.request, urllib.error
from http.server import ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace as NS
import ur_go_wizard as W

IP_JSON = json.dumps([{"ifname": "lo", "addr_info": []}, {"ifname": "enp3s0", "operstate": "UP", "address": "aa:bb", "addr_info": [{"family": "inet", "local": "192.168.0.50", "prefixlen": 24}]}])

def fake_run(calls, netplan_rc=0):
    def run(args, timeout=60):
        calls.append(args)
        if args[:2] == ["ip", "-j"] and "addr" in args: return NS(returncode=0, stdout=IP_JSON, stderr="")
        if args[:2] == ["ip", "-j"]: return NS(returncode=0, stdout=json.dumps([{"gateway": "192.168.0.1"}]), stderr="")
        if args[:2] == ["netplan", "generate"]: return NS(returncode=netplan_rc, stdout="", stderr="bad yaml" if netplan_rc else "")
        if args[0] == "ping": return NS(returncode=0, stdout="rtt min/avg/max/mdev = 0.4/0.9/1.2/0.1 ms", stderr="")
        if args[0] == "systemctl": return NS(returncode=0, stdout="active\n", stderr="")
        return NS(returncode=0, stdout="", stderr="")
    return run

class WizardTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(); self.calls = []
        self.w = W.Wizard(root=self.tmp, run=fake_run(self.calls), connect=lambda h, p, t=2.0: {"ok": True, "ms": 3, "greeting": "Connected: Universal Robots Dashboard Server" if p == 29999 else ""})
        env = Path(self.tmp + "/etc/ur-go"); env.mkdir(parents=True); (env / "ur-go.env").write_text("UR_GO_TOKEN=secret123\nUR_GO_ROBOT_HOST=10.0.0.9\n# keep me\n")
        c = Path(self.tmp + "/opt/ur-go-appliance"); c.mkdir(parents=True); (c / "appliance.conf").write_text("ROBOT_IP=10.0.0.9   # robot\nROBOT_SUBNET=10.0.0.0/24\n")

    def test_netplan_static_ok_and_dhcp(self):
        y = self.w.netplan_yaml("enp3s0", "static", "192.168.0.50/24", "192.168.0.1", "1.1.1.1, 8.8.8.8")
        self.assertIn("addresses: [192.168.0.50/24]", y); self.assertIn("via: 192.168.0.1", y); self.assertIn("8.8.8.8", y)
        self.assertIn("dhcp4: true", self.w.netplan_yaml("enp3s0", "dhcp"))

    def test_netplan_rejects_bad_input_and_injection(self):
        for args in [("eth0; rm -rf /", "dhcp"), ("../x", "dhcp"), ("enp3s0", "static", "999.1.1.1/24", ""), ("enp3s0", "static", "192.168.0.0/24", ""), ("enp3s0", "static", "192.168.0.50/24", "10.9.9.9"),
                     ("enp3s0", "static", "192.168.0.50/31", ""), ("enp3s0", "static", "192.168.0.50/24", "192.168.0.1", "1.1.1.1; reboot"), ("enp3s0", "bogus"), ("enp3s0", "static", "fe80::1/64", "")]:
            with self.assertRaises(ValueError, msg=str(args)): self.w.netplan_yaml(*args)

    def test_apply_network_writes_file_updates_subnet_and_runs_firewall(self):
        r = self.w.apply_network({"iface": "enp3s0", "mode": "static", "address": "192.168.5.50/24", "gateway": "192.168.5.1"})
        self.assertTrue(r["ok"]); self.assertTrue(Path(self.tmp + "/etc/netplan/60-ur-go.yaml").exists())
        self.assertEqual(self.w.read_kv(self.w.conf_file)["ROBOT_SUBNET"], "192.168.5.0/24")
        self.assertIn(["netplan", "apply"], self.calls); self.assertTrue(any("--firewall-only" in c for c in self.calls))
        with self.assertRaises(ValueError): self.w.apply_network({"iface": "nope", "mode": "dhcp"})

    def test_netplan_generate_failure_removes_file(self):
        w = W.Wizard(root=self.tmp, run=fake_run([], netplan_rc=1))
        with self.assertRaises(ValueError): w.apply_network({"iface": "enp3s0", "mode": "dhcp"})
        self.assertFalse(Path(self.tmp + "/etc/netplan/60-ur-go.yaml").exists())

    def test_robot_verdicts(self):
        ok = self.w.test_robot("192.168.0.100"); self.assertEqual(ok["verdict"], "ok"); self.assertTrue(ok["isUniversalRobots"])
        w2 = W.Wizard(root=self.tmp, run=fake_run([]), connect=lambda h, p, t=2.0: {"ok": p != 30004, "ms": 1, "greeting": ""})
        self.assertEqual(w2.test_robot("1.2.3.4")["verdict"], "partial")
        w3 = W.Wizard(root=self.tmp, run=lambda a, timeout=0: NS(returncode=1, stdout="", stderr=""), connect=lambda h, p, t=2.0: {"ok": False, "error": "timed out"})
        r = w3.test_robot("1.2.3.4"); self.assertEqual(r["verdict"], "no_route"); self.assertTrue(r["hints"])
        for bad in ["", "a b", "1.2.3.4;ls", "$(x)"]:
            with self.assertRaises(ValueError): self.w.test_robot(bad)

    def test_save_robot_keeps_other_lines_and_restarts_core(self):
        self.w.save_robot({"ip": "192.168.0.100", "platform": "polyscopex"})
        env = self.w.env_file.read_text(); self.assertIn("UR_GO_ROBOT_HOST=192.168.0.100", env); self.assertIn("# keep me", env); self.assertIn("UR_GO_TOKEN=secret123", env)
        self.assertEqual(self.w.read_kv(self.w.conf_file)["ROBOT_IP"], "192.168.0.100"); self.assertIn(["systemctl", "restart", "ur-go-core"], self.calls)
        with self.assertRaises(ValueError): self.w.save_robot({"ip": "x", "platform": "evil"})
        self.assertEqual(oct(self.w.env_file.stat().st_mode & 0o777), "0o600")

    def test_state_lists_interfaces(self):
        s = self.w.state(); self.assertEqual(s["interfaces"][0]["name"], "enp3s0"); self.assertEqual(s["gateway"], "192.168.0.1"); self.assertTrue(s["tokenSet"]); self.assertEqual(s["robotIp"], "10.0.0.9")

class HttpTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.mkdtemp(); env = Path(cls.tmp + "/etc/ur-go"); env.mkdir(parents=True); (env / "ur-go.env").write_text("UR_GO_TOKEN=tok\n")
        cls.w = W.Wizard(root=cls.tmp, run=fake_run([]), connect=lambda h, p, t=2.0: {"ok": True, "ms": 1, "greeting": ""})
        cls.srv = ThreadingHTTPServer(("127.0.0.1", 0), W.make_handler(cls.w, 0)); cls.port = cls.srv.server_address[1]
        cls.srv.RequestHandlerClass = W.make_handler(cls.w, cls.port); threading.Thread(target=cls.srv.serve_forever, daemon=True).start()
    @classmethod
    def tearDownClass(cls): cls.srv.shutdown()
    def req(self, method, path, body=None, headers=None):
        h = {"Host": f"127.0.0.1:{self.port}"}; h.update(headers or {})
        r = urllib.request.Request(f"http://127.0.0.1:{self.port}{path}", data=json.dumps(body).encode() if body is not None else None, method=method, headers=h)
        try:
            with urllib.request.urlopen(r) as x: return x.status, x.read()
        except urllib.error.HTTPError as e: return e.code, e.read()
    def test_page_and_state(self):
        c, b = self.req("GET", "/"); self.assertEqual(c, 200); self.assertIn(b"UR GO", b)
        c, b = self.req("GET", "/api/state"); self.assertEqual(c, 200); self.assertIn("interfaces", json.loads(b))
    def test_guards(self):
        self.assertEqual(self.req("GET", "/api/state", headers={"Host": "evil.example:80"})[0], 403)            # DNS rebinding
        self.assertEqual(self.req("POST", "/api/robot/test", {"ip": "1.2.3.4"})[0], 403)                          # missing CSRF header
        self.assertEqual(self.req("POST", "/api/robot/test", {"ip": "1.2.3.4"}, {"X-UR-GO-Wizard": "1"})[0], 200)
        self.assertEqual(self.req("POST", "/api/robot/test", {"ip": "a;b"}, {"X-UR-GO-Wizard": "1"})[0], 400)
        self.assertEqual(self.req("GET", "/core/config")[0], 403)                                                # proxy allowlist (config is not exposed)
        self.assertEqual(self.req("POST", "/core/chat", {}, {"X-UR-GO-Wizard": "1"})[0], 403)
    def test_token_endpoint_local_only_design(self):
        c, b = self.req("GET", "/api/token"); self.assertEqual(json.loads(b)["token"], "tok")

if __name__ == "__main__": unittest.main()
