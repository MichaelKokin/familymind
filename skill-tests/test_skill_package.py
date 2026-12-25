"""Exercise the documented installation and first-run commands without an agent/network."""
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
PACKAGE = ROOT / 'skills' / 'family-mind'


class SkillPackageTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='familymind-skill-test-')
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name).resolve()
        self.project = self.base / 'project'
        self.project.mkdir()
        self.env = {**os.environ, 'PYTHONDONTWRITEBYTECODE': '1'}

    def command(self, script, *args, success=True):
        result = subprocess.run([sys.executable, str(script), *map(str, args)],
                                cwd=self.base, env=self.env, capture_output=True, text=True)
        if success:
            self.assertEqual(result.returncode, 0, result.stderr)
        else:
            self.assertNotEqual(result.returncode, 0, result.stdout)
        return result

    def install(self, client='codex', source=PACKAGE):
        self.command(source / 'scripts/install.py', '--client', client, '--project', self.project)
        return self.project / ('.agents' if client == 'codex' else '.claude') / 'skills/family-mind'

    def test_both_clients_receive_self_contained_entrypoint(self):
        for client in ('codex', 'claude'):
            installed = self.install(client)
            for entry in installed.rglob('*'):
                if entry.is_file():
                    self.assertEqual(entry.read_bytes(), (PACKAGE / entry.relative_to(installed)).read_bytes())
            text = (installed / 'SKILL.md').read_text()
            self.assertTrue(text.startswith('---\nname: family-mind\n'))
            for relative in re.findall(r'\]\(([^)]+)\)', text):
                self.assertTrue((installed / relative).is_file(), relative)
            self.assertEqual(len([p for p in installed.rglob('*') if p.is_file()]), 8)

    def test_first_run_from_installed_entrypoint_preserves_originals(self):
        installed = self.install()
        output = self.base / 'example run'
        self.command(installed / 'scripts/prepare_example.py', '--out', output)
        manifest = json.loads((output / 'MANIFEST.json').read_text())
        self.assertFalse(manifest['searchPerformed'])
        for name, digest in manifest['files'].items():
            actual = (output / name).read_bytes()
            self.assertEqual(actual, (PACKAGE / 'examples' / name).read_bytes())
            self.assertEqual(hashlib.sha256(actual).hexdigest(), digest)
        case = json.loads((output / 'case.json').read_text())
        people = {person['id'] for person in case['people']}
        self.assertIn(case['centerPersonId'], people)
        for claim in case['claims']:
            self.assertIn(claim['subjectId'], people)
        for source in case['sources']:
            self.assertTrue((output / source['path']).is_file())

    def test_reinstall_preserves_user_modified_skill(self):
        installed = self.install()
        entry = installed / 'SKILL.md'
        entry.write_text('user changes')
        self.command(PACKAGE / 'scripts/install.py', '--client', 'codex', '--project', self.project, success=False)
        self.assertEqual(entry.read_text(), 'user changes')

    def test_example_refuses_existing_output(self):
        installed = self.install()
        output = self.base / 'existing'
        output.mkdir()
        sentinel = output / 'original.txt'
        sentinel.write_bytes(b'preserve')
        self.command(installed / 'scripts/prepare_example.py', '--out', output, success=False)
        self.assertEqual(list(output.iterdir()), [sentinel])
        self.assertEqual(sentinel.read_bytes(), b'preserve')

    def test_installer_refuses_symlink_destination(self):
        outside = self.base / 'outside'
        outside.mkdir()
        (self.project / '.agents').symlink_to(outside, target_is_directory=True)
        self.command(PACKAGE / 'scripts/install.py', '--client', 'codex', '--project', self.project, success=False)
        self.assertEqual(list(outside.iterdir()), [])

    def test_example_refuses_symlink_parent(self):
        installed = self.install()
        outside = self.base / 'outside'
        outside.mkdir()
        link = self.base / 'link'
        link.symlink_to(outside, target_is_directory=True)
        self.command(installed / 'scripts/prepare_example.py', '--out', link / 'run', success=False)
        self.assertEqual(list(outside.iterdir()), [])

    def test_partial_package_does_not_install(self):
        broken = self.base / 'broken'
        shutil.copytree(PACKAGE, broken)
        (broken / 'references/first-session.md').unlink()
        self.command(broken / 'scripts/install.py', '--client', 'codex', '--project', self.project, success=False)
        self.assertFalse((self.project / '.agents').exists())

    def test_packaging_excludes_unexpected_files(self):
        source = self.base / 'source'
        shutil.copytree(PACKAGE, source)
        (source / 'unreviewed-note.txt').write_text('must not ship')
        installed = self.install(source=source)
        self.assertFalse((installed / 'unreviewed-note.txt').exists())

    def test_symlink_source_is_not_copied(self):
        source = self.base / 'source'
        shutil.copytree(PACKAGE, source)
        entry = source / 'examples/sources/memory.txt'
        entry.unlink()
        entry.symlink_to(PACKAGE / 'examples/sources/memory.txt')
        self.command(source / 'scripts/install.py', '--client', 'codex', '--project', self.project, success=False)
        self.assertFalse((self.project / '.agents').exists())


if __name__ == '__main__':
    unittest.main()
