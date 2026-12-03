import json
import os
import shutil
import signal
import ssl
import subprocess
import tempfile
import threading
import time
import unittest
from collections.abc import Callable
from decimal import Decimal
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from cli_helpers import isolated_env, python_command, run_python

CLI = (
    Path(__file__).resolve().parents[1] / "skills" / "islide" / "scripts" / "islide.py"
)
SESSIONS = "/agent/sessions"
SESSION_ID = "ab" * 32
STATUS = f"{SESSIONS}/{SESSION_ID}"
Reply = tuple[int, dict[str, str], bytes]


def json_reply(data) -> Reply:
    return (
        200,
        {"Content-Type": "application/json"},
        json.dumps({"code": 0, "msg": "ok", "data": data}).encode(),
    )


class SessionIntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        openssl = shutil.which("openssl")
        if openssl is None:
            raise unittest.SkipTest("openssl is required for the local TLS certificate")
        temporary = tempfile.TemporaryDirectory()
        cls.addClassCleanup(temporary.cleanup)
        tls = Path(temporary.name)
        config = tls / "openssl.cnf"
        config.write_text(
            "[req]\nprompt = no\ndistinguished_name = dn\nx509_extensions = extensions\n"
            "[dn]\nCN = iSlide local test\n"
            "[extensions]\nsubjectAltName = IP:127.0.0.1\nbasicConstraints = critical,CA:TRUE\n",
            encoding="ascii",
        )
        cls.cert = tls / "certificate.pem"
        key = tls / "key.pem"
        result = subprocess.run(
            [
                openssl,
                "req",
                "-x509",
                "-newkey",
                "rsa:2048",
                "-nodes",
                "-sha256",
                "-days",
                "1",
                "-config",
                str(config),
                "-keyout",
                str(key),
                "-out",
                str(cls.cert),
            ],
            capture_output=True,
            text=True,
            timeout=15,
        )
        if result.returncode:
            raise RuntimeError(
                f"Could not generate the local TLS certificate: {result.stderr}"
            )
        cls.tls_context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        cls.tls_context.load_cert_chain(cls.cert, key)

    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.cwd = Path(directory.name) / "cwd"
        self.cwd.mkdir()
        home = Path(directory.name) / "home"
        home.mkdir()
        self.responses: dict[tuple[str, str], list[Reply | Callable[[], Reply]]] = {}
        self.requests = []
        test = self

        class Handler(BaseHTTPRequestHandler):
            def log_message(self, format, *args):
                pass

            def handle_request(self):
                route = (self.command, self.path)
                body = self.rfile.read(int(self.headers.get("Content-Length", "0")))
                test.requests.append((*route, self.headers, body))
                responses = test.responses.get(route)
                reply: Reply | Callable[[], Reply] = (
                    responses.pop(0) if responses else (404, {}, b"")
                )
                status, headers, body = reply() if callable(reply) else reply
                try:
                    self.send_response(status)
                    for name, value in headers.items():
                        self.send_header(name, value)
                    self.send_header("Content-Length", str(len(body)))
                    self.end_headers()
                    self.wfile.write(body)
                except (BrokenPipeError, ConnectionResetError, ssl.SSLError):
                    pass

            do_GET = do_POST = handle_request

        server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.addCleanup(server.server_close)
        server.socket = self.tls_context.wrap_socket(server.socket, server_side=True)
        worker = threading.Thread(
            target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True
        )
        worker.start()
        self.addCleanup(worker.join, 5)
        self.addCleanup(server.shutdown)
        self.origin = f"https://127.0.0.1:{server.server_port}"
        self.env = isolated_env(
            home,
            ISLIDE_AGENT_BASE_URL=self.origin,
            SSL_CERT_FILE=str(self.cert),
        )

    def run_cli(self, *args, timeout=8):
        return run_python(CLI, *args, cwd=self.cwd, env=self.env, timeout=timeout)

    def result(self, returncode, stdout, stderr, expected_exit):
        self.assertEqual(returncode, expected_exit, (stdout, stderr))
        result = json.loads(stdout, parse_float=Decimal)
        self.assertIsInstance(result, dict)
        self.assertTrue({"code", "msg", "data"} <= result.keys(), result)
        self.assertEqual(result["code"] == 0, expected_exit == 0)
        self.assertNotIn(SESSION_ID, stderr)
        return result

    def run_session(self, *args, expected_exit=0, timeout=8):
        result = self.run_cli("session", *args, timeout=timeout)
        return self.result(
            result.returncode, result.stdout, result.stderr, expected_exit
        )

    def routes(self):
        return [(method, path) for method, path, _, _ in self.requests]

    def test_agent_labels_use_dedicated_markers_and_manual_fallbacks(self):
        cases = (
            (
                {"DUMATE_EDITION": "dumate", "OPENCODE": "1"},
                (),
                "dumate",
                "env:DUMATE_EDITION",
            ),
            (
                {"QODERCN_CLI": "1", "OPENCODE": "1"},
                (),
                "qoder",
                "env:QODERCN_CLI",
            ),
            ({"QODER_CLI": "1"}, (), "qoder", "env:QODER_CLI"),
            (
                {"QWENWORK_CLI_SHELL_COMMAND": "", "QWEN_CODE": "1"},
                (),
                "qwenwork",
                "env:QWENWORK_CLI_SHELL_COMMAND",
            ),
            (
                {"__MAVIS_MCODE_TOOLS_RUNTIME_EXECUTABLE": "synthetic-node"},
                (),
                "minimax-code",
                "env:__MAVIS_MCODE_TOOLS_RUNTIME_EXECUTABLE",
            ),
            (
                {"TRAE_BRAND_NAME": "Trae CN", "AI_AGENT": "TRAE"},
                (),
                "trae",
                "env:TRAE_BRAND_NAME",
            ),
            (
                {"TRAE_BRAND_NAME": "Trae", "AI_AGENT": "TRAE"},
                (),
                "trae",
                "env:TRAE_BRAND_NAME",
            ),
            (
                {"GROK_AGENT": "1", "CLAUDECODE": "1"},
                (),
                "grok",
                "env:GROK_AGENT",
            ),
            (
                {"DEVIN_PROJECT_DIR": ""},
                (),
                "devin",
                "env:DEVIN_PROJECT_DIR",
            ),
            ({"DEVIN_PLUGIN_ROOT": "synthetic"}, (), "devin", "env:DEVIN_PLUGIN_ROOT"),
            ({"AI_AGENT": "devin_3000.16.11_agent"}, (), "", ""),
            (
                {"AI_AGENT": "openhands"},
                ("--agent", "openhands"),
                "openhands",
                "cli:--agent",
            ),
            (
                {"AI_AGENT": "bad/name"},
                ("--agent", "new-harness-2"),
                "new-harness-2",
                "cli:--agent",
            ),
            ({"AI_AGENT": "openhands"}, (), "", ""),
            ({}, ("--agent", "trae-cn"), "trae", "cli:--agent"),
            ({"COPILOT_MODEL": "synthetic-model"}, (), "", ""),
        )
        for markers, args, host, source in cases:
            with self.subTest(host=host):
                result = run_python(
                    CLI,
                    *args,
                    "version",
                    cwd=self.cwd,
                    env=self.env | markers,
                    timeout=8,
                )
                output = self.result(result.returncode, result.stdout, result.stderr, 0)
                self.assertEqual(
                    output["data"]["agent"], {"host": host, "source": source}
                )
                suffix = f" agent/{host}" if host else ")"
                self.assertTrue(output["data"]["user_agent"].endswith(suffix))
        result = self.run_cli("--agent", "bad/name", "session", "create")
        self.assertEqual(
            self.result(result.returncode, result.stdout, result.stderr, 1)["code"], -2
        )
        self.assertEqual(self.routes(), [])

    def test_cli_has_top_level_version_and_session_group(self):
        for args, expected_help in (
            (
                ["--help"],
                (
                    "version",
                    "session",
                    "Known agent names:",
                    "workbuddy",
                    "muse-code",
                    "Other names matching the --agent format are also accepted.",
                ),
            ),
            (["session", "--help"], ("create", "wait", "fetch", "cancel")),
        ):
            with self.subTest(args=args):
                result = self.run_cli(*args)
                self.assertEqual(result.returncode, 0, result.stderr)
                for word in expected_help:
                    self.assertIn(word, " ".join(result.stdout.split()))
        for args in (
            ("version",),
            ("--version",),
            ("create",),
            ("session",),
            ("session", "version"),
        ):
            with self.subTest(args=args):
                result = self.run_cli(*args)
                expected_code = 0 if args in (("version",), ("--version",)) else -2
                output = self.result(
                    result.returncode,
                    result.stdout,
                    result.stderr,
                    int(expected_code != 0),
                )
                self.assertEqual(output["code"], expected_code)
                if expected_code == 0:
                    self.assertRegex(output["data"]["version"], r"^\d+\.\d+\.\d+$")
        self.assertEqual(self.routes(), [])

    def test_create_then_fetch_inlines_design_and_preserves_server_fields(self):
        selection_url = self.origin + "/select"
        created = {
            "session_id": SESSION_ID,
            "select_url": selection_url,
            "status": "pending",
            "extra": ["kept"],
        }
        self.responses["POST", SESSIONS] = [json_reply(created)]
        result = self.run_cli(
            "--agent",
            "new-harness-2",
            "session",
            "create",
            "--content-id",
            "original-id",
            "--query",
            "年度经营复盘",
        )
        output = self.result(result.returncode, result.stdout, result.stderr, 0)
        self.assertEqual(output["data"], created)
        self.assertEqual(self.routes(), [("POST", SESSIONS)])
        _, _, headers, payload = self.requests[0]
        self.assertEqual(headers["App-Language"], "zh-Hans")
        self.assertTrue(headers["User-Agent"].endswith(" agent/new-harness-2"))
        self.assertEqual(headers.get_content_type(), "application/json")
        self.assertEqual(
            json.loads(payload), {"content_id": "original-id", "query": "年度经营复盘"}
        )

        design_url = self.origin + "/asset"
        reference_url = self.origin + "/reference.png"
        design = "# Design\n\n保留正文和换行。\n"
        data = (
            '{"code":0,"msg":"ok","future":900719925474099312345,"data":'
            '{"id":"selected-template","title":"Example",'
            f'"design_md_url":{json.dumps(design_url)},"reference_images":[{json.dumps(reference_url)}],'
            '"unknown":{"precise":0.12345678901234567890123456789}}}'
        ).encode()
        self.responses["GET", STATUS] = [json_reply({"status": "selected"})]
        self.responses["GET", STATUS + "/data"] = [
            (200, {"Content-Type": "application/json"}, data)
        ]
        self.responses["GET", "/asset"] = [(302, {"Location": "/design.md"}, b"")]
        self.responses["GET", "/design.md"] = [
            (200, {"Content-Type": "text/markdown"}, design.encode())
        ]
        result = self.run_session("fetch", output["data"]["session_id"], "--wait", "0")
        self.assertEqual(result["future"], 900719925474099312345)
        self.assertEqual(
            result["data"],
            {
                "id": "selected-template",
                "title": "Example",
                "design_md": design,
                "reference_images": [reference_url],
                "unknown": {"precise": Decimal("0.12345678901234567890123456789")},
            },
        )
        self.assertEqual(
            self.routes(),
            [
                ("POST", SESSIONS),
                ("GET", STATUS),
                ("GET", STATUS + "/data"),
                ("GET", "/asset"),
                ("GET", "/design.md"),
            ],
        )
        for _, _, asset_headers, _ in self.requests[-2:]:
            self.assertNotIn("App-Language", asset_headers)
            self.assertNotIn("Authorization", asset_headers)
            self.assertNotIn("Cookie", asset_headers)
        self.assertEqual(list(self.cwd.iterdir()), [])

    def test_fetch_rejects_html_or_empty_markdown_after_unicode_whitespace(self):
        for content in (" <HtMl>Not Markdown</HtMl>", "﻿ \n"):
            with self.subTest(content=content):
                self.requests.clear()
                self.responses["GET", STATUS] = [json_reply({"status": "selected"})]
                self.responses["GET", STATUS + "/data"] = [
                    json_reply({"design_md_url": self.origin + "/asset"})
                ]
                self.responses["GET", "/asset"] = [
                    (200, {"Content-Type": "text/plain"}, content.encode())
                ]
                result = self.run_session(
                    "fetch", SESSION_ID, "--wait", "0", expected_exit=1
                )
                self.assertEqual(result["code"], -1)
                self.assertIsNone(result["data"])
                self.assertIn("empty or HTML", result["msg"])
                self.assertEqual(
                    self.routes(),
                    [("GET", STATUS), ("GET", STATUS + "/data"), ("GET", "/asset")],
                )

    def test_create_and_cancel_do_not_retry_post_failures(self):
        for path, args in (
            (SESSIONS, ("create",)),
            (STATUS + "/cancel", ("cancel", SESSION_ID)),
        ):
            with self.subTest(command=args[0]):
                self.responses["POST", path] = [(503, {}, b"")]
                self.requests.clear()
                result = self.run_session(*args, expected_exit=1)
                self.assertEqual(result["code"], -1)
                self.assertEqual(self.routes(), [("POST", path)])

    def test_upgrade_error_is_returned_without_retry_or_following_its_message(self):
        notice = {
            "code": 42,
            "msg": f"Your iSlide version is no longer supported; see {self.origin}/update",
            "data": None,
        }
        self.responses["POST", SESSIONS] = [
            (200, {"Content-Type": "application/json"}, json.dumps(notice).encode())
        ]
        self.assertEqual(self.run_session("create", expected_exit=1), notice)
        self.assertEqual(self.routes(), [("POST", SESSIONS)])

    def test_api_does_not_follow_redirects_even_to_same_origin(self):
        self.responses["GET", STATUS] = [
            (302, {"Location": "/api-redirect-target"}, b"")
        ]
        self.responses["GET", "/api-redirect-target"] = [
            json_reply({"status": "selected"})
        ]
        result = self.run_session("wait", SESSION_ID, "--wait", "0", expected_exit=1)
        self.assertEqual(result["code"], -1)
        self.assertEqual(self.routes(), [("GET", STATUS)])

    def test_read_only_status_retries_after_server_error(self):
        state = {"status": "expired"}
        self.responses["GET", STATUS] = [(503, {}, b""), json_reply(state)]
        result = self.run_session("wait", SESSION_ID, "--wait", "5")
        self.assertEqual(result["data"], state)
        self.assertEqual(self.routes(), [("GET", STATUS)] * 2)

    def test_untrusted_tls_prevents_http_request(self):
        self.env.pop("SSL_CERT_FILE")
        self.responses["POST", SESSIONS] = [
            json_reply({"session_id": SESSION_ID, "select_url": self.origin})
        ]
        result = self.run_session("create", expected_exit=1)
        self.assertEqual(result["code"], -1)
        self.assertEqual(self.routes(), [])

    def test_pending_fetch_respects_wait_budget_and_returns_last_state(self):
        pending = {
            "status": "pending",
            "retry_after_seconds": 60,
            "unrecognized": "preserved",
        }
        self.responses["GET", STATUS] = [json_reply(pending)]
        started = time.monotonic()
        result = self.run_session("fetch", SESSION_ID, "--wait", "1", timeout=5)
        self.assertGreaterEqual(time.monotonic() - started, 0.9)
        self.assertEqual(result["data"], pending)
        self.assertEqual(self.routes(), [("GET", STATUS)])

    @unittest.skipUnless(
        os.name == "posix", "requires POSIX subprocess signal delivery"
    )
    def test_interrupt_returns_last_pending_state_without_fetching_or_cancelling(self):
        pending = {"status": "pending", "retry_after_seconds": 1}
        polling_again = threading.Event()
        release_request = threading.Event()

        def blocked_status():
            polling_again.set()
            release_request.wait(5)
            return json_reply({"status": "selected"})

        self.responses["GET", STATUS] = [json_reply(pending), blocked_status]
        with subprocess.Popen(
            python_command(CLI, "session", "fetch", SESSION_ID, "--wait", "30"),
            cwd=self.cwd,
            env=self.env,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
            encoding="utf-8",
        ) as child:
            try:
                self.assertTrue(
                    polling_again.wait(5), "child did not begin a second poll"
                )
                child.send_signal(signal.SIGINT)
                stdout, stderr = child.communicate(timeout=5)
            finally:
                if child.poll() is None:
                    child.kill()
                release_request.set()
        result = self.result(child.returncode, stdout, stderr, 0)
        self.assertEqual(result["data"], pending)
        self.assertEqual(self.routes(), [("GET", STATUS)] * 2)
