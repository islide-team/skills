"""Shared request and response contract for the iSlide Agent API."""

import os
import platform
import re
from decimal import Decimal
from pathlib import Path

from requests import Failure, HttpClient, delay, https_url

from .agent import resolve_agent

DEFAULT_BASE = "https://api.islide.cc"
API_LIMIT = 4 * 1024 * 1024
READ_RETRY_DELAYS = (1, 2, 4)


class InvalidInput(ValueError):
    pass


def reject_constant(_value):
    raise ValueError("Non-finite JSON number")


def send_api(client, method, url, **kwargs):
    for pause in READ_RETRY_DELAYS if method == "GET" else ():
        try:
            response = client.request(method, url, **kwargs)
        except Failure as error:
            if not error.retryable:
                raise
        else:
            if not 500 <= response.status_code < 600:
                return response
        delay(pause, kwargs.get("deadline"))
    return client.request(method, url, **kwargs)


def skill_version() -> str:
    path = Path(__file__).resolve().parents[2] / "SKILL.md"
    try:
        opening, _, rest = path.read_text(encoding="utf-8").partition("\n")
    except (OSError, UnicodeError):
        raise Failure("Cannot read the installed SKILL.md") from None
    header, closing, _ = rest.partition("\n---\n")
    metadata = re.search(r"^metadata:\n((?:  [^\n]*\n?)+)", header, re.MULTILINE)
    versions = (
        re.findall(
            r'^  version: "([0-9]+\.[0-9]+\.[0-9]+)"$', metadata[1], re.MULTILINE
        )
        if metadata
        else []
    )
    if opening != "---" or not closing or len(versions) != 1:
        raise Failure("Cannot read metadata.version from the installed SKILL.md")
    return versions[0]


def endpoint(fallback_agent: str = "") -> tuple[str, str]:
    base = os.environ.get("ISLIDE_AGENT_BASE_URL") or DEFAULT_BASE
    if not https_url(base) or "?" in base or "#" in base:
        raise InvalidInput(
            "ISLIDE_AGENT_BASE_URL must be an HTTPS base URL without credentials, query, or fragment"
        )
    version = skill_version()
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
    host = resolve_agent(fallback_agent)
    agent = f" agent/{host}" if host else ""
    return base.rstrip("/"), f"islide-cli/{version} ({os_label}; {arch}){agent}"


class AgentAPI:
    def __init__(self, fallback_agent=""):
        self._base_url, self._user_agent = endpoint(fallback_agent or "")
        self._http = HttpClient()

    def get_asset(self, url, *, destination=None):
        return self._http.get(
            url,
            headers={"User-Agent": self._user_agent},
            destination=destination,
        )

    def request(self, method, path, *, params=None, json=None, deadline=None):
        response = send_api(
            self._http,
            method,
            self._base_url + path,
            headers={
                "User-Agent": self._user_agent,
                "App-Language": "zh-Hans",
                "Accept": "application/json",
            },
            params=params,
            json=json,
            limit=API_LIMIT,
            deadline=deadline,
        )
        if response.status_code != 200:
            raise Failure(f"API returned HTTP {response.status_code}")
        try:
            result = response.json(parse_float=Decimal, parse_constant=reject_constant)
        except (ValueError, ArithmeticError, RecursionError):
            raise Failure("API response is not valid UTF-8 JSON") from None
        if (
            not isinstance(result, dict)
            or type(result.get("code")) is not int
            or "data" not in result
        ):
            raise Failure("API response must contain an integer code and a data field")
        return result

    def get(self, path, **kwargs):
        return self.request("GET", path, **kwargs)

    def post(self, path, **kwargs):
        return self.request("POST", path, **kwargs)
