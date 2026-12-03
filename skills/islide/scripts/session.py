"""Template-selection commands for the iSlide CLI."""

import re
import time
from argparse import ArgumentTypeError
from functools import partial
from urllib.parse import urljoin

from transport import BudgetExpired, Failure, HttpClient, delay, https_url

SESSION_ID = re.compile(r"[a-fA-F0-9]{64}")
SESSIONS = "/agent/sessions"
API_LIMIT = 4 * 1024 * 1024
DESIGN_LIMIT = 16 * 1024 * 1024
DESIGN_TIMEOUT = 15
MAX_WAIT_SECONDS = 600
DESIGN_PREFIX = re.compile(r"\s*(?:﻿+\s*)?")
HTML_PREFIXES = ("<html", "<!doctype html")
HTML_PREFIX_LENGTH = max(map(len, HTML_PREFIXES))


def request_session(client, config, path, *, method="GET", payload=None, deadline=None):
    headers = {
        "User-Agent": config["user_agent"],
        "App-Language": "zh-Hans",
        "Accept": "application/json",
    }
    response = client.request(
        method,
        config["api"] + path,
        headers=headers,
        json_body=payload,
        limit=API_LIMIT,
        deadline=deadline,
        retry_delays=(1, 2, 4) if method == "GET" else (),
    )
    if response.status != 200:
        raise Failure(f"API returned HTTP {response.status}")
    try:
        result = response.json()
    except (ValueError, ArithmeticError, RecursionError):
        raise Failure("API response is not valid UTF-8 JSON") from None
    if (
        not isinstance(result, dict)
        or type(result.get("code")) is not int
        or "data" not in result
    ):
        raise Failure("API response must contain an integer code and a data field")
    return result


def download_design(client, url, user_agent):
    deadline = time.monotonic() + DESIGN_TIMEOUT
    hops = 0
    try:
        while True:
            response = client.request(
                "GET",
                url,
                headers={"User-Agent": user_agent},
                limit=DESIGN_LIMIT,
                deadline=deadline,
                invalid_url_message="Design URL must use HTTPS without credentials",
            )
            if response.status not in {301, 302, 303, 307, 308}:
                break
            location = response.headers.get("Location")
            if not location or hops == 4:
                raise Failure("Design redirect is missing or exceeds the limit")
            hops += 1
            try:
                url = urljoin(url, location)
            except ValueError:
                raise Failure("Invalid design redirect URL") from None
    except BudgetExpired:
        raise Failure("Design download timed out") from None
    if response.status != 200:
        raise Failure(f"Design download returned HTTP {response.status}")
    if response.headers.get_content_type() in {"text/html", "application/xhtml+xml"}:
        raise Failure("Design download returned HTML instead of Markdown")
    try:
        text = response.text()
    except UnicodeError:
        raise Failure("Design is not valid UTF-8") from None
    match = DESIGN_PREFIX.match(text)
    assert match is not None  # The prefix can be empty.
    start = match.end()
    prefix = text[start : start + HTML_PREFIX_LENGTH].lower()
    if not prefix or prefix.startswith(HTML_PREFIXES):
        raise Failure("Design download returned empty or HTML content")
    return text


def field(result, key):
    data = result["data"]
    return data.get(key) if isinstance(data, dict) else None


def wait_for_selection(api, path, seconds):
    deadline = time.monotonic() + seconds if seconds else None
    last = None
    try:
        while True:
            last = api(path, deadline=deadline)
            if not seconds or last["code"] != 0 or field(last, "status") != "pending":
                return last, False
            interval = field(last, "retry_after_seconds")
            delay(
                min(600, interval) if type(interval) is int and interval > 0 else 3,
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


def create_session(args, config):
    result = request_session(
        HttpClient(),
        config,
        SESSIONS,
        method="POST",
        payload={
            key: value
            for key, value in (
                ("content_id", args.content_id),
                ("query", args.query),
            )
            if value
        },
    )
    if result["code"] == 0:
        sid = field(result, "session_id")
        if (
            not isinstance(sid, str)
            or not SESSION_ID.fullmatch(sid)
            or not https_url(field(result, "select_url"))
        ):
            raise Failure("API response is missing a valid session ID or selection URL")
    return result


def session_path(session_id):
    if not SESSION_ID.fullmatch(session_id):
        raise ArgumentTypeError("Expected a 64-character hexadecimal session ID")
    return f"{SESSIONS}/{session_id}"


def cancel_session(args, config):
    path = session_path(args.session_id)
    return request_session(
        HttpClient(), config, path + "/cancel", method="POST", payload={}
    )


def read_session(args, config, *, fetch):
    path = session_path(args.session_id)
    if args.wait < 0:
        raise ArgumentTypeError("--wait must be non-negative")
    client = HttpClient()
    api = partial(request_session, client, config)
    status, interrupted = wait_for_selection(
        api, path, min(args.wait, MAX_WAIT_SECONDS)
    )
    if (
        not fetch
        or interrupted
        or status["code"] != 0
        or field(status, "status") != "selected"
    ):
        return status
    result = api(path + "/data")
    if result["code"] == 0:
        text = download_design(
            client, field(result, "design_md_url"), config["user_agent"]
        )
        result["data"].pop("design_md_url")
        result["data"]["design_md"] = text
    return result


def register(parser):
    commands = parser.add_subparsers(required=True)
    create = commands.add_parser(
        "create", help="Create a session and return the selection URL"
    )
    create.set_defaults(run=create_session)
    create.add_argument("--content-id", help="Optional iSlide content ID")
    create.add_argument("--query", help="Optional template-search keywords")
    for action, help_text in (
        ("wait", "Check or wait for the session status"),
        ("fetch", "Wait for selection and retrieve the design specification"),
    ):
        command = commands.add_parser(action, help=help_text)
        command.set_defaults(run=partial(read_session, fetch=action == "fetch"))
        command.add_argument("session_id")
        command.add_argument(
            "--wait",
            type=int,
            default=120,
            metavar="SECONDS",
            help=f"Seconds to wait (default: %(default)s; maximum: {MAX_WAIT_SECONDS}; 0 checks once)",
        )
    cancel = commands.add_parser("cancel", help="Cancel a pending session")
    cancel.set_defaults(run=cancel_session)
    cancel.add_argument("session_id")
