"""Build the public iSlide Skill ZIP without installing it."""

import argparse
import os
import re
import tempfile
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

import yaml

ROOT = Path(__file__).resolve().parents[1]
SKILL_MD = "islide/SKILL.md"
MEMBERS = (
    SKILL_MD,
    "islide/scripts/api/__init__.py",
    "islide/scripts/api/agent.py",
    "islide/scripts/api/client.py",
    "islide/scripts/api/diagram.py",
    "islide/scripts/api/session.py",
    "islide/scripts/commands/__init__.py",
    "islide/scripts/commands/main.py",
    "islide/scripts/commands/diagram.py",
    "islide/scripts/islide.py",
    "islide/scripts/commands/session.py",
    "islide/scripts/requests.py",
)
IMPORTER_FIELDS = (
    "version",
    "display_name",
    "display_name_en",
    "description_zh",
    "description_en",
)


def build_entries(release_tag: str | None = None) -> dict[str, bytes]:
    entries = {member: read_member(member) for member in MEMBERS}
    source = entries[SKILL_MD]
    opening = re.match(rb"---(\r?\n)", source)
    closing = (
        re.compile(rb"^---(?:\r?\n|\Z)", re.MULTILINE).search(source, opening.end())
        if opening
        else None
    )
    if not opening or not closing:
        raise ValueError("SKILL.md must have delimited YAML frontmatter")

    header = yaml.safe_load(source[opening.end() : closing.start()])
    if not isinstance(header, dict) or header.get("name") != "islide":
        raise ValueError("SKILL.md must declare the islide skill")
    metadata = header.get("metadata")
    if not isinstance(metadata, dict) or any(
        not isinstance(metadata.get(field), str) or not metadata[field].strip()
        for field in IMPORTER_FIELDS
    ):
        raise ValueError(
            "SKILL.md metadata must provide all required importer fields as non-empty strings"
        )
    if any(field in header for field in IMPORTER_FIELDS):
        raise ValueError("Importer fields belong in SKILL.md metadata only")
    version = metadata["version"]
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        raise ValueError("metadata.version must be a literal dotted version")
    expected_tag = f"v{version}"
    if release_tag is not None and release_tag != expected_tag:
        raise ValueError(
            f"Release tag must match metadata.version: expected {expected_tag}"
        )

    fields = {field: metadata[field] for field in IMPORTER_FIELDS}
    rendered = yaml.safe_dump(fields, allow_unicode=True, sort_keys=False, width=10_000)
    extra = rendered.replace("\n", opening[1].decode()).encode("utf-8")
    entries[SKILL_MD] = source[: closing.start()] + extra + source[closing.start() :]
    return entries


def read_member(member: str) -> bytes:
    source = ROOT / "skills" / member
    if source.resolve() != source or not source.is_file():
        raise ValueError(
            f"Expected a regular, non-symlink source file: skills/{member}"
        )
    return source.read_bytes()


def package_skill(output_dir: Path, release_tag: str | None = None) -> Path:
    entries = build_entries(release_tag)
    output_dir.mkdir(parents=True, exist_ok=True)
    destination = output_dir / "skills.zip"
    if os.path.lexists(destination):
        raise ValueError(f"refusing to overwrite {destination}")
    with tempfile.TemporaryDirectory(
        prefix=".package-skill-", dir=output_dir
    ) as temporary:
        staged = Path(temporary) / destination.name
        with ZipFile(staged, "x", compression=ZIP_DEFLATED) as archive:
            for name, contents in entries.items():
                archive.writestr(name, contents)
        # A hard link publishes the completed archive atomically without replacing a destination.
        try:
            os.link(staged, destination)
        except FileExistsError as error:
            raise ValueError(f"refusing to overwrite {destination}") from error
    return destination


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--out",
        type=Path,
        default=ROOT / "dist" / "skills",
        help="output directory for skills.zip (default: dist/skills under the repository root)",
    )
    parser.add_argument("--release-tag", help="require the tag v<metadata.version>")
    args = parser.parse_args()
    try:
        destination = package_skill(args.out, args.release_tag)
    except (OSError, ValueError, yaml.YAMLError) as error:
        parser.exit(1, f"error: {error}\n")
    print(destination)


if __name__ == "__main__":
    main()
