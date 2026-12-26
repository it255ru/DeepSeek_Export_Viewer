#!/usr/bin/env python3
"""
Архивы выгрузки DeepSeek (data/*.zip): метаданные, поиск дублей и экспорт для вьюера.

Спецификация: docs/adr/0001-data-archives-metadata-and-duplicates.md
Архивы читаются без распаковки (zipfile), по умолчанию из data/:
  scan        -> data/meta/archives.json, data/meta/chats.jsonl
  duplicates  -> data/meta/duplicates.md (дубли, дописанные версии, конфликты, заголовки)
  export      -> data/chanks/data_###.js — чанки в формате вьюера (mapping)
  share       -> data/share/<share_id>/ — публичная share-ссылка: share.json, файлы, meta.json

Запуск:
  python3 archives.py scan
  python3 archives.py duplicates
  python3 archives.py export
  python3 archives.py export --chunk-size 1 --out data/chanks
  python3 archives.py share https://chat.deepseek.com/share/<share_id>
"""

import argparse
import hashlib
import json
import os
import re
import shutil
import sys
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from collections import Counter
from datetime import datetime, timezone

# Каталог скрипта — все относительные пути считаются от него (как в convert.py)
script_dir = os.path.dirname(os.path.abspath(__file__))

DEFAULT_DATA_DIR = 'data'
DEFAULT_OUT_DIR = os.path.join('data', 'meta')
DEFAULT_CHANKS_DIR = os.path.join('data', 'chanks')
DEFAULT_SHARE_DIR = os.path.join('data', 'share')
SCHEMA_VERSION = 1

# Публичные share-ссылки DeepSeek (issue-p1-24): API чата и хост файлов
SHARE_API_BASE = 'https://chat.deepseek.com'
SHARE_FILE_BASE = 'https://files.deepseeksvc.com'
SHARE_SCHEMA = 1
SHARE_URL_RE = re.compile(r'(?:share/|share_id=)([A-Za-z0-9_-]+)')
BROWSER_UA = ('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) '
              'Chrome/120.0.0.0 Safari/537.36')

# Типы фрагментов, текст которых попадает в экспорт для вьюера
TEXT_FRAGMENT_TYPES = ('REQUEST', 'RESPONSE', 'TEMPLATE_RESPONSE')

# Индекс выгруженных чатов рядом с чанками (для инкрементального export, issue-p1-19)
INDEX_FILE = 'index.json'
INDEX_SCHEMA = 1

# Прикреплённые файлы чатов (issue-p1-25): data/chanks/attachments.json
ATTACHMENTS_FILE = 'attachments.json'
ATTACHMENTS_SCHEMA = 1

# Реестр ожидаемых файлов и отчёт «чаты с вложенными файлами» (issue-p1-26):
# data/meta/attachments.jsonl, data/meta/attachments.md
ATTACHMENTS_REPORT_FILE = 'attachments.jsonl'
ATTACHMENTS_REPORT_MD = 'attachments.md'

# Версия формата экспорта: при изменении формата старые чанки пересобираются (p1-21…p1-25)
EXPORT_VERSION = 5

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


def write_js_file(output_path, data):
    """Файл чанка в формате вьюера: var jsonData = [ ... ];"""
    parent = os.path.dirname(output_path)
    if parent:
        os.makedirs(parent, exist_ok=True)
    json_str = json.dumps(data, ensure_ascii=False, indent=4)
    with open(output_path, 'w', encoding='utf-8') as f:
        f.write('var jsonData = %s;\n' % json_str)


def safe_file_name(name):
    """Безопасное имя файла вложения (без разделителей пути)."""
    name = (name or 'file').replace('\\', '_').replace('/', '_').strip().strip('.')
    return name or 'file'


NO_ANSWER_MARKER = '_Ответ не сформирован (THINK/поиск)_'


def quote_block(text):
    """Markdown-цитата: каждая непустая строка с префиксом «> » (пустые строки опускаются)."""
    lines = [line for line in (text or '').split('\n') if line.strip() != '']
    if not lines:
        return ''
    return '\n'.join('> ' + line for line in lines)


def sanitize_md_text(text):
    """Текст для подписи ссылки: без [ ] и переносов строк."""
    text = (text or '').replace('[', '').replace(']', '')
    return re.sub(r'\s+', ' ', text).strip()


def sanitize_md_url(url):
    """URL для markdown-ссылки: без пробелов и скобок (иначе ломает «[..](..)»)."""
    url = (url or '').strip()
    return url.replace(' ', '%20').replace('(', '%28').replace(')', '%29')


def fragment_sources(fr):
    """Источники из фрагмента: TOOL_OPEN.url и results[].url / source_page_url (issue-p1-22)."""
    out = []
    if fr.get('type') == 'TOOL_OPEN' and fr.get('url'):
        out.append({'url': fr['url'], 'title': fr.get('title') or '', 'site': fr.get('site_name') or ''})
    for res in fr.get('results') or []:
        if not isinstance(res, dict):
            continue
        url = res.get('url') or res.get('source_page_url')
        if url:
            out.append({
                'url': url,
                'title': res.get('title') or '',
                'site': res.get('site_name') or '',
            })
    return out


def sources_block(sources):
    """Блок «_Источники (веб-поиск):_» со списком ссылок (дедуп по URL, порядок сохраняется)."""
    lines = []
    seen = set()
    for src in sources or []:
        url = sanitize_md_url(src.get('url'))
        if not url or url in seen:
            continue
        seen.add(url)
        site = sanitize_md_text(src.get('site'))
        title = sanitize_md_text(src.get('title')) or site or 'ссылка'
        line = '- [%s](%s)' % (title, url)
        if site:
            line += ' — ' + site
        lines.append(line)
    if not lines:
        return ''
    return '_Источники (веб-поиск):_\n\n' + '\n'.join(lines)


def human_size(size):
    """Размер файла для человека: «N Б», «X,X КБ», «X,X МБ»; иначе пустая строка (issue-p1-23)."""
    try:
        n = int(size)
    except (TypeError, ValueError):
        return ''
    if n < 0:
        return ''
    if n < 1024:
        return '%d Б' % n
    kb = n / 1024.0
    if kb < 1024:
        return ('%.1f КБ' % kb).replace('.', ',')
    return ('%.1f МБ' % (kb / 1024.0)).replace('.', ',')


def load_attachments(out_dir):
    """data/chanks/attachments.json -> {chat_id: [записи о прикреплённых файлах]} (issue-p1-25)."""
    path = os.path.join(out_dir, ATTACHMENTS_FILE)
    if not os.path.isfile(path):
        return {}
    try:
        with open(path, encoding='utf-8') as f:
            data = json.load(f)
    except (ValueError, OSError):
        return {}
    chats = data.get('chats') if isinstance(data, dict) else None
    return chats if isinstance(chats, dict) else {}


def attachments_hash(attached):
    """Короткий хеш прикреплённых файлов чата — для инкрементального export (issue-p1-25)."""
    if not attached:
        return ''
    items = []
    for a in attached:
        if not isinstance(a, dict):
            continue
        mi = a.get('message_index')
        items.append((
            str(a.get('file_name') or ''),
            mi if isinstance(mi, int) else -1,
            str(a.get('sha256') or ''),
        ))
    if not items:
        return ''
    items.sort()
    payload = json.dumps(items, ensure_ascii=False).encode('utf-8')
    return hashlib.sha256(payload).hexdigest()[:16]


def find_attached(attached, file_name, message_index=None):
    """Путь прикреплённого файла для (имя, индекс сообщения) или пустая строка."""
    for a in attached or []:
        if not isinstance(a, dict):
            continue
        if (a.get('file_name') or '') != file_name:
            continue
        mi = a.get('message_index')
        if mi is None or message_index is None or mi == message_index:
            return a.get('path') or ''
    return ''



def collect_file_refs(session):
    """FILE-ссылки сообщений: [{'file_name', 'file_size', 'message_index', 'is_image', 'export_path'}]."""
    out = []
    for mi, msg in enumerate(session.get('messages') or []):
        if not isinstance(msg, dict):
            continue
        for fr in msg.get('fragments') or []:
            if not isinstance(fr, dict) or fr.get('type') != 'FILE':
                continue
            for fi in fr.get('files') or []:
                if not isinstance(fi, dict) or not fi.get('file_name'):
                    continue
                out.append({
                    'file_name': fi['file_name'],
                    'file_size': fi.get('file_size'),
                    'message_index': mi,
                    'is_image': bool(fi.get('is_image')),
                    'export_path': fi.get('export_path'),
                })
    return out


def file_restored(attached, file_name, message_index):
    """True, если файл уже прикреплён (запись в data/chanks/attachments.json)."""
    for a in attached or []:
        if not isinstance(a, dict):
            continue
        if (a.get('file_name') or '') != file_name:
            continue
        mi = a.get('message_index')
        if mi is None or mi == message_index:
            return True
    return False


def build_attachments_report(entries, attached_map):
    """Чаты с файлами (не-картинками): строки реестра/отчёта (issue-p1-26)."""
    rows = []
    for entry in entries:
        session = entry['session']
        sid = session.get('id')
        attached = attached_map.get(sid) or []
        files = []
        for ref in collect_file_refs(session):
            if ref['is_image']:
                continue
            files.append({
                'file_name': ref['file_name'],
                'file_size': ref['file_size'],
                'message_index': ref['message_index'],
                'restored': file_restored(attached, ref['file_name'], ref['message_index']),
            })
        if not files:
            continue
        rows.append({
            'id': sid,
            'title': session.get('title') or 'Без названия',
            'updated_at': session.get('updated_at'),
            'files_count': len(files),
            'total_size': sum(f['file_size'] or 0 for f in files),
            'restored_count': sum(1 for f in files if f['restored']),
            'files': files,
        })
    rows.sort(key=lambda r: (-r['total_size'], r['id'] or ''))
    return rows


def attachments_report_md(rows):
    """Markdown-отчёт «чаты с вложенными файлами» (issue-p1-26)."""
    total_files = sum(r['files_count'] for r in rows)
    total_size = sum(r['total_size'] for r in rows)
    restored = sum(r['restored_count'] for r in rows)
    lines = [
        '# Чаты с вложенными файлами',
        '',
        'Сгенерировано: %s' % now_iso(),
        '',
        '## Сводка',
        '',
        '| показатель | значение |',
        '|---|---|',
        '| чатов с файлами (не-картинками) | %d |' % len(rows),
        '| файлов | %d |' % total_files,
        '| суммарный размер | %s |' % (human_size(total_size) or '0 Б'),
        '| восстановлено (share + attach) | %d из %d |' % (restored, total_files),
        '',
        '## Чаты (по убыванию суммарного размера)',
        '',
        '| № | Чат | Обновлён | Файлов | Размер | Восстановлено | Файлы |',
        '|---|---|---|---|---|---|---|',
    ]
    for i, r in enumerate(rows, 1):
        names = []
        for f in r['files']:
            size = human_size(f.get('file_size'))
            item = '%s (%s)' % (f['file_name'], size) if size else f['file_name']
            if f.get('restored'):
                item += ' ✔'
            names.append(item)
        lines.append('| %d | `%s` «%s» | %s | %d | %s | %d/%d | %s |' % (
            i, r['id'], r['title'], (r.get('updated_at') or '')[:10], r['files_count'],
            human_size(r['total_size']) or '0 Б', r['restored_count'], r['files_count'],
            ', '.join(names)))
    lines += [
        '',
        '## Как восстановить',
        '',
        '1. Откройте чат в DeepSeek → «Поделиться» (Share) → скопируйте ссылку.',
        '2. Скачайте вложения и прикрепите их к чату:',
        '',
        '```bash',
        'python3 archives.py share <share-ссылка на чат>',
        'python3 archives.py attach <share_id>',
        '```',
        '',
        '3. Если файл скачан вручную:',
        '',
        '```bash',
        'python3 archives.py attach --file <путь к файлу> --chat <id чата>',
        '```',
        '',
        '4. Обновите чанки (ссылки появятся в тексте сообщений):',
        '',
        '```bash',
        'python3 archives.py export',
        '```',
        '',
    ]
    return '\n'.join(lines)


def load_expected_files(meta_dir):
    """data/meta/attachments.jsonl -> {chat_id: [{'file_name', 'file_size', 'message_index', ...}]}.

    Реестр «какие файлы и с каким именем должны быть в чате» (issue-p1-26); используется attach (P1-27).
    """
    path = os.path.join(meta_dir, ATTACHMENTS_REPORT_FILE)
    expected = {}
    if not os.path.isfile(path):
        return expected
    try:
        with open(path, encoding='utf-8') as f:
            for line in f:
                line = line.strip()
                if not line:
                    continue
                try:
                    row = json.loads(line)
                except ValueError:
                    continue
                cid = row.get('id') if isinstance(row, dict) else None
                if not cid:
                    continue
                expected[cid] = [x for x in (row.get('files') or []) if isinstance(x, dict)]
    except OSError:
        return {}
    return expected



def message_text(msg, chat_id=None, images=None, attached=None, message_index=None):
    """Текст сообщения для вьюера.

    - REQUEST/RESPONSE/TEMPLATE_RESPONSE — основной текст;
    - THINK — блоком «_Размышления:_» с markdown-цитатой перед ответом (issue-p1-21);
    - сообщение ассистента без ответа (но с THINK или поиском/инструментами) не теряется:
      узел с блоком размышлений (если есть) и пометкой «_Ответ не сформирован (THINK/поиск)_»;
    - источники веб-поиска — блоком «_Источники (веб-поиск):_» со списком ссылок (issue-p1-22);
    - картинки — markdown-изображениями (issue-p1-20), остальные вложения — «_Вложения: …_»;
      прикреплённые по share-ссылке файлы (issue-p1-25) — ссылкой на
      `data/chanks/files/<chat_id>/…`, остальные — с пометкой «файл не входит в выгрузку».
    """
    parts = []
    think_parts = []
    image_links = []
    plain_files = []
    sources = []
    has_tools = False
    for fr in msg.get('fragments') or []:
        ftype = fr.get('type')
        if ftype in TEXT_FRAGMENT_TYPES:
            content = fr.get('content')
            if content:
                parts.append(content)
        elif ftype == 'THINK':
            content = fr.get('content')
            if content:
                think_parts.append(content)
        elif ftype == 'FILE':
            for fi in fr.get('files') or []:
                if not isinstance(fi, dict) or not fi.get('file_name'):
                    continue
                name = safe_file_name(fi['file_name'])
                url = (images or {}).get(name)
                if fi.get('is_image') and url:
                    image_links.append('![%s](%s)' % (name, url))
                else:
                    plain_files.append({
                        'name': name,
                        'size': fi.get('file_size'),
                        'url': find_attached(attached, name, message_index),
                    })
        elif ftype and (ftype.startswith('TOOL_') or ftype in ('READ_LINK', 'PARTIAL_FILE_READ')):
            has_tools = True
        sources.extend(fragment_sources(fr))

    blocks = []
    think_text = quote_block('\n\n'.join(think_parts))
    if think_text:
        blocks.append('_Размышления:_\n\n' + think_text)
    if parts:
        blocks.append('\n\n'.join(parts))
    elif msg.get('role') != 'USER' and (think_text or has_tools):
        blocks.append(NO_ANSWER_MARKER)
    src_block = sources_block(sources)
    if src_block:
        blocks.append(src_block)

    text = '\n\n'.join(blocks)
    if image_links:
        text = (text + '\n\n' + '\n'.join(image_links)) if text else '\n'.join(image_links)
    if plain_files:
        items = []
        missing = 0
        for pf in plain_files:
            size = human_size(pf.get('size'))
            if pf.get('url'):
                items.append('[%s](%s)%s' % (
                    pf['name'], sanitize_md_url(pf['url']), (' (%s)' % size) if size else ''))
            else:
                missing += 1
                items.append('%s (%s)' % (pf['name'], size) if size else pf['name'])
        suffix = ''
        if missing:
            suffix = ' — файл не входит в выгрузку' if missing == 1 \
                else ' — файлы не входят в выгрузку'
        note = '_Вложения:_ ' + ', '.join(items) + suffix
        text = (text + '\n\n' + note) if text else note
    return text


def build_conversation(session, chat_id=None, images=None, attached=None):
    """Сессия v3 -> диалог в формате вьюера (mapping: root -> msg1 -> msg2 -> ...)."""
    mapping = {'root': {'children': []}}
    prev_id = 'root'
    for message_index, msg in enumerate(session.get('messages') or []):
        text = message_text(msg, chat_id, images, attached, message_index)
        if not text:
            continue
        node_id = str(msg.get('id'))
        mapping[node_id] = {
            'message': {
                'inserted_at': msg.get('inserted_at'),
                'fragments': [{
                    'type': 'REQUEST' if msg.get('role') == 'USER' else 'RESPONSE',
                    'content': text,
                }],
            },
            'children': [],
        }
        mapping[prev_id]['children'].append(node_id)
        prev_id = node_id
    return {
        'id': session.get('id'),
        'title': session.get('title') or 'Без названия',
        'inserted_at': session.get('inserted_at'),
        'updated_at': session.get('updated_at'),
        'mapping': mapping,
    }


def session_attachments(raw, archive_path):
    """Вложения сессии, которые можно скопировать из архива (есть export_path)."""
    out = []
    for msg in raw.get('messages') or []:
        for fr in msg.get('fragments') or []:
            if fr.get('type') != 'FILE':
                continue
            for fi in fr.get('files') or []:
                if not isinstance(fi, dict) or not fi.get('export_path'):
                    continue
                out.append({
                    'export_path': fi['export_path'],
                    'file_name': fi.get('file_name') or os.path.basename(fi['export_path']),
                    'is_image': bool(fi.get('is_image')),
                    'archive': archive_path,
                })
    return out


def collect_active_sessions(data_dir):
    """Читает архивы: {id: {'key', 'session', 'attachments'}} — актуальная версия чата."""
    sources = find_sources(data_dir)
    if not sources:
        return None
    active = {}
    for file_name, src, path in sources:
        try:
            for name in src.names():
                m = SESSION_RE.match(name)
                if not m:
                    continue
                raw = json.loads(src.read(name).decode('utf-8'))
                sid = raw.get('id') or m.group(1)
                key = (raw.get('updated_at') or '', len(raw.get('messages') or []))
                cur = active.get(sid)
                if cur is None or key >= cur['key']:
                    active[sid] = {
                        'key': key,
                        'session': raw,
                        'attachments': session_attachments(raw, path),
                    }
        finally:
            src.close()
        print('  %s: прочитано' % file_name, flush=True)
    return active


def index_entry(file_name, session, attached=None):
    """Запись индекса по чату (для инкрементального export)."""
    messages = session.get('messages') or []
    return {
        'file': file_name,
        'title': session.get('title') or 'Без названия',
        'inserted_at': session.get('inserted_at'),
        'updated_at': session.get('updated_at'),
        'message_count': len(messages),
        'content_hash': content_hash(messages),
        'attachments_hash': attachments_hash(attached),
    }


def load_index(out_dir):
    path = os.path.join(out_dir, INDEX_FILE)
    if not os.path.isfile(path):
        return None
    try:
        with open(path, encoding='utf-8') as f:
            data = json.load(f)
    except (ValueError, OSError):
        return None
    if isinstance(data, dict) and isinstance(data.get('chats'), dict):
        return data
    return None


def save_index(out_dir, chats, chunk_size):
    path = os.path.join(out_dir, INDEX_FILE)
    with open(path, 'w', encoding='utf-8') as f:
        json.dump({
            'schema': INDEX_SCHEMA,
            'export_version': EXPORT_VERSION,
            'generated_at': now_iso(),
            'chunk_size': chunk_size,
            'chats': chats,
        }, f, ensure_ascii=False, indent=2, sort_keys=True)
        f.write('\n')


def max_chunk_number(out_dir):
    top = 0
    if os.path.isdir(out_dir):
        for name in os.listdir(out_dir):
            m = re.match(r'^data_(\d+)\.js$', name)
            if m:
                top = max(top, int(m.group(1)))
    return top


def read_chunk_conversations(path):
    with open(path, encoding='utf-8') as f:
        text = f.read()
    start = text.find('[')
    end = text.rfind(']')
    if start == -1 or end <= start:
        return []
    return json.loads(text[start:end + 1])


def replace_conversation_in_chunk(path, conversation):
    """Заменяет диалог с тем же id в существующем чанке (обновлённая версия чата)."""
    conversations = read_chunk_conversations(path)
    replaced = False
    for i, conv in enumerate(conversations):
        if isinstance(conv, dict) and conv.get('id') == conversation.get('id'):
            conversations[i] = conversation
            replaced = True
            break
    if not replaced:
        conversations.append(conversation)
    write_js_file(path, conversations)


class SourceCache:
    """Ленивое повторное открытие архивов (для копирования вложений), по одному разу на архив."""

    def __init__(self):
        self._sources = {}

    def get(self, archive_path):
        src = self._sources.get(archive_path)
        if src is None:
            if archive_path.lower().endswith('.zip'):
                src = ZipSource(archive_path)
            else:
                src = DirSource(archive_path)
            self._sources[archive_path] = src
        return src

    def close(self):
        for src in self._sources.values():
            src.close()
        self._sources = {}


def copy_attachments(sources, out_dir, chat_id, attachments):
    """Копирует картинки чата в <out>/files/<chat_id>/.

    Возвращает {file_name: url относительно каталога скрипта} для markdown-ссылок.
    """
    images = {}
    for att in attachments or []:
        if not att.get('is_image'):
            continue
        name = safe_file_name(att.get('file_name'))
        try:
            data = sources.get(att['archive']).read(att['export_path'])
        except (KeyError, OSError):
            continue
        target_dir = os.path.join(out_dir, 'files', chat_id)
        os.makedirs(target_dir, exist_ok=True)
        target = os.path.join(target_dir, name)
        if not os.path.isfile(target) or os.path.getsize(target) != len(data):
            with open(target, 'wb') as f:
                f.write(data)
        images[name] = os.path.relpath(target, script_dir).replace(os.sep, '/')
    return images


def attachments_present(out_dir, chat_id, attachments):
    """True, если все картинки чата уже скопированы в <out>/files/<chat_id>/."""
    for att in attachments or []:
        if not att.get('is_image'):
            continue
        name = safe_file_name(att.get('file_name'))
        if not os.path.isfile(os.path.join(out_dir, 'files', chat_id, name)):
            return False
    return True


def cleanup_files_dir(out_dir, keep):
    """Удаляет из <out>/files/ файлы, не входящие в keep (пути относительно каталога скрипта).

    Нужно для полной пересборки: прикреплённые файлы (issue-p1-25) сохраняются,
    старые копии картинок удаляются и копируются заново.
    """
    files_dir = os.path.join(out_dir, 'files')
    if not os.path.isdir(files_dir):
        return
    for root, dirs, names in os.walk(files_dir, topdown=False):
        for name in names:
            full = os.path.join(root, name)
            rel = os.path.relpath(full, script_dir).replace(os.sep, '/')
            if rel not in keep:
                os.remove(full)
        for d in dirs:
            path = os.path.join(root, d)
            if os.path.isdir(path) and not os.listdir(path):
                os.rmdir(path)


def export_full(out_dir, entries, chunk_size, sources):
    """Полная пересборка каталога чанков, индекса и files/ (первый запуск или --rebuild)."""
    attached_map = load_attachments(out_dir)
    keep = set()
    for items in attached_map.values():
        for a in items or []:
            if isinstance(a, dict) and a.get('path'):
                keep.add(a['path'].replace('\\', '/'))
    cleanup_files_dir(out_dir, keep)
    removed = 0
    for name in sorted(os.listdir(out_dir)):
        if re.match(r'^data_\d+\.js$', name) or name == INDEX_FILE:
            os.remove(os.path.join(out_dir, name))
            removed += 1

    chats_index = {}
    chunks = 0
    for idx in range(0, len(entries), chunk_size):
        chunk = entries[idx:idx + chunk_size]
        chunks += 1
        file_name = 'data_%03d.js' % chunks
        conversations = []
        for entry in chunk:
            session = entry['session']
            sid = session.get('id')
            attached = attached_map.get(sid) or []
            images = copy_attachments(sources, out_dir, sid, entry['attachments'])
            conversations.append(build_conversation(session, sid, images, attached))
            chats_index[sid] = index_entry(file_name, session, attached)
        write_js_file(os.path.join(out_dir, file_name), conversations)

    save_index(out_dir, chats_index, chunk_size)
    print('Полная пересборка: чатов: %d, чанков: %d (размер %d) -> %s' % (
        len(entries), chunks, chunk_size, rel_path(out_dir)))
    if removed:
        print('Удалены прежние файлы: %d' % removed)
    return 0


def cmd_export(args):
    data_dir = os.path.join(script_dir, args.data_dir)
    out_dir = os.path.join(script_dir, args.out)
    active = collect_active_sessions(data_dir)
    if active is None:
        print('Ошибка: в %s нет архивов (*.zip)' % rel_path(data_dir), file=sys.stderr)
        return 1

    entries = list(active.values())
    entries.sort(
        key=lambda e: (e['session'].get('inserted_at') or '', e['session'].get('id') or ''),
        reverse=True,
    )
    chunk_size = max(1, int(args.chunk_size or 1))
    os.makedirs(out_dir, exist_ok=True)

    sources = SourceCache()
    try:
        # Индекса нет или просили --rebuild -> полная пересборка
        index = None if args.rebuild else load_index(out_dir)
        if index is not None and index.get('export_version') != EXPORT_VERSION:
            # формат чанков изменился (issue-p1-21 и т.п.) — старые чанки нужно пересобрать
            print('  формат экспорта изменился (export_version %s -> %s) — полная пересборка' % (
                index.get('export_version'), EXPORT_VERSION))
            index = None
        if index is None:
            return export_full(out_dir, entries, chunk_size, sources)

        chats_index = dict(index.get('chats') or {})
        attached_map = load_attachments(out_dir)
        new_entries = []
        updated_entries = []
        unchanged = 0
        for entry in entries:
            session = entry['session']
            sid = session.get('id')
            current_hash = content_hash(session.get('messages') or [])
            current_attached = attachments_hash(attached_map.get(sid) or [])
            stored = chats_index.get(sid)
            if stored is None:
                new_entries.append(entry)
            elif stored.get('content_hash') != current_hash:
                updated_entries.append(entry)
            elif (stored.get('attachments_hash') or '') != current_attached:
                # прикреплённые файлы изменились (attach после share) -> обновить чат
                updated_entries.append(entry)
            elif not attachments_present(out_dir, sid, entry['attachments']):
                # картинки чата ещё не скопированы (например, после обновления версии) -> обновить
                updated_entries.append(entry)
            else:
                unchanged += 1

        next_number = max_chunk_number(out_dir) + 1
        new_chunks = 0

        for idx in range(0, len(new_entries), chunk_size):
            chunk = new_entries[idx:idx + chunk_size]
            file_name = 'data_%03d.js' % next_number
            next_number += 1
            new_chunks += 1
            conversations = []
            for entry in chunk:
                session = entry['session']
                sid = session.get('id')
                attached = attached_map.get(sid) or []
                images = copy_attachments(sources, out_dir, sid, entry['attachments'])
                conversations.append(build_conversation(session, sid, images, attached))
                chats_index[sid] = index_entry(file_name, session, attached)
            write_js_file(os.path.join(out_dir, file_name), conversations)

        for entry in updated_entries:
            session = entry['session']
            sid = session.get('id')
            attached = attached_map.get(sid) or []
            stored = chats_index.get(sid) or {}
            file_name = stored.get('file')
            images = copy_attachments(sources, out_dir, sid, entry['attachments'])
            conversation = build_conversation(session, sid, images, attached)
            target = os.path.join(out_dir, file_name) if file_name else None
            if target and os.path.isfile(target):
                replace_conversation_in_chunk(target, conversation)
            else:
                file_name = 'data_%03d.js' % next_number
                next_number += 1
                new_chunks += 1
                write_js_file(os.path.join(out_dir, file_name), [conversation])
            chats_index[sid] = index_entry(file_name, session, attached)

        save_index(out_dir, chats_index, chunk_size)
        print('Инкрементально: новых: %d, обновлено: %d, без изменений: %d (новых чанков: %d) -> %s' % (
            len(new_entries), len(updated_entries), unchanged, new_chunks, rel_path(out_dir)))
        if new_entries:
            print('Новые чаты:')
            for entry in new_entries:
                print('  + %s — %s' % (entry['session'].get('id'), entry['session'].get('title') or 'Без названия'))
        if updated_entries:
            print('Обновлённые чаты:')
            for entry in updated_entries:
                print('  ~ %s — %s' % (entry['session'].get('id'), entry['session'].get('title') or 'Без названия'))
        return 0
    finally:
        sources.close()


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


def parse_share_id(value):
    """share_id из ссылки https://chat.deepseek.com/share/<id> (или из самого id)."""
    value = (value or '').strip()
    m = SHARE_URL_RE.search(value)
    if m:
        return m.group(1)
    if re.match(r'^[A-Za-z0-9_-]{6,}$', value):
        return value
    return None


def http_get(url, timeout=60, headers=None):
    """GET без исключений: (status, body, content_type); status None при сетевой ошибке."""
    req = urllib.request.Request(url, headers=headers or {})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            return resp.getcode(), resp.read(), resp.headers.get('Content-Type', '')
    except urllib.error.HTTPError as e:
        try:
            body = e.read()
        except Exception:
            body = b''
        return e.code, body, (e.headers.get('Content-Type', '') if e.headers else '')
    except Exception as e:  # URLError, socket.timeout, ...
        return None, str(e).encode('utf-8'), ''


def fetch_share(share_id, share_url, api_base, timeout):
    """GET /api/v0/share/content?share_id=... -> (сырой ответ, biz_data шары)."""
    url = api_base.rstrip('/') + '/api/v0/share/content?share_id=' + urllib.parse.quote(share_id)
    status, body, _ctype = http_get(url, timeout, {
        'User-Agent': BROWSER_UA,
        'Accept': 'application/json, text/plain, */*',
        'Referer': share_url,
    })
    text = body.decode('utf-8', 'replace')
    if status != 200 or not text.lstrip().startswith('{'):
        snippet = ' '.join(text[:120].split())
        raise ValueError(
            'share/content недоступен (HTTP %s) — ответ не JSON (возможно, WAF-челлендж): %s'
            % (status, snippet))
    try:
        raw = json.loads(text)
    except ValueError:
        snippet = ' '.join(text[:120].split())
        raise ValueError('share/content: ответ не JSON: %s' % snippet)
    if raw.get('code') not in (0, None):
        raise ValueError('share/content: code=%s, msg=%s' % (raw.get('code'), raw.get('msg')))
    data = raw.get('data') or {}
    biz = data.get('biz_data') if isinstance(data.get('biz_data'), dict) else data
    if not isinstance(biz, dict) or not isinstance(biz.get('messages'), list):
        raise ValueError('share/content: в ответе нет data.biz_data.messages')
    return raw, biz


def share_files(biz):
    """Вложения шары из messages[].fragments[] (type == FILE)."""
    out = []
    for mi, msg in enumerate(biz.get('messages') or []):
        if not isinstance(msg, dict):
            continue
        for fr in msg.get('fragments') or []:
            if not isinstance(fr, dict) or fr.get('type') != 'FILE':
                continue
            for fi in fr.get('files') or []:
                if not isinstance(fi, dict) or not fi.get('file_name'):
                    continue
                signed = fi.get('signed_path') or ''
                fid = fi.get('id') or ''
                if fid.startswith('file-'):
                    fid = fid[len('file-'):]
                if not fid:
                    m = re.search(r'file_id=([0-9a-fA-F-]+)', signed)
                    fid = m.group(1) if m else ''
                out.append({
                    'message_index': mi,
                    'file_id': fid,
                    'file_name': fi['file_name'],
                    'file_size': fi.get('file_size'),
                    'is_image': bool(fi.get('is_image')),
                    'token_usage': fi.get('token_usage'),
                    'signed_path': signed,
                })
    return out


def share_file_url(file_base, signed_path, ty):
    """URL файла шары: {file-base}/api<signed_path>&ty=<r|p>."""
    base = file_base.rstrip('/')
    path = signed_path if signed_path.startswith('/api/') else '/api' + signed_path
    sep = '&' if '?' in path else '?'
    return base + path + sep + 'ty=' + ty


def download_share_file(file_base, item, timeout):
    """Скачивает файл шары: ty=r для текста, ty=p для изображений; при неудаче — второй вариант."""
    signed = item.get('signed_path')
    if not signed:
        raise ValueError('нет signed_path')
    order = ('p', 'r') if item.get('is_image') else ('r', 'p')
    errors = []
    for ty in order:
        url = share_file_url(file_base, signed, ty)
        status, body, _ctype = http_get(url, timeout, {'User-Agent': BROWSER_UA})
        if status == 200:
            return body, ty
        errors.append('ty=%s -> HTTP %s' % (ty, status))
    raise ValueError('файл недоступен (%s)' % ', '.join(errors))


def share_file_name(name):
    """Безопасное имя файла шары: без каталогов, ведущих точек и подчёркиваний."""
    name = (name or '').replace('\\', '/')
    name = name.split('/')[-1]
    name = safe_file_name(name).lstrip('._')
    return name or 'file'


def unique_share_name(used, name):
    """Имя внутри каталога шары: дубли получают суффикс .2, .3…"""
    base, ext = os.path.splitext(name)
    candidate = name
    i = 2
    while candidate in used:
        candidate = '%s.%d%s' % (base, i, ext)
        i += 1
    used.add(candidate)
    return candidate



def find_local_chat(biz, chanks_dir):
    """Локальный чат в data/chanks/data_*.js: по первому REQUEST шары, затем по именам файлов."""
    if not os.path.isdir(chanks_dir):
        return None
    queries = []
    for msg in biz.get('messages') or []:
        if not isinstance(msg, dict):
            continue
        for fr in msg.get('fragments') or []:
            if isinstance(fr, dict) and fr.get('type') == 'REQUEST' and fr.get('content'):
                prefix = fr['content'].strip().split('\n')[0][:60]
                if len(prefix) >= 4:
                    queries.append(json.dumps(prefix, ensure_ascii=False)[1:-1])
        if queries:
            break
    for item in share_files(biz):
        if not item.get('is_image') and len(item['file_name']) >= 6:
            queries.append(json.dumps(item['file_name'], ensure_ascii=False)[1:-1])

    names = sorted(f for f in os.listdir(chanks_dir) if re.match(r'^data_\d+\.js$', f))
    for query in queries:
        for name in names:
            path = os.path.join(chanks_dir, name)
            try:
                with open(path, encoding='utf-8') as f:
                    text = f.read()
            except OSError:
                continue
            if query not in text:
                continue
            try:
                conversations = read_chunk_conversations(path)
            except ValueError:
                continue
            for conv in conversations:
                if isinstance(conv, dict) and query in json.dumps(conv, ensure_ascii=False):
                    return {
                        'id': conv.get('id'),
                        'title': conv.get('title'),
                        'chunk': rel_path(path).replace(os.sep, '/'),
                    }
    return None


def cmd_share(args):
    share_id = parse_share_id(args.url)
    if not share_id:
        print('Ошибка: не удалось извлечь share_id из «%s» '
              '(ожидается ссылка вида https://chat.deepseek.com/share/<id>)' % args.url,
              file=sys.stderr)
        return 1
    share_url = args.url.strip() if args.url.strip().startswith('http') \
        else SHARE_API_BASE + '/share/' + share_id
    try:
        raw, biz = fetch_share(share_id, share_url, args.api_base, args.timeout)
    except ValueError as e:
        print('Ошибка: %s' % e, file=sys.stderr)
        return 1

    out_dir = os.path.join(script_dir, args.out, share_id)
    os.makedirs(out_dir, exist_ok=True)
    with open(os.path.join(out_dir, 'share.json'), 'w', encoding='utf-8') as f:
        json.dump(raw, f, ensure_ascii=False, indent=2)
        f.write('\n')

    messages = biz.get('messages') or []
    print('share %s: чат «%s», сообщений %d' % (share_id, biz.get('title') or '', len(messages)),
          flush=True)

    used = set()
    files_meta = []
    failed = 0
    for item in share_files(biz):
        name = unique_share_name(used, share_file_name(item['file_name']))
        target = os.path.join(out_dir, name)
        entry = {
            'file_name': name,
            'file_id': item.get('file_id') or '',
            'is_image': item.get('is_image'),
            'file_size': item.get('file_size'),
            'token_usage': item.get('token_usage'),
            'message_index': item.get('message_index'),
        }
        expected = item.get('file_size')
        if os.path.isfile(target) and expected is not None \
                and os.path.getsize(target) == int(expected):
            size = os.path.getsize(target)
            entry.update({
                'saved_size': size, 'sha256': sha256_file(target),
                'downloaded': False, 'ty': None,
            })
            files_meta.append(entry)
            print('  = %s (%s) — уже скачан' % (name, human_size(size)))
            continue
        try:
            data, ty = download_share_file(args.file_base, item, args.timeout)
        except ValueError as e:
            failed += 1
            entry['error'] = str(e)
            files_meta.append(entry)
            print('  ! %s — ошибка: %s' % (name, e), file=sys.stderr)
            continue
        with open(target, 'wb') as f:
            f.write(data)
        entry.update({
            'saved_size': len(data), 'sha256': hashlib.sha256(data).hexdigest(),
            'downloaded': True, 'ty': ty,
        })
        files_meta.append(entry)
        print('  + %s (%s, ty=%s) -> %s' % (name, human_size(len(data)), ty, rel_path(target)))

    local_chat = find_local_chat(biz, os.path.join(script_dir, DEFAULT_CHANKS_DIR))
    meta = {
        'schema': SHARE_SCHEMA,
        'generated_at': now_iso(),
        'share_url': share_url,
        'share_id': share_id,
        'title': biz.get('title') or '',
        'model_type': biz.get('model_type'),
        'messages': len(messages),
        'local_chat': local_chat,
        'files': files_meta,
        'failed': failed,
    }
    with open(os.path.join(out_dir, 'meta.json'), 'w', encoding='utf-8') as f:
        json.dump(meta, f, ensure_ascii=False, indent=2)
        f.write('\n')

    print('Файлов: %d (ошибок: %d) -> %s' % (len(files_meta), failed, rel_path(out_dir)))
    if local_chat:
        print('  локальный чат: %s — %s (%s)' % (
            local_chat['id'], local_chat['title'], local_chat['chunk']))
    return 1 if failed else 0



def save_attachments_entries(out_dir, chat_id, entries, copied, source):
    """Сливает записи в <out>/attachments.json (ключ: file_name + message_index) и печатает итог."""
    chats = load_attachments(out_dir)

    def _key(e):
        return (e.get('file_name'), e.get('message_index'))

    merged = {}
    for e in chats.get(chat_id) or []:
        if isinstance(e, dict):
            merged[_key(e)] = e
    for e in entries:
        merged[_key(e)] = e

    def _sort_key(e):
        mi = e.get('message_index')
        return (mi if isinstance(mi, int) else -1, e.get('file_name') or '')

    chats[chat_id] = sorted(merged.values(), key=_sort_key)

    os.makedirs(out_dir, exist_ok=True)
    att_path = os.path.join(out_dir, ATTACHMENTS_FILE)
    with open(att_path, 'w', encoding='utf-8') as f:
        json.dump({
            'schema': ATTACHMENTS_SCHEMA,
            'generated_at': now_iso(),
            'chats': chats,
        }, f, ensure_ascii=False, indent=2, sort_keys=True)
        f.write('\n')

    print('attach (%s) -> чат %s' % (source, chat_id))
    for e in entries:
        print('  + %s (%s) -> %s' % (e['file_name'], human_size(e['file_size']), e['path']))
    print('Файлов прикреплено: %d (скопировано: %d), чатов в индексе: %d -> %s' % (
        len(entries), copied, len(chats), rel_path(att_path)))
    return 0


def find_chats_by_title(out_dir, title):
    """Чаты из index.json, в заголовке которых встречается подстрока (без учёта регистра)."""
    index = load_index(out_dir) or {}
    chats = index.get('chats') or {}
    needle = (title or '').strip().lower()
    if not needle:
        return []
    return [(cid, (info or {}).get('title') or '')
            for cid, info in chats.items() if needle in ((info or {}).get('title') or '').lower()]


def resolve_attach_chat(out_dir, args):
    """chat_id по --chat (сверяется с index.json) или --title (подстрока заголовка)."""
    index = load_index(out_dir) or {}
    chats = index.get('chats') or {}
    if args.chat:
        if chats and args.chat not in chats:
            raise ValueError('чат %s не найден среди чанков (data/chanks/index.json)' % args.chat)
        return args.chat
    if args.title:
        matches = find_chats_by_title(out_dir, args.title)
        if not matches:
            raise ValueError('чат с заголовком «%s» не найден' % args.title)
        if len(matches) > 1:
            raise ValueError('несколько чатов подходят под «%s» — укажите --chat: %s' % (
                args.title, ', '.join('%s «%s»' % (cid, t) for cid, t in matches)))
        return matches[0][0]
    return None


def attach_local_files(args, out_dir, meta_dir, local_files):
    """Прикрепляет локальные файлы (скачанные вручную) по реестру data/meta/attachments.jsonl."""
    try:
        chat_id = resolve_attach_chat(out_dir, args)
    except ValueError as e:
        print('Ошибка: %s' % e, file=sys.stderr)
        return 1
    if not chat_id:
        print('Ошибка: укажите чат: --chat <chat_id> или --title <подстрока заголовка>',
              file=sys.stderr)
        return 1

    expected = load_expected_files(meta_dir).get(chat_id) or []
    target_dir = os.path.join(out_dir, 'files', chat_id)
    os.makedirs(target_dir, exist_ok=True)

    entries = []
    copied = 0
    for path in local_files:
        if not os.path.isfile(path):
            print('Ошибка: файл не найден: %s' % path, file=sys.stderr)
            return 1
        name = safe_file_name(args.name or os.path.basename(path))
        match = None
        for exp in expected:
            if (exp.get('file_name') or '') == name:
                match = exp
                break
        message_index = args.message_index if args.message_index is not None else (
            match.get('message_index') if match else None)
        size = os.path.getsize(path)
        exp_size = match.get('file_size') if match else None
        if exp_size and int(exp_size) != size:
            print('  ! размер %s: локально %d, в архиве %s — прикрепляется как есть'
                  % (name, size, exp_size), file=sys.stderr)
        dst = os.path.join(target_dir, name)
        if not os.path.isfile(dst) or os.path.getsize(dst) != size:
            shutil.copyfile(path, dst)
            copied += 1
        entries.append({
            'file_name': name,
            'path': rel_path(dst).replace(os.sep, '/'),
            'file_id': '',
            'file_size': size,
            'sha256': sha256_file(dst),
            'share_id': '',
            'message_index': message_index,
        })
    return save_attachments_entries(out_dir, chat_id, entries, copied, 'локальные файлы')


def cmd_attachments(args):
    """Реестр и отчёт «чаты с вложенными файлами» (issue-p1-26)."""
    data_dir = os.path.join(script_dir, args.data_dir)
    out_dir = os.path.join(script_dir, args.out)
    chanks_dir = os.path.join(script_dir, args.chanks)
    active = collect_active_sessions(data_dir)
    if active is None:
        print('Ошибка: в %s нет архивов (*.zip)' % rel_path(data_dir), file=sys.stderr)
        return 1
    attached_map = load_attachments(chanks_dir)
    rows = build_attachments_report(list(active.values()), attached_map)
    os.makedirs(out_dir, exist_ok=True)
    jsonl_path = os.path.join(out_dir, ATTACHMENTS_REPORT_FILE)
    with open(jsonl_path, 'w', encoding='utf-8') as f:
        for row in rows:
            f.write(json.dumps(row, ensure_ascii=False, sort_keys=True) + '\n')
    md_path = os.path.join(out_dir, ATTACHMENTS_REPORT_MD)
    with open(md_path, 'w', encoding='utf-8') as f:
        f.write(attachments_report_md(rows))
    print('Чатов с файлами (не-картинками): %d, файлов: %d, восстановлено: %d' % (
        len(rows), sum(r['files_count'] for r in rows), sum(r['restored_count'] for r in rows)))
    print('Записано: %s, %s' % (rel_path(jsonl_path), rel_path(md_path)))
    return 0



def cmd_attach(args):
    """Прикрепляет файлы к чату: из шары (share_id) или локальные (--file/--files-dir).

    Файлы копируются в <out>/files/<chat_id>/ и описываются в <out>/attachments.json;
    export при следующем запуске подставит ссылки в текст сообщений.
    """
    out_dir = os.path.join(script_dir, args.out)
    meta_dir = os.path.join(script_dir, args.meta)

    local_files = list(args.file or [])
    if args.files_dir:
        if os.path.isdir(args.files_dir):
            local_files += [os.path.join(args.files_dir, n)
                            for n in sorted(os.listdir(args.files_dir))
                            if os.path.isfile(os.path.join(args.files_dir, n))]
        else:
            print('Ошибка: каталог не найден: %s' % args.files_dir, file=sys.stderr)
            return 1
    if local_files:
        return attach_local_files(args, out_dir, meta_dir, local_files)

    if not args.share:
        print('Ошибка: укажите --file/--files-dir (локальный файл) или share_id/каталог шары',
              file=sys.stderr)
        return 1

    share_ref = args.share.strip()
    share_root = os.path.join(script_dir, args.share_dir)
    if os.path.isdir(share_ref):
        share_dir = os.path.abspath(share_ref)
    else:
        share_id = parse_share_id(share_ref) or share_ref
        share_dir = os.path.join(share_root, share_id)
    meta_path = os.path.join(share_dir, 'meta.json')
    if not os.path.isfile(meta_path):
        print('Ошибка: нет %s — сначала выполните: python3 archives.py share <ссылка>'
              % rel_path(meta_path), file=sys.stderr)
        return 1
    try:
        with open(meta_path, encoding='utf-8') as f:
            meta = json.load(f)
    except ValueError:
        print('Ошибка: %s повреждён (не JSON)' % rel_path(meta_path), file=sys.stderr)
        return 1

    chat_id = args.chat or ((meta.get('local_chat') or {}).get('id'))
    if not chat_id:
        print('Ошибка: не удалось определить чат (в meta.json нет local_chat) — '
              'укажите --chat <chat_id>', file=sys.stderr)
        return 1

    out_dir = os.path.join(script_dir, args.out)
    target_dir = os.path.join(out_dir, 'files', chat_id)
    os.makedirs(target_dir, exist_ok=True)

    entries = []
    copied = 0
    for item in meta.get('files') or []:
        if not isinstance(item, dict) or item.get('error'):
            continue
        name = item.get('file_name')
        if not name:
            continue
        src = os.path.join(share_dir, name)
        if not os.path.isfile(src):
            continue
        dst = os.path.join(target_dir, safe_file_name(name))
        if not os.path.isfile(dst) or os.path.getsize(dst) != os.path.getsize(src):
            shutil.copyfile(src, dst)
            copied += 1
        entries.append({
            'file_name': name,
            'path': rel_path(dst).replace(os.sep, '/'),
            'file_id': item.get('file_id') or '',
            'file_size': item.get('file_size') or os.path.getsize(dst),
            'sha256': item.get('sha256') or sha256_file(dst),
            'share_id': meta.get('share_id') or '',
            'message_index': item.get('message_index'),
        })

    if not entries:
        print('Ошибка: в %s нет файлов для прикрепления' % rel_path(share_dir), file=sys.stderr)
        return 1

    return save_attachments_entries(
        out_dir, chat_id, entries, copied, meta.get('share_id') or rel_path(share_dir))



def main(argv=None):
    parser = argparse.ArgumentParser(
        description='Архивы выгрузки DeepSeek: метаданные, дубли чатов, экспорт в чанки вьюера')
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

    export_parser = sub.add_parser('export', help='экспортировать чаты в чанки data_###.js для вьюера')
    export_parser.add_argument('--data-dir', default=DEFAULT_DATA_DIR,
                              help='каталог с архивами (по умолчанию %s)' % DEFAULT_DATA_DIR)
    export_parser.add_argument('--out', default=DEFAULT_CHANKS_DIR,
                              help='каталог для чанков (по умолчанию %s)' % DEFAULT_CHANKS_DIR)
    export_parser.add_argument('--chunk-size', type=int, default=1,
                              help='сколько чатов в одном чанке (по умолчанию 1)')
    export_parser.add_argument('--rebuild', action='store_true',
                              help='полная пересборка: удалить прежние data_*.js и index.json')

    share_parser = sub.add_parser(
        'share', help='скачать публичную share-ссылку DeepSeek: share.json, вложения, meta.json')
    share_parser.add_argument('url', help='ссылка https://chat.deepseek.com/share/<id> или сам share_id')
    share_parser.add_argument('--out', default=DEFAULT_SHARE_DIR,
                              help='каталог для шары (по умолчанию %s)' % DEFAULT_SHARE_DIR)
    share_parser.add_argument('--api-base', default=SHARE_API_BASE,
                              help='базовый URL API чата (по умолчанию %s)' % SHARE_API_BASE)
    share_parser.add_argument('--file-base', default=SHARE_FILE_BASE,
                              help='базовый URL файлов (по умолчанию %s)' % SHARE_FILE_BASE)
    share_parser.add_argument('--timeout', type=int, default=60,
                              help='таймаут HTTP-запроса в секундах (по умолчанию 60)')

    attach_parser = sub.add_parser(
        'attach', help='прикрепить файлы к чату: из share-ссылки или локальные (attachments.json)')
    attach_parser.add_argument('share', nargs='?', default=None,
                               help='share_id или путь к каталогу шары (data/share/<id>)')
    attach_parser.add_argument('--file', action='append', default=None,
                               help='локальный файл (скачанный вручную); можно несколько раз')
    attach_parser.add_argument('--files-dir', default=None,
                               help='каталог с локальными файлами')
    attach_parser.add_argument('--name', default=None,
                               help='имя файла в чате (если отличается от локального)')
    attach_parser.add_argument('--message-index', type=int, default=None,
                               help='номер сообщения (по умолчанию — из реестра meta/attachments.jsonl)')
    attach_parser.add_argument('--chat', default=None,
                               help='chat_id (по умолчанию — local_chat.id из meta.json шары)')
    attach_parser.add_argument('--title', default=None,
                               help='подстрока заголовка чата (для локальных файлов)')
    attach_parser.add_argument('--share-dir', default=DEFAULT_SHARE_DIR,
                               help='каталог шар (по умолчанию %s)' % DEFAULT_SHARE_DIR)
    attach_parser.add_argument('--meta', default=DEFAULT_OUT_DIR,
                               help='каталог метаданных с реестром (по умолчанию %s)' % DEFAULT_OUT_DIR)
    attach_parser.add_argument('--out', default=DEFAULT_CHANKS_DIR,
                               help='каталог чанков (по умолчанию %s)' % DEFAULT_CHANKS_DIR)

    attachments_parser = sub.add_parser(
        'attachments', help='реестр и отчёт «чаты с вложенными файлами» (attachments.jsonl/md)')
    attachments_parser.add_argument('--data-dir', default=DEFAULT_DATA_DIR,
                                    help='каталог с архивами (по умолчанию %s)' % DEFAULT_DATA_DIR)
    attachments_parser.add_argument('--out', default=DEFAULT_OUT_DIR,
                                    help='каталог для метаданных (по умолчанию %s)' % DEFAULT_OUT_DIR)
    attachments_parser.add_argument('--chanks', default=DEFAULT_CHANKS_DIR,
                                    help='каталог чанков с attachments.json (по умолчанию %s)'
                                    % DEFAULT_CHANKS_DIR)

    args = parser.parse_args(argv)
    if args.command == 'scan':
        return cmd_scan(args)
    if args.command == 'duplicates':
        return cmd_duplicates(args)
    if args.command == 'export':
        return cmd_export(args)
    if args.command == 'share':
        return cmd_share(args)
    if args.command == 'attach':
        return cmd_attach(args)
    if args.command == 'attachments':
        return cmd_attachments(args)
    parser.print_help()
    return 1


if __name__ == '__main__':
    sys.exit(main())
