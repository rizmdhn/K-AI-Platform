"""Vertex express-key adapter without network: auth, header swap, fixed URL, model prefix, pass-through."""
import asyncio
import json
import os
import unittest
from unittest import mock

import httpx2 as httpx

import vertex_proxy

ENV = {"KAI_PLATFORM_INTERNAL_TOKEN": "internal", "KAI_VERTEX_API_KEY": "AQ.fixture",
       "KAI_VERTEX_PROJECT_ID": "client-project-1", "KAI_VERTEX_LOCATION": ""}


class Request:
    def __init__(self, body, token="internal"):
        self.headers = {"authorization": f"Bearer {token}", "accept": "text/event-stream"}
        self._body = json.dumps(body).encode() if not isinstance(body, bytes) else body

    async def body(self):
        return self._body


def run(request, handler=None):
    seen = {}

    def reply(upstream):
        seen.update(url=str(upstream.url), headers=dict(upstream.headers), body=json.loads(upstream.content))
        return httpx.Response(200, headers={"content-type": "text/event-stream"}, content=b"data: {\"ok\":true}\n\n")

    async def call():
        response = await vertex_proxy.chat_completions(request)
        chunks = [chunk async for chunk in response.body_iterator] if hasattr(response, "body_iterator") else []
        if getattr(response, "background", None):
            await response.background()
        return response, b"".join(c if isinstance(c, bytes) else c.encode() for c in chunks)

    with mock.patch.object(vertex_proxy, "_transport", httpx.MockTransport(handler or reply)):
        response, body = asyncio.run(call())
    return response, body, seen


class VertexProxyTests(unittest.TestCase):
    def test_key_goes_in_x_goog_api_key_and_never_as_bearer(self):
        with mock.patch.dict(os.environ, ENV):
            response, body, seen = run(Request({"model": "gemini-3.5-flash", "stream": True, "messages": []}))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(body, b"data: {\"ok\":true}\n\n")
        self.assertEqual(seen["url"], "https://aiplatform.googleapis.com/v1/projects/client-project-1/locations/global"
                                      "/endpoints/openapi/chat/completions")
        self.assertEqual(seen["headers"]["x-goog-api-key"], "AQ.fixture")
        self.assertNotIn("authorization", seen["headers"])
        self.assertEqual(seen["body"]["model"], "google/gemini-3.5-flash")

    def test_regional_host_and_explicit_publisher_kept(self):
        with mock.patch.dict(os.environ, {**ENV, "KAI_VERTEX_LOCATION": "asia-southeast2"}):
            _, _, seen = run(Request({"model": "google/gemini-3.5-flash", "messages": []}))
        self.assertTrue(seen["url"].startswith("https://asia-southeast2-aiplatform.googleapis.com/v1/projects/client-project-1/locations/asia-southeast2/"))
        self.assertEqual(seen["body"]["model"], "google/gemini-3.5-flash")

    def test_refuses_without_internal_token_or_configuration(self):
        with mock.patch.dict(os.environ, ENV):
            self.assertEqual(run(Request({"model": "m"}, token="wrong"))[0].status_code, 401)
            self.assertEqual(run(Request(b"not json"))[0].status_code, 400)
        for missing in ("KAI_VERTEX_API_KEY", "KAI_VERTEX_PROJECT_ID"):
            with self.subTest(missing=missing), mock.patch.dict(os.environ, {**ENV, missing: ""}):
                self.assertEqual(run(Request({"model": "m"}))[0].status_code, 503)
        with mock.patch.dict(os.environ, {**ENV, "KAI_VERTEX_PROJECT_ID": "../evil"}):
            self.assertEqual(run(Request({"model": "m"}))[0].status_code, 503)

    def test_vertex_errors_pass_through_without_the_key(self):
        def denied(upstream):
            return httpx.Response(403, json={"error": {"message": "Permission denied"}})

        with mock.patch.dict(os.environ, ENV):
            response, body, _ = run(Request({"model": "m"}), denied)
        self.assertEqual(response.status_code, 403)
        self.assertNotIn(b"AQ.fixture", body)


class UpstreamErrorTests(unittest.TestCase):
    def test_tool_schemas_pass_unchanged_and_rejections_are_logged_without_key_or_content(self):
        params = {"type": "object", "additionalProperties": False, "required": ["sql", "purpose"],
                  "properties": {"sql": {"type": "string"}, "purpose": {"type": "string", "maxLength": 500}}}
        body = {"model": "gemini-x", "messages": [{"role": "user", "content": "rahasia pengguna"}],
                "tools": [{"type": "function", "function": {"name": "execute_readonly_sql", "parameters": params}}]}
        seen = {}

        def reject(upstream):
            seen["body"] = json.loads(upstream.content)
            return httpx.Response(400, headers={"content-type": "application/json"}, content=b'{"error":{"message":"Invalid tools[0]"}}')

        with mock.patch.dict(os.environ, ENV), self.assertLogs("uvicorn.error", "WARNING") as logs:
            response, _, _ = run(Request(body), reject)
        self.assertEqual(seen["body"]["tools"][0]["function"]["parameters"], params)
        self.assertEqual(response.status_code, 400)
        self.assertIn(b"Invalid tools[0]", response.body)
        text = " ".join(logs.output)
        self.assertIn("HTTP 400", text); self.assertIn("Invalid tools[0]", text)
        self.assertNotIn("AQ.fixture", text); self.assertNotIn("rahasia", text)


class ThoughtSignatureTests(unittest.TestCase):
    def test_follow_up_turn_gets_a_signature_on_the_first_tool_call_only_and_real_ones_are_kept(self):
        body = {"model": "gemini-3.5-flash", "messages": [
            {"role": "user", "content": "data apa saja"},
            {"role": "assistant", "content": None, "tool_calls": [
                {"id": "a", "type": "function", "function": {"name": "list_databases", "arguments": "{}"}},
                {"id": "b", "type": "function", "function": {"name": "list_tables", "arguments": "{}"}}]},
            {"role": "tool", "tool_call_id": "a", "content": "[]"},
            {"role": "assistant", "content": None, "tool_calls": [
                {"id": "c", "type": "function", "function": {"name": "run_query", "arguments": "{}"},
                 "extra_content": {"google": {"thought_signature": "real-signature"}}}]}]}
        with mock.patch.dict(os.environ, ENV):
            _, _, seen = run(Request(body))
        messages = seen["body"]["messages"]
        self.assertEqual(messages[1]["tool_calls"][0]["extra_content"]["google"]["thought_signature"], vertex_proxy.SKIP_SIGNATURE)
        self.assertNotIn("extra_content", messages[1]["tool_calls"][1])
        self.assertEqual(messages[3]["tool_calls"][0]["extra_content"]["google"]["thought_signature"], "real-signature")
        self.assertNotIn("extra_content", messages[0])


    def test_real_signature_from_a_streamed_reply_is_put_back_on_the_next_turn(self):
        vertex_proxy._signatures.clear()
        call = {"index": 0, "id": "call_1", "type": "function", "function": {"name": "run_query", "arguments": "{}"},
                "extra_content": {"google": {"thought_signature": "sig-from-vertex"}}}
        stream = ("data: " + json.dumps({"choices": [{"delta": {"tool_calls": [call]}}]}) + "\n\ndata: [DONE]\n\n").encode()

        def split_reply(upstream):
            return httpx.Response(200, headers={"content-type": "text/event-stream"}, content=stream)

        with mock.patch.dict(os.environ, ENV):
            _, body, _ = run(Request({"model": "gemini-3.5-flash", "stream": True, "messages": []}), split_reply)
            self.assertEqual(body, stream)  # passed through unchanged
            follow_up = {"model": "gemini-3.5-flash", "messages": [
                {"role": "assistant", "content": None, "tool_calls": [{"id": "call_1", "type": "function",
                                                                      "function": {"name": "run_query", "arguments": "{}"}}]},
                {"role": "assistant", "content": None, "tool_calls": [{"id": "unknown", "type": "function",
                                                                      "function": {"name": "run_query", "arguments": "{}"}}]}]}
            _, _, seen = run(Request(follow_up))
        calls = [m["tool_calls"][0]["extra_content"]["google"]["thought_signature"] for m in seen["body"]["messages"]]
        self.assertEqual(calls, ["sig-from-vertex", vertex_proxy.SKIP_SIGNATURE])

    def test_tap_handles_a_chunk_boundary_inside_a_line(self):
        vertex_proxy._signatures.clear()
        call = {"id": "call_2", "extra_content": {"google": {"thought_signature": "split-sig"}}}
        stream = ("data: " + json.dumps({"choices": [{"delta": {"tool_calls": [call]}}]}) + "\n\n").encode()
        tap = vertex_proxy.SignatureTap()
        tap.feed(stream[:25]); tap.feed(stream[25:]); tap.close()
        self.assertEqual(vertex_proxy._signatures["call_2"], "split-sig")

    def test_signature_cache_is_bounded(self):
        vertex_proxy._signatures.clear()
        with mock.patch.object(vertex_proxy, "MAX_SIGNATURES", 2):
            for n in range(3):
                vertex_proxy.remember({"id": f"c{n}", "extra_content": {"google": {"thought_signature": "s"}}})
        self.assertEqual(list(vertex_proxy._signatures), ["c1", "c2"])


class ServiceAccountTests(unittest.TestCase):
    """KAI_VERTEX_KEY_FILE: signed JWT traded for a cached Bearer token; the express key is not used."""

    def setUp(self):
        from cryptography.hazmat.primitives import serialization
        from cryptography.hazmat.primitives.asymmetric import rsa
        import tempfile
        self.key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        pem = self.key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8,
                                     serialization.NoEncryption()).decode()
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = os.path.join(folder.name, "sa.json")
        with open(self.path, "w") as f:
            json.dump({"type": "service_account", "project_id": "client-project-1", "private_key": pem,
                       "client_email": "kai@client-project-1.iam.gserviceaccount.com",
                       "token_uri": "https://evil.example/token"}, f)
        self.env = {**ENV, "KAI_VERTEX_KEY_FILE": self.path}
        vertex_proxy._token.clear()
        self.addCleanup(vertex_proxy._token.clear)
        self.token_calls, self.vertex_calls = [], []

    def handler(self, token_status=200):
        def reply(upstream):
            if str(upstream.url).startswith("https://oauth2.googleapis.com/"):
                self.token_calls.append(upstream)
                return httpx.Response(token_status, json={"access_token": "ya29.fixture", "expires_in": 3599}
                                      if token_status == 200 else {"error": "invalid_grant"})
            self.vertex_calls.append(dict(upstream.headers))
            return httpx.Response(200, headers={"content-type": "text/event-stream"}, content=b"data: {}\n\n")
        return reply

    def test_signs_in_once_and_sends_a_bearer_token_instead_of_the_express_key(self):
        from cryptography.hazmat.primitives import hashes
        from cryptography.hazmat.primitives.asymmetric import padding
        from urllib.parse import parse_qs
        with mock.patch.dict(os.environ, self.env):
            for _ in range(2):
                self.assertEqual(run(Request({"model": "gemini-3.5-flash", "messages": []}), self.handler())[0].status_code, 200)
        self.assertEqual(len(self.token_calls), 1, "token cached")
        self.assertEqual(str(self.token_calls[0].url), "https://oauth2.googleapis.com/token", "file's token_uri ignored")
        form = parse_qs(self.token_calls[0].content.decode())
        self.assertEqual(form["grant_type"], ["urn:ietf:params:oauth:grant-type:jwt-bearer"])
        head, claims, signature = form["assertion"][0].split(".")
        pad = lambda part: vertex_proxy.base64.urlsafe_b64decode(part + "=" * (-len(part) % 4))
        self.key.public_key().verify(pad(signature), f"{head}.{claims}".encode(), padding.PKCS1v15(), hashes.SHA256())
        claims = json.loads(pad(claims))
        self.assertEqual((claims["iss"], claims["aud"], claims["exp"] - claims["iat"]),
                         ("kai@client-project-1.iam.gserviceaccount.com", "https://oauth2.googleapis.com/token", 3600))
        for headers in self.vertex_calls:
            self.assertEqual(headers["authorization"], "Bearer ya29.fixture")
            self.assertNotIn("x-goog-api-key", headers)

    def test_token_is_refreshed_5_minutes_before_expiry(self):
        sign_in = lambda at: asyncio.run(vertex_proxy.access_token(self.path, now=lambda: at))
        with mock.patch.object(vertex_proxy, "_transport", httpx.MockTransport(self.handler())):
            sign_in(1000.0)
            sign_in(1000.0 + 3599 - 301)
            self.assertEqual(len(self.token_calls), 1)
            sign_in(1000.0 + 3599 - 299)
        self.assertEqual(len(self.token_calls), 2)

    def test_a_vertex_401_drops_the_cached_token(self):
        revoked = lambda r: self.handler()(r) if "oauth2" in str(r.url) else httpx.Response(401, json={})
        with mock.patch.dict(os.environ, self.env):
            for handler in (self.handler(), revoked, self.handler()):
                run(Request({"model": "m", "messages": []}), handler)
        self.assertEqual(len(self.token_calls), 2)

    def test_failed_sign_in_is_a_502_that_reveals_nothing(self):
        with mock.patch.dict(os.environ, self.env), self.assertLogs("uvicorn.error", "WARNING") as logs:
            response, _, _ = run(Request({"model": "m", "messages": []}), self.handler(token_status=400))
        self.assertEqual(response.status_code, 502)
        self.assertEqual(self.vertex_calls, [])
        text = " ".join(logs.output) + response.body.decode()
        self.assertNotIn("PRIVATE KEY", text); self.assertNotIn("invalid_grant", text)
        with mock.patch.dict(os.environ, {**self.env, "KAI_VERTEX_KEY_FILE": "/nonexistent/sa.json"}):
            self.assertEqual(run(Request({"model": "m", "messages": []}), self.handler())[0].status_code, 502)


if __name__ == "__main__":
    unittest.main()
