"""Subprocess helpers shared by the command integration tests."""

import os
import subprocess
import sys


def split_skill(text):
    opening, header, body = text.split("---\n", 2)
    if opening:
        raise ValueError("SKILL.md must start with frontmatter")
    return header, body


def isolated_env(home, **overrides):
    env = {
        name: os.environ[name]
        for name in ("SYSTEMROOT", "WINDIR")
        if name in os.environ
    }
    env.update(HOME=str(home), USERPROFILE=str(home), NO_PROXY="*")
    env.update(overrides)
    return env


def python_command(script, *args):
    return [sys.executable, "-I", str(script), *args]


def run_python(script, *args, cwd, env, timeout):
    return subprocess.run(
        python_command(script, *args),
        cwd=cwd,
        env=env,
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=timeout,
    )
