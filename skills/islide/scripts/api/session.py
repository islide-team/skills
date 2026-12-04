"""Template-session API and asset retrieval."""

import os
import re
import stat
import tempfile
from contextlib import suppress
from hashlib import sha256
from pathlib import Path
from urllib.parse import unquote, urlsplit

from requests import Failure, https_url

from .client import AgentAPI, InvalidInput

SESSION_ID = re.compile(r"[a-fA-F0-9]{64}")


def session_field(result, key):
    data = result["data"]
    return data.get(key) if isinstance(data, dict) else None


class SessionAPI(AgentAPI):
    _path = "/agent/sessions"

    @classmethod
    def _session_path(cls, session_id):
        if not SESSION_ID.fullmatch(session_id):
            raise InvalidInput("Expected a 64-character hexadecimal session ID")
        return f"{cls._path}/{session_id}"

    def create(self, *, content_id=None, query=None):
        payload = {
            k: v for k, v in {"content_id": content_id, "query": query}.items() if v
        }
        result = self.post(self._path, json=payload)
        if result["code"] == 0:
            sid = session_field(result, "session_id")
            if (
                not isinstance(sid, str)
                or not SESSION_ID.fullmatch(sid)
                or not https_url(session_field(result, "select_url"))
            ):
                raise Failure(
                    "API response is missing a valid session ID or selection URL"
                )
        return result

    def status(self, session_id, *, deadline=None):
        return self.get(self._session_path(session_id), deadline=deadline)

    def cancel(self, session_id):
        return self.post(self._session_path(session_id) + "/cancel", json={})

    def fetch(self, session_id):
        result = self.get(self._session_path(session_id) + "/data")
        if result["code"] != 0:
            return result
        text = self._download_design(session_field(result, "design_md_url"))
        data = result["data"]
        data.pop("design_md_url")
        data["design_md"] = text
        url = data.pop("file_url", None)
        if url is not None and url != "":
            try:
                data["file"] = str(self._download_file(url))
            except Failure:
                data["file"] = None
        return result

    def _download_file(self, url):
        if not https_url(url):
            raise Failure("Source URL must use HTTPS without credentials")
        parts = urlsplit(url)
        key = parts._replace(
            netloc=parts.netloc.lower(), query="", fragment=""
        ).geturl()
        digest = sha256(key.encode("utf-8", errors="surrogatepass")).hexdigest()[:24]
        leaf = unquote(parts.path.rsplit("/", 1)[-1])
        stem = leaf[:-5] if leaf.lower().endswith(".pptx") else leaf
        name = re.sub(r"[^a-zA-Z0-9._-]+", "_", stem)[:100].strip("._-") or "source"

        staged = None
        try:
            root = Path(tempfile.gettempdir()).resolve()
            uid = os.getuid() if os.name == "posix" else None
            directory = root / "iSlide"
            try:
                info = directory.lstat()
            except FileNotFoundError:
                directory.mkdir(mode=0o700, exist_ok=True)
                info = directory.lstat()
            if not stat.S_ISDIR(info.st_mode) or directory.resolve() != directory:
                raise Failure("Source cache is not a regular directory")
            if uid is not None and (info.st_uid != uid or info.st_mode & 0o077):
                raise Failure("Source cache directory is not private")

            path = directory / f"{digest}-{name}.pptx"
            try:
                if stat.S_ISREG(path.lstat().st_mode):
                    return path
            except FileNotFoundError:
                pass

            with tempfile.NamedTemporaryFile(
                dir=directory, delete=False
            ) as destination:
                staged = Path(destination.name)
                response = self.get_asset(url, destination=destination)
            if response.status_code != 200:
                raise Failure(f"Source download returned HTTP {response.status_code}")
            staged.replace(path)
            staged = None
            return path
        except OSError:
            raise Failure("Unable to save the source file") from None
        finally:
            if staged is not None:
                with suppress(OSError):
                    staged.unlink()

    def _download_design(self, url):
        response = self.get_asset(url)
        if response.status_code != 200:
            raise Failure(f"Design download returned HTTP {response.status_code}")
        if response.headers.get_content_type() in {
            "text/html",
            "application/xhtml+xml",
        }:
            raise Failure("Design download returned HTML instead of Markdown")
        try:
            text = response.content.decode("utf-8-sig")
        except UnicodeError:
            raise Failure("Design is not valid UTF-8") from None
        stripped = text.strip()
        if not stripped or stripped[:14].lower().startswith(
            ("<html", "<!doctype html")
        ):
            raise Failure("Design download returned empty or HTML content")
        return text
