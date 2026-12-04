"""The iSlide CLI bundled with the iSlide Skill."""

import argparse
import json
import re
import signal
import sys
from decimal import Decimal
from textwrap import fill

from api.agent import AGENT_NAMES
from api.client import InvalidInput
from requests import Failure

from . import diagram, session


class Parser(argparse.ArgumentParser):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, allow_abbrev=False, **kwargs)

    def error(self, message):
        raise argparse.ArgumentTypeError("Invalid arguments; see --help")

    def add_commands(self):
        return self.add_subparsers(title="commands", metavar="COMMAND", required=True)


def agent_name(value: str) -> str:
    if len(value) > 32 or not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", value):
        raise argparse.ArgumentTypeError("Invalid agent name; see --help")
    return value


def arguments(argv):
    parser = Parser(
        prog="islide",
        description="Select iSlide templates and find design references.",
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=(
            "Agent names (--agent NAME):\n"
            + fill(
                ", ".join(AGENT_NAMES),
                width=76,
                initial_indent="  ",
                subsequent_indent="  ",
                break_on_hyphens=False,
            )
            + "\n  Other names matching the --agent format are accepted.\n\n"
            "Run 'islide COMMAND --help' for command-specific help."
        ),
    )
    parser.add_argument(
        "--agent",
        type=agent_name,
        metavar="NAME",
        help="Fallback Agent host name (e.g. workbuddy); auto-detected hosts take precedence.",
    )
    commands = parser.add_commands()
    session.register(
        commands.add_parser(
            "session",
            help="Manage template-selection sessions",
            description="Create, check, fetch, or cancel a template-selection session.",
        )
    )
    diagram.register(
        commands.add_parser(
            "diagram",
            help="Find diagram design references",
            description="List diagram tags and search for design references.",
        )
    )
    return parser.parse_args(argv)


def interrupted(_signum, _frame):
    raise KeyboardInterrupt


def compact_json(value) -> str:
    # Preserve the original decimal precision in the CLI response.
    if isinstance(value, Decimal):
        return str(value)
    if isinstance(value, dict):
        return (
            "{"
            + ",".join(json.dumps(k) + ":" + compact_json(v) for k, v in value.items())
            + "}"
        )
    if isinstance(value, list):
        return "[" + ",".join(map(compact_json, value)) + "]"
    return json.dumps(value, separators=(",", ":"), allow_nan=False)


def main(argv=None):
    if hasattr(signal, "SIGTERM"):
        signal.signal(signal.SIGTERM, interrupted)
    try:
        args = arguments(sys.argv[1:] if argv is None else argv)
        result = args.run(args)
        encoded = compact_json(result)
    except (
        argparse.ArgumentTypeError,
        Failure,
        KeyboardInterrupt,
        OSError,
        ValueError,
        RecursionError,
    ) as error:
        if isinstance(error, (argparse.ArgumentTypeError, InvalidInput)):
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
