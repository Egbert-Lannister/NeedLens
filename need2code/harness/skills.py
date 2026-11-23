"""Explicit, bounded loading of local skill instructions; no tool authority."""

import hashlib
import re
from dataclasses import dataclass
from pathlib import Path

import yaml
from yaml.nodes import MappingNode, ScalarNode

from .contracts import HarnessError

MAX_SKILL_FILE_BYTES = 128 * 1024
MAX_SKILL_INSTRUCTIONS_BYTES = 64 * 1024
MAX_SKILL_METADATA_BYTES = 16 * 1024
_NAME = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*\Z")
_VERSION = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}\Z")
_FIELDS = {"name", "description", "version"}


def _check_name(name):
    if not isinstance(name, str) or len(name) > 64 or not _NAME.fullmatch(name):
        raise HarnessError("INVALID_SKILL_NAME")


def _check_metadata(name, description, version):
    _check_name(name)
    if (
        not isinstance(description, str)
        or not description.strip()
        or len(description) > 1024
        or not isinstance(version, str)
        or not _VERSION.fullmatch(version)
    ):
        raise HarnessError("INVALID_SKILL_METADATA")


@dataclass(frozen=True)
class Skill:
    name: str
    description: str
    instructions: str
    version: str

    def __post_init__(self):
        _check_metadata(self.name, self.description, self.version)
        if not isinstance(self.instructions, str) or not self.instructions.strip():
            raise HarnessError("INVALID_SKILL_INSTRUCTIONS")
        try:
            size = len(self.instructions.encode("utf-8"))
        except UnicodeEncodeError:
            raise HarnessError("SKILL_ENCODING_INVALID") from None
        if size > MAX_SKILL_INSTRUCTIONS_BYTES:
            raise HarnessError("SKILL_INSTRUCTIONS_LIMIT")

    def manifest(self) -> dict[str, str]:
        return {
            "name": self.name,
            "version": self.version,
            "sha256": hashlib.sha256(self.instructions.encode("utf-8")).hexdigest(),
        }


class SkillRegistry:
    """Read only root/name/SKILL.md; discovering a skill never enables tools.

    Front matter requires string name, description and version fields. Body
    characters are preserved exactly, including leading/trailing whitespace and
    CRLF. Only front matter and its two delimiter lines are removed.
    """

    def __init__(self, root: Path):
        try:
            self.root = Path(root).resolve(strict=True)
            if not self.root.is_dir():
                raise ValueError()
        except (OSError, RuntimeError, TypeError, ValueError):
            raise HarnessError("SKILL_ROOT_INVALID") from None

    def _read(self, name: str) -> tuple[dict[str, str], str]:
        _check_name(name)
        try:
            path = (self.root / name / "SKILL.md").resolve()
            if not path.is_relative_to(self.root):
                raise HarnessError("SKILL_PATH_OUTSIDE_ROOT")
            with path.open("rb") as stream:
                raw = stream.read(MAX_SKILL_FILE_BYTES + 1)
        except FileNotFoundError:
            raise HarnessError("SKILL_NOT_FOUND") from None
        except (OSError, RuntimeError):
            raise HarnessError("SKILL_READ_FAILED") from None
        if len(raw) > MAX_SKILL_FILE_BYTES:
            raise HarnessError("SKILL_FILE_LIMIT")
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError:
            raise HarnessError("SKILL_ENCODING_INVALID") from None
        lines = text.splitlines(keepends=True)
        if not lines or lines[0] not in ("---\n", "---\r\n"):
            raise HarnessError("SKILL_FRONT_MATTER_INVALID")
        closing = next(
            (
                index
                for index, line in enumerate(lines[1:], start=1)
                if line in ("---\n", "---\r\n", "---")
            ),
            None,
        )
        if closing is None:
            raise HarnessError("SKILL_FRONT_MATTER_INVALID")
        front_matter = "".join(lines[1:closing])
        if len(front_matter.encode("utf-8")) > MAX_SKILL_METADATA_BYTES:
            raise HarnessError("SKILL_METADATA_LIMIT")
        try:
            # safe_load refuses executable YAML tags. Inspect the root keys as
            # well because safe_load alone silently accepts duplicate keys.
            node = yaml.compose(front_matter, Loader=yaml.SafeLoader)
            if not isinstance(node, MappingNode) or any(
                not isinstance(key, ScalarNode) or key.tag != "tag:yaml.org,2002:str"
                for key, _ in node.value
            ):
                raise HarnessError("INVALID_SKILL_METADATA")
            keys = [key.value for key, _ in node.value]
            if len(keys) != len(set(keys)) or set(keys) != _FIELDS:
                raise HarnessError("INVALID_SKILL_METADATA")
            metadata = yaml.safe_load(front_matter)
        except (yaml.YAMLError, RecursionError):
            raise HarnessError("INVALID_SKILL_METADATA") from None
        if not isinstance(metadata, dict):
            raise HarnessError("INVALID_SKILL_METADATA")
        _check_metadata(**metadata)
        if metadata["name"] != name:
            raise HarnessError("SKILL_NAME_MISMATCH")
        return metadata, "".join(lines[closing + 1 :])

    def load(self, name: str) -> Skill:
        metadata, instructions = self._read(name)
        return Skill(instructions=instructions, **metadata)

    def catalog(self) -> list[dict[str, str]]:
        """Return sorted metadata, leaving skill instruction selection explicit."""
        try:
            entries = sorted(self.root.iterdir(), key=lambda item: item.name)
            names = [
                entry.name
                for entry in entries
                if entry.is_dir() and (entry / "SKILL.md").is_file()
            ]
        except OSError:
            raise HarnessError("SKILL_READ_FAILED") from None
        return [self._read(name)[0] for name in names]
