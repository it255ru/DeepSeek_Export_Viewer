#!/usr/bin/env python3
"""
Метаданные архивов выгрузки DeepSeek (data/*.zip) и поиск дублей чатов.

Спецификация: docs/adr/0001-data-archives-metadata-and-duplicates.md
Архивы читаются без распаковки (zipfile), по умолчанию из data/, результат — в data/meta/:
  archives.json  — сводка по каждому архиву
  chats.jsonl    — по строке на уникальный чат (id)
  duplicates.md  — отчёт: дубли, дописанные версии, конфликты, совпадения заголовков

Запуск:
  python3 archives.py scan
  python3 archives.py duplicates
  python3 archives.py scan --data-dir data --out data/meta
"""

import argparse
import hashlib
import json
import os
import re
import sys
import zipfile
from collections import Counter
from datetime import datetime, timezone

# Каталог скрипта — все относительные пути считаются от него (как в convert.py)
script_dir = os.path.dirname(os.path.abspath(__file__))

DEFAULT_DATA_DIR = 'data'
DEFAULT_OUT_DIR = os.path.join('data', 'meta')
SCHEMA_VERSION = 1

# Сессия: chat_sessions/<uuid>.json
SESSION_RE = re.compile(r'^chat_sessions/([0-9a-fA-F-]{36})\.json$')

# Поля, не относящиеся к содержимому чата (ADR-0001, раздел 3)
DROP_MESSAGE_FIELDS = ('accumulated_token_usage',)
DROP_FRAGMENT_FIELDS = ('elapsed_secs',)
DROP_FILE_FIELDS = ('export_path',)
DROP_RESULT_FIELDS = ('signature',)

STATUSES = ('duplicate', 'extended', 'conflict', 'content-copy', 'unique')


def rel_path(path):
    """Путь относительно каталога скрипта — для читаемых сообщений."""
    try:
        return os.path.relpath(path, script_dir)
    except ValueError:
        return path


def now_iso():
    return datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b''):
            h.update(chunk)
    return h.hexdigest()


class ZipSource:
    """Архив .zip: читаем члены по требованию, без распаковки."""

    def __init__(self, path):
        self.path = path
        self._zip = zipfile.ZipFile(path)
        self._names = list(self._zip.namelist())

    def names(self):
        return self._names

    def read(self, name):
        return self._zip.read(name)

    def close(self):
        self._zip.close()


class DirSource:
    """Распакованный каталог с той же структурой (manifest.json + chat_sessions/)."""

    def __init__(self, path):
        self.path = path
        self._names = []
        for root, _dirs, files in os.walk(path):
            for name in files:
                full = os.path.join(root, name)
                self._names.append(os.path.relpath(full, path).replace(os.sep, '/'))

    def names(self):
        return self._names

    def read(self, name):
        with open(os.path.join(self.path, name.replace('/', os.sep)), 'rb') as f:
            return f.read()

    def close(self):
        pass


def find_sources(data_dir):
    """data/*.zip + распакованные каталоги с manifest.json. data/meta не попадает."""
    sources = []
    if not os.path.isdir(data_dir):
        return sources
    for name in sorted(os.listdir(data_dir)):
        full = os.path.join(data_dir, name)
        if name.lower().endswith('.zip') and os.path.isfile(full):
            sources.append((name, ZipSource(full), full))
        elif os.path.isdir(full) and os.path.isfile(os.path.join(full, 'manifest.json')):
            sources.append((name, DirSource(full), full))
    return sources


def normalize_messages(messages):
    """Убирает из messages эфемерные поля (ADR-0001, раздел 3)."""
    out = []
    for msg in messages or []:
        mm = {k: v for k, v in msg.items() if k not in DROP_MESSAGE_FIELDS}
        fragments = []
        for fr in msg.get('fragments') or []:
            ff = {k: v for k, v in fr.items() if k not in DROP_FRAGMENT_FIELDS}
            if isinstance(ff.get('files'), list):
                ff['files'] = [
                    {k: v for k, v in fi.items() if k not in DROP_FILE_FIELDS} if isinstance(fi, dict) else fi
                    for fi in ff['files']
                ]
            if isinstance(ff.get('results'), list):
                ff['results'] = [
                    {k: v for k, v in r.items() if k not in DROP_RESULT_FIELDS} if isinstance(r, dict) else r
                    for r in ff['results']
                ]
            fragments.append(ff)
        mm['fragments'] = fragments
        out.append(mm)
    return out


def content_hash(messages):
    """sha256 от канонического JSON нормализованных messages."""
    canon = json.dumps(normalize_messages(messages), ensure_ascii=False, sort_keys=True, separators=(',', ':'))
    return 'sha256:' + hashlib.sha256(canon.encode('utf-8')).hexdigest()


def _sorted_counter(counter):
    return dict(sorted(counter.items(), key=lambda kv: (-kv[1], str(kv[0]))))


def scan_archive(file_name, path, src):
    """Метаданные одного архива + сведения по каждой сессии."""
    names = src.names()
    name_set = set(names)

    manifest = {}
    if 'manifest.json' in name_set:
        manifest = json.loads(src.read('manifest.json').decode('utf-8'))
    user = {}
    if 'user.json' in name_set:
        user = json.loads(src.read('user.json').decode('utf-8'))

    attachment_files = sum(1 for n in names if '_files/' in n and not n.endswith('/'))

    sessions = {}
    fragment_types = Counter()
    message_statuses = Counter()
    attachment_refs = 0
    attachments_missing = 0

    for name in names:
        m = SESSION_RE.match(name)
        if not m:
            continue
        raw = json.loads(src.read(name).decode('utf-8'))
        sid = raw.get('id') or m.group(1)
        if sid != m.group(1):
            print('Предупреждение: id в %s (%s) не совпадает с именем файла' % (name, sid), file=sys.stderr)

        messages = raw.get('messages') or []
        images = 0
        refs_without_file = 0
        for msg in messages:
            message_statuses[msg.get('status')] += 1
            for fr in msg.get('fragments') or []:
                fragment_types[fr.get('type')] += 1
                if fr.get('type') != 'FILE':
                    continue
                for fi in fr.get('files') or []:
                    if not isinstance(fi, dict):
                        continue
                    attachment_refs += 1
                    export_path = fi.get('export_path')
                    if fi.get('is_image'):
                        images += 1
                        if not export_path or export_path not in name_set:
                            attachments_missing += 1
                            refs_without_file += 1
                    else:
                        # у не-картинок export_path в экспорте отсутствует — это норма
                        refs_without_file += 1

        sessions[sid] = {
            'id': sid,
            'title': raw.get('title'),
            'pinned': bool(raw.get('pinned')),
            'inserted_at': raw.get('inserted_at'),
            'updated_at': raw.get('updated_at'),
            'message_count': len(messages),
            'message_ids': [msg.get('id') for msg in messages],
            'content_hash': content_hash(messages),
            'has_thinking': any(bool(msg.get('thinking_enabled')) for msg in messages),
            'has_search': any(bool(msg.get('search_enabled')) for msg in messages),
            'images': images,
            'refs_without_file': refs_without_file,
        }

    inserted = [s['inserted_at'] for s in sessions.values() if s['inserted_at']]
    updated = [s['updated_at'] for s in sessions.values() if s['updated_at']]
    is_file = os.path.isfile(path)

    meta = {
        'file': file_name,
        'size_bytes': os.path.getsize(path) if is_file else None,
        'sha256': sha256_file(path) if is_file else None,
        'export_format_version': manifest.get('export_format_version'),
        'user_id': user.get('user_id'),
        'email': user.get('email'),
        'sessions': len(sessions),
        'messages': sum(s['message_count'] for s in sessions.values()),
        'attachment_files': attachment_files,
        'attachment_refs': attachment_refs,
        'attachments_missing': attachments_missing,
        'pinned_chats': sum(1 for s in sessions.values() if s['pinned']),
        'chats_with_thinking': sum(1 for s in sessions.values() if s['has_thinking']),
        'chats_with_search': sum(1 for s in sessions.values() if s['has_search']),
        'fragment_types': _sorted_counter(fragment_types),
        'message_statuses': _sorted_counter(message_statuses),
        'inserted_at_min': min(inserted) if inserted else None,
        'inserted_at_max': max(inserted) if inserted else None,
        'updated_at_min': min(updated) if updated else None,
        'updated_at_max': max(updated) if updated else None,
    }
    return meta, sessions


def is_prefix_chain(versions_sorted):
    """True, если каждая следующая версия строго длиннее и предыдущая — её префикс по id сообщений."""
    if len(versions_sorted) < 2:
        return False
    prev = None
    for _file, session in versions_sorted:
        if prev is not None:
            if session['message_count'] <= prev['message_count']:
                return False
            if prev['message_ids'] != session['message_ids'][:prev['message_count']]:
                return False
        prev = session
    return True


def build_chats(archives):
    """Объединяет сессии архивов по id и выставляет статусы (ADR-0001, раздел 4)."""
    by_id = {}
    for arch in archives:
        for sid, session in arch['sessions'].items():
            by_id.setdefault(sid, []).append((arch['meta']['file'], session))

    chats = []
    for sid in sorted(by_id):
        versions = by_id[sid]
        versions_sorted = sorted(versions, key=lambda v: (v[1]['updated_at'] or '', v[1]['message_count']))
        hashes = {v[1]['content_hash'] for v in versions}
        if len(hashes) == 1:
            status = 'duplicate' if len(versions) > 1 else 'unique'
        else:
            status = 'extended' if is_prefix_chain(versions_sorted) else 'conflict'
        active = versions_sorted[-1][1]  # актуальная версия: max(updated_at), затем max(message_count)
        chats.append({
            'id': sid,
            'title': active['title'],
            'pinned': active['pinned'],
            'has_thinking': active['has_thinking'],
            'has_search': active['has_search'],
            'inserted_at': active['inserted_at'],
            'updated_at': active['updated_at'],
            'message_count': active['message_count'],
            'content_hash': active['content_hash'],
            'status': status,
            'archives': [
                {
                    'file': file_name,
                    'message_count': session['message_count'],
                    'updated_at': session['updated_at'],
                    'content_hash': session['content_hash'],
                }
                for file_name, session in sorted(versions, key=lambda v: v[0])
            ],
            'attachments': {
                'images': active['images'],
                'refs_without_file': active['refs_without_file'],
            },
        })

    # content-copy: разные id с одинаковым содержимым → ручной разбор (канон не выбираем)
    by_hash = {}
    for chat in chats:
        by_hash.setdefault(chat['content_hash'], []).append(chat)
    for group in by_hash.values():
        if len({c['id'] for c in group}) > 1:
            for chat in group:
                if chat['status'] == 'unique':
                    chat['status'] = 'content-copy'
    return chats


def _short_hash(value):
    return value[:19] + '…' if value and len(value) > 19 else (value or '')


def build_duplicates_report(archives_meta, chats):
    counts = Counter(c['status'] for c in chats)
    lines = []
    lines.append('# Отчёт по дублям чатов')
    lines.append('')
    lines.append('Сгенерировано: ' + now_iso())
    lines.append('')
    lines.append('## Сводка')
    lines.append('')
    lines.append('| статус | чатов |')
    lines.append('|---|---|')
    for status in STATUSES:
        lines.append('| %s | %d |' % (status, counts.get(status, 0)))
    lines.append('')
    lines.append('Всего уникальных чатов: %d; архивов: %d.' % (len(chats), len(archives_meta)))
    lines.append('')
    lines.append('## Архивы')
    lines.append('')
    lines.append('| архив | сессий | сообщений | вложений |')
    lines.append('|---|---|---|---|')
    for arch in archives_meta:
        lines.append('| %s | %s | %s | %s |' % (
            arch.get('file'), arch.get('sessions'), arch.get('messages'), arch.get('attachment_files')))
    lines.append('')

    conflicts = [c for c in chats if c['status'] == 'conflict']
    lines.append('## conflict — ручной разбор: один id, содержимое расходится не по префиксу (%d)' % len(conflicts))
    lines.append('')
    for chat in conflicts:
        lines.append('- `%s` — %s' % (chat['id'], chat['title']))
        for arch in chat['archives']:
            lines.append('  - %s: %d сообщений, обновлён %s, хеш `%s`' % (
                arch['file'], arch['message_count'], arch['updated_at'], _short_hash(arch['content_hash'])))
    if not conflicts:
        lines.append('_нет_')
    lines.append('')

    copy_groups = {}
    for chat in chats:
        if chat['status'] == 'content-copy':
            copy_groups.setdefault(chat['content_hash'], []).append(chat)
    lines.append('## content-copy — ручной разбор: разные id, одинаковое содержимое (%d групп)' % len(copy_groups))
    lines.append('')
    for content_hash, group in sorted(copy_groups.items()):
        lines.append('- хеш `%s`:' % _short_hash(content_hash))
        for chat in sorted(group, key=lambda c: c['id']):
            lines.append('  - `%s` — %s (создан %s)' % (chat['id'], chat['title'], chat['inserted_at']))
    if not copy_groups:
        lines.append('_нет_')
    lines.append('')

    extended = [c for c in chats if c['status'] == 'extended']
    lines.append('## extended — дописанные версии: актуальная = последняя (%d)' % len(extended))
    lines.append('')
    for chat in extended:
        versions = ', '.join('%s: %d' % (a['file'], a['message_count']) for a in chat['archives'])
        lines.append('- `%s` — %s (%s; актуально %d сообщений)' % (
            chat['id'], chat['title'], versions, chat['message_count']))
    if not extended:
        lines.append('_нет_')
    lines.append('')

    by_title = {}
    for chat in chats:
        by_title.setdefault(chat['title'] or '', []).append(chat)
    collisions = {t: g for t, g in by_title.items() if len({c['id'] for c in g}) > 1}
    lines.append('## title-collision — одинаковые заголовки у разных чатов (НЕ дубли) (%d)' % len(collisions))
    lines.append('')
    for title in sorted(collisions):
        group = sorted(collisions[title], key=lambda c: c['id'])
        lines.append('- «%s»: %s' % (title, ', '.join('`%s`' % c['id'] for c in group)))
    if not collisions:
        lines.append('_нет_')
    lines.append('')

    duplicates = [c['id'] for c in chats if c['status'] == 'duplicate']
    lines.append('## duplicate — точные дубли: одинаковый id и content_hash (%d)' % len(duplicates))
    lines.append('')
    if duplicates:
        lines.append(', '.join('`%s`' % i for i in duplicates))
    else:
        lines.append('_нет_')
    lines.append('')
    return '\n'.join(lines)


def cmd_scan(args):
    data_dir = os.path.join(script_dir, args.data_dir)
    out_dir = os.path.join(script_dir, args.out)
    sources = find_sources(data_dir)
    if not sources:
        print('Ошибка: в %s нет архивов (*.zip)' % rel_path(data_dir), file=sys.stderr)
        return 1

    archives = []
    for file_name, src, path in sources:
        try:
            meta, sessions = scan_archive(file_name, path, src)
        finally:
            src.close()
        archives.append({'meta': meta, 'sessions': sessions})
        print('  %s: сессий %d, сообщений %d' % (file_name, meta['sessions'], meta['messages']), flush=True)

    chats = build_chats(archives)
    os.makedirs(out_dir, exist_ok=True)

    archives_path = os.path.join(out_dir, 'archives.json')
    with open(archives_path, 'w', encoding='utf-8') as f:
        json.dump({
            'schema': SCHEMA_VERSION,
            'generated_at': now_iso(),
            'archives': [a['meta'] for a in archives],
        }, f, ensure_ascii=False, indent=2)
        f.write('\n')

    chats_path = os.path.join(out_dir, 'chats.jsonl')
    with open(chats_path, 'w', encoding='utf-8') as f:
        for chat in chats:
            f.write(json.dumps(chat, ensure_ascii=False, sort_keys=True) + '\n')

    counts = Counter(c['status'] for c in chats)
    print('Уникальных чатов: %d (%s)' % (
        len(chats), ', '.join('%s: %d' % (s, counts.get(s, 0)) for s in STATUSES if counts.get(s))))
    print('Записано: %s, %s' % (rel_path(archives_path), rel_path(chats_path)))
    return 0


def cmd_duplicates(args):
    out_dir = os.path.join(script_dir, args.out)
    archives_path = os.path.join(out_dir, 'archives.json')
    chats_path = os.path.join(out_dir, 'chats.jsonl')
    if not os.path.isfile(archives_path) or not os.path.isfile(chats_path):
        print('Ошибка: сначала выполните scan (нет %s)' % rel_path(chats_path), file=sys.stderr)
        return 1

    with open(archives_path, encoding='utf-8') as f:
        archives_meta = json.load(f).get('archives', [])
    chats = []
    with open(chats_path, encoding='utf-8') as f:
        for line in f:
            line = line.strip()
            if line:
                chats.append(json.loads(line))

    report = build_duplicates_report(archives_meta, chats)
    report_path = os.path.join(out_dir, 'duplicates.md')
    with open(report_path, 'w', encoding='utf-8') as f:
        f.write(report)

    counts = Counter(c['status'] for c in chats)
    print('Отчёт: %s' % rel_path(report_path))
    print('  ' + ', '.join('%s: %d' % (s, counts.get(s, 0)) for s in STATUSES))
    return 0


def main(argv=None):
    parser = argparse.ArgumentParser(
        description='Метаданные архивов выгрузки DeepSeek (data/*.zip) и поиск дублей чатов')
    sub = parser.add_subparsers(dest='command')
    for name, help_text in (
        ('scan', 'собрать метаданные архивов и чатов (archives.json, chats.jsonl)'),
        ('duplicates', 'построить отчёт по дублям (duplicates.md) по результатам scan'),
    ):
        p = sub.add_parser(name, help=help_text)
        p.add_argument('--data-dir', default=DEFAULT_DATA_DIR,
                       help='каталог с архивами (по умолчанию %s)' % DEFAULT_DATA_DIR)
        p.add_argument('--out', default=DEFAULT_OUT_DIR,
                       help='каталог для метаданных (по умолчанию %s)' % DEFAULT_OUT_DIR)

    args = parser.parse_args(argv)
    if args.command == 'scan':
        return cmd_scan(args)
    if args.command == 'duplicates':
        return cmd_duplicates(args)
    parser.print_help()
    return 1


if __name__ == '__main__':
    sys.exit(main())
