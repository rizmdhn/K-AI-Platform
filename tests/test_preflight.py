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

    def rows(self, env, mode=0o100440, uid=0, gid=1000, text=KEY):
        st = type("S", (), {"st_mode": mode, "st_uid": uid, "st_gid": gid})()
        return {name: (status, detail) for status, name, detail in
                preflight.vertex_checks(env, path_stat=lambda p: st, read=lambda p: text)}

    def test_not_configured_means_no_rows(self):
        self.assertEqual(self.rows({}), {})

    def test_ready_vertex_passes_and_never_prints_the_key(self):
        env = {"KAI_AGENT_PROVIDER": "google", "KAI_VERTEX_KEY_FILE": "/etc/kai/v.json",
               "KAI_VERTEX_LOCATION": "asia-southeast2", "KAI_GENERAL_AGENT_MODEL": "m"}
        rows = self.rows(env)
        self.assertTrue(all(status == "PASS" for status, _ in rows.values()), rows)
        self.assertNotIn("PRIVATE-KEY-VALUE", repr(rows))

    def test_unreadable_world_readable_and_wrong_files_are_flagged(self):
        env = {"KAI_AGENT_PROVIDER": "google", "KAI_VERTEX_KEY_FILE": "/etc/kai/v.json",
               "KAI_VERTEX_LOCATION": "global", "KAI_GENERAL_AGENT_MODEL": "m"}
        self.assertEqual(self.rows(env, mode=0o100400, uid=0, gid=0)["Vertex key permissions"][0], "FAIL")
        self.assertEqual(self.rows(env, mode=0o100444)["Vertex key permissions"][0], "WARN")
        self.assertEqual(self.rows(env, text='{"type":"authorized_user"}')["Vertex service account"][0], "FAIL")
        self.assertEqual(self.rows({**env, "KAI_GENERAL_AGENT_MODEL": ""})["Vertex settings"][0], "FAIL")
        self.assertEqual(self.rows({"KAI_VERTEX_KEY_FILE": "/etc/kai/v.json"})["inference provider"][0], "FAIL")

    def test_vertex_express_is_the_default_and_needs_key_project_and_mcp(self):
        rows = preflight.vertex_express_checks({"KAI_MCP_ENABLED": "true"})
        self.assertEqual(rows[0][0], "FAIL")
        self.assertIn("KAI_VERTEX_API_KEY", rows[0][2])
        ok = {"KAI_AGENT_PROVIDER": "Vertex AI", "KAI_MCP_ENABLED": "true", "KAI_VERTEX_API_KEY": "k",
              "KAI_VERTEX_PROJECT_ID": "p"}
        self.assertEqual([r[0] for r in preflight.vertex_express_checks(ok)], ["PASS"])
        self.assertEqual(preflight.vertex_express_checks({**ok, "KAI_MCP_ENABLED": "false"})[1][0], "FAIL")
        self.assertEqual(preflight.vertex_express_checks({"KAI_AGENT_PROVIDER": "google"}), [])


if __name__ == "__main__":
    unittest.main()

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
        self.assertEqual(row[:2], ("FAIL", "egress Vertex AI (vertex-proxy)"))
        self.assertIn("name resolution", row[2])
