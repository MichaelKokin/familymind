#!/usr/bin/env python3
"""Copy the bundled synthetic example. Does not search or run a model."""
import argparse
import hashlib
import json
from pathlib import Path
import sys

sys.dont_write_bytecode = True
from install import PACKAGE, read_files, write_new


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--out', required=True, help='New directory for synthetic output only')
    args = parser.parse_args()
    files = read_files(PACKAGE / 'examples', ('case.json', 'sources/memory.txt', 'sources/register.txt'))
    case = json.loads(files['case.json'])
    if case.get('synthetic') is not True or case.get('format') != 'familymind-skill-example-v1':
        raise ValueError('Only the bundled synthetic example is supported')
    sources = {source['path'] for source in case['sources']}
    if sources != set(files) - {'case.json'}:
        raise ValueError('Example sources do not match packaged originals')
    manifest = {'synthetic': True, 'searchPerformed': False,
                'files': {name: hashlib.sha256(data).hexdigest() for name, data in files.items()}}
    files['MANIFEST.json'] = (json.dumps(manifest, ensure_ascii=False, indent=2) + '\n').encode()
    write_new(Path(args.out).expanduser(), files)
    print('Synthetic example prepared; search not started. Read case.json and sources/ with SKILL.md.')


if __name__ == '__main__':
    try:
        main()
    except (OSError, ValueError, KeyError) as error:
        print(f'Example stopped: {error}', file=sys.stderr)
        sys.exit(1)
