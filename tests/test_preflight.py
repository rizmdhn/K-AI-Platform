import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import preflight  # noqa: E402


class PreflightTests(unittest.TestCase):
    def test_version_parsing_handles_docker_formats(self):
        self.assertEqual(preflight.version("28.5.1"), (28, 5, 1))
        self.assertEqual(preflight.version("v2.40.3-desktop.1"), (2, 40, 3))
        self.assertLess(preflight.version("2.24"), preflight.MIN_COMPOSE)

    def test_env_checks_flag_missing_secrets_and_open_registration(self):
        env = {k: "x" for k in preflight.REQUIRED_SECRETS} | {"ALLOW_REGISTRATION": "true"}
        env["KAI_S3_APP_SECRET_KEY"] = ""
        rows = {name: (status, detail) for status, name, detail in preflight.env_checks(env, 0o644)}
        self.assertEqual(rows[".env secrets"][0], "FAIL")
        self.assertIn("KAI_S3_APP_SECRET_KEY", rows[".env secrets"][1])
        self.assertEqual(rows["self-registration"][0], "FAIL")
        self.assertEqual(rows[".env permissions"][0], "WARN")

    def test_ready_env_passes(self):
        env = {k: "x" for k in preflight.REQUIRED_SECRETS} | {"ALLOW_REGISTRATION": "false",
                                                             "KAI_MCP_ENABLED": "true", "CLICKHOUSE_HOST": "h"}
        self.assertTrue(all(status == "PASS" for status, _, _ in preflight.env_checks(env, 0o600)))

    def test_bulk_labelling_is_reported_only_when_enabled(self):
        base = {k: "x" for k in preflight.REQUIRED_SECRETS} | {"ALLOW_REGISTRATION": "false"}
        rows = lambda env: {name: status for status, name, _ in preflight.env_checks(base | env, 0o600)}
        self.assertNotIn("bulk labelling", rows({}), "off by default")
        self.assertEqual(rows({"KAI_BATCH_ENABLED": "true"})["bulk labelling"], "PASS")

    def test_secret_values_never_appear_in_output(self):
        env = {k: "S3CR3T-VALUE" for k in preflight.REQUIRED_SECRETS}
        self.assertNotIn("S3CR3T-VALUE", repr(preflight.env_checks(env, 0o600)))


class VertexPreflightTests(unittest.TestCase):
    KEY = '{"type":"service_account","project_id":"proj-demo","client_email":"sa@proj-demo.iam","private_key":"PRIVATE-KEY-VALUE"}'
    BASE = {"KAI_MCP_ENABLED": "true", "KAI_VERTEX_PROJECT_ID": "proj-demo"}
    SA = BASE | {"KAI_VERTEX_KEY_FILE": "/etc/kai/v.json"}

    def rows(self, env, mode=0o100440, uid=0, gid=10001, text=KEY):
        st = type("S", (), {"st_mode": mode, "st_uid": uid, "st_gid": gid})()
        return {name: (status, detail) for status, name, detail in
                preflight.vertex_checks(env, path_stat=lambda p: st, read=lambda p: text)}

    def test_other_providers_are_skipped_and_the_google_route_is_gone(self):
        self.assertEqual(self.rows({"KAI_AGENT_PROVIDER": "Local"}), {})
        self.assertEqual(self.rows({"KAI_AGENT_PROVIDER": "google"})["inference provider"][0], "FAIL")

    def test_service_account_passes_for_vertex_proxy_and_never_prints_the_key(self):
        rows = self.rows(self.SA | {"KAI_VERTEX_API_KEY": "AQ.still-set"})
        self.assertTrue(all(status == "PASS" for status, _ in rows.values()), rows)
        self.assertNotIn("Vertex express key", rows, "the key file wins")
        self.assertNotIn("PRIVATE-KEY-VALUE", repr(rows))

    def test_unreadable_world_readable_and_wrong_files_are_flagged(self):
        self.assertEqual(self.rows(self.SA, gid=1000)["Vertex key permissions"][0], "FAIL", "api group is not enough")
        self.assertEqual(self.rows(self.SA, mode=0o100444)["Vertex key permissions"][0], "WARN")
        self.assertEqual(self.rows(self.SA, text='{"type":"authorized_user"}')["Vertex service account"][0], "FAIL")
        self.assertEqual(self.rows(self.SA, text="not json")["Vertex service account"][0], "FAIL")

    def test_express_key_is_the_fallback_and_project_and_mcp_are_required(self):
        self.assertEqual(self.rows(self.BASE)["Vertex credentials"][0], "FAIL")
        self.assertEqual(self.rows(self.BASE | {"KAI_VERTEX_API_KEY": "k"}), {"Vertex express key": ("PASS", "set; chat content goes to Vertex AI")})
        rows = self.rows({"KAI_VERTEX_API_KEY": "k"})
        self.assertEqual(rows["Vertex settings"][0], "FAIL")

    def test_vertex_proxy_egress_runs_inside_the_container(self):
        result = lambda code=0, out="", err="": type("R", (), {"returncode": code, "stdout": out, "stderr": err})()
        calls, url = [], "https://aiplatform.googleapis.com/"
        self.assertEqual(preflight.proxy_egress(url, docker=lambda *a: result(out="false\n"))[0], "WARN")
        self.assertEqual(preflight.proxy_egress(url, docker=lambda *a: result(1))[0], "WARN")
        seq = [result(out="true\n"), result()]
        row = preflight.proxy_egress(url, docker=lambda *a: (calls.append(a), seq.pop(0))[1])
        self.assertEqual(row[0], "PASS")
        self.assertEqual(calls[-1][:4], ("docker", "exec", preflight.PROXY, "python"))
        self.assertEqual(calls[-1][-1], url)
        seq = [result(out="true\n"), result(1, err="Traceback\n[Errno -3] Temporary failure in name resolution")]
        row = preflight.proxy_egress(url, docker=lambda *a: seq.pop(0))
        self.assertEqual(row[:2], ("FAIL", "egress aiplatform.googleapis.com (vertex-proxy)"))
        self.assertIn("name resolution", row[2])
