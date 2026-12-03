"""The iSlide CLI bundled with the iSlide Skill."""

import argparse
import os
import platform
import re
import signal
import sys
from pathlib import Path
from textwrap import fill

if sys.version_info < (3, 10):
    print('{"code":-2,"msg":"Python 3.10 or newer is required","data":null}')
    sys.exit(1)

# Resolve only the installed script directory, including under Python -I.
SCRIPT_DIR = Path(__file__).resolve().parent
if sys.flags.isolated:
    sys.path.insert(0, str(SCRIPT_DIR))

import session
from agent import KNOWN_AGENTS, agent_name, resolve_agent
from transport import Failure, compact_json, https_url

DEFAULT_BASE = "https://api.islide.cc"


class Parser(argparse.ArgumentParser):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, allow_abbrev=False, **kwargs)

    def error(self, message):
        raise argparse.ArgumentTypeError("Invalid arguments; see --help")


def configuration(skill_file: Path, fallback_agent: str):
    base = os.environ.get("ISLIDE_AGENT_BASE_URL") or DEFAULT_BASE
    if not https_url(base) or "?" in base or "#" in base:
        raise argparse.ArgumentTypeError(
            "ISLIDE_AGENT_BASE_URL must be an HTTPS base URL without credentials, query, or fragment"
        )
    try:
        source = skill_file.read_text(encoding="utf-8")
    except (OSError, UnicodeError):
        raise Failure("Cannot read the installed SKILL.md") from None
    opening, separator, rest = source.partition("\n")
    header, closing, _ = rest.partition("\n---\n")
    metadata = re.search(r"^metadata:\n((?:  [^\n]*\n?)+)", header, re.MULTILINE)
    versions = (
        re.findall(
            r'^  version: "([0-9]+\.[0-9]+\.[0-9]+)"$', metadata[1], re.MULTILINE
        )
        if metadata
        else []
    )
    if opening != "---" or not separator or not closing or len(versions) != 1:
        raise Failure("Cannot read metadata.version from the installed SKILL.md")
    version = versions[0]
    os_name = {"Darwin": "darwin", "Windows": "windows", "Linux": "linux"}.get(
        platform.system(), "unknown"
    )
    machine = platform.machine().lower()
    arch = {"aarch64": "arm64", "x86_64": "amd64"}.get(machine, machine)
    if not re.fullmatch(r"[a-z0-9_-]+", arch):
        arch = "unknown"
    release = platform.mac_ver()[0] if os_name == "darwin" else platform.release()
    if not re.fullmatch(r"[0-9A-Za-z._+-]+", release):
        release = ""
    os_label = f"{os_name} {release}" if release else os_name
    host, agent_source = resolve_agent(fallback_agent)
    agent = f" agent/{host}" if host else ""
    user_agent = f"islide-cli/{version} ({os_label}; {arch}){agent}"
    return {
        "version": version,
        "api": base.rstrip("/"),
        "os": os_name,
        "arch": arch,
        "agent": {"host": host, "source": agent_source},
        "user_agent": user_agent,
    }


def version(_args, config):
    return {"code": 0, "msg": "ok", "data": config}


def arguments(argv):
    parser = Parser(
        prog="islide",
        description="Use iSlide tools from the installed Skill.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=fill(
            "Known agent names: " + ", ".join(KNOWN_AGENTS) + ".",
            break_on_hyphens=False,
        )
        + "\nOther names matching the --agent format are also accepted.",
    )
    parser.add_argument(
        "--agent",
        type=agent_name,
        metavar="NAME",
        help="Fallback host name when no dedicated environment marker matches. "
        "Accepts 1-32 ASCII lowercase letters or digits with single hyphens "
        "between segments (e.g. new-harness-2).",
    )
    commands = parser.add_subparsers(required=True)
    version_command = commands.add_parser(
        "version", help="Show the installed CLI version and environment"
    )
    version_command.set_defaults(run=version)
    session.register(
        commands.add_parser("session", help="Manage template-selection sessions")
    )
    if list(argv) == ["--version"]:
        argv = ["version"]
    return parser.parse_args(argv)


def interrupted(_signum, _frame):
    raise KeyboardInterrupt


def main(argv=None):
    if hasattr(signal, "SIGTERM"):
        signal.signal(signal.SIGTERM, interrupted)
    try:
        args = arguments(sys.argv[1:] if argv is None else argv)
        config = configuration(SCRIPT_DIR.parent / "SKILL.md", args.agent or "")
        result = args.run(args, config)
        encoded = compact_json(result)
    except (
        argparse.ArgumentTypeError,
        Failure,
        KeyboardInterrupt,
        OSError,
        ValueError,
        RecursionError,
    ) as error:
        if isinstance(error, argparse.ArgumentTypeError):
            code, msg = -2, str(error)
        elif isinstance(error, Failure):
            code, msg = -1, str(error)
        elif isinstance(error, KeyboardInterrupt):
            code, msg = -1, "Operation interrupted"
        else:
            code, msg = -1, "Unable to complete the operation"
        result = {"code": code, "msg": msg, "data": None}
        encoded = compact_json(result)
    print(encoded)
    return 0 if result["code"] == 0 else 1


if __name__ == "__main__":
    sys.exit(main())
