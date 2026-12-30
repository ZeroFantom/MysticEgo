"""Compare two complete GET /api/v1/floating-ips responses offline.

An unchanged list is not proof of stopped billing. Never print account data.
"""
import ipaddress
import json
import sys
from uuid import UUID


def unique_object(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError
    return obj


def identifier(value):
    if not isinstance(value, str) or not value.strip() or value != value.strip():
        raise ValueError
    return value


def inventory(path):
    limit = 8 * 1024 * 1024
    with open(path, 'rb') as stream:
        raw = stream.read(limit + 1)
    if len(raw) > limit:
        raise ValueError
    data = json.loads(raw.decode('utf-8'), object_pairs_hook=unique_object)
    request = UUID(identifier(data['response_id']))
    rows, total = data['ips'], data['meta']['total']
    if not isinstance(rows, list) or type(total) is not int or len(rows) != total:
        raise ValueError
    records = {}
    for row in rows:
        key = identifier(row['id'])
        if key in records:
            raise ValueError
        address = ipaddress.ip_address(identifier(row['ip']))
        kind, owner = row['resource_type'], row['resource_id']
        if kind is not None or owner is not None:
            if kind not in ('server', 'balancer', 'database', 'network'):
                raise ValueError
            if type(owner) is not int:
                identifier(owner)
        records[key] = (address, kind, owner)
    return request, records


def compare(paths):
    try:
        first, second = paths
        previous, before = inventory(first)
        current, after = inventory(second)
        if previous == current:
            return 2
        return 0 if before == after else 1
    except (OSError, KeyError, TypeError, ValueError, RecursionError):
        return 2


if __name__ == '__main__':
    status = compare(sys.argv[1:])
    print(('unchanged', 'changed', 'unverified')[status])
    sys.exit(status)
