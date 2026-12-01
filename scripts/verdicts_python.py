"""Print the verdicts of a generated Python validator as JSON: one array of booleans per case file.

Usage: python scripts/verdicts_python.py <generated dir> <endpoint> <cases.json>...
"""

import importlib
import json
import sys
from pathlib import Path


def main(argv: list[str]) -> None:
    directory, endpoint, *case_files = argv
    sys.path.insert(0, directory)
    module = importlib.import_module(endpoint.replace(".", "_") + "_validator")
    verdicts = [
        [module.validate(entry["input"]) for entry in json.loads(Path(file).read_text(encoding="utf-8"))]
        for file in case_files
    ]
    print(json.dumps(verdicts))


if __name__ == "__main__":
    main(sys.argv[1:])
