"""Hermetic smoke tests for Python examples.

These tests validate example modules without requiring live Stellar Testnet
RPC access or real private keys.
"""

from __future__ import annotations

import hashlib
import importlib.util
import sys
from pathlib import Path

EXAMPLES_DIR = Path(__file__).resolve().parent


def _load_module(name: str, filename: str):
    path = EXAMPLES_DIR / filename
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise ImportError(f"Unable to load example module: {path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def test_arbitrator_commit_reveal_hash_matches_shared_vector():
    """Verify the commit hash helper matches the shared test vector."""
    module = _load_module("arbitrator_commit_reveal", "arbitrator_commit_reveal.py")

    # Shared test vector: deterministic secret + salt.
    secret = "test-secret"
    salt = "test-salt"
    expected = hashlib.sha256(f"{secret}:{salt}".encode("utf-8")).hexdigest()

    hash_fn = getattr(module, "compute_commit_hash", None) or getattr(
        module, "commit_hash", None
    )
    assert hash_fn is not None, "arbitrator_commit_reveal.py must expose a commit hash helper"

    try:
        actual = hash_fn(secret, salt)
    except TypeError:
        actual = hash_fn(f"{secret}:{salt}")

    assert actual == expected
