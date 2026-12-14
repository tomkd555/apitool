"""Print the reasons that the generated Python validators give as JSON.

Reads from stdin a list of jobs, each an endpoint and its case files, and prints per job one array per
case file, which holds for each case the list of reasons that ``check`` raises: an empty list for an
accepted input.

Usage: python scripts/verdicts_python.py <generated dir> < jobs.json
"""

import importlib
import json
import sys
from pathlib import Path

from pydantic import ValidationError


def main(directory: str) -> None:
    sys.path.insert(0, directory)
    verdicts = []
    for job in json.loads(sys.stdin.buffer.read()):
        module = importlib.import_module(
            job["endpoint"].replace(".", "_") + "_validator"
        )
        files = []
        for file in job["files"]:
            found = []
            for entry in json.loads(Path(file).read_text(encoding="utf-8")):
                try:
                    module.check(entry["input"])
                    found.append([])
                except ValidationError as error:
                    found.append(module.reasons(error))
            files.append(found)
        verdicts.append(files)
    print(json.dumps(verdicts))


if __name__ == "__main__":
    main(sys.argv[1])
