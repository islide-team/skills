"""CLI commands for selecting and retrieving templates."""

import time
from argparse import ArgumentTypeError
from functools import partial

from api.session import SessionAPI, session_field
from requests import BudgetExpired, Failure, delay

MAX_WAIT_SECONDS = 600


def wait_for_selection(status, session_id, seconds):
    deadline = time.monotonic() + seconds if seconds else None
    last = None
    try:
        while True:
            last = status(session_id, deadline=deadline)
            if (
                not seconds
                or last["code"] != 0
                or session_field(last, "status") != "pending"
            ):
                return last, False
            interval = session_field(last, "retry_after_seconds")
            delay(
                min(MAX_WAIT_SECONDS, interval)
                if type(interval) is int and interval > 0
                else 3,
                deadline,
            )
    except (KeyboardInterrupt, BudgetExpired) as error:
        if last is not None:
            return last, isinstance(error, KeyboardInterrupt)
        message = (
            "Wait interrupted"
            if isinstance(error, KeyboardInterrupt)
            else "Wait budget expired before receiving a status"
        )
        raise Failure(message) from None


def create_session(args):
    return SessionAPI(args.agent).create(content_id=args.content_id, query=args.query)


def cancel_session(args):
    return SessionAPI(args.agent).cancel(args.session_id)


def read_session(args, *, fetch):
    if args.wait < 0:
        raise ArgumentTypeError("--wait must be non-negative")
    api = SessionAPI(args.agent)
    status, interrupted = wait_for_selection(
        api.status, args.session_id, min(args.wait, MAX_WAIT_SECONDS)
    )
    if (
        not fetch
        or interrupted
        or status["code"] != 0
        or session_field(status, "status") != "selected"
    ):
        return status
    return api.fetch(args.session_id)


def register(parser):
    commands = parser.add_commands()
    create = commands.add_parser(
        "create",
        help="Create a session",
        description="Create a session and return the template selection URL.",
    )
    create.set_defaults(run=create_session)
    create.add_argument("--content-id", help="Optional iSlide content ID")
    create.add_argument("--query", help="Optional template-search keywords")
    for action, help_text in (
        ("wait", "Check session status"),
        ("fetch", "Retrieve the design and optional source PPTX"),
    ):
        command = commands.add_parser(
            action, help=help_text, description=f"{help_text}."
        )
        command.set_defaults(run=partial(read_session, fetch=action == "fetch"))
        command.add_argument(
            "session_id", metavar="SESSION_ID", help="Template session ID."
        )
        command.add_argument(
            "--wait",
            type=int,
            default=120,
            metavar="SECONDS",
            help=f"Seconds to wait (default: %(default)s; maximum: {MAX_WAIT_SECONDS}; 0 checks once)",
        )
    cancel = commands.add_parser(
        "cancel",
        help="Cancel a pending session",
        description="Cancel a pending template-selection session.",
    )
    cancel.set_defaults(run=cancel_session)
    cancel.add_argument("session_id", metavar="SESSION_ID", help="Template session ID.")
