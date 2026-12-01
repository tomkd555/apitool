"""Write the mutants of a finished mutmut run as JSON: the file, the line and whether a test detected it.

Usage: python scripts/mutmut_lines.py <output.json>

Run it in the directory where ``mutmut run`` ran. mutmut keeps each mutant as a copy of its
function in ``mutants/<module>.py``; the line of a mutant is the first line where that copy
differs from the copy of the original function.
"""

import ast
import json
import sys
from pathlib import Path

DETECTED = {1, 3, 24, -24, 36, 37, 152, 255}
NOT_DETECTED = {0, 5, 33}


def function_lines(source: str) -> dict[str, int]:
    """Return the line of each ``def`` in ``source``, keyed by ``name`` or ``Class.name``."""
    lines: dict[str, int] = {}
    for node in ast.parse(source).body:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            lines[node.name] = node.lineno
        elif isinstance(node, ast.ClassDef):
            for member in node.body:
                if isinstance(member, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    lines[f"{node.name}.{member.name}"] = member.lineno
    return lines


def original_name(mangled: str) -> str:
    """Turn ``x__integer`` into ``_integer`` and ``xǁInputǁ_rules`` into ``Input._rules``."""
    if mangled.startswith("xǁ"):
        return ".".join(mangled[2:].split("ǁ"))
    return mangled[2:]


def body(lines: list[str], span: list[int], name: str) -> list[str]:
    """Return the lines of one function copy, without leading blank lines and with its own name removed."""
    copy = lines[span[0] - 1 : span[1]]
    while copy and copy[0].strip() == "":
        copy = copy[1:]
    return [line.replace(name, "") for line in copy]


def main(output: str) -> None:
    mutants = []
    for meta_path in sorted(Path("mutants").glob("*.py.meta")):
        module_path = Path(meta_path.name[: -len(".meta")])
        exit_codes = json.loads(meta_path.read_text(encoding="utf-8"))["exit_code_by_key"]
        spans = json.loads(Path(f"mutants/{module_path}.spans").read_text(encoding="utf-8"))["spans"]
        mutated = Path(f"mutants/{module_path}").read_text(encoding="utf-8").splitlines()
        defs = function_lines(module_path.read_text(encoding="utf-8"))
        for key, exit_code in exit_codes.items():
            if exit_code not in DETECTED and exit_code not in NOT_DETECTED:
                continue
            name = key.split(".", 1)[1]
            mangled = name.rsplit("__mutmut_", 1)[0]
            original = body(mutated, spans[f"{mangled}__mutmut_orig"], f"{mangled}__mutmut_orig")
            mutant = body(mutated, spans[name], name)
            offset = next((index for index, (a, b) in enumerate(zip(original, mutant)) if a != b), 0)
            mutants.append(
                {"file": module_path.as_posix(), "line": defs[original_name(mangled)] + offset, "detected": exit_code in DETECTED}
            )
    Path(output).write_text(json.dumps(mutants), encoding="utf-8")


if __name__ == "__main__":
    main(sys.argv[1])
