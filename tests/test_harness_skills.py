"""Skill discovery and explicit loading do not grant execution authority."""

import hashlib

import pytest

from need2code.harness import skills as skills_module
from need2code.harness.contracts import HarnessError
from need2code.harness.skills import Skill, SkillRegistry


def write_skill(root, name="research", *, body="Read the evidence.\n", metadata=None):
    path = root / name / "SKILL.md"
    path.parent.mkdir(parents=True, exist_ok=True)
    front = metadata or f'name: {name}\ndescription: Inspect evidence\nversion: "1"\n'
    path.write_bytes(("---\n" + front + "---\n" + body).encode("utf-8"))
    return path


def test_catalog_returns_only_sorted_metadata_and_load_preserves_exact_body(tmp_path):
    body = "\r\n  保留原文。\r\n\r\n"
    path = write_skill(tmp_path, "research", body=body)
    path.write_bytes(path.read_bytes().replace(b"---\n", b"---\r\n"))
    write_skill(tmp_path, "analysis", body="Compare the observations.\n")
    (tmp_path / "README.md").write_text("Not a skill", encoding="utf-8")
    registry = SkillRegistry(tmp_path)

    assert registry.catalog() == [
        {"name": "analysis", "description": "Inspect evidence", "version": "1"},
        {"name": "research", "description": "Inspect evidence", "version": "1"},
    ]
    skill = registry.load("research")
    assert skill.instructions == body
    assert skill.manifest() == {
        "name": "research",
        "version": "1",
        "sha256": hashlib.sha256(body.encode("utf-8")).hexdigest(),
    }


@pytest.mark.parametrize(
    "name",
    ["", ".", "..", "../outside", "a/b", "a\\b", "a:stream", "UPPER", "a--b", "x" * 65],
)
def test_names_cannot_be_paths_or_ambiguous_identifiers(tmp_path, name):
    with pytest.raises(HarnessError, match="^INVALID_SKILL_NAME$"):
        SkillRegistry(tmp_path).load(name)


def test_missing_skill_is_not_resolved_from_another_directory(tmp_path):
    with pytest.raises(HarnessError, match="^SKILL_NOT_FOUND$"):
        SkillRegistry(tmp_path).load("missing")


@pytest.mark.parametrize(
    "metadata",
    [
        'name: research\nname: research\ndescription: Test\nversion: "1"\n',
        "name: research\ndescription: Test\nversion: 1\n",
        'name: research\ndescription: Test\nversion: "1"\nallowed-tools: [shell]\n',
        'name: research\ndescription: [Test]\nversion: "1"\n',
        "name: research\ndescription: Test\nversion: !!python/object/apply:builtins.str [1]\n",
        "[name, description, version]\n",
    ],
)
def test_metadata_is_strict_and_yaml_cannot_enable_tools_or_objects(tmp_path, metadata):
    write_skill(tmp_path, metadata=metadata)
    with pytest.raises(HarnessError, match="^INVALID_SKILL_METADATA$"):
        SkillRegistry(tmp_path).load("research")


def test_front_matter_name_must_match_the_selected_directory(tmp_path):
    write_skill(tmp_path, metadata='name: another\ndescription: Test\nversion: "1"\n')
    with pytest.raises(HarnessError, match="^SKILL_NAME_MISMATCH$"):
        SkillRegistry(tmp_path).load("research")


@pytest.mark.parametrize("content", [b"No front matter", b"---\nname: research\n"])
def test_front_matter_delimiters_are_required(tmp_path, content):
    path = write_skill(tmp_path)
    path.write_bytes(content)
    with pytest.raises(HarnessError, match="^SKILL_FRONT_MATTER_INVALID$"):
        SkillRegistry(tmp_path).load("research")


def test_non_utf8_skill_is_rejected_without_lossy_decoding(tmp_path):
    path = write_skill(tmp_path)
    path.write_bytes(path.read_bytes() + b"\xff")
    with pytest.raises(HarnessError, match="^SKILL_ENCODING_INVALID$"):
        SkillRegistry(tmp_path).load("research")


def test_file_read_is_bounded_before_yaml_parsing(tmp_path, monkeypatch):
    write_skill(tmp_path, body="a" * 300)
    monkeypatch.setattr(skills_module, "MAX_SKILL_FILE_BYTES", 256)
    with pytest.raises(HarnessError, match="^SKILL_FILE_LIMIT$"):
        SkillRegistry(tmp_path).load("research")


def test_instruction_bound_applies_to_utf8_bytes(tmp_path, monkeypatch):
    write_skill(tmp_path, body="汉" * 10)
    monkeypatch.setattr(skills_module, "MAX_SKILL_INSTRUCTIONS_BYTES", 20)
    with pytest.raises(HarnessError, match="^SKILL_INSTRUCTIONS_LIMIT$"):
        SkillRegistry(tmp_path).load("research")


def test_metadata_bound_is_checked_before_yaml_parsing(tmp_path, monkeypatch):
    write_skill(tmp_path)
    monkeypatch.setattr(skills_module, "MAX_SKILL_METADATA_BYTES", 10)
    with pytest.raises(HarnessError, match="^SKILL_METADATA_LIMIT$"):
        SkillRegistry(tmp_path).load("research")


def test_empty_body_cannot_be_loaded_as_instructions(tmp_path):
    write_skill(tmp_path, body=" \n")
    with pytest.raises(HarnessError, match="^INVALID_SKILL_INSTRUCTIONS$"):
        SkillRegistry(tmp_path).load("research")


def test_symlink_outside_registry_is_rejected_for_load_and_catalog(tmp_path):
    root = tmp_path / "registry"
    root.mkdir()
    external = tmp_path / "external"
    write_skill(external)
    try:
        (root / "research").symlink_to(external / "research", target_is_directory=True)
    except OSError:
        pytest.skip("Creating directory symlinks is unavailable on this host")
    registry = SkillRegistry(root)
    for operation in (lambda: registry.load("research"), registry.catalog):
        with pytest.raises(HarnessError, match="^SKILL_PATH_OUTSIDE_ROOT$"):
            operation()


def test_manifest_identifies_instruction_changes_even_at_same_version():
    original = Skill("research", "Research", "Original\n", "1")
    changed = Skill("research", "Research", "Original\n\n", "1")
    assert original.manifest()["sha256"] != changed.manifest()["sha256"]
