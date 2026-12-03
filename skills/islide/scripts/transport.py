"""Small standard-library HTTPS client for the iSlide CLI."""

from __future__ import annotations

import json
import re
import time
from dataclasses import dataclass
from decimal import Decimal
from io import BytesIO
from typing import TYPE_CHECKING
from urllib.parse import urlsplit

if TYPE_CHECKING:
    from email.message import Message


REQUEST_TIMEOUT = 15


class Failure(Exception):
    def __init__(self, message, *, retryable=False):
        super().__init__(message)
        self.retryable = retryable


class BudgetExpired(Exception):
    pass


def https_url(url):
    if (
        not isinstance(url, str)
        or not url
        or any(ord(c) <= 32 or ord(c) == 127 or c == "\\" for c in url)
    ):
        return False
    try:
        parts = urlsplit(url)
        return (
            parts.scheme == "https"
            and bool(parts.hostname)
            and "@" not in parts.netloc
            and parts.port != 0
        )
    except ValueError:
        return False


def compact_json(value) -> str:
    # JSON decimals passed through from the server must not round through a float.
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


def reject_constant(_value):
    raise ValueError("Non-finite JSON number")


@dataclass(frozen=True)
class Response:
    status: int
    headers: Message
    body: bytes

    def text(self):
        return self.body.decode("utf-8")

    def json(self):
        return json.loads(
            self.text(), parse_float=Decimal, parse_constant=reject_constant
        )


def remaining(deadline):
    if deadline is None:
        return REQUEST_TIMEOUT
    amount = deadline - time.monotonic()
    if amount <= 0:
        raise BudgetExpired
    return min(REQUEST_TIMEOUT, amount)


def delay(seconds, deadline):
    if deadline is not None and seconds >= deadline - time.monotonic():
        time.sleep(max(0, deadline - time.monotonic()))
        raise BudgetExpired
    time.sleep(seconds)


def read_body(response, limit, deadline):
    length = response.headers.get("Content-Length")
    declared = int(length) if length and re.fullmatch(r"[0-9]{1,20}", length) else None
    if declared is not None and declared > limit:
        raise Failure("Response exceeds the allowed size")
    with BytesIO() as data:
        while True:
            remaining(deadline)
            chunk = response.read1(min(65536, limit + 1 - data.tell()))
            remaining(deadline)
            if not chunk:
                break
            data.write(chunk)
            if data.tell() > limit:
                raise Failure("Response exceeds the allowed size")
        if declared is not None and data.tell() != declared:
            raise Failure("Response ended before its declared length", retryable=True)
        return data.getvalue()


class HttpClient:
    """Read bounded success responses; return redirects and errors without their bodies."""

    def __init__(self):
        import ssl
        from urllib.request import HTTPRedirectHandler, HTTPSHandler, build_opener

        class NoRedirect(HTTPRedirectHandler):
            def redirect_request(self, req, fp, code, msg, headers, newurl):
                return None

        self._opener = build_opener(
            NoRedirect(), HTTPSHandler(context=ssl.create_default_context())
        )
        self._opener.addheaders = []

    def request(
        self,
        method,
        url,
        *,
        limit,
        headers=None,
        json_body=None,
        deadline=None,
        retry_delays=(),
        invalid_url_message="Request URL must use HTTPS without credentials",
    ):
        from urllib.request import Request

        if not https_url(url):
            raise Failure(invalid_url_message)
        if retry_delays and method not in {"GET", "HEAD"}:
            raise ValueError("Retries require a read-only request method")
        headers = dict(headers or {})
        body = None
        if json_body is not None:
            headers.setdefault("Content-Type", "application/json")
            body = compact_json(json_body).encode("utf-8")
        request = Request(url, data=body, headers=headers, method=method)
        for pause in retry_delays:
            try:
                response = self._send(request, limit, deadline)
            except Failure as error:
                if not error.retryable:
                    raise
            else:
                if not 500 <= response.status < 600:
                    return response
            delay(pause, deadline)
        return self._send(request, limit, deadline)

    def _send(self, request, limit, deadline):
        from http.client import HTTPException
        from ssl import SSLCertVerificationError
        from urllib.error import HTTPError, URLError

        try:
            try:
                response = self._opener.open(request, timeout=remaining(deadline))
            except HTTPError as error:
                response = error
            with response:
                remaining(deadline)
                status = response.code
                body = (
                    read_body(response, limit, deadline)
                    if request.get_method() != "HEAD"
                    and 200 <= status < 300
                    and status not in {204, 205}
                    else b""
                )
                return Response(status, response.headers, body)
        except (URLError, OSError, HTTPException) as error:
            remaining(deadline)
            reason = error.reason if isinstance(error, URLError) else error
            raise Failure(
                "Network or TLS request failed",
                retryable=not isinstance(reason, SSLCertVerificationError),
            ) from None
        except ValueError:
            raise Failure("Invalid request URL") from None
