#!/usr/bin/env python3
"""Install only this reviewed skill into an explicit project; no global config."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import sys

PACKAGE = Path(__file__).resolve().parents[1]
FILES = (
    'SKILL.md', 'agents/openai.yaml', 'references/first-session.md',
    'examples/case.json', 'examples/sources/memory.txt',
    'examples/sources/register.txt', 'scripts/install.py',
    'scripts/prepare_example.py',
)


def checked_path(value):
    path = Path(os.path.abspath(os.path.expanduser(value)))
    for component in (path, *path.parents):
        if component.is_symlink():
            raise ValueError('Symbolic-link destination refused')
    return path


def read_files(root, paths):
    result = {}
    for relative in paths:
        source = root / relative
        if any(part.is_symlink() for part in (source, *source.parents)):
            raise ValueError('Symbolic-link source refused')
        result[relative] = source.read_bytes()
    return result


def write_new(destination, files):
    # Preflight reads finish before writing; an existing destination is preserved.
    destination = checked_path(str(destination))
    destination.mkdir(parents=True, exist_ok=False)
    try:
        for relative, data in files.items():
            target = destination / relative
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
        for relative, data in files.items():
            if (destination / relative).read_bytes() != data:
                raise ValueError('Copy readback failed')
    except Exception:
        shutil.rmtree(destination)
        raise


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--project', required=True, help='Existing isolated project directory')
    parser.add_argument('--client', required=True, choices=['codex', 'claude'])
    args = parser.parse_args()
    project = checked_path(args.project)
    if not project.is_dir():
        raise ValueError('Project directory must already exist')
    prefix = '.agents' if args.client == 'codex' else '.claude'
    destination = project / prefix / 'skills' / 'family-mind'
    files = read_files(PACKAGE, FILES)
    write_new(destination, files)
    print(json.dumps({'installed': str(destination), 'files': len(files),
                      'entry_sha256': hashlib.sha256(files['SKILL.md']).hexdigest()}, ensure_ascii=False))


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError) as error:
        print(f'Installation stopped: {error}', file=sys.stderr)
        sys.exit(1)
