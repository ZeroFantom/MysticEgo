"""Synthetic Timeweb snapshots. No requests, credentials or provider account."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

CHECK = Path(__file__).with_name('check_ips.py')
ONE = dict(id='first', ip='192.0.2.1', resource_id=10, resource_type='server')
EXTRA = dict(id='second', ip='192.0.2.2', resource_id=None, resource_type=None)


def snapshot(*ips, request=2):
    return json.dumps(dict(response_id=f'00000000-0000-4000-8000-{request:012d}',
                           meta={'total': len(ips)}, ips=ips))


class Inventory(unittest.TestCase):
    def check(self, before, after, code):
        with tempfile.TemporaryDirectory() as d:
            paths = [Path(d, 'before'), Path(d, 'after')]
            for path, data in zip(paths, (before, after)):
                path.write_text(data, encoding='utf-8')
            result = subprocess.run([sys.executable, '-B', str(CHECK), *paths],
                                    capture_output=True, text=True, timeout=5)
        self.assertEqual(result.returncode, code)
        self.assertEqual(result.stderr, '')
        self.assertEqual(result.stdout.strip(), ['unchanged', 'changed', 'unverified'][code])

    def test_complete_inventory(self):
        self.check(snapshot(request=1), snapshot(), 0)
        self.check(snapshot(ONE, EXTRA, request=1), snapshot(EXTRA, ONE), 0)

    def test_unattached_address_after_vps_deletion(self):
        self.check(snapshot(request=1), snapshot(EXTRA), 1)

    def test_changed_binding_or_replacement_with_same_count(self):
        for change in ({'id':'new'}, {'ip':'192.0.2.9'}, {'resource_id':20},
                       {'resource_id':None, 'resource_type':None}):
            self.check(snapshot(ONE, request=1), snapshot(ONE | change), 1)

    def test_missing_field_never_means_empty_inventory(self):
        for bad in [snapshot().replace('"ips"', '"floating_ips"'), '{}', 'null', '[]',
                    snapshot().replace('"ips": []', '"ips": null'), '{"error":"private"}',
                    snapshot().replace('"ips": []', '"ips": [{}], "ips": []')]:
            self.check(snapshot(request=1), bad, 2)
            self.check(bad, snapshot(request=1), 2)

    def test_partial_or_replayed_snapshot_is_unverified(self):
        self.check(snapshot(), snapshot(), 2)
        for bad in [snapshot().replace('"total": 0','"total": 1'),
                    snapshot().replace('"total": 0','"total": false'),
                    snapshot(ONE, ONE), snapshot({'id':'private'}), snapshot(ONE | {'ip':None}),
                    snapshot(ONE | {'resource_type':None}), snapshot(ONE | {'resource_id':False}),
                    snapshot(ONE | {'ip':'bad'}), snapshot()[:-1]]:
            self.check(snapshot(request=1), bad, 2)


if __name__ == '__main__':
    unittest.main()
