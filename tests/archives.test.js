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
const { loadApp } = require('./load-app');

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

// ---- фикстуры для P1-19 (инкрементальный export) ----

const ID_H = '99999999-9999-4999-8999-999999999999';
const ARCH3 = 'deepseek_data-2026-12-26.zip';

function chatH() {
  return session(ID_H, 'Чат H', '2026-12-26T10:00:00.000Z', '2026-12-26T10:00:05.000Z', [
    userMsg(1, 'новый вопрос', '2026-12-26T10:00:00.000Z'),
    assistantMsg(2, '2026-12-26T10:00:05.000Z', [{ type: 'RESPONSE', content: 'новый ответ' }])
  ]);
}

// Чат B, дописанный ещё на 2 сообщения (6 всего) — для проверки обновления (extended).
function chatB6() {
  return session(ID_B, 'Чат B', '2026-11-02T10:00:00.000Z', '2026-12-27T09:00:05.000Z', [
    userMsg(1, 'вопрос 1', '2026-11-02T10:00:00.000Z'),
    assistantMsg(2, '2026-11-02T10:00:05.000Z', [{ type: 'RESPONSE', content: 'ответ 1' }]),
    userMsg(3, 'вопрос 2', '2026-12-01T09:00:00.000Z'),
    assistantMsg(4, '2026-12-01T09:00:05.000Z', [{ type: 'RESPONSE', content: 'ответ 2' }]),
    userMsg(5, 'вопрос 3', '2026-12-27T09:00:00.000Z'),
    assistantMsg(6, '2026-12-27T09:00:05.000Z', [{ type: 'RESPONSE', content: 'ответ 3' }])
  ]);
}

// ---- фикстуры для P1-21 (экспорт THINK и сообщений без RESPONSE) ----

const ID_T1 = 'aaaaaaaa-1111-4111-8111-111111111111';
const ID_T2 = 'bbbbbbbb-1111-4111-8111-111111111111';
const ID_T3 = 'cccccccc-1111-4111-8111-111111111111';

function chatThink() {
  return session(ID_T1, 'Чат с размышлением', AT, AT, [
    userMsg(1, 'вопрос', AT),
    assistantMsg(2, AT, [
      { type: 'TOOL_SEARCH', status: 'FINISHED', stage_id: 1, queries: ['q'],
        results: [{ url: 'https://example.com/r', title: 'Result 1' }] },
      { type: 'THINK', content: 'сначала подумаю\nи ещё раз', elapsed_secs: 2.5 },
      { type: 'RESPONSE', content: 'ответ после размышления' }
    ])
  ]);
}

function chatThinkOnly() {
  return session(ID_T2, 'Только размышление', AT, AT, [
    userMsg(1, 'вопрос 2', AT),
    assistantMsg(2, AT, [
      { type: 'THINK', content: 'думал, но не ответил', elapsed_secs: 1.0 }
    ])
  ]);
}

function chatToolOnly() {
  return session(ID_T3, 'Только поиск', AT, AT, [
    userMsg(1, 'вопрос 3', AT),
    assistantMsg(2, AT, [
      { type: 'TOOL_SEARCH', status: 'FINISHED', stage_id: 1, queries: ['q'], results: [] }
    ])
  ]);
}

function withThinkWorkdir(fn) {
  assert.ok(fs.existsSync(ARCHIVES_PY), 'нет archives.py — issue P1-21 ещё не реализован');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deev-think-'));
  try {
    fs.copyFileSync(ARCHIVES_PY, path.join(dir, 'archives.py'));
    buildArchive(path.join(dir, 'data'), 'deepseek_data-2026-12-25.zip',
      [chatThink(), chatThinkOnly(), chatToolOnly()], []);
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ---- фикстуры для P1-22 (источники веб-поиска) ----

const ID_S = 'dddddddd-1111-4111-8111-111111111111';

function chatSources() {
  return session(ID_S, 'Чат с источниками', AT, AT, [
    userMsg(1, 'вопрос', AT),
    assistantMsg(2, AT, [
      { type: 'TOOL_SEARCH', status: 'FINISHED', stage_id: 1, queries: ['q'], results: [
        { url: 'https://a.example/1', title: 'A1', site_name: 'Site A', signature: 'SIG' },
        { url: 'https://a.example/1', title: 'A1 dup', site_name: 'Site A' },
        { url: 'https://b.example/2', title: 'B2' }
      ] },
      { type: 'TOOL_OPEN', status: 'FINISHED', url: 'https://c.example/3', title: 'C3', site_name: 'Site C' },
      { type: 'TOOL_IMAGE_SEARCH', status: 'FINISHED', results: [
        { source_page_url: 'https://img.example/5', title: 'I5' }
      ] },
      { type: 'READ_LINK', results: [{ url: 'https://d.example/4', title: 'D4', signature: 'SIG2' }] },
      { type: 'RESPONSE', content: 'ответ со ссылками' }
    ])
  ]);
}

function withSourcesWorkdir(fn) {
  assert.ok(fs.existsSync(ARCHIVES_PY), 'нет archives.py — issue P1-22 ещё не реализован');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deev-src-'));
  try {
    fs.copyFileSync(ARCHIVES_PY, path.join(dir, 'archives.py'));
    buildArchive(path.join(dir, 'data'), 'deepseek_data-2026-12-25.zip', [chatSources()], []);
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// ---- фикстуры для P1-23 (размер и пометка в строке «_Вложения_») ----

const ID_P = 'eeeeeeee-1111-4111-8111-111111111111';

function fileRef(id, name, size) {
  return {
    id: id, file_name: name, file_size: size, token_usage: 1, inserted_at: AT,
    export_path: null, is_image: false, width: null, height: null
  };
}

function chatPlain() {
  return session(ID_P, 'Чат с файлами', AT, AT, [
    {
      id: 1, parent_id: null, role: 'USER', status: 'FINISHED', thinking_enabled: false,
      search_enabled: false, accumulated_token_usage: 0, inserted_at: AT,
      fragments: [
        { type: 'FILE', files: [fileRef('f1', 'a.log', 31118), fileRef('f2', 'b.json', 11747)] },
        { type: 'REQUEST', content: 'посмотри файлы' }
      ]
    },
    {
      id: 2, parent_id: 1, role: 'ASSISTANT', status: 'FINISHED', thinking_enabled: false,
      search_enabled: false, accumulated_token_usage: 0, inserted_at: AT,
      fragments: [{ type: 'RESPONSE', content: 'ок' }]
    },
    {
      id: 3, parent_id: 2, role: 'USER', status: 'FINISHED', thinking_enabled: false,
      search_enabled: false, accumulated_token_usage: 0, inserted_at: AT,
      fragments: [
        { type: 'FILE', files: [{ id: 'f3', file_name: 'no_size.txt', token_usage: 1, inserted_at: AT, export_path: null, is_image: false }] }
      ]
    }
  ]);
}

function withPlainWorkdir(fn) {
  assert.ok(fs.existsSync(ARCHIVES_PY), 'нет archives.py — issue P1-23 ещё не реализован');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deev-plain-'));
  try {
    fs.copyFileSync(ARCHIVES_PY, path.join(dir, 'archives.py'));
    buildArchive(path.join(dir, 'data'), 'deepseek_data-2026-12-25.zip', [chatPlain()], []);
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function readIndex(dir) {
  return JSON.parse(fs.readFileSync(path.join(dir, 'data', 'chanks', 'index.json'), 'utf8'));
}

function sha256Dir(chanksDir) {
  const out = {};
  for (const f of fs.readdirSync(chanksDir).filter(x => /^data_\d+\.js$/.test(x)).sort()) {
    out[f] = sha256File(path.join(chanksDir, f));
  }
  return out;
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

function readChunks(dir) {
  const chunksDir = path.join(dir, 'data', 'chanks');
  const files = fs.readdirSync(chunksDir).filter(f => /^data_\d+\.js$/.test(f)).sort();
  return files.map(function(f) {
    const text = fs.readFileSync(path.join(chunksDir, f), 'utf8');
    assert.ok(text.indexOf('var jsonData = ') === 0, f + ': нет префикса "var jsonData = "');
    const start = text.indexOf('[');
    const end = text.lastIndexOf(']');
    return { file: f, text: text, data: JSON.parse(text.slice(start, end + 1)) };
  });
}

function findChunkByChatId(chunks, id) {
  const found = chunks.find(c => c.data.some(conv => conv.id === id));
  assert.ok(found, 'не найден чанк с чатом ' + id);
  return found;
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
  },
  {
    id: 'issue-p1-17a',
    name: 'export: 8 чанков data/chanks/data_###.js, формат вьюера, новые сначала',
    run() {
      withWorkdir(function(dir) {
        runArchives(dir, ['export']);
        const chunks = readChunks(dir);
        assert.deepStrictEqual(
          chunks.map(c => c.file),
          ['data_001.js', 'data_002.js', 'data_003.js', 'data_004.js',
           'data_005.js', 'data_006.js', 'data_007.js', 'data_008.js']
        );
        for (const c of chunks) {
          assert.strictEqual(c.data.length, 1, c.file + ': ожидался 1 диалог');
          const conv = c.data[0];
          assert.ok(conv.title, c.file + ': нет title');
          assert.ok(conv.inserted_at, c.file + ': нет inserted_at');
          assert.ok(conv.mapping && conv.mapping.root, c.file + ': нет mapping.root');
        }
        assert.deepStrictEqual(
          chunks.map(c => c.data[0].id),
          [ID_D2, ID_D1, ID_B, ID_G, ID_F, ID_E, ID_C, ID_A]
        );
      });
    }
  },
  {
    id: 'issue-p1-17b',
    name: 'export: mapping root → 1 → 2, REQUEST/RESPONSE, THINK и источники блоком',
    run() {
      withWorkdir(function(dir) {
        runArchives(dir, ['export']);
        const conv = findChunkByChatId(readChunks(dir), ID_A).data[0];
        const m = conv.mapping;
        assert.deepStrictEqual(m.root.children, ['1']);
        assert.deepStrictEqual(m['1'].children, ['2']);
        assert.strictEqual(m['1'].message.fragments[0].type, 'REQUEST');
        assert.strictEqual(m['1'].message.fragments[0].content, 'привет');
        assert.strictEqual(m['1'].message.inserted_at, AT);
        assert.strictEqual(m['2'].message.fragments[0].type, 'RESPONSE');
        assert.strictEqual(
          m['2'].message.fragments[0].content,
          '_Размышления:_\n\n> думаю\n\nответ\n\n_Источники (веб-поиск):_\n\n- [Result 1](https://example.com/1)',
          'текст ассистента: размышления + ответ + источники (issue-p1-21, p1-22)'
        );
        const raw = JSON.stringify(m);
        assert.ok(raw.indexOf('думаю') !== -1, 'THINK должен экспортироваться (issue-p1-21)');
        assert.ok(raw.indexOf('SIG-1') === -1, 'signature не должен попадать в источники');
      });
    }
  },
  {
    id: 'issue-p1-17c',
    name: 'export: для extended-чата берётся актуальная версия',
    run() {
      withWorkdir(function(dir) {
        runArchives(dir, ['export']);
        const conv = findChunkByChatId(readChunks(dir), ID_B).data[0];
        assert.strictEqual(conv.updated_at, '2026-12-01T09:00:05.000Z');
        const nodeIds = Object.keys(conv.mapping).filter(k => k !== 'root').sort();
        assert.deepStrictEqual(nodeIds, ['1', '2', '3', '4']);
        assert.strictEqual(conv.mapping['4'].message.fragments[0].content, 'ответ 2');
      });
    }
  },
  {
    id: 'issue-p1-17d',
    name: 'export: вложения перечисляются в тексте сообщения',
    run() {
      withWorkdir(function(dir) {
        runArchives(dir, ['export']);
        const conv = findChunkByChatId(readChunks(dir), ID_G).data[0];
        const raw = JSON.stringify(conv.mapping);
        assert.ok(raw.indexOf('image.png') !== -1, 'нет имени картинки');
        assert.ok(raw.indexOf('doc.pdf') !== -1, 'нет имени документа');
        assert.ok(raw.indexOf('Вложения') !== -1, 'нет строки «Вложения»');
      });
    }
  },
  {
    id: 'issue-p1-17e',
    name: 'export --chunk-size 3: 3 чанка (3+3+2), порядок сохранён',
    run() {
      withWorkdir(function(dir) {
        runArchives(dir, ['export', '--chunk-size', '3']);
        const chunks = readChunks(dir);
        assert.deepStrictEqual(chunks.map(c => c.file), ['data_001.js', 'data_002.js', 'data_003.js']);
        assert.deepStrictEqual(chunks.map(c => c.data.length), [3, 3, 2]);
        assert.deepStrictEqual(chunks[0].data.map(c => c.id), [ID_D2, ID_D1, ID_B]);
      });
    }
  },
  {
    id: 'issue-p1-17f',
    name: 'export удаляет устаревшие чанки и не меняет архивы',
    run() {
      withWorkdir(function(dir) {
        const dataDir = path.join(dir, 'data');
        const before = {
          a1: sha256File(path.join(dataDir, ARCH1)),
          a2: sha256File(path.join(dataDir, ARCH2))
        };
        const chanks = path.join(dataDir, 'chanks');
        fs.mkdirSync(chanks, { recursive: true });
        fs.writeFileSync(path.join(chanks, 'data_999.js'), 'var jsonData = [];\n');
        runArchives(dir, ['export']);
        const files = fs.readdirSync(chanks).filter(f => /^data_\d+\.js$/.test(f)).sort();
        assert.strictEqual(files.indexOf('data_999.js'), -1, 'устаревший data_999.js не удалён');
        assert.strictEqual(files.length, 8, 'ожидалось 8 чанков: ' + files.join(', '));
        assert.deepStrictEqual(
          {
            a1: sha256File(path.join(dataDir, ARCH1)),
            a2: sha256File(path.join(dataDir, ARCH2))
          },
          before,
          'архивы изменились после export'
        );
      });
    }
  },
  {
    id: 'issue-p1-17g',
    name: 'экспортированный чанк читается вьюером (parseChunkContent + getConversationMessages)',
    run() {
      withWorkdir(function(dir) {
        runArchives(dir, ['export']);
        const chunk = findChunkByChatId(readChunks(dir), ID_A);
        const { api } = loadApp();
        const parsed = api.parseChunkContent(chunk.text);
        assert.ok(parsed.data && parsed.data.length === 1, 'parseChunkContent не прочитал чанк: ' + parsed.error);
        const messages = api.getConversationMessages(parsed.data[0]);
        assert.deepStrictEqual(messages.map(m => m.author), ['user', 'ChatGPT']);
        assert.strictEqual(messages[0].parts[0].text, 'привет');
        assert.ok(
          /Размышления/.test(messages[1].parts[0].text) && /ответ/.test(messages[1].parts[0].text),
          'в ответе ассистента ожидались размышления и текст ответа:\n' + messages[1].parts[0].text
        );
        assert.strictEqual(messages[0].inserted_at, AT);
      });
    }
  },
  {
    id: 'issue-p1-19a',
    name: 'export пишет index.json: 8 чатов, file, content_hash, updated_at, message_count',
    run() {
      withWorkdir(function(dir) {
        runArchives(dir, ['export']);
        const index = readIndex(dir);
        assert.strictEqual(index.schema, 1);
        assert.strictEqual(index.chunk_size, 1);
        const ids = Object.keys(index.chats);
        assert.strictEqual(ids.length, 8, 'в индексе должно быть 8 чатов: ' + ids.join(', '));
        for (const id of ids) {
          const e = index.chats[id];
          assert.ok(/^data_\d+\.js$/.test(e.file), 'нет file у ' + id + ': ' + JSON.stringify(e));
          assert.ok(/^sha256:[0-9a-f]{64}$/.test(e.content_hash), 'нет content_hash у ' + id);
          assert.ok(e.updated_at, 'нет updated_at у ' + id);
          assert.strictEqual(typeof e.message_count, 'number', 'нет message_count у ' + id);
        }
        assert.strictEqual(index.chats[ID_B].message_count, 4);
        assert.strictEqual(readChunks(dir).length, 8);
      });
    }
  },
  {
    id: 'issue-p1-19b',
    name: 'новый архив → export добавляет только новый чат (data_009.js), старые файлы не тронуты',
    run() {
      withWorkdir(function(dir) {
        runArchives(dir, ['export']);
        const chanks = path.join(dir, 'data', 'chanks');
        const before = sha256Dir(chanks);

        buildArchive(path.join(dir, 'data'), ARCH3, [chatA('SIG-3', 3.5, 130), chatH()], []);

        const out = runArchives(dir, ['export']);
        assert.ok(/новых: 1/.test(out), 'в выводе нет «новых: 1»:\n' + out);
        assert.ok(/обновлено: 0/.test(out), 'в выводе нет «обновлено: 0»:\n' + out);
        assert.ok(out.indexOf(ID_H) !== -1, 'новый чат не показан в выводе:\n' + out);

        const chunks = readChunks(dir);
        assert.deepStrictEqual(chunks.map(c => c.file), [
          'data_001.js', 'data_002.js', 'data_003.js', 'data_004.js',
          'data_005.js', 'data_006.js', 'data_007.js', 'data_008.js', 'data_009.js'
        ]);
        assert.deepStrictEqual(chunks[8].data.map(c => c.id), [ID_H]);
        assert.strictEqual(chunks[8].data[0].title, 'Чат H');

        const after = sha256Dir(chanks);
        for (const f of Object.keys(before)) {
          assert.strictEqual(after[f], before[f], 'старый файл ' + f + ' изменился');
        }

        const index = readIndex(dir);
        assert.strictEqual(Object.keys(index.chats).length, 9);
        assert.strictEqual(index.chats[ID_H].file, 'data_009.js');

        const { api } = loadApp();
        const parsed = api.parseChunkContent(chunks[8].text);
        const msgs = api.getConversationMessages(parsed.data[0]);
        assert.deepStrictEqual(msgs.map(m => m.parts[0].text), ['новый вопрос', 'новый ответ']);
      });
    }
  },
  {
    id: 'issue-p1-19c',
    name: 'дописанный чат → обновляется только его файл, индекс обновляется',
    run() {
      withWorkdir(function(dir) {
        runArchives(dir, ['export']);
        const chanks = path.join(dir, 'data', 'chanks');
        const before = sha256Dir(chanks);

        buildArchive(path.join(dir, 'data'), ARCH3, [chatB6()], []);

        const out = runArchives(dir, ['export']);
        assert.ok(/новых: 0/.test(out), 'ожидалось «новых: 0»:\n' + out);
        assert.ok(/обновлено: 1/.test(out), 'ожидалось «обновлено: 1»:\n' + out);

        const after = sha256Dir(chanks);
        const changed = Object.keys(before).filter(f => after[f] !== before[f]);
        assert.deepStrictEqual(changed, ['data_003.js'], 'должен измениться только файл чата B');
        assert.strictEqual(Object.keys(after).length, 8, 'новых файлов быть не должно');

        const chunks = readChunks(dir);
        const conv = findChunkByChatId(chunks, ID_B).data[0];
        assert.strictEqual(conv.updated_at, '2026-12-27T09:00:05.000Z');
        const nodeIds = Object.keys(conv.mapping).filter(k => k !== 'root').sort();
        assert.deepStrictEqual(nodeIds, ['1', '2', '3', '4', '5', '6']);
        assert.strictEqual(conv.mapping['6'].message.fragments[0].content, 'ответ 3');

        const index = readIndex(dir);
        assert.strictEqual(index.chats[ID_B].message_count, 6);
        assert.strictEqual(index.chats[ID_B].updated_at, '2026-12-27T09:00:05.000Z');
        assert.strictEqual(index.chats[ID_B].file, 'data_003.js');
      });
    }
  },
  {
    id: 'issue-p1-19d',
    name: 'export --rebuild пересобирает всё: лишние чанки и чаты удаляются',
    run() {
      withWorkdir(function(dir) {
        runArchives(dir, ['export']);
        const dataDir = path.join(dir, 'data');
        buildArchive(dataDir, ARCH3, [chatH()], []);
        runArchives(dir, ['export']);
        assert.strictEqual(readChunks(dir).length, 9);

        fs.unlinkSync(path.join(dataDir, ARCH3));
        const out = runArchives(dir, ['export', '--rebuild']);
        assert.ok(/Полная пересборка/.test(out), 'в выводе нет «Полная пересборка»:\n' + out);

        const chunks = readChunks(dir);
        assert.deepStrictEqual(chunks.map(c => c.file), [
          'data_001.js', 'data_002.js', 'data_003.js', 'data_004.js',
          'data_005.js', 'data_006.js', 'data_007.js', 'data_008.js'
        ]);
        assert.ok(chunks.every(c => c.data.every(x => x.id !== ID_H)), 'чат H остался после rebuild');
        assert.strictEqual(Object.keys(readIndex(dir).chats).length, 8);
      });
    }
  },
  {
    id: 'issue-p1-19e',
    name: 'повторный export без изменений ничего не пишет',
    run() {
      withWorkdir(function(dir) {
        runArchives(dir, ['export']);
        const chanks = path.join(dir, 'data', 'chanks');
        const before = sha256Dir(chanks);
        const out = runArchives(dir, ['export']);
        assert.ok(/новых: 0/.test(out) && /обновлено: 0/.test(out), 'ожидалось 0/0:\n' + out);
        assert.ok(/без изменений: 8/.test(out), 'ожидалось «без изменений: 8»:\n' + out);
        assert.deepStrictEqual(sha256Dir(chanks), before, 'файлы чанков изменились');
      });
    }
  },
  {
    id: 'issue-p1-20a',
    name: 'export копирует картинки чата в data/chanks/files/<chat_id>/',
    run() {
      withWorkdir(function(dir) {
        runArchives(dir, ['export']);
        const filesDir = path.join(dir, 'data', 'chanks', 'files');
        const img = path.join(filesDir, ID_G, 'image.png');
        assert.ok(fs.existsSync(img), 'нет скопированной картинки ' + img);
        assert.strictEqual(fs.readFileSync(img, 'utf8'), 'PNG', 'содержимое не совпадает с архивом');
        assert.ok(!fs.existsSync(path.join(filesDir, ID_G, 'doc.pdf')), 'не-картинка не должна копироваться');
        assert.deepStrictEqual(fs.readdirSync(filesDir), [ID_G], 'ожидался каталог только с вложениями чата G');
      });
    }
  },
  {
    id: 'issue-p1-20b',
    name: 'в чанке — markdown-картинка с путём, не-картинка — в «_Вложения: …_»',
    run() {
      withWorkdir(function(dir) {
        runArchives(dir, ['export']);
        const chunk = findChunkByChatId(readChunks(dir), ID_G);
        const raw = JSON.stringify(chunk.data[0].mapping);
        const url = 'data/chanks/files/' + ID_G + '/image.png';
        assert.ok(raw.indexOf('![image.png](' + url + ')') !== -1, 'нет markdown-картинки:\n' + raw.slice(0, 500));
        assert.ok(
          raw.indexOf('_Вложения:_ doc.pdf (2,0 КБ) — файл не входит в выгрузку') !== -1,
          'нет строки «_Вложения:_ doc.pdf (2,0 КБ) — файл не входит в выгрузку»'
        );
        assert.ok(raw.indexOf('data:image') === -1, 'не должно быть data:image');
      });
    }
  },
  {
    id: 'issue-p1-20c',
    name: 'вьюер рендерит вложение как <img> с путём из чанка',
    run() {
      withWorkdir(function(dir) {
        runArchives(dir, ['export']);
        const chunk = findChunkByChatId(readChunks(dir), ID_G);
        const { api } = loadApp();
        const conv = api.parseChunkContent(chunk.text).data[0];
        const msgs = api.getConversationMessages(conv);
        const html = api.parseContent(msgs[0].parts[0].text);
        assert.ok(
          html.indexOf('<img src="data/chanks/files/' + ID_G + '/image.png"') !== -1,
          'нет <img> в HTML:\n' + html
        );
      });
    }
  },
  {
    id: 'issue-p1-20d',
    name: 'export --rebuild очищает устаревшие каталоги в files/ и копирует картинки заново',
    run() {
      withWorkdir(function(dir) {
        runArchives(dir, ['export']);
        const filesDir = path.join(dir, 'data', 'chanks', 'files');
        fs.mkdirSync(path.join(filesDir, 'stale-chat'), { recursive: true });
        fs.writeFileSync(path.join(filesDir, 'stale-chat', 'old.png'), 'OLD');
        runArchives(dir, ['export', '--rebuild']);
        assert.ok(!fs.existsSync(path.join(filesDir, 'stale-chat')), 'устаревший каталог не удалён');
        assert.ok(fs.existsSync(path.join(filesDir, ID_G, 'image.png')), 'картинка не пересоздана после rebuild');
      });
    }
  },
  {
    id: 'issue-p1-20e',
    name: 'инкрементальный export сохраняет files/ и восстанавливает пропавшую картинку',
    run() {
      withWorkdir(function(dir) {
        runArchives(dir, ['export']);
        const filesDir = path.join(dir, 'data', 'chanks', 'files');
        const img = path.join(filesDir, ID_G, 'image.png');

        let out = runArchives(dir, ['export']);
        assert.ok(/обновлено: 0/.test(out), 'ожидалось «обновлено: 0»:\n' + out);
        assert.ok(fs.existsSync(img), 'картинка пропала после повторного export');

        fs.unlinkSync(img);
        out = runArchives(dir, ['export']);
        assert.ok(/обновлено: 1/.test(out), 'ожидалось «обновлено: 1» после потери картинки:\n' + out);
        assert.ok(fs.existsSync(img), 'картинка не восстановлена');
        assert.strictEqual(fs.readFileSync(img, 'utf8'), 'PNG');
      });
    }
  },
  {
    id: 'issue-p1-21a',
    name: 'THINK экспортируется блоком «_Размышления:_» с цитатой перед ответом',
    run() {
      withThinkWorkdir(function(dir) {
        runArchives(dir, ['export']);
        const conv = findChunkByChatId(readChunks(dir), ID_T1).data[0];
        const m = conv.mapping;
        const nodeIds = Object.keys(m).filter(k => k !== 'root').sort();
        assert.deepStrictEqual(nodeIds, ['1', '2'], 'THINK не должен быть отдельным узлом');
        assert.strictEqual(m['1'].message.fragments[0].content, 'вопрос');
        assert.strictEqual(
          m['2'].message.fragments[0].content,
          '_Размышления:_\n\n> сначала подумаю\n> и ещё раз\n\nответ после размышления\n\n' +
          '_Источники (веб-поиск):_\n\n- [Result 1](https://example.com/r)'
        );
      });
    }
  },
  {
    id: 'issue-p1-21b',
    name: 'сообщение только с THINK не теряется: размышления + пометка',
    run() {
      withThinkWorkdir(function(dir) {
        runArchives(dir, ['export']);
        const conv = findChunkByChatId(readChunks(dir), ID_T2).data[0];
        const m = conv.mapping;
        const nodeIds = Object.keys(m).filter(k => k !== 'root').sort();
        assert.deepStrictEqual(nodeIds, ['1', '2']);
        assert.strictEqual(
          m['2'].message.fragments[0].content,
          '_Размышления:_\n\n> думал, но не ответил\n\n_Ответ не сформирован (THINK/поиск)_'
        );
      });
    }
  },
  {
    id: 'issue-p1-21c',
    name: 'сообщение только с TOOL_SEARCH не теряется: пометка без блока размышлений',
    run() {
      withThinkWorkdir(function(dir) {
        runArchives(dir, ['export']);
        const conv = findChunkByChatId(readChunks(dir), ID_T3).data[0];
        const m = conv.mapping;
        const nodeIds = Object.keys(m).filter(k => k !== 'root').sort();
        assert.deepStrictEqual(nodeIds, ['1', '2']);
        assert.strictEqual(
          m['2'].message.fragments[0].content,
          '_Ответ не сформирован (THINK/поиск)_'
        );
      });
    }
  },
  {
    id: 'issue-p1-21d',
    name: 'вьюер рендерит размышления как <blockquote>, заголовок и пометку — как <em>',
    run() {
      withThinkWorkdir(function(dir) {
        runArchives(dir, ['export']);
        const { api } = loadApp();
        const chunks = readChunks(dir);

        const conv1 = api.parseChunkContent(findChunkByChatId(chunks, ID_T1).text).data[0];
        const msg1 = api.getConversationMessages(conv1)[1];
        const html1 = api.parseContent(msg1.parts[0].text);
        assert.ok(/<em>Размышления:<\/em>/.test(html1), 'нет заголовка размышлений:\n' + html1);
        assert.ok(/<blockquote>сначала подумаю/.test(html1), 'нет цитаты размышлений:\n' + html1);
        assert.ok(html1.indexOf('ответ после размышления') !== -1, 'потерян ответ:\n' + html1);

        const conv2 = api.parseChunkContent(findChunkByChatId(chunks, ID_T2).text).data[0];
        const msg2 = api.getConversationMessages(conv2)[1];
        const html2 = api.parseContent(msg2.parts[0].text);
        assert.ok(
          /<em>Ответ не сформирован \(THINK\/поиск\)<\/em>/.test(html2),
          'нет пометки «Ответ не сформирован»:\n' + html2
        );
      });
    }
  },
  {
    id: 'issue-p1-21e',
    name: 'старый index.json без export_version → export делает полную пересборку',
    run() {
      withThinkWorkdir(function(dir) {
        runArchives(dir, ['export']);
        const indexPath = path.join(dir, 'data', 'chanks', 'index.json');
        const index = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
        assert.ok(index.export_version, 'в index.json нет export_version');
        delete index.export_version;
        fs.writeFileSync(indexPath, JSON.stringify(index));

        const out = runArchives(dir, ['export']);
        assert.ok(/Полная пересборка/.test(out), 'ожидалась полная пересборка:\n' + out);
        const after = JSON.parse(fs.readFileSync(indexPath, 'utf8'));
        assert.ok(after.export_version, 'export_version не записан после пересборки');
      });
    }
  },
  {
    id: 'issue-p1-22a',
    name: 'источники веб-поиска экспортируются блоком «_Источники (веб-поиск):_»',
    run() {
      withSourcesWorkdir(function(dir) {
        runArchives(dir, ['export']);
        const conv = findChunkByChatId(readChunks(dir), ID_S).data[0];
        const content = conv.mapping['2'].message.fragments[0].content;
        const expected =
          'ответ со ссылками\n\n' +
          '_Источники (веб-поиск):_\n\n' +
          '- [A1](https://a.example/1) — Site A\n' +
          '- [B2](https://b.example/2)\n' +
          '- [C3](https://c.example/3) — Site C\n' +
          '- [I5](https://img.example/5)\n' +
          '- [D4](https://d.example/4)';
        assert.strictEqual(content, expected);
        assert.ok(content.indexOf('A1 dup') === -1, 'дубль URL должен схлопываться');
        assert.ok(JSON.stringify(conv).indexOf('SIG') === -1, 'signature не должен попадать');
        assert.ok(readIndex(dir).export_version >= 3, 'export_version должен быть >= 3');
      });
    }
  },
  {
    id: 'issue-p1-22b',
    name: 'вьюер рендерит блок источников: <em> + <ul> с полными ссылками',
    run() {
      withSourcesWorkdir(function(dir) {
        runArchives(dir, ['export']);
        const { api } = loadApp();
        const conv = api.parseChunkContent(findChunkByChatId(readChunks(dir), ID_S).text).data[0];
        const msg = api.getConversationMessages(conv)[1];
        const html = api.parseContent(msg.parts[0].text);
        assert.ok(/<em>Источники \(веб-поиск\):<\/em>/.test(html), 'нет заголовка источников:\n' + html);
        assert.ok(/<ul>/.test(html) && /<li>/.test(html), 'нет списка источников:\n' + html);
        assert.ok(
          html.indexOf('<a href="https://a.example/1" target="_blank">A1</a> — Site A') !== -1,
          'нет ссылки на источник:\n' + html
        );
      });
    }
  },
  {
    id: 'issue-p1-22c',
    name: 'сообщения без результатов поиска блок источников не получают',
    run() {
      withWorkdir(function(dir) {
        runArchives(dir, ['export']);
        const conv = findChunkByChatId(readChunks(dir), ID_D1).data[0];
        assert.strictEqual(conv.mapping['2'].message.fragments[0].content, 'одинаковый ответ');
        assert.ok(JSON.stringify(conv.mapping).indexOf('_Источники') === -1);
      });
    }
  },
  {
    id: 'issue-p1-23a',
    name: 'в строке «_Вложения:_» — размер файла и пометка «файл не входит в выгрузку»',
    run() {
      withWorkdir(function(dir) {
        runArchives(dir, ['export']);
        const conv = findChunkByChatId(readChunks(dir), ID_G).data[0];
        const content = conv.mapping['1'].message.fragments[0].content;
        assert.strictEqual(
          content,
          'см. файлы\n\n![image.png](data/chanks/files/' + ID_G + '/image.png)\n\n' +
          '_Вложения:_ doc.pdf (2,0 КБ) — файл не входит в выгрузку'
        );
        assert.strictEqual(readIndex(dir).export_version, 4);
      });
    }
  },
  {
    id: 'issue-p1-23b',
    name: 'несколько файлов: размеры и «файлы не входят в выгрузку»',
    run() {
      withPlainWorkdir(function(dir) {
        runArchives(dir, ['export']);
        const conv = findChunkByChatId(readChunks(dir), ID_P).data[0];
        assert.strictEqual(
          conv.mapping['1'].message.fragments[0].content,
          'посмотри файлы\n\n_Вложения:_ a.log (30,4 КБ), b.json (11,5 КБ) — файлы не входят в выгрузку'
        );
      });
    }
  },
  {
    id: 'issue-p1-23c',
    name: 'файл без file_size: имя без скобок, пометка остаётся',
    run() {
      withPlainWorkdir(function(dir) {
        runArchives(dir, ['export']);
        const conv = findChunkByChatId(readChunks(dir), ID_P).data[0];
        assert.strictEqual(
          conv.mapping['3'].message.fragments[0].content,
          '_Вложения:_ no_size.txt — файл не входит в выгрузку'
        );
      });
    }
  },
  {
    id: 'issue-p1-23d',
    name: 'вьюер рендерит строку вложений: <em>Вложения:</em> + размер + пометка',
    run() {
      withPlainWorkdir(function(dir) {
        runArchives(dir, ['export']);
        const { api } = loadApp();
        const conv = api.parseChunkContent(findChunkByChatId(readChunks(dir), ID_P).text).data[0];
        const msg = api.getConversationMessages(conv)[0];
        const html = api.parseContent(msg.parts[0].text);
        assert.ok(/<em>Вложения:<\/em>/.test(html), 'нет метки «Вложения»:\n' + html);
        assert.ok(html.indexOf('a.log (30,4 КБ)') !== -1, 'нет размера файла:\n' + html);
        assert.ok(html.indexOf('файлы не входят в выгрузку') !== -1, 'нет пометки:\n' + html);
      });
    }
  }
];



