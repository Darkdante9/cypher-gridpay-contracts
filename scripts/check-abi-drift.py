#!/usr/bin/env python3
"""Soroban contract ABI/spec snapshot & breaking-change drift gate.

Compares live Soroban contract interfaces (`payment`, `escrow`, `refund`, `admin`)
against committed canonical ABI snapshots in `core/abi/*.spec.json` and
`orchestrator/abi/admin.spec.json`.

Modes:
  - `--mode source` (default): Extracts `#[contractimpl]` public functions and
    `#[contracttype]` structs/enums deterministically from Rust sources without
    requiring a full WASM build.
  - `--mode wasm`: Invokes `stellar contract inspect --wasm <path> --output json-formatted`
    on built WASM binaries and normalizes entries canonically by symbol name.

Exit codes:
  0  Snapshots match with zero drift (or `--update` succeeded / breaking explicitly allowed
     with updated snapshot).
  1  Additive ABI drift detected (snapshot needs regeneration via `--update`).
  2  Breaking ABI drift detected (removed/renamed function, parameter/return type change,
     removed/changed struct field or enum variant). Requires explicit `--allow-breaking`
     (driven by the `breaking-abi` PR label in CI) plus snapshot update.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent

CONTRACTS: list[dict[str, str]] = [
    {
        "name": "payment",
        "src": "core/contracts/payment/src",
        "wasm": "core/target/wasm32v1-none/release/payment.wasm",
        "snapshot": "core/abi/payment.spec.json",
    },
    {
        "name": "escrow",
        "src": "core/contracts/escrow/src",
        "wasm": "core/target/wasm32v1-none/release/escrow.wasm",
        "snapshot": "core/abi/escrow.spec.json",
    },
    {
        "name": "refund",
        "src": "core/contracts/refund/src",
        "wasm": "core/target/wasm32v1-none/release/refund.wasm",
        "snapshot": "core/abi/refund.spec.json",
    },
    {
        "name": "admin",
        "src": "orchestrator/contracts/admin/src",
        "wasm": "orchestrator/target/wasm32v1-none/release/admin.wasm",
        "snapshot": "orchestrator/abi/admin.spec.json",
    },
]

TEST_MOD_RE = re.compile(r"#\[cfg\(test\)\]\s*mod\s+[a-zA-Z0-9_]+\s*\{")
CONTRACTIMPL_RE = re.compile(
    r"#\[contractimpl\](?:\s*#\[[^\]]*\])*\s*impl\s+[A-Za-z0-9_]+\s*\{"
)
PUB_FN_RE = re.compile(
    r"pub\s+fn\s+([a-zA-Z0-9_]+)\s*\(([^)]*)\)\s*(?:->\s*([^{]+?))?\s*\{"
)
CONTRACTTYPE_RE = re.compile(
    r"#\[contracttype\](?:\s*#\[[^\]]*\])*\s*pub\s+(struct|enum)\s+([A-Za-z0-9_]+)\s*\{"
)
STRUCT_FIELD_RE = re.compile(r"^pub\s+([a-zA-Z0-9_]+)\s*:\s*([^,]+),?$")
ENUM_VARIANT_RE = re.compile(
    r"^([A-Za-z0-9_]+)(?:\(([^)]*)\))?(?:\s*=\s*([0-9]+))?,?$"
)


def _extract_balanced_body(text: str, start: int) -> str:
    depth = 1
    pos = start
    length = len(text)
    while pos < length and depth > 0:
        ch = text[pos]
        if ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
        pos += 1
    return text[start : max(start, pos - 1)]


def _split_params(raw_params: str) -> list[dict[str, str]]:
    if not raw_params.strip():
        return []
    parts: list[str] = []
    cur: list[str] = []
    angle = 0
    for ch in raw_params:
        if ch in "<(":
            angle += 1
        elif ch in ">)":
            angle -= 1
        if ch == "," and angle == 0:
            item = re.sub(r"\s+", " ", "".join(cur)).strip()
            if item:
                parts.append(item)
            cur = []
        else:
            cur.append(ch)
    tail = re.sub(r"\s+", " ", "".join(cur)).strip()
    if tail:
        parts.append(tail)

    parsed: list[dict[str, str]] = []
    for part in parts:
        m = re.match(r"^([a-zA-Z0-9_]+)\s*:\s*(.+)$", part)
        if not m:
            continue
        pname, ptype = m.group(1).strip(), m.group(2).strip()
        if pname == "env" and ptype == "Env":
            continue
        parsed.append({"name": pname, "type": ptype})
    return parsed


def extract_spec_from_source(contract_name: str, src_dir: Path) -> dict[str, Any]:
    functions: dict[str, dict[str, Any]] = {}
    types: dict[str, dict[str, Any]] = {}

    rs_files = sorted(
        p for p in src_dir.rglob("*.rs") if "test" not in p.name.lower()
    )

    for rs_file in rs_files:
        text = rs_file.read_text(encoding="utf-8")
        m_test = TEST_MOD_RE.search(text)
        if m_test:
            text = text[: m_test.start()]

        for im in CONTRACTIMPL_RE.finditer(text):
            body = _extract_balanced_body(text, im.end())
            for fm in PUB_FN_RE.finditer(body):
                fn_name = fm.group(1).strip()
                params = _split_params(fm.group(2))
                ret_type = (
                    re.sub(r"\s+", " ", fm.group(3)).strip() if fm.group(3) else "()"
                )
                functions[fn_name] = {
                    "name": fn_name,
                    "inputs": params,
                    "output": ret_type,
                }

        for tm in CONTRACTTYPE_RE.finditer(text):
            kind = tm.group(1)
            tname = tm.group(2)
            body = _extract_balanced_body(text, tm.end())
            members: list[dict[str, Any]] = []
            for raw_line in body.splitlines():
                clean = re.sub(r"//.*$", "", raw_line).strip()
                if not clean or clean.startswith("#"):
                    continue
                if kind == "struct":
                    sf = STRUCT_FIELD_RE.match(clean)
                    if sf:
                        members.append(
                            {
                                "name": sf.group(1).strip(),
                                "type": re.sub(r"\s+", " ", sf.group(2)).strip(),
                            }
                        )
                else:
                    ev = ENUM_VARIANT_RE.match(clean)
                    if ev:
                        entry: dict[str, Any] = {"name": ev.group(1).strip()}
                        if ev.group(2):
                            entry["payload"] = re.sub(r"\s+", " ", ev.group(2)).strip()
                        if ev.group(3):
                            entry["value"] = int(ev.group(3))
                        members.append(entry)
            types[tname] = {"name": tname, "kind": kind, "members": members}

    return {
        "schema_format": "cypher-gridpay-soroban-abi-v1",
        "contract": contract_name,
        "functions": [functions[k] for k in sorted(functions)],
        "types": [types[k] for k in sorted(types)],
    }


def extract_spec_from_wasm(contract_name: str, wasm_path: Path) -> dict[str, Any]:
    if not wasm_path.exists():
        raise FileNotFoundError(f"WASM artifact not found: {wasm_path}")

    proc = subprocess.run(
        [
            "stellar",
            "contract",
            "inspect",
            "--wasm",
            str(wasm_path),
            "--output",
            "json-formatted",
        ],
        capture_output=True,
        text=True,
        check=True,
    )
    raw_entries = json.loads(proc.stdout)
    functions: list[dict[str, Any]] = []
    types: list[dict[str, Any]] = []

    for entry in raw_entries if isinstance(raw_entries, list) else []:
        if "function" in entry:
            fn = entry["function"]
            functions.append(
                {
                    "name": fn["name"],
                    "inputs": [
                        {"name": i["name"], "type": str(i.get("value", i.get("type", "")))}
                        for i in fn.get("inputs", [])
                    ],
                    "output": str(fn.get("outputs", ["()"])),
                }
            )
        elif "struct" in entry:
            st = entry["struct"]
            types.append(
                {
                    "name": st["name"],
                    "kind": "struct",
                    "members": [
                        {"name": f["name"], "type": str(f.get("value", f.get("type", "")))}
                        for f in st.get("fields", [])
                    ],
                }
            )
        elif "union" in entry or "enum" in entry:
            en = entry.get("union") or entry["enum"]
            types.append(
                {
                    "name": en["name"],
                    "kind": "enum",
                    "members": [
                        {"name": c["name"]} for c in en.get("cases", [])
                    ],
                }
            )

    functions.sort(key=lambda item: item["name"])
    types.sort(key=lambda item: item["name"])
    return {
        "schema_format": "cypher-gridpay-soroban-abi-v1",
        "contract": contract_name,
        "functions": functions,
        "types": types,
    }


def diff_specs(
    expected: dict[str, Any], actual: dict[str, Any]
) -> tuple[list[str], list[str]]:
    """Return `(breaking_changes, additive_changes)` between expected and actual specs."""
    breaking: list[str] = []
    additive: list[str] = []
    contract = expected.get("contract", actual.get("contract", "unknown"))

    exp_fns = {f["name"]: f for f in expected.get("functions", [])}
    act_fns = {f["name"]: f for f in actual.get("functions", [])}

    for name in sorted(exp_fns):
        if name not in act_fns:
            breaking.append(f"[{contract}] removed function `{name}`")
            continue
        ef, af = exp_fns[name], act_fns[name]
        if ef.get("inputs") != af.get("inputs"):
            breaking.append(
                f"[{contract}] changed parameters on `{name}`: "
                f"expected {ef.get('inputs')} != actual {af.get('inputs')}"
            )
        if ef.get("output") != af.get("output"):
            breaking.append(
                f"[{contract}] changed return type on `{name}`: "
                f"expected `{ef.get('output')}` != actual `{af.get('output')}`"
            )

    for name in sorted(act_fns):
        if name not in exp_fns:
            additive.append(f"[{contract}] added function `{name}`")

    exp_types = {t["name"]: t for t in expected.get("types", [])}
    act_types = {t["name"]: t for t in actual.get("types", [])}

    for name in sorted(exp_types):
        if name not in act_types:
            breaking.append(f"[{contract}] removed contracttype `{name}`")
            continue
        et, at = exp_types[name], act_types[name]
        if et.get("kind") != at.get("kind"):
            breaking.append(
                f"[{contract}] changed kind of `{name}`: {et.get('kind')} -> {at.get('kind')}"
            )
            continue
        em_by_name = {m["name"]: m for m in et.get("members", [])}
        am_by_name = {m["name"]: m for m in at.get("members", [])}
        for mname, em in em_by_name.items():
            if mname not in am_by_name:
                breaking.append(
                    f"[{contract}] removed member `{name}.{mname}`"
                )
            elif am_by_name[mname] != em:
                breaking.append(
                    f"[{contract}] modified member `{name}.{mname}`: "
                    f"{em} -> {am_by_name[mname]}"
                )
        for mname in sorted(am_by_name):
            if mname not in em_by_name:
                if et.get("kind") == "struct":
                    breaking.append(
                        f"[{contract}] added struct field `{name}.{mname}` (layout change)"
                    )
                else:
                    additive.append(
                        f"[{contract}] added enum variant `{name}::{mname}`"
                    )

    for name in sorted(act_types):
        if name not in exp_types:
            additive.append(f"[{contract}] added contracttype `{name}`")

    return breaking, additive


def run_self_test() -> int:
    baseline = {
        "schema_format": "cypher-gridpay-soroban-abi-v1",
        "contract": "payment",
        "functions": [
            {
                "name": "create_payment",
                "inputs": [
                    {"name": "customer", "type": "Address"},
                    {"name": "amount", "type": "i128"},
                ],
                "output": "Result<u64, Error>",
            }
        ],
        "types": [
            {
                "name": "PaymentStatus",
                "kind": "enum",
                "members": [{"name": "Pending"}, {"name": "Completed"}],
            }
        ],
    }

    # 1. Identical spec -> zero drift
    b, a = diff_specs(baseline, baseline)
    assert not b and not a, f"expected clean diff, got {b}, {a}"

    # 2. Parameter type mutation -> breaking change detected
    mutated = json.loads(json.dumps(baseline))
    mutated["functions"][0]["inputs"][1]["type"] = "u128"
    b, a = diff_specs(baseline, mutated)
    assert len(b) == 1 and "changed parameters" in b[0], f"expected breaking diff, got {b}"

    # 3. Additive function + enum variant -> additive only
    extended = json.loads(json.dumps(baseline))
    extended["functions"].append({"name": "get_version", "inputs": [], "output": "u32"})
    extended["types"][0]["members"].append({"name": "Refunded"})
    b, a = diff_specs(baseline, extended)
    assert not b and len(a) == 2, f"expected 2 additive diffs, got b={b} a={a}"

    print("check-abi-drift.py self-test passed.")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="Soroban contract ABI drift checker")
    parser.add_argument(
        "--mode",
        choices=("source", "wasm"),
        default="source",
        help="Spec extraction backend (default: source)",
    )
    parser.add_argument(
        "--update",
        action="store_true",
        help="Regenerate committed ABI snapshot files in place",
    )
    parser.add_argument(
        "--allow-breaking",
        action="store_true",
        help="Allow breaking ABI changes (used when PR carries `breaking-abi` label)",
    )
    parser.add_argument(
        "--self-test",
        action="store_true",
        help="Run built-in unit assertions verifying breaking & additive diff detection",
    )
    args = parser.parse_args()

    if args.self_test:
        return run_self_test()

    all_breaking: list[str] = []
    all_additive: list[str] = []

    for contract in CONTRACTS:
        name = contract["name"]
        snapshot_path = REPO_ROOT / contract["snapshot"]

        if args.mode == "wasm":
            actual = extract_spec_from_wasm(name, REPO_ROOT / contract["wasm"])
        else:
            actual = extract_spec_from_source(name, REPO_ROOT / contract["src"])

        if args.update:
            snapshot_path.parent.mkdir(parents=True, exist_ok=True)
            snapshot_path.write_text(
                json.dumps(actual, indent=2) + "\n", encoding="utf-8"
            )
            print(f"Updated ABI snapshot: {contract['snapshot']}")
            continue

        if not snapshot_path.exists():
            all_breaking.append(
                f"[{name}] missing checked-in ABI snapshot: {contract['snapshot']}"
            )
            continue

        expected = json.loads(snapshot_path.read_text(encoding="utf-8"))
        breaking, additive = diff_specs(expected, actual)
        all_breaking.extend(breaking)
        all_additive.extend(additive)

    if args.update:
        return 0

    if all_breaking:
        print("BREAKING ABI CHANGES DETECTED:", file=sys.stderr)
        for item in all_breaking:
            print(f"  - {item}", file=sys.stderr)
        if not args.allow_breaking:
            print(
                "\nBreaking ABI changes require the `breaking-abi` PR label "
                "(or major schema bump) and updated ABI snapshots (`--update`).",
                file=sys.stderr,
            )
            return 2

    if all_additive:
        print("ADDITIVE ABI CHANGES DETECTED (snapshots out of date):", file=sys.stderr)
        for item in all_additive:
            print(f"  + {item}", file=sys.stderr)
        print(
            "\nRun `python3 scripts/check-abi-drift.py --update` and commit the updated snapshots.",
            file=sys.stderr,
        )
        return 1

    print("Soroban ABI snapshot check passed: all 4 contracts match committed specs.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
