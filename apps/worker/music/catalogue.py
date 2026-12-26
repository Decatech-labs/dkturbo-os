"""Generate a private JSONL manifest from trusted files for one account (stdout)."""
import argparse
import json
import sys
from pathlib import Path

from jobs import sha
from media import FORMATS, inspect
from providers import ACCOUNT, MAX, require


def entries(base, account, playlist=''):
    require(ACCOUNT.fullmatch(account) and base.resolve() == base and base.is_dir())
    for path in base.rglob('*'):
        if (path.suffix.lower() not in FORMATS or not path.is_file()
                or path.resolve() != path or not 0 < path.stat().st_size <= MAX):
            continue
        try:
            tags, _, _ = inspect(path, None, None)
            require(all(tags.get(key) for key in ('artist', 'album', 'title')))
        except Exception:
            print('Revisar etiquetas antes de ofrecer el archivo:', path.name, file=sys.stderr)
            continue
        entry = dict(account=account, license='own', file=str(path.relative_to(base)),
                     tags=tags, size=path.stat().st_size, sha256=sha(path), playlist=playlist)
        cover = path.with_name('cover.jpg')
        if cover.is_file() and cover.resolve() == cover and 0 < cover.stat().st_size <= 4194304:
            entry['cover'] = dict(file=str(cover.relative_to(base)), size=cover.stat().st_size,
                                  sha256=sha(cover))
        yield entry


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('account')
    parser.add_argument('--playlist', default='')
    args = parser.parse_args()
    for entry in entries(Path('/media/music/inbox/sources') / args.account, args.account, args.playlist):
        print(json.dumps(entry))
