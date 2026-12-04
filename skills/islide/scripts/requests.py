"""Bounded HTTPS requests using only the Python standard library."""

from __future__ import annotations

import json as jsonlib
import re
import time
from dataclasses import dataclass
from io import BytesIO
from typing import TYPE_CHECKING
from urllib.parse import urlencode, urljoin, urlsplit

if TYPE_CHECKING:
    from email.message import Message

REQUEST_TIMEOUT = 15
REDIRECTS = {301, 302, 303, 307, 308}
MAX_REDIRECTS = 4


class Failure(Exception):
    def __init__(self, message, *, retryable=False):
        super().__init__(message)
        self.retryable = retryable


class BudgetExpired(Failure):
    def __init__(self):
        super().__init__("Request timed out")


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


@dataclass(frozen=True)
class Response:
    status_code: int
    headers: Message
    content: bytes

    @property
    def text(self):
        return self.content.decode("utf-8")

    def json(self, **kwargs):
        return jsonlib.loads(self.text, **kwargs)


def copy_body(response, destination, limit, deadline):
    length = response.headers.get("Content-Length")
    declared = int(length) if length and re.fullmatch(r"[0-9]{1,20}", length) else None
    if limit is not None and declared is not None and declared > limit:
        raise Failure("Response exceeds the allowed size")
    size = 0
    while True:
        remaining(deadline)
        chunk = response.read1(65536)
        remaining(deadline)
        if not chunk:
            break
        size += len(chunk)
        if limit is not None and size > limit:
            raise Failure("Response exceeds the allowed size")
        destination.write(chunk)
    if declared is not None and size != declared:
        raise Failure("Response ended before its declared length", retryable=True)


class HttpClient:
    """Send one request without redirects; optionally write an HTTP 200 body to a file."""

    def __init__(self):
        import ssl
        from urllib.request import HTTPErrorProcessor, HTTPSHandler, build_opener

        class ReturnHTTPResponse(HTTPErrorProcessor):
            def https_response(self, request, response):
                return response

        self._opener = build_opener(
            ReturnHTTPResponse(), HTTPSHandler(context=ssl.create_default_context())
        )
        self._opener.addheaders = []

    def get(self, url, *, headers=None, deadline=None, destination=None):
        """Get an asset, following a bounded number of HTTPS redirects."""
        if deadline is None:
            deadline = time.monotonic() + REQUEST_TIMEOUT
        for hop in range(MAX_REDIRECTS + 1):
            response = self.request(
                "GET", url, headers=headers, deadline=deadline, destination=destination
            )
            if response.status_code not in REDIRECTS:
                return response
            location = response.headers.get("Location")
            if not location or hop == MAX_REDIRECTS:
                raise Failure("Redirect is missing or exceeds the limit")
            try:
                url = urljoin(url, location)
            except ValueError:
                raise Failure("Invalid redirect URL") from None
            headers = {
                key: value
                for key, value in (headers or {}).items()
                if key.lower() == "user-agent"
            }

    def request(
        self,
        method,
        url,
        *,
        params=None,
        headers=None,
        json=None,
        limit=None,
        deadline=None,
        destination=None,
    ):
        from http.client import HTTPException
        from ssl import SSLCertVerificationError
        from urllib.error import URLError
        from urllib.request import Request

        if not https_url(url):
            raise Failure("Request URL must use HTTPS without credentials")
        if params:
            parts = urlsplit(url)
            query = urlencode(params, doseq=True)
            url = parts._replace(
                query=f"{parts.query}&{query}" if parts.query else query
            ).geturl()
        request = Request(url, headers=headers or {}, method=method)
        if json is not None:
            if not request.has_header("Content-type"):
                request.add_header("Content-Type", "application/json")
            request.data = jsonlib.dumps(
                json, separators=(",", ":"), allow_nan=False
            ).encode("utf-8")

        if deadline is None:
            deadline = time.monotonic() + REQUEST_TIMEOUT
        try:
            with self._opener.open(request, timeout=remaining(deadline)) as response:
                remaining(deadline)
                status_code = response.code
                content = b""
                if (
                    method != "HEAD"
                    and 200 <= status_code < 300
                    and status_code not in {204, 205}
                ):
                    if destination is None:
                        with BytesIO() as buffer:
                            copy_body(response, buffer, limit, deadline)
                            content = buffer.getvalue()
                    elif status_code == 200:
                        copy_body(response, destination, limit, deadline)
                return Response(status_code, response.headers, content)
        except (OSError, HTTPException) as error:
            remaining(deadline)
            reason = error.reason if isinstance(error, URLError) else error
            raise Failure(
                "Network or TLS request failed",
                retryable=not isinstance(reason, SSLCertVerificationError),
            ) from None
        except ValueError:
            raise Failure("Invalid request URL") from None
