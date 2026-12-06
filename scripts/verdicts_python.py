"""Print the verdicts of the generated Python validators as JSON.

Reads from stdin a list of jobs, each an endpoint and its case files, and prints per job one array
of booleans per case file.

Usage: python scripts/verdicts_python.py <generated dir> < jobs.json
"""

import importlib
import json
import sys
from pathlib import Path


def main(directory: str) -> None:
    sys.path.insert(0, directory)
    verdicts = []
    for job in json.loads(sys.stdin.buffer.read()):
        module = importlib.import_module(job["endpoint"].replace(".", "_") + "_validator")
        verdicts.append(
            [
                [module.validate(entry["input"]) for entry in json.loads(Path(file).read_text(encoding="utf-8"))]
                for file in job["files"]
            ]
        )
    print(json.dumps(verdicts))


if __name__ == "__main__":
    main(sys.argv[1])
