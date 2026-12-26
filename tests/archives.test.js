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
const { execFileSync, spawn, spawnSync } = require('child_process');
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
// ---- фикстуры для P1-26 (отчёт archives.py attachments) ----

function withReportWorkdir(fn) {
  assert.ok(fs.existsSync(ARCHIVES_PY), 'нет archives.py — issue P1-26 ещё не реализован');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deev-report-'));
  try {
    fs.copyFileSync(ARCHIVES_PY, path.join(dir, 'archives.py'));
    buildArchive(path.join(dir, 'data'), 'deepseek_data-2026-12-25.zip',
      [chatG(), chatPlain()], [G_IMG_PATH]);
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}



// ---- фикстуры для P1-24 (archives.py share: публичная share-ссылка DeepSeek) ----

const SHARE_ID = 'abc123def456';
const SHARE_URL = 'https://chat.deepseek.com/share/' + SHARE_ID;
const SHARE_TXT_ID = '7f032408-3ce6-46b1-b552-d19d2f87e45d';
const SHARE_IMG_ID = '11111111-aaaa-4aaa-8aaa-111111111111';
const SHARE_ID1 = '22222222-aaaa-4aaa-8aaa-222222222222';
const SHARE_ID2 = '33333333-aaaa-4aaa-8aaa-333333333333';
const SHARE_ID3 = '44444444-aaaa-4aaa-8aaa-444444444444';
const SHARE_TXT_BODY = '#!/bin/bash\necho hello\n';
const SHARE_IMG_BODY = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

function shareFileRef(fileId, name, body, isImage) {
  const size = Buffer.isBuffer(body) ? body.length : Buffer.byteLength(body);
  return {
    id: 'file-' + fileId,
    status: 'SUCCESS',
    file_name: name,
    from_share: true,
    file_size: size,
    model_kind: 'NORMAL',
    token_usage: 5538,
    error_code: null,
    inserted_at: 1788769794.051,
    updated_at: 1788769794.051,
    signed_path: '/file?file_id=' + fileId + '&state=st-' + fileId.slice(0, 8),
    is_image: !!isImage,
    audit_result: null
  };
}

function shareDownloadUrl(fileId, ty) {
  return '/api/file?file_id=' + fileId + '&state=st-' + fileId.slice(0, 8) + '&ty=' + ty;
}

function shareResponse(files, requestText) {
  return {
    code: 0, msg: '', toast: null,
    data: {
      biz_code: 0, biz_msg: '', biz_toast: null,
      biz_data: {
        title: 'Shared Conversation',
        model_type: 'default',
        messages: [
          {
            message_id: 'm1', parent_id: null, role: 'USER', inserted_at: 1788769794.0,
            fragments: [
              { id: 'f1', type: 'FILE', files: files },
              { type: 'REQUEST', content: requestText || 'Изучи скрипт и перечисли этапы' }
            ]
          },
          {
            message_id: 'm2', parent_id: 'm1', role: 'ASSISTANT', inserted_at: 1788769795.0,
            fragments: [{ type: 'RESPONSE', content: 'Этап 1: подготовка' }]
          }
        ]
      }
    }
  };
}

function shareRoutes(opts) {
  const o = opts || {};
  const files = o.files || [shareFileRef(SHARE_TXT_ID, '#!binbash.txt', SHARE_TXT_BODY, false)];
  const routes = {};
  routes['/api/v0/share/content?share_id=' + SHARE_ID] = o.contentStatus || {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(shareResponse(files, o.requestText))
  };
  Object.assign(routes, o.downloads || {});
  return routes;
}

function sleepMs(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

// Запускает tests/share-stub.js (отдельный процесс), ждёт порт, отдаёт base-URL и файл лога запросов.
function withShareStub(routes, fn) {
  const stubDir = fs.mkdtempSync(path.join(os.tmpdir(), 'deev-share-stub-'));
  const routesFile = path.join(stubDir, 'routes.json');
  const portFile = path.join(stubDir, 'port.txt');
  const logFile = path.join(stubDir, 'requests.log');
  fs.writeFileSync(routesFile, JSON.stringify(routes));
  fs.writeFileSync(logFile, '');
  const child = spawn(process.execPath,
    [path.join(__dirname, 'share-stub.js'), portFile, routesFile, logFile],
    { stdio: 'ignore' });
  try {
    let port = '';
    for (let i = 0; i < 100 && !port; i++) {
      if (fs.existsSync(portFile)) port = fs.readFileSync(portFile, 'utf8').trim();
      if (!port) sleepMs(50);
    }
    assert.ok(port, 'HTTP-заглушка tests/share-stub.js не запустилась');
    return fn('http://127.0.0.1:' + port, logFile);
  } finally {
    try { child.kill('SIGKILL'); } catch (e) { /* ignore */ }
    fs.rmSync(stubDir, { recursive: true, force: true });
  }
}

function withShareWorkdir(fn) {
  assert.ok(fs.existsSync(ARCHIVES_PY), 'нет archives.py — issue P1-24 ещё не реализован');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deev-share-'));
  try {
    fs.copyFileSync(ARCHIVES_PY, path.join(dir, 'archives.py'));
    fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function runArchivesRaw(dir, args) {
  const r = spawnSync('python3', ['archives.py'].concat(args || []), {
    cwd: dir,
    encoding: 'utf8'
  });
  return { status: r.status, stdout: String(r.stdout || ''), stderr: String(r.stderr || '') };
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
        assert.deepStrictEqual(messages.map(m => m.author), ['user', 'assistant']);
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
        assert.strictEqual(readIndex(dir).export_version, 5);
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
  },
  // ---- P1-24: archives.py share (публичная share-ссылка DeepSeek) ----
  // HTTP-заглушка — tests/share-stub.js (127.0.0.1, эфемерный порт): сеть не используется.
  {
    id: 'issue-p1-24a',
    name: 'share: скачивает share.json, вложения и meta.json в data/share/<share_id>/',
    run() {
      const routes = shareRoutes({
        downloads: {
          [shareDownloadUrl(SHARE_TXT_ID, 'r')]: { status: 200, body: SHARE_TXT_BODY }
        }
      });
      withShareStub(routes, function(base) {
        withShareWorkdir(function(dir) {
          const out = runArchives(dir, ['share', SHARE_URL, '--api-base', base, '--file-base', base]);
          const shareDir = path.join(dir, 'data', 'share', SHARE_ID);
          const saved = path.join(shareDir, '#!binbash.txt');
          assert.ok(fs.existsSync(saved), 'файл не сохранён: ' + saved);
          assert.strictEqual(fs.readFileSync(saved, 'utf8'), SHARE_TXT_BODY);

          const shareJson = JSON.parse(fs.readFileSync(path.join(shareDir, 'share.json'), 'utf8'));
          assert.strictEqual(shareJson.code, 0, 'share.json должен содержать ответ API');

          const meta = JSON.parse(fs.readFileSync(path.join(shareDir, 'meta.json'), 'utf8'));
          assert.strictEqual(meta.schema, 1);
          assert.strictEqual(meta.share_id, SHARE_ID);
          assert.strictEqual(meta.share_url, SHARE_URL);
          assert.strictEqual(meta.title, 'Shared Conversation');
          assert.strictEqual(meta.messages, 2);
          assert.strictEqual(meta.failed, 0);
          assert.strictEqual(meta.local_chat, null);
          assert.strictEqual(meta.files.length, 1);

          const f = meta.files[0];
          const expectedSize = Buffer.byteLength(SHARE_TXT_BODY);
          assert.strictEqual(f.file_name, '#!binbash.txt');
          assert.strictEqual(f.file_id, SHARE_TXT_ID);
          assert.strictEqual(f.is_image, false);
          assert.strictEqual(f.file_size, expectedSize);
          assert.strictEqual(f.saved_size, expectedSize);
          assert.strictEqual(f.ty, 'r');
          assert.strictEqual(f.downloaded, true);
          assert.strictEqual(
            f.sha256,
            crypto.createHash('sha256').update(SHARE_TXT_BODY).digest('hex')
          );
          assert.ok(/Файлов: 1/.test(out), 'нет итоговой строки:\n' + out);
        });
      });
    }
  },
  {
    id: 'issue-p1-24b',
    name: 'share: текст качается с ty=r, изображение — с ty=p',
    run() {
      const routes = shareRoutes({
        files: [
          shareFileRef(SHARE_TXT_ID, '#!binbash.txt', SHARE_TXT_BODY, false),
          shareFileRef(SHARE_IMG_ID, 'image.png', SHARE_IMG_BODY, true)
        ],
        downloads: {
          [shareDownloadUrl(SHARE_TXT_ID, 'r')]: { status: 200, body: SHARE_TXT_BODY },
          [shareDownloadUrl(SHARE_IMG_ID, 'p')]: {
            status: 200, body_base64: SHARE_IMG_BODY.toString('base64')
          }
        }
      });
      withShareStub(routes, function(base, logFile) {
        withShareWorkdir(function(dir) {
          runArchives(dir, ['share', SHARE_URL, '--api-base', base, '--file-base', base]);
          const shareDir = path.join(dir, 'data', 'share', SHARE_ID);
          assert.strictEqual(fs.readFileSync(path.join(shareDir, '#!binbash.txt'), 'utf8'), SHARE_TXT_BODY);
          assert.deepStrictEqual(fs.readFileSync(path.join(shareDir, 'image.png')), SHARE_IMG_BODY);

          const meta = JSON.parse(fs.readFileSync(path.join(shareDir, 'meta.json'), 'utf8'));
          const txt = meta.files.find(f => f.file_id === SHARE_TXT_ID);
          const img = meta.files.find(f => f.file_id === SHARE_IMG_ID);
          assert.strictEqual(txt.ty, 'r');
          assert.strictEqual(img.ty, 'p');
          assert.strictEqual(img.is_image, true);

          const log = fs.readFileSync(logFile, 'utf8');
          assert.ok(log.indexOf(shareDownloadUrl(SHARE_TXT_ID, 'r')) !== -1,
            'текст должен запрашиваться с ty=r:\n' + log);
          assert.ok(log.indexOf(shareDownloadUrl(SHARE_IMG_ID, 'p')) !== -1,
            'картинка должна запрашиваться с ty=p:\n' + log);
          assert.ok(log.indexOf(shareDownloadUrl(SHARE_IMG_ID, 'r')) === -1,
            'картинка не должна запрашиваться с ty=r:\n' + log);
        });
      });
    }
  },

  {
    id: 'issue-p1-24c',
    name: 'share: имена обезврежены, дубли получают .2, повторный запуск не перекачивает файлы',
    run() {
      const evil = 'evil\n';
      const one = 'first\n';
      const two = 'second\n';
      const routes = shareRoutes({
        files: [
          shareFileRef(SHARE_ID1, '../evil.txt', evil, false),
          shareFileRef(SHARE_ID2, 'doc.txt', one, false),
          shareFileRef(SHARE_ID3, 'doc.txt', two, false)
        ],
        downloads: {
          [shareDownloadUrl(SHARE_ID1, 'r')]: { status: 200, body: evil },
          [shareDownloadUrl(SHARE_ID2, 'r')]: { status: 200, body: one },
          [shareDownloadUrl(SHARE_ID3, 'r')]: { status: 200, body: two }
        }
      });
      withShareStub(routes, function(base, logFile) {
        withShareWorkdir(function(dir) {
          runArchives(dir, ['share', SHARE_URL, '--api-base', base, '--file-base', base]);
          const shareDir = path.join(dir, 'data', 'share', SHARE_ID);
          assert.strictEqual(fs.readFileSync(path.join(shareDir, 'evil.txt'), 'utf8'), evil);
          assert.ok(!fs.existsSync(path.join(dir, 'data', 'evil.txt')),
            'файл не должен выходить за каталог шары');
          assert.ok(!fs.existsSync(path.join(dir, 'data', 'share', 'evil.txt')),
            'файл не должен выходить за каталог шары');
          assert.strictEqual(fs.readFileSync(path.join(shareDir, 'doc.txt'), 'utf8'), one);
          assert.strictEqual(fs.readFileSync(path.join(shareDir, 'doc.2.txt'), 'utf8'), two);

          const countDownloads = function() {
            return fs.readFileSync(logFile, 'utf8')
              .split('\n').filter(l => l.indexOf('/api/file?') !== -1).length;
          };
          const first = countDownloads();
          assert.strictEqual(first, 3, 'ожидалось 3 скачивания:\n' + fs.readFileSync(logFile, 'utf8'));

          runArchives(dir, ['share', SHARE_URL, '--api-base', base, '--file-base', base]);
          assert.strictEqual(countDownloads(), first,
            'повторный запуск не должен перекачивать уже скачанные файлы');
          const meta = JSON.parse(fs.readFileSync(path.join(shareDir, 'meta.json'), 'utf8'));
          assert.strictEqual(meta.files.length, 3, 'дубли имён не должны плодить файлы');
          assert.ok(meta.files.every(f => f.downloaded === false), 'все файлы уже были скачаны');
        });
      });
    }
  },
  {
    id: 'issue-p1-24d',
    name: 'share: meta.json связывает шару с локальным чатом (local_chat.id и chunk)',
    run() {
      const routes = shareRoutes({
        requestText: 'см. файлы',
        files: [shareFileRef(SHARE_IMG_ID, 'image.png', SHARE_IMG_BODY, true)],
        downloads: {
          [shareDownloadUrl(SHARE_IMG_ID, 'p')]: {
            status: 200, body_base64: SHARE_IMG_BODY.toString('base64')
          }
        }
      });
      withShareStub(routes, function(base) {
        const dir = makeWorkdir();
        try {
          runArchives(dir, ['export']);
          runArchives(dir, ['share', SHARE_URL, '--api-base', base, '--file-base', base]);
          const meta = JSON.parse(fs.readFileSync(
            path.join(dir, 'data', 'share', SHARE_ID, 'meta.json'), 'utf8'));
          assert.ok(meta.local_chat, 'local_chat не найден');
          const chunkFile = findChunkByChatId(readChunks(dir), ID_G).file;
          assert.strictEqual(meta.local_chat.id, ID_G);
          assert.strictEqual(meta.local_chat.title, 'Чат G');
          assert.strictEqual(meta.local_chat.chunk, 'data/chanks/' + chunkFile);
        } finally {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      });
    }
  },

  {
    id: 'issue-p1-24e',
    name: 'share: ошибки — нет share_id, HTML-челлендж вместо JSON, файл недоступен (403)',
    run() {
      const routes = shareRoutes({
        contentStatus: { status: 202, headers: { 'Content-Type': 'text/html' }, body: '<html>challenge</html>' },
        downloads: {}
      });
      withShareStub(routes, function(base) {
        withShareWorkdir(function(dir) {
          const bad = runArchivesRaw(dir, ['share', 'https://example.com/foo', '--api-base', base, '--file-base', base]);
          assert.notStrictEqual(bad.status, 0, 'без share_id должен быть код возврата != 0');
          assert.ok(/share_id/.test(bad.stderr), 'нет сообщения про share_id:\n' + bad.stderr);

          const html = runArchivesRaw(dir, ['share', SHARE_URL, '--api-base', base, '--file-base', base]);
          assert.notStrictEqual(html.status, 0, 'HTML-челлендж должен давать код возврата != 0');
          assert.ok(/JSON|челлендж/i.test(html.stderr), 'нет сообщения про JSON/челлендж:\n' + html.stderr);
        });
      });

      const denied = shareRoutes({
        downloads: {
          [shareDownloadUrl(SHARE_TXT_ID, 'r')]: { status: 403, body: 'denied' },
          [shareDownloadUrl(SHARE_TXT_ID, 'p')]: { status: 403, body: 'denied' }
        }
      });
      withShareStub(denied, function(base) {
        withShareWorkdir(function(dir) {
          const res = runArchivesRaw(dir, ['share', SHARE_URL, '--api-base', base, '--file-base', base]);
          assert.notStrictEqual(res.status, 0, 'недоступный файл должен давать код возврата != 0');
          const meta = JSON.parse(fs.readFileSync(
            path.join(dir, 'data', 'share', SHARE_ID, 'meta.json'), 'utf8'));
          assert.strictEqual(meta.failed, 1);
          assert.ok(/403/.test(meta.files[0].error || ''), 'в meta.json нет ошибки 403:\n' + JSON.stringify(meta));
        });
      });
    }
  },
  {
    id: 'issue-p1-24f',
    name: 'share: --out задаёт каталог для share.json, файлов и meta.json',
    run() {
      const routes = shareRoutes({
        downloads: {
          [shareDownloadUrl(SHARE_TXT_ID, 'r')]: { status: 200, body: SHARE_TXT_BODY }
        }
      });
      withShareStub(routes, function(base) {
        withShareWorkdir(function(dir) {
          runArchives(dir, ['share', SHARE_URL, '--out', 'out/share', '--api-base', base, '--file-base', base]);
          const shareDir = path.join(dir, 'out', 'share', SHARE_ID);
          assert.ok(fs.existsSync(path.join(shareDir, 'meta.json')), 'нет meta.json в --out');
          assert.strictEqual(fs.readFileSync(path.join(shareDir, '#!binbash.txt'), 'utf8'), SHARE_TXT_BODY);
          assert.ok(!fs.existsSync(path.join(dir, 'data', 'share')), 'data/share не должен создаваться');
        });
      });
    }
  },

  // ---- P1-25: attach — прикрепление скачанных файлов к чату ----
  {
    id: 'issue-p1-25a',
    name: 'attach: копирует файл в files/<chat_id>/ и пишет attachments.json (идемпотентно)',
    run() {
      const body = 'PDFDATA\n';
      const routes = shareRoutes({
        requestText: 'см. файлы',
        files: [shareFileRef(SHARE_TXT_ID, 'doc.pdf', body, false)],
        downloads: {
          [shareDownloadUrl(SHARE_TXT_ID, 'r')]: { status: 200, body: body }
        }
      });
      withShareStub(routes, function(base) {
        const dir = makeWorkdir();
        try {
          runArchives(dir, ['export']);
          runArchives(dir, ['share', SHARE_URL, '--api-base', base, '--file-base', base]);
          const out = runArchives(dir, ['attach', SHARE_ID]);

          const target = path.join(dir, 'data', 'chanks', 'files', ID_G, 'doc.pdf');
          assert.ok(fs.existsSync(target), 'файл не скопирован: ' + target);
          assert.strictEqual(fs.readFileSync(target, 'utf8'), body);

          const attPath = path.join(dir, 'data', 'chanks', 'attachments.json');
          const att = JSON.parse(fs.readFileSync(attPath, 'utf8'));
          assert.strictEqual(att.schema, 1);
          assert.strictEqual(att.chats[ID_G].length, 1);
          const e = att.chats[ID_G][0];
          assert.strictEqual(e.file_name, 'doc.pdf');
          assert.strictEqual(e.path, 'data/chanks/files/' + ID_G + '/doc.pdf');
          assert.strictEqual(e.file_size, Buffer.byteLength(body));
          assert.strictEqual(e.sha256, crypto.createHash('sha256').update(body).digest('hex'));
          assert.strictEqual(e.share_id, SHARE_ID);
          assert.strictEqual(e.message_index, 0);
          assert.ok(/Файлов прикреплено: 1/.test(out), 'нет итоговой строки:\n' + out);

          runArchives(dir, ['attach', SHARE_ID]);
          const att2 = JSON.parse(fs.readFileSync(attPath, 'utf8'));
          assert.strictEqual(att2.chats[ID_G].length, 1, 'повторный attach наплодил дубли');
        } finally {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      });
    }
  },
  {
    id: 'issue-p1-25b',
    name: 'attach: без local_chat и без --chat — ошибка; с --chat — привязка к указанному чату',
    run() {
      const body = 'log\n';
      const routes = shareRoutes({
        requestText: 'такого текста нет ни в одном чате',
        files: [shareFileRef(SHARE_TXT_ID, 'a.log', body, false)],
        downloads: {
          [shareDownloadUrl(SHARE_TXT_ID, 'r')]: { status: 200, body: body }
        }
      });
      withShareStub(routes, function(base) {
        const dir = makeWorkdir();
        try {
          runArchives(dir, ['export']);
          runArchives(dir, ['share', SHARE_URL, '--api-base', base, '--file-base', base]);
          const bad = runArchivesRaw(dir, ['attach', SHARE_ID]);
          assert.notStrictEqual(bad.status, 0, 'без чата должен быть код возврата != 0');
          assert.ok(/--chat/.test(bad.stderr), 'нет сообщения про --chat:\n' + bad.stderr);

          const ok = runArchivesRaw(dir, ['attach', SHARE_ID, '--chat', 'custom-chat-id']);
          assert.strictEqual(ok.status, 0, 'с --chat должно работать:\n' + ok.stderr);
          const att = JSON.parse(fs.readFileSync(
            path.join(dir, 'data', 'chanks', 'attachments.json'), 'utf8'));
          assert.strictEqual(att.chats['custom-chat-id'].length, 1);
          assert.ok(fs.existsSync(
            path.join(dir, 'data', 'chanks', 'files', 'custom-chat-id', 'a.log')));
        } finally {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      });
    }
  },
  {
    id: 'issue-p1-25c',
    name: 'export после attach: ссылка на файл, export_version 5, attachments_hash, инкрементальное обновление',
    run() {
      const body = 'x'.repeat(2048);
      const routes = shareRoutes({
        requestText: 'см. файлы',
        files: [shareFileRef(SHARE_TXT_ID, 'doc.pdf', body, false)],
        downloads: {
          [shareDownloadUrl(SHARE_TXT_ID, 'r')]: { status: 200, body: body }
        }
      });
      withShareStub(routes, function(base) {
        const dir = makeWorkdir();
        try {
          runArchives(dir, ['export']);
          runArchives(dir, ['share', SHARE_URL, '--api-base', base, '--file-base', base]);
          runArchives(dir, ['attach', SHARE_ID]);
          const out = runArchives(dir, ['export']);

          const conv = findChunkByChatId(readChunks(dir), ID_G).data[0];
          assert.strictEqual(
            conv.mapping['1'].message.fragments[0].content,
            'см. файлы\n\n![image.png](data/chanks/files/' + ID_G + '/image.png)\n\n' +
            '_Вложения:_ [doc.pdf](data/chanks/files/' + ID_G + '/doc.pdf) (2,0 КБ)'
          );
          const index = readIndex(dir);
          assert.strictEqual(index.export_version, 5);
          assert.ok(index.chats[ID_G].attachments_hash, 'в index.json нет attachments_hash');
          assert.ok(/обновлено: 1/.test(out), 'чат должен обновиться инкрементально:\n' + out);
        } finally {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      });
    }
  },

  {
    id: 'issue-p1-25d',
    name: 'export: прикреплённый файл — ссылкой, остальные — с прежней пометкой',
    run() {
      const body = 'a'.repeat(31118);
      const routes = shareRoutes({
        requestText: 'посмотри файлы',
        files: [shareFileRef(SHARE_TXT_ID, 'a.log', body, false)],
        downloads: {
          [shareDownloadUrl(SHARE_TXT_ID, 'r')]: { status: 200, body: body }
        }
      });
      withShareStub(routes, function(base) {
        withPlainWorkdir(function(dir) {
          runArchives(dir, ['export']);
          runArchives(dir, ['share', SHARE_URL, '--api-base', base, '--file-base', base]);
          runArchives(dir, ['attach', SHARE_ID]);
          runArchives(dir, ['export']);

          const conv = findChunkByChatId(readChunks(dir), ID_P).data[0];
          assert.strictEqual(
            conv.mapping['1'].message.fragments[0].content,
            'посмотри файлы\n\n_Вложения:_ [a.log](data/chanks/files/' + ID_P +
            '/a.log) (30,4 КБ), b.json (11,5 КБ) — файл не входит в выгрузку'
          );
          assert.strictEqual(
            conv.mapping['3'].message.fragments[0].content,
            '_Вложения:_ no_size.txt — файл не входит в выгрузку'
          );
        });
      });
    }
  },
  {
    id: 'issue-p1-25e',
    name: 'export --rebuild сохраняет прикреплённые файлы и ссылку в тексте',
    run() {
      const body = 'PDFDATA\n';
      const routes = shareRoutes({
        requestText: 'см. файлы',
        files: [shareFileRef(SHARE_TXT_ID, 'doc.pdf', body, false)],
        downloads: {
          [shareDownloadUrl(SHARE_TXT_ID, 'r')]: { status: 200, body: body }
        }
      });
      withShareStub(routes, function(base) {
        const dir = makeWorkdir();
        try {
          runArchives(dir, ['export']);
          runArchives(dir, ['share', SHARE_URL, '--api-base', base, '--file-base', base]);
          runArchives(dir, ['attach', SHARE_ID]);
          runArchives(dir, ['export', '--rebuild']);

          const filesDir = path.join(dir, 'data', 'chanks', 'files', ID_G);
          assert.ok(fs.existsSync(path.join(filesDir, 'doc.pdf')),
            'прикреплённый файл удалён при --rebuild');
          assert.ok(fs.existsSync(path.join(filesDir, 'image.png')),
            'картинка не скопирована заново при --rebuild');

          const conv = findChunkByChatId(readChunks(dir), ID_G).data[0];
          const content = conv.mapping['1'].message.fragments[0].content;
          assert.ok(content.indexOf('_Вложения:_ [doc.pdf](data/chanks/files/' + ID_G +
            '/doc.pdf) (2,0 КБ)') !== -1, 'нет ссылки после --rebuild:\n' + content);
        } finally {
          fs.rmSync(dir, { recursive: true, force: true });
        }
      });
    }
  },

  // ---- P1-26: отчёт «чаты с вложенными файлами» (archives.py attachments) ----
  {
    id: 'issue-p1-26a',
    name: 'attachments: jsonl/md — только чаты с не-картинками, сортировка по размеру',
    run() {
      withReportWorkdir(function(dir) {
        runArchives(dir, ['attachments']);
        const metaDir = path.join(dir, 'data', 'meta');
        const lines = fs.readFileSync(path.join(metaDir, 'attachments.jsonl'), 'utf8')
          .trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
        assert.strictEqual(lines.length, 2, 'ожидались 2 чата с файлами:\n' + JSON.stringify(lines));
        assert.strictEqual(lines[0].id, ID_P, 'первым должен идти чат с большим объёмом');
        assert.strictEqual(lines[1].id, ID_G);
        assert.strictEqual(lines[0].files_count, 3);
        assert.strictEqual(lines[0].total_size, 31118 + 11747);
        assert.strictEqual(lines[0].restored_count, 0);
        assert.strictEqual(lines[0].files[0].file_name, 'a.log');
        assert.strictEqual(lines[0].files[0].file_size, 31118);
        assert.strictEqual(lines[0].files[0].message_index, 0);
        assert.strictEqual(lines[0].files[0].restored, false);
        assert.ok(JSON.stringify(lines).indexOf('image.png') === -1, 'картинки не учитываются');
        assert.strictEqual(lines[1].files_count, 1);
        assert.strictEqual(lines[1].total_size, 2048);
        assert.strictEqual(lines[1].files[0].file_name, 'doc.pdf');
        assert.ok(fs.existsSync(path.join(metaDir, 'attachments.md')), 'нет attachments.md');
      });
    }
  },
  {
    id: 'issue-p1-26b',
    name: 'attachments: после share + attach файл помечается восстановленным',
    run() {
      const body = 'a'.repeat(31118);
      const routes = shareRoutes({
        requestText: 'посмотри файлы',
        files: [shareFileRef(SHARE_TXT_ID, 'a.log', body, false)],
        downloads: {
          [shareDownloadUrl(SHARE_TXT_ID, 'r')]: { status: 200, body: body }
        }
      });
      withShareStub(routes, function(base) {
        withReportWorkdir(function(dir) {
          runArchives(dir, ['export']);
          runArchives(dir, ['share', SHARE_URL, '--api-base', base, '--file-base', base]);
          runArchives(dir, ['attach', SHARE_ID]);
          runArchives(dir, ['attachments']);

          const metaDir = path.join(dir, 'data', 'meta');
          const lines = fs.readFileSync(path.join(metaDir, 'attachments.jsonl'), 'utf8')
            .trim().split('\n').filter(Boolean).map(l => JSON.parse(l));
          const chat = lines.find(c => c.id === ID_P);
          assert.ok(chat, 'чат ID_P не найден в отчёте');
          assert.strictEqual(chat.restored_count, 1);
          const aLog = chat.files.find(f => f.file_name === 'a.log');
          assert.strictEqual(aLog.restored, true);
          const bJson = chat.files.find(f => f.file_name === 'b.json');
          assert.strictEqual(bJson.restored, false);

          const md = fs.readFileSync(path.join(metaDir, 'attachments.md'), 'utf8');
          assert.ok(/1\/3/.test(md), 'в отчёте нет «1/3»:\n' + md);
        });
      });
    }
  },
  {
    id: 'issue-p1-26c',
    name: 'attachments.md: сводка, таблица с чатом и файлами, раздел «Как восстановить»',
    run() {
      withReportWorkdir(function(dir) {
        runArchives(dir, ['attachments']);
        const md = fs.readFileSync(path.join(dir, 'data', 'meta', 'attachments.md'), 'utf8');
        assert.ok(/## Сводка/.test(md), 'нет раздела «Сводка»:\n' + md);
        assert.ok(md.indexOf(ID_P) !== -1, 'в отчёте нет id чата:\n' + md);
        assert.ok(md.indexOf('Чат с файлами') !== -1, 'в отчёте нет заголовка чата:\n' + md);
        assert.ok(md.indexOf('a.log') !== -1 && md.indexOf('b.json') !== -1,
          'в отчёте нет имён файлов:\n' + md);
        assert.ok(md.indexOf('30,4 КБ') !== -1, 'в отчёте нет размера файла:\n' + md);
        assert.ok(/## Как восстановить/.test(md), 'нет раздела «Как восстановить»:\n' + md);
        assert.ok(md.indexOf('archives.py share') !== -1, 'нет команды share:\n' + md);
        assert.ok(md.indexOf('archives.py attach') !== -1, 'нет команды attach:\n' + md);
        assert.ok(md.indexOf('archives.py export') !== -1, 'нет команды export:\n' + md);
      });
    }
  },

  // ---- P1-27: attach локальных файлов по реестру data/meta/attachments.jsonl ----
  {
    id: 'issue-p1-27a',
    name: 'attach --file: локальный файл прикрепляется по реестру (имя и message_index)',
    run() {
      withReportWorkdir(function(dir) {
        runArchives(dir, ['export']);
        runArchives(dir, ['attachments']);
        const localDir = path.join(dir, 'Downloads');
        fs.mkdirSync(localDir);
        const localFile = path.join(localDir, 'a.log');
        const body = 'x'.repeat(31118);
        fs.writeFileSync(localFile, body);

        const out = runArchives(dir, ['attach', '--file', localFile, '--title', 'Чат с файлами']);
        const target = path.join(dir, 'data', 'chanks', 'files', ID_P, 'a.log');
        assert.ok(fs.existsSync(target), 'файл не скопирован: ' + target);
        assert.strictEqual(fs.readFileSync(target, 'utf8'), body);

        const att = JSON.parse(fs.readFileSync(
          path.join(dir, 'data', 'chanks', 'attachments.json'), 'utf8'));
        assert.strictEqual(att.chats[ID_P].length, 1);
        const e = att.chats[ID_P][0];
        assert.strictEqual(e.file_name, 'a.log');
        assert.strictEqual(e.message_index, 0, 'message_index должен браться из реестра');
        assert.strictEqual(e.share_id, '');
        assert.strictEqual(e.file_size, 31118);
        assert.strictEqual(e.sha256, crypto.createHash('sha256').update(body).digest('hex'));
        assert.ok(/Файлов прикреплено: 1/.test(out), 'нет итоговой строки:\n' + out);

        runArchives(dir, ['export']);
        const conv = findChunkByChatId(readChunks(dir), ID_P).data[0];
        assert.strictEqual(
          conv.mapping['1'].message.fragments[0].content,
          'посмотри файлы\n\n_Вложения:_ [a.log](data/chanks/files/' + ID_P +
          '/a.log) (30,4 КБ), b.json (11,5 КБ) — файл не входит в выгрузку'
        );
      });
    }
  },
  {
    id: 'issue-p1-27b',
    name: 'attach --file --name: локальное имя отличается — берётся имя из реестра',
    run() {
      withReportWorkdir(function(dir) {
        runArchives(dir, ['export']);
        runArchives(dir, ['attachments']);
        const localDir = path.join(dir, 'Downloads');
        fs.mkdirSync(localDir);
        const localFile = path.join(localDir, 'document (1).txt');
        fs.writeFileSync(localFile, 'b'.repeat(11747));

        runArchives(dir, ['attach', '--file', localFile, '--name', 'b.json', '--chat', ID_P]);
        const target = path.join(dir, 'data', 'chanks', 'files', ID_P, 'b.json');
        assert.ok(fs.existsSync(target), 'файл не скопирован как b.json');
        const att = JSON.parse(fs.readFileSync(
          path.join(dir, 'data', 'chanks', 'attachments.json'), 'utf8'));
        assert.strictEqual(att.chats[ID_P][0].file_name, 'b.json');
        assert.strictEqual(att.chats[ID_P][0].message_index, 0);

        runArchives(dir, ['export']);
        const conv = findChunkByChatId(readChunks(dir), ID_P).data[0];
        const content = conv.mapping['1'].message.fragments[0].content;
        assert.ok(content.indexOf('[b.json](data/chanks/files/' + ID_P +
          '/b.json) (11,5 КБ)') !== -1, 'нет ссылки на b.json:\n' + content);
      });
    }
  },

  {
    id: 'issue-p1-27c',
    name: 'attach --file: ошибки — несуществующий чат, неоднозначный --title, нет файла',
    run() {
      withReportWorkdir(function(dir) {
        runArchives(dir, ['export']);
        runArchives(dir, ['attachments']);
        const localDir = path.join(dir, 'Downloads');
        fs.mkdirSync(localDir);
        const localFile = path.join(localDir, 'a.log');
        fs.writeFileSync(localFile, 'a');

        const badChat = runArchivesRaw(dir, ['attach', '--file', localFile, '--chat', 'nope']);
        assert.notStrictEqual(badChat.status, 0, 'несуществующий чат должен давать код != 0');
        assert.ok(/не найден/i.test(badChat.stderr), 'нет сообщения про чат:\n' + badChat.stderr);

        const ambiguous = runArchivesRaw(dir, ['attach', '--file', localFile, '--title', 'Чат']);
        assert.notStrictEqual(ambiguous.status, 0, 'неоднозначный --title должен давать код != 0');
        assert.ok(ambiguous.stderr.indexOf(ID_P) !== -1 || ambiguous.stderr.indexOf(ID_G) !== -1,
          'в ошибке нет списка кандидатов:\n' + ambiguous.stderr);

        const noFile = runArchivesRaw(dir, ['attach', '--chat', ID_P]);
        assert.notStrictEqual(noFile.status, 0, 'без файла/шары должен быть код != 0');
        assert.ok(/--file|share/i.test(noFile.stderr), 'нет подсказки про --file/share:\n' + noFile.stderr);
      });
    }
  },
  {
    id: 'issue-p1-27d',
    name: 'attach: смешанные записи (шара 0 + ручная null) с одним file_name не ломают export',
    run() {
      const body = 'a'.repeat(31118);
      const routes = shareRoutes({
        requestText: 'посмотри файлы',
        files: [shareFileRef(SHARE_TXT_ID, 'a.log', body, false)],
        downloads: {
          [shareDownloadUrl(SHARE_TXT_ID, 'r')]: { status: 200, body: body }
        }
      });
      withShareStub(routes, function(base) {
        withReportWorkdir(function(dir) {
          runArchives(dir, ['export']);
          runArchives(dir, ['share', SHARE_URL, '--api-base', base, '--file-base', base]);
          runArchives(dir, ['attach', SHARE_ID]);
          // вторая запись с тем же file_name, но message_index: null (реестр не строили)
          const localDir = path.join(dir, 'Downloads');
          fs.mkdirSync(localDir);
          const localFile = path.join(localDir, 'copy.bin');
          fs.writeFileSync(localFile, body);
          runArchives(dir, ['attach', '--file', localFile, '--name', 'a.log', '--chat', ID_P]);

          const out = runArchives(dir, ['export']);
          const conv = findChunkByChatId(readChunks(dir), ID_P).data[0];
          const content = conv.mapping['1'].message.fragments[0].content;
          assert.ok(content.indexOf('[a.log](data/chanks/files/' + ID_P + '/a.log)') !== -1,
            'нет ссылки на a.log после смешанного attach:\n' + content);
          assert.ok(/обновлено: 1/.test(out), 'чат должен обновиться:\n' + out);
        });
      });
    }
  },

  // ---- P1-28: чистка легаси ----
  {
    id: 'issue-p1-28c',
    name: 'message_text не принимает неиспользуемый параметр chat_id',
    run() {
      const out = execFileSync('python3', ['-B', '-c',
        'import inspect, archives; print(",".join(inspect.signature(archives.message_text).parameters))'],
        { cwd: ROOT, encoding: 'utf8' });
      const params = out.trim().split(',');
      assert.ok(params.indexOf('chat_id') === -1, 'в message_text остался chat_id: ' + out.trim());
      assert.ok(params.indexOf('attached') !== -1 && params.indexOf('message_index') !== -1,
        'потеряны нужные параметры: ' + out.trim());
      assert.ok(params.indexOf('msg') !== -1 && params.indexOf('images') !== -1,
        'потеряны нужные параметры: ' + out.trim());
    }
  },
  {
    id: 'guard-dirsource-unpacked',
    name: 'распакованный архив (каталог с manifest.json) читается scan и export',
    run() {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deev-dirsrc-'));
      try {
        fs.copyFileSync(ARCHIVES_PY, path.join(dir, 'archives.py'));
        const archDir = path.join(dir, 'data', 'deepseek_data-2026-12-25');
        fs.mkdirSync(path.join(archDir, 'chat_sessions'), { recursive: true });
        fs.writeFileSync(path.join(archDir, 'manifest.json'),
          JSON.stringify({ export_format_version: 3 }));
        fs.writeFileSync(path.join(archDir, 'user.json'), JSON.stringify(USER));
        fs.writeFileSync(path.join(archDir, 'chat_sessions', ID_G + '.json'),
          JSON.stringify(chatG()));
        const imgPath = path.join(archDir, G_IMG_PATH.replace(/\//g, path.sep));
        fs.mkdirSync(path.dirname(imgPath), { recursive: true });
        fs.writeFileSync(imgPath, 'PNG');

        const scanOut = runArchives(dir, ['scan']);
        assert.ok(/сессий 1/.test(scanOut), 'scan не увидел распакованный архив:\n' + scanOut);
        runArchives(dir, ['export']);
        const conv = findChunkByChatId(readChunks(dir), ID_G).data[0];
        assert.strictEqual(conv.title, 'Чат G');
        assert.ok(fs.existsSync(path.join(dir, 'data', 'chanks', 'files', ID_G, 'image.png')),
          'картинка из распакованного архива не скопирована');
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  }

];



