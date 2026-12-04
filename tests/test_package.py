import json
import shutil
import stat
import tempfile
import unittest
from pathlib import Path
from zipfile import ZipFile

import yaml
from cli_helpers import isolated_env, run_python, split_skill

ROOT = Path(__file__).resolve().parents[1]
PACKAGER = Path("tools/package.py")
SKILL_MD = "islide/SKILL.md"
CLI = "islide/scripts/islide.py"
SCRIPTS = (
    CLI,
    "islide/scripts/api/__init__.py",
    "islide/scripts/api/agent.py",
    "islide/scripts/api/client.py",
    "islide/scripts/api/diagram.py",
    "islide/scripts/api/session.py",
    "islide/scripts/commands/__init__.py",
    "islide/scripts/commands/main.py",
    "islide/scripts/commands/diagram.py",
    "islide/scripts/commands/session.py",
    "islide/scripts/requests.py",
)
MEMBERS = (SKILL_MD, *SCRIPTS)
FIELDS = (
    "version",
    "display_name",
    "display_name_en",
    "description_zh",
    "description_en",
)


class PackageSkillIntegrationTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.temp = Path(directory.name)
        self.cwd = self.temp / "unrelated working directory"
        self.cwd.mkdir()
        home = self.temp / "home"
        home.mkdir()
        self.env = isolated_env(home, ISLIDE_AGENT_BASE_URL="https://127.0.0.1:1")

    def run_python(self, script, *args):
        return run_python(script, *args, cwd=self.cwd, env=self.env, timeout=10)

    def test_cli_has_session_and_diagram_groups(self):
        for args, expected_help in (
            (
                ["--help"],
                (
                    "COMMAND",
                    "options:",
                    "commands:",
                    "session",
                    "diagram",
                    "Agent names (--agent NAME):",
                    "claude-code",
                    "codex",
                    "workbuddy",
                    "Other names matching the --agent format are accepted.",
                    "COMMAND --help",
                ),
            ),
            (["session", "--help"], ("create", "wait", "fetch", "cancel")),
            (["diagram", "--help"], ("commands:", "tags", "query")),
            (["session", "fetch", "--help"], ("SESSION_ID", "--wait SECONDS")),
            (
                ["diagram", "query", "--help"],
                ("--keywords", "--tag TAG_ID", "Example:"),
            ),
        ):
            with self.subTest(args=args):
                result = self.run_python(ROOT / "skills" / CLI, *args)
                self.assertEqual(result.returncode, 0, result.stderr)
                if args == ["--help"]:
                    self.assertNotIn("openhands", result.stdout)
                else:
                    self.assertNotIn("Agent names (--agent NAME):", result.stdout)
                help_text = " ".join(result.stdout.split())
                for word in expected_help:
                    self.assertIn(word, help_text)
        for args in (
            ("version",),
            ("--version",),
            ("create",),
            ("session",),
            ("session", "version"),
        ):
            with self.subTest(args=args):
                result = self.run_python(ROOT / "skills" / CLI, *args)
                self.assertEqual(result.returncode, 1, (result.stdout, result.stderr))
                self.assertEqual(json.loads(result.stdout)["code"], -2)

    def test_zip_contains_only_public_skill_and_runs_after_extraction(self):
        checkout = self.temp / "checkout"
        for relative in (
            PACKAGER,
            Path("skills/setup.md"),
            *(Path("skills") / member for member in MEMBERS),
        ):
            destination = checkout / relative
            destination.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / relative, destination)
        for relative in (
            ".env",
            "prompts/system.md",
            "skills/islide/.env",
            "skills/islide/reference.png",
            "skills/islide/scripts/__pycache__/session.cpython-310.pyc",
            "skills/private/SKILL.md",
        ):
            decoy = checkout / relative
            decoy.parent.mkdir(parents=True, exist_ok=True)
            decoy.write_text(
                "synthetic private file: do not distribute\n", encoding="utf-8"
            )

        source = ROOT / "skills" / SKILL_MD
        source_header, source_body = split_skill(source.read_text(encoding="utf-8"))
        source_meta = yaml.safe_load(source_header)
        metadata = source_meta["metadata"]
        result = self.run_python(
            checkout / PACKAGER,
            "--out",
            "output",
            "--release-tag",
            f"v{metadata['version']}",
        )
        self.assertEqual(result.returncode, 0, (result.stdout, result.stderr))
        output = self.cwd / "output"
        self.assertEqual([path.name for path in output.iterdir()], ["skills.zip"])

        extracted = self.temp / "extracted"
        extracted.mkdir()
        with ZipFile(output / "skills.zip") as archive:
            self.assertCountEqual(archive.namelist(), MEMBERS)
            for member in archive.infolist():
                self.assertFalse(member.is_dir())
                self.assertIn(
                    stat.S_IFMT(member.external_attr >> 16), (0, stat.S_IFREG)
                )
            archive.extractall(extracted)

        archive_header, archive_body = split_skill(
            (extracted / SKILL_MD).read_text(encoding="utf-8")
        )
        self.assertEqual(archive_body, source_body)
        archive_meta = yaml.safe_load(archive_header)
        for field in FIELDS:
            with self.subTest(field=field):
                self.assertEqual(archive_meta.pop(field), metadata[field])
        self.assertEqual(archive_meta, source_meta)
        self.assertRegex(metadata["version"], r"^\d+\.\d+\.\d+$")
        for name in SCRIPTS:
            self.assertEqual(
                (extracted / name).read_bytes(), (ROOT / "skills" / name).read_bytes()
            )
        result = self.run_python(extracted / CLI, "--help")
        self.assertEqual(result.returncode, 0, (result.stdout, result.stderr))
        self.assertIn("commands:", result.stdout)
        self.assertIn("session", result.stdout)
        self.assertIn("diagram", result.stdout)

    def test_api_requires_skill_metadata_but_help_stays_offline(self):
        checkout = self.temp / "partial-install"
        for member in SCRIPTS:
            target = checkout / member
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / "skills" / member, target)
        cli = checkout / CLI
        help_result = self.run_python(cli, "--help")
        self.assertEqual(help_result.returncode, 0, help_result.stderr)
        result = self.run_python(cli, "diagram", "tags")
        self.assertEqual(result.returncode, 1, (result.stdout, result.stderr))
        self.assertIn(
            "Cannot read the installed SKILL.md", json.loads(result.stdout)["msg"]
        )

    def test_packager_rejects_tag_mismatch_without_creating_output(self):
        output = self.temp / "output"
        source = ROOT / "skills" / SKILL_MD
        header, _ = split_skill(source.read_text(encoding="utf-8"))
        version = yaml.safe_load(header)["metadata"]["version"]
        result = self.run_python(
            ROOT / PACKAGER, "--out", str(output), "--release-tag", f"v{version}-rc.1"
        )
        self.assertEqual(result.returncode, 1, (result.stdout, result.stderr))
        self.assertIn(f"expected v{version}", result.stderr)
        self.assertFalse(output.exists())

    def test_packager_refuses_to_overwrite_existing_output(self):
        output = self.temp / "output"
        output.mkdir()
        archive = output / "skills.zip"
        with ZipFile(archive, "x") as existing:
            existing.writestr("keep.txt", "An existing build")
        original = archive.read_bytes()
        result = self.run_python(ROOT / PACKAGER, "--out", str(output))
        self.assertNotEqual(result.returncode, 0, (result.stdout, result.stderr))
        self.assertEqual(archive.read_bytes(), original)
        self.assertEqual(list(output.iterdir()), [archive])
