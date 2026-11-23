"""Legacy byte identities survive the large-request string-scan optimization."""

import hashlib

import pytest

from need2code.research.identity import stringify, text_hash


# Captured with the previous scalar scanner. Includes every BMP code point,
# paired and isolated UTF-16 surrogates, controls, escapes, and large prompts.
@pytest.mark.parametrize(
    "value,raw_hash,json_hash",
    [
        (
            "".join(chr(n) for n in range(0x10000) if not 0xD800 <= n <= 0xDFFF)
            + "😀𐐀𝄞\U0010ffff",
            "3f2b6297b18192d12c3d6ce0ad8bd23a06ea4c29eb975d9fb39cec2616127402",
            "800c19c931042764f49bbfdb4715a78808fa382b2c723566ebe0820bafc48d23",
        ),
        (
            "".join(map(chr, range(0x10000))),
            "709e93d3d5673264ad7b4663e5dd090f5349ed8dc3d46c9ad9222a8282aca52d",
            "65d08d3b3016dc52ab5ba554a09858b5829cdd4e57438db4f0392791575321d8",
        ),
        (
            " ".join(map(chr, range(0xD800, 0xE000))),
            "9310f08c8de62f3fc7718659ce0bc4cded1111f3aec863265f86531c4b90bb8f",
            "cab12f05821d2c13f13b6d7422262c007a839a243cefe285d205905505a8017f",
        ),
        (
            'Research "evidence" \\path\n中文😀\ud800\udc00\udfff ' * 4000,
            "273ea54881223ac010c24462949141d3e73284937737f828a1d816c5d4c8b2e8",
            "05c17ab5e2ebddf33b86cd5e3f9fa5bfaf4867e7671849d8860a7bb47d751d6e",
        ),
    ],
    ids=[
        "unicode-scalar-fast-path",
        "all-bmp",
        "isolated-surrogates",
        "large-frozen-request",
    ],
)
def test_saved_string_identities_remain_byte_exact(value, raw_hash, json_hash):
    assert text_hash(value) == raw_hash
    assert hashlib.sha256(stringify(value).encode("utf-8")).hexdigest() == json_hash


def test_every_lone_surrogate_keeps_json_escape_and_node_utf8_replacement():
    replacement_hash = hashlib.sha256("�".encode()).hexdigest()
    for codepoint in range(0xD800, 0xE000):
        assert stringify(chr(codepoint)) == f'"\\u{codepoint:04x}"'
        assert text_hash(chr(codepoint)) == replacement_hash
