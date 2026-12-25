#!/usr/bin/env python3
"""
Архивы выгрузки DeepSeek (data/*.zip): метаданные, поиск дублей и экспорт для вьюера.

Спецификация: docs/adr/0001-data-archives-metadata-and-duplicates.md
Архивы читаются без распаковки (zipfile), по умолчанию из data/:
  scan        -> data/meta/archives.json, data/meta/chats.jsonl
  duplicates  -> data/meta/duplicates.md (дубли, дописанные версии, конфликты, заголовки)
  export      -> data/chanks/data_###.js — чанки в формате вьюера (mapping)

Запуск:
  python3 archives.py scan
  python3 archives.py duplicates
  python3 archives.py export
  python3 archives.py export --chunk-size 1 --out data/chanks
"""

import argparse
import hashlib
import json
import os
import re
import shutil
import sys
import zipfile
from collections import Counter
from datetime import datetime, timezone

# Каталог скрипта — все относительные пути считаются от него (как в convert.py)
script_dir = os.path.dirname(os.path.abspath(__file__))

DEFAULT_DATA_DIR = 'data'
DEFAULT_OUT_DIR = os.path.join('data', 'meta')
DEFAULT_CHANKS_DIR = os.path.join('data', 'chanks')
SCHEMA_VERSION = 1

# Типы фрагментов, текст которых попадает в экспорт для вьюера
TEXT_FRAGMENT_TYPES = ('REQUEST', 'RESPONSE', 'TEMPLATE_RESPONSE')

# Индекс выгруженных чатов рядом с чанками (для инкрементального export, issue-p1-19)
INDEX_FILE = 'index.json'
INDEX_SCHEMA = 1

# Версия формата экспорта: при изменении формата старые чанки пересобираются (p1-21…p1-23)
EXPORT_VERSION = 4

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


def message_text(msg, chat_id=None, images=None):
    """Текст сообщения для вьюера.

    - REQUEST/RESPONSE/TEMPLATE_RESPONSE — основной текст;
    - THINK — блоком «_Размышления:_» с markdown-цитатой перед ответом (issue-p1-21);
    - сообщение ассистента без ответа (но с THINK или поиском/инструментами) не теряется:
      узел с блоком размышлений (если есть) и пометкой «_Ответ не сформирован (THINK/поиск)_»;
    - источники веб-поиска — блоком «_Источники (веб-поиск):_» со списком ссылок (issue-p1-22);
    - картинки — markdown-изображениями (issue-p1-20), остальные вложения — «_Вложения: …_».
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
                    plain_files.append({'name': name, 'size': fi.get('file_size')})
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
        for pf in plain_files:
            size = human_size(pf.get('size'))
            items.append('%s (%s)' % (pf['name'], size) if size else pf['name'])
        suffix = ' — файл не входит в выгрузку' if len(plain_files) == 1 else ' — файлы не входят в выгрузку'
        note = '_Вложения:_ ' + ', '.join(items) + suffix
        text = (text + '\n\n' + note) if text else note
    return text


def build_conversation(session, chat_id=None, images=None):
    """Сессия v3 -> диалог в формате вьюера (mapping: root -> msg1 -> msg2 -> ...)."""
    mapping = {'root': {'children': []}}
    prev_id = 'root'
    for msg in session.get('messages') or []:
        text = message_text(msg, chat_id, images)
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


def index_entry(file_name, session):
    """Запись индекса по чату (для инкрементального export)."""
    messages = session.get('messages') or []
    return {
        'file': file_name,
        'title': session.get('title') or 'Без названия',
        'inserted_at': session.get('inserted_at'),
        'updated_at': session.get('updated_at'),
        'message_count': len(messages),
        'content_hash': content_hash(messages),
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


def export_full(out_dir, entries, chunk_size, sources):
    """Полная пересборка каталога чанков, индекса и files/ (первый запуск или --rebuild)."""
    files_dir = os.path.join(out_dir, 'files')
    if os.path.isdir(files_dir):
        shutil.rmtree(files_dir)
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
            images = copy_attachments(sources, out_dir, sid, entry['attachments'])
            conversations.append(build_conversation(session, sid, images))
            chats_index[sid] = index_entry(file_name, session)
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
        new_entries = []
        updated_entries = []
        unchanged = 0
        for entry in entries:
            session = entry['session']
            sid = session.get('id')
            current_hash = content_hash(session.get('messages') or [])
            stored = chats_index.get(sid)
            if stored is None:
                new_entries.append(entry)
            elif stored.get('content_hash') != current_hash:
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
                images = copy_attachments(sources, out_dir, sid, entry['attachments'])
                conversations.append(build_conversation(session, sid, images))
                chats_index[sid] = index_entry(file_name, session)
            write_js_file(os.path.join(out_dir, file_name), conversations)

        for entry in updated_entries:
            session = entry['session']
            sid = session.get('id')
            stored = chats_index.get(sid) or {}
            file_name = stored.get('file')
            images = copy_attachments(sources, out_dir, sid, entry['attachments'])
            conversation = build_conversation(session, sid, images)
            target = os.path.join(out_dir, file_name) if file_name else None
            if target and os.path.isfile(target):
                replace_conversation_in_chunk(target, conversation)
            else:
                file_name = 'data_%03d.js' % next_number
                next_number += 1
                new_chunks += 1
                write_js_file(os.path.join(out_dir, file_name), [conversation])
            chats_index[sid] = index_entry(file_name, session)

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

    args = parser.parse_args(argv)
    if args.command == 'scan':
        return cmd_scan(args)
    if args.command == 'duplicates':
        return cmd_duplicates(args)
    if args.command == 'export':
        return cmd_export(args)
    parser.print_help()
    return 1


if __name__ == '__main__':
    sys.exit(main())
