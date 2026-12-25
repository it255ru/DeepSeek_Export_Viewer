'use strict';

// Тесты issue P1-16: archives.py — метаданные архивов выгрузки DeepSeek (data/*.zip)
// и поиск дублей чатов. Спецификация — docs/adr/0001-data-archives-metadata-and-duplicates.md.
// Фикстуры — синтетические zip-архивы, собираются в тесте (python3 -m zipfile).
// До реализации archives.py тесты красные (issue-p1-16a … issue-p1-16h).

const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const ARCHIVES_PY = path.join(ROOT, 'archives.py');

const AT = '2026-11-01T10:00:00.000Z';
const USER = { user_id: 'Google-test-user-0001', email: 'te****t@example.com', mobile: null, oauth_profiles: [] };

const ID_A = '11111111-1111-4111-8111-111111111111';
const ID_B = '22222222-2222-4222-8222-222222222222';
const ID_C = '33333333-3333-4333-8333-333333333333';
const ID_D1 = '44444444-4444-4444-8444-444444444444';
const ID_D2 = '55555555-5555-4555-8555-555555555555';
const ID_E = '66666666-6666-4666-8666-666666666666';
const ID_F = '77777777-7777-4777-8777-777777777777';
const ID_G = '88888888-8888-4888-8888-888888888888';
const G_IMG_ID = 'bbbbbbbb-0000-4000-8000-bbbbbbbbbbbb';
const G_IMG_PATH = 'chat_sessions/' + ID_G + '_files/' + G_IMG_ID + '_image.png';

function session(id, title, insertedAt, updatedAt, messages) {
  return {
    id: id,
    title: title,
    pinned: false,
    current_message_id: messages.length ? messages[messages.length - 1].id : null,
    inserted_at: insertedAt,
    updated_at: updatedAt,
    messages: messages
  };
}

function userMsg(id, text, at, extra) {
  return Object.assign({
    id: id,
    parent_id: id === 1 ? null : id - 1,
    role: 'USER',
    status: 'FINISHED',
    thinking_enabled: false,
    search_enabled: false,
    accumulated_token_usage: 0,
    inserted_at: at,
    fragments: [{ type: 'REQUEST', content: text }]
  }, extra || {});
}

function assistantMsg(id, at, fragments, extra) {
  return Object.assign({
    id: id,
    parent_id: id - 1,
    role: 'ASSISTANT',
    status: 'FINISHED',
    thinking_enabled: false,
    search_enabled: false,
    accumulated_token_usage: 0,
    inserted_at: at,
    fragments: fragments
  }, extra || {});
}

// Чат A: одинаковое содержимое, но в разных архивах отличаются эфемерные поля
// (results[].signature, THINK.elapsed_secs, accumulated_token_usage) — должен быть duplicate.
function chatA(sig, elapsed, usage) {
  const s = session(ID_A, 'Чат A', AT, '2026-11-01T10:05:00.000Z', [
    userMsg(1, 'привет', AT),
    assistantMsg(2, AT, [
      {
        type: 'TOOL_SEARCH', status: 'FINISHED', stage_id: 1, queries: ['q'],
        results: [{ url: 'https://example.com/1', title: 'Result 1', signature: sig }]
      },
      { type: 'THINK', content: 'думаю', elapsed_secs: elapsed },
      { type: 'RESPONSE', content: 'ответ' }
    ], { accumulated_token_usage: usage })
  ]);
  // Для проверки issue-p1-16i: закреплённый чат с thinking и поиском.
  s.pinned = true;
  s.messages[1].thinking_enabled = true;
  s.messages[1].search_enabled = true;
  return s;
}

// Чат B: в декабрьском архиве дописаны сообщения 3–4 (старая версия — префикс) → extended.
function chatB(extended) {
  const msgs = [
    userMsg(1, 'вопрос 1', '2026-11-02T10:00:00.000Z'),
    assistantMsg(2, '2026-11-02T10:00:05.000Z', [{ type: 'RESPONSE', content: 'ответ 1' }])
  ];
  if (extended) {
    msgs.push(userMsg(3, 'вопрос 2', '2026-12-01T09:00:00.000Z'));
    msgs.push(assistantMsg(4, '2026-12-01T09:00:05.000Z', [{ type: 'RESPONSE', content: 'ответ 2' }]));
  }
  return session(ID_B, 'Чат B', '2026-11-02T10:00:00.000Z',
    extended ? '2026-12-01T09:00:05.000Z' : '2026-11-02T10:00:05.000Z', msgs);
}

// Чат C: то же число сообщений, тот же id, но другой текст → conflict.
function chatC(responseText) {
  return session(ID_C, 'Чат C', AT, AT, [
    userMsg(1, 'вопрос', AT),
    assistantMsg(2, AT, [{ type: 'RESPONSE', content: responseText }])
  ]);
}

// Чаты D1/D2: разные id и разные метаданные, но идентичные messages → content-copy.
function chatD(id, title, insertedAt, updatedAt) {
  return session(id, title, insertedAt, updatedAt, [
    userMsg(1, 'одинаковый вопрос', '2026-11-10T08:00:00.000Z'),
    assistantMsg(2, '2026-11-10T08:00:05.000Z', [{ type: 'RESPONSE', content: 'одинаковый ответ' }]),
    userMsg(3, 'уточнение', '2026-11-10T08:00:10.000Z')
  ]);
}

// Чаты E/F: разные id, разное содержимое, одинаковый title → title-collision (не дубль).
function chatWithTitle(id, title, responseText) {
  return session(id, title, AT, AT, [
    userMsg(1, 'вопрос', AT),
    assistantMsg(2, AT, [{ type: 'RESPONSE', content: responseText }])
  ]);
}

// Чат G: вложение-картинка (export_path есть) + не-картинка без export_path.
function chatG() {
  const m1 = userMsg(1, 'см. файлы', AT);
  m1.fragments = [
    {
      type: 'FILE',
      files: [
        {
          id: G_IMG_ID, file_name: 'image.png', file_size: 1024, token_usage: 10,
          inserted_at: AT, export_path: G_IMG_PATH, is_image: true, width: 10, height: 10
        },
        {
          id: 'aaaaaaaa-0000-4000-8000-aaaaaaaaaaaa', file_name: 'doc.pdf', file_size: 2048,
          token_usage: 20, inserted_at: AT, is_image: false
        }
      ]
    },
    { type: 'REQUEST', content: 'см. файлы' }
  ];
  return session(ID_G, 'Чат G', AT, AT, [m1, assistantMsg(2, AT, [{ type: 'RESPONSE', content: 'принял' }])]);
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function buildArchive(dataDir, name, sessions, attachFiles) {
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'deev-arch-build-'));
  try {
    fs.writeFileSync(path.join(staging, 'manifest.json'), JSON.stringify({ export_format_version: 3 }));
    fs.writeFileSync(path.join(staging, 'user.json'), JSON.stringify(USER));
    fs.mkdirSync(path.join(staging, 'chat_sessions'), { recursive: true });
    for (const s of sessions) {
      fs.writeFileSync(path.join(staging, 'chat_sessions', s.id + '.json'), JSON.stringify(s));
    }
    for (const rel of (attachFiles || [])) {
      const p = path.join(staging, rel);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, 'PNG');
    }
    fs.mkdirSync(dataDir, { recursive: true });
    const zipPath = path.join(dataDir, name);
    execFileSync('python3', ['-m', 'zipfile', '-c', zipPath, 'manifest.json', 'user.json', 'chat_sessions'], {
      cwd: staging,
      stdio: ['ignore', 'ignore', 'pipe']
    });
    return zipPath;
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

function makeWorkdir() {
  assert.ok(fs.existsSync(ARCHIVES_PY), 'нет archives.py — issue P1-16 ещё не реализован');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deev-archives-'));
  fs.copyFileSync(ARCHIVES_PY, path.join(dir, 'archives.py'));
  const dataDir = path.join(dir, 'data');
  buildArchive(dataDir, 'deepseek_data-2026-11-24.zip', [
    chatA('SIG-1', 1.5, 100),
    chatB(false),
    chatC('вариант 1'),
    chatD(ID_D1, 'Чат D1', '2026-11-10T08:00:00.000Z', '2026-11-10T08:00:10.000Z'),
    chatG()
  ], [G_IMG_PATH]);
  buildArchive(dataDir, 'deepseek_data-2026-12-25.zip', [
    chatA('SIG-2', 2.5, 120),
    chatB(true),
    chatC('вариант 2'),
    chatD(ID_D2, 'Чат D2', '2026-11-20T08:00:00.000Z', '2026-11-20T08:00:10.000Z'),
    chatWithTitle(ID_E, 'Одинаковый заголовок', 'ответ E'),
    chatWithTitle(ID_F, 'Одинаковый заголовок', 'ответ F')
  ], []);
  return dir;
}

function runArchives(dir, args) {
  try {
    return execFileSync('python3', ['archives.py'].concat(args || []), {
      cwd: dir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
  } catch (e) {
    const stderr = e && e.stderr ? String(e.stderr) : '';
    throw new Error('archives.py ' + (args || []).join(' ') + ' завершился с ошибкой: ' + (stderr || e.message));
  }
}

function scanAndRead(dir) {
  runArchives(dir, ['scan']);
  runArchives(dir, ['duplicates']);
  const metaDir = path.join(dir, 'data', 'meta');
  return {
    archives: JSON.parse(fs.readFileSync(path.join(metaDir, 'archives.json'), 'utf8')),
    chats: fs.readFileSync(path.join(metaDir, 'chats.jsonl'), 'utf8')
      .trim().split('\n').filter(Boolean).map(line => JSON.parse(line)),
    dup: fs.readFileSync(path.join(metaDir, 'duplicates.md'), 'utf8')
  };
}

function findChat(meta, id) {
  const chat = meta.chats.find(c => c.id === id);
  assert.ok(chat, 'в data/meta/chats.jsonl нет чата ' + id);
  return chat;
}

function findArchive(meta, file) {
  const arch = meta.archives.archives.find(a => a.file === file);
  assert.ok(arch, 'в data/meta/archives.json нет архива ' + file);
  return arch;
}

function withWorkdir(fn) {
  const dir = makeWorkdir();
  try {
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const ARCH1 = 'deepseek_data-2026-11-24.zip';
const ARCH2 = 'deepseek_data-2026-12-25.zip';

module.exports = [
  {
    id: 'issue-p1-16a',
    name: 'scan: метаданные архивов и чатов (счётчики, даты, user_id, формат)',
    run() {
      withWorkdir(function(dir) {
        const meta = scanAndRead(dir);
        assert.strictEqual(meta.archives.schema, 1, 'в archives.json нет schema: 1');
        assert.strictEqual(meta.archives.archives.length, 2, 'ожидалось 2 архива');

        const a1 = findArchive(meta, ARCH1);
        assert.strictEqual(a1.export_format_version, 3);
        assert.strictEqual(a1.user_id, USER.user_id);
        assert.strictEqual(a1.sessions, 5);
        assert.strictEqual(a1.messages, 11);
        assert.strictEqual(a1.attachment_files, 1);
        assert.strictEqual(a1.inserted_at_min, AT);

        const a2 = findArchive(meta, ARCH2);
        assert.strictEqual(a2.sessions, 6);
        assert.strictEqual(a2.messages, 15);
        assert.strictEqual(a2.inserted_at_max, '2026-11-20T08:00:00.000Z');

        assert.strictEqual(meta.chats.length, 8, 'ожидалось 8 уникальных чатов');
        for (const c of meta.chats) {
          assert.ok(/^sha256:[0-9a-f]{64}$/.test(c.content_hash), 'некорректный content_hash: ' + c.content_hash);
          assert.ok(Array.isArray(c.archives) && c.archives.length > 0, 'нет архива у чата ' + c.id);
        }
      });
    }
  },
  {
    id: 'issue-p1-16b',
    name: 'одинаковый чат с разными эфемерными полями (signature/elapsed/usage) → duplicate',
    run() {
      withWorkdir(function(dir) {
        const meta = scanAndRead(dir);
        const chat = findChat(meta, ID_A);
        assert.strictEqual(chat.status, 'duplicate', 'чат A должен быть duplicate, получено: ' + chat.status);
        const hashes = chat.archives.map(a => a.content_hash);
        assert.strictEqual(new Set(hashes).size, 1, 'content_hash в архивах должен совпадать: ' + hashes.join(', '));
      });
    }
  },
  {
    id: 'issue-p1-16c',
    name: 'чат с дописанными сообщениями → extended, актуальная версия — новая',
    run() {
      withWorkdir(function(dir) {
        const meta = scanAndRead(dir);
        const chat = findChat(meta, ID_B);
        assert.strictEqual(chat.status, 'extended', 'чат B должен быть extended, получено: ' + chat.status);
        assert.strictEqual(chat.message_count, 4, 'актуальная версия должна содержать 4 сообщения');
        assert.strictEqual(chat.updated_at, '2026-12-01T09:00:05.000Z');
        assert.deepStrictEqual(
          chat.archives.map(a => a.message_count).sort(),
          [2, 4],
          'в archives должны быть обе версии (2 и 4 сообщения)'
        );
      });
    }
  },
  {
    id: 'issue-p1-16d',
    name: 'тот же id, но содержимое расходится не по префиксу → conflict в отчёте',
    run() {
      withWorkdir(function(dir) {
        const meta = scanAndRead(dir);
        const chat = findChat(meta, ID_C);
        assert.strictEqual(chat.status, 'conflict', 'чат C должен быть conflict, получено: ' + chat.status);
        assert.ok(meta.dup.indexOf(ID_C) !== -1, 'конфликт не попал в duplicates.md');
        assert.ok(/conflict|конфликт/i.test(meta.dup), 'в duplicates.md нет пометки о конфликте');
      });
    }
  },
  {
    id: 'issue-p1-16e',
    name: 'разные id с одинаковым содержимым → content-copy',
    run() {
      withWorkdir(function(dir) {
        const meta = scanAndRead(dir);
        const d1 = findChat(meta, ID_D1);
        const d2 = findChat(meta, ID_D2);
        assert.strictEqual(d1.status, 'content-copy', 'чат D1 должен быть content-copy, получено: ' + d1.status);
        assert.strictEqual(d2.status, 'content-copy', 'чат D2 должен быть content-copy, получено: ' + d2.status);
        assert.strictEqual(d1.content_hash, d2.content_hash, 'у content-copy должен совпадать content_hash');
        assert.ok(meta.dup.indexOf(ID_D1) !== -1 && meta.dup.indexOf(ID_D2) !== -1,
          'пара content-copy не попала в duplicates.md');
      });
    }
  },
  {
    id: 'issue-p1-16f',
    name: 'одинаковый title у разных id → title-collision, но не дубль',
    run() {
      withWorkdir(function(dir) {
        const meta = scanAndRead(dir);
        const e = findChat(meta, ID_E);
        const f = findChat(meta, ID_F);
        assert.strictEqual(e.status, 'unique', 'чат E должен остаться unique, получено: ' + e.status);
        assert.strictEqual(f.status, 'unique', 'чат F должен остаться unique, получено: ' + f.status);
        assert.ok(meta.dup.indexOf(ID_E) !== -1 && meta.dup.indexOf(ID_F) !== -1,
          'title-collision не попал в duplicates.md');
        assert.ok(meta.dup.indexOf('Одинаковый заголовок') !== -1,
          'в duplicates.md не указан сам заголовок');
      });
    }
  },
  {
    id: 'issue-p1-16g',
    name: 'вложения: не-картинка без export_path не считается отсутствующим файлом',
    run() {
      withWorkdir(function(dir) {
        const meta = scanAndRead(dir);
        const g = findChat(meta, ID_G);
        assert.ok(g.attachments, 'у чата G нет блока attachments');
        assert.strictEqual(g.attachments.images, 1, 'ожидалась 1 картинка');
        assert.strictEqual(g.attachments.refs_without_file, 1, 'ожидалась 1 ссылка без файла (не-картинка)');

        const a1 = findArchive(meta, ARCH1);
        assert.strictEqual(a1.attachment_refs, 2, 'в архиве 1 две ссылки на файлы');
        assert.strictEqual(a1.attachments_missing, 0, 'не-картинка без export_path не должна считаться отсутствующей');
      });
    }
  },
  {
    id: 'issue-p1-16h',
    name: 'scan/duplicates не меняют архивы и не создают лишних файлов в data/',
    run() {
      withWorkdir(function(dir) {
        const dataDir = path.join(dir, 'data');
        const before = {
          a1: sha256File(path.join(dataDir, ARCH1)),
          a2: sha256File(path.join(dataDir, ARCH2))
        };
        scanAndRead(dir);
        const after = {
          a1: sha256File(path.join(dataDir, ARCH1)),
          a2: sha256File(path.join(dataDir, ARCH2))
        };
        assert.deepStrictEqual(after, before, 'архивы изменились после scan');

        assert.deepStrictEqual(
          fs.readdirSync(dataDir).sort(),
          [ARCH1, ARCH2, 'meta'].sort(),
          'в data/ появились лишние файлы'
        );
        assert.deepStrictEqual(
          fs.readdirSync(path.join(dataDir, 'meta')).sort(),
          ['archives.json', 'chats.jsonl', 'duplicates.md'],
          'в data/meta не тот набор файлов'
        );
      });
    }
  },
  {
    id: 'issue-p1-16i',
    name: 'pinned / has_thinking / has_search у чата и счётчики по архиву',
    run() {
      withWorkdir(function(dir) {
        const meta = scanAndRead(dir);
        for (const c of meta.chats) {
          assert.strictEqual(typeof c.pinned, 'boolean', 'у чата ' + c.id + ' нет булева pinned');
          assert.strictEqual(typeof c.has_thinking, 'boolean', 'у чата ' + c.id + ' нет булева has_thinking');
          assert.strictEqual(typeof c.has_search, 'boolean', 'у чата ' + c.id + ' нет булева has_search');
        }
        const a = findChat(meta, ID_A);
        assert.strictEqual(a.pinned, true, 'чат A должен быть pinned');
        assert.strictEqual(a.has_thinking, true, 'у чата A должен быть has_thinking');
        assert.strictEqual(a.has_search, true, 'у чата A должен быть has_search');

        const b = findChat(meta, ID_B);
        assert.strictEqual(b.pinned, false);
        assert.strictEqual(b.has_thinking, false);
        assert.strictEqual(b.has_search, false);

        for (const file of [ARCH1, ARCH2]) {
          const arch = findArchive(meta, file);
          assert.strictEqual(arch.pinned_chats, 1, file + ': pinned_chats');
          assert.strictEqual(arch.chats_with_thinking, 1, file + ': chats_with_thinking');
          assert.strictEqual(arch.chats_with_search, 1, file + ': chats_with_search');
        }
      });
    }
  }
];



