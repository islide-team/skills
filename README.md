# iSlide for Agent

English · [简体中文](README.zh-Hans.md)

Use iSlide template guidelines to create editable PowerPoint presentations. The Skill bundles a CLI: you confirm a template on iSlide, the CLI retrieves its design guidelines and reference image links, and your Agent creates the presentation.

## Install

Copy this message to your Agent:

```text
Please read https://agent.islide.cc/setup.md and follow the guide to install the iSlide Skill for me. If it’s already installed, update it if needed.
```

The guide covers installation with `npx` or the ZIP from [GitHub Releases](https://github.com/islide-team/skills/releases). The host determines how and where to install it. Running the Skill requires Python 3.10+ and only uses the standard library.

## Develop

From the repository root, run these commands with uv and Python 3.11+. The HTTPS tests use OpenSSL and a local test server, not the live iSlide API.

```sh
uv run --locked ruff check .
uv run --locked ruff format --check .
uv run --locked python -m unittest discover -s tests -v
uv run --locked python tools/package.py
```

Use `uv run --locked ruff check --fix .` to sort imports and apply safe lint fixes, and `uv run --locked ruff format .` to format the code. If Lefthook is installed, run `lefthook install` once per clone to check staged Python files before each commit.

The packager writes `dist/skills/skills.zip` by default. To use a different output directory, pass `--out <directory>`. Existing ZIP files are not overwritten.

## Release

1. Update `metadata.version` in [`skills/islide/SKILL.md`](skills/islide/SKILL.md) and merge the changes into the default branch of [`islide-team/skills`](https://github.com/islide-team/skills).
2. Tag that commit as `v<version>` (for example, `v0.2.0`) and push the tag. The [release workflow](.github/workflows/release.yml) validates the version, builds the ZIP, and runs the tests before publishing.
3. Verify `skills.zip` and `SHA256SUMS` on the matching [GitHub Release](https://github.com/islide-team/skills/releases). Before enforcing a new minimum version on the server, verify that users can download the ZIP and that a host can load the complete Skill.
