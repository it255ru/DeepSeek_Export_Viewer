'use strict';

// Тесты convert.py: скрипт копируется в изолированный временный каталог
// и запускается через python3, чтобы не трогать рабочую копию проекта.

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const CONVERT_PY = path.join(ROOT, 'convert.py');

const SAMPLE = [
  { id: 'a', title: 'Первый диалог', inserted_at: '2025-01-02T10:00:00', mapping: {} },
  { id: 'b', title: 'Второй диалог', inserted_at: '2025-03-05T12:30:00', mapping: {} },
  { id: 'c', title: 'Третий диалог', inserted_at: '2025-02-01T09:00:00', mapping: {} }
];

// Ожидаемый порядок после сортировки «новые сначала»
const EXPECTED_ORDER = ['Второй диалог', 'Третий диалог', 'Первый диалог'];

function makeWorkdir(options) {
  const opts = options || {};
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deev-convert-'));
  fs.copyFileSync(CONVERT_PY, path.join(dir, 'convert.py'));
  if (opts.dataFile !== false) {
    fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
    fs.writeFileSync(path.join(dir, 'data', 'conversations.json'), JSON.stringify(SAMPLE), 'utf8');
  }
  return dir;
}

function runConvert(dir, args) {
  return execFileSync('python3', ['convert.py'].concat(args || []), {
    cwd: dir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe']
  });
}

function titlesFromChunk(file) {
  const text = fs.readFileSync(file, 'utf8');
  const start = text.indexOf('[');
  const end = text.lastIndexOf(']');
  assert.ok(start !== -1 && end > start, 'в чанке нет массива jsonData: ' + file);
  return JSON.parse(text.slice(start, end + 1)).map(c => c.title);
}

function cleanup(dir) {
  fs.rmSync(dir, { recursive: true, force: true });
}

module.exports = [
  {
    id: 'issue-p1-15',
    name: 'convert.py без аргументов читает data/conversations.json и пишет data/data.js + data/chanks',
    run() {
      const dir = makeWorkdir();
      try {
        runConvert(dir, []);
        assert.ok(fs.existsSync(path.join(dir, 'data', 'data.js')), 'нет data/data.js');
        assert.ok(
          fs.existsSync(path.join(dir, 'data', 'chanks', 'data_001.js')),
          'нет data/chanks/data_001.js'
        );
        assert.strictEqual(
          fs.existsSync(path.join(dir, 'chanks')),
          false,
          'в корне не должно появляться chanks/'
        );
        assert.strictEqual(
          fs.existsSync(path.join(dir, 'data.js')),
          false,
          'в корне не должно появляться data.js'
        );
        assert.deepStrictEqual(titlesFromChunk(path.join(dir, 'data', 'data.js')), EXPECTED_ORDER);
      } finally {
        cleanup(dir);
      }
    }
  },
  {
    id: 'issue-p1-15b',
    name: 'convert.py --chunk-size 1 раскладывает диалоги по data/chanks/data_###.js (новые сначала)',
    run() {
      const dir = makeWorkdir();
      try {
        runConvert(dir, ['--chunk-size', '1']);
        const chunksDir = path.join(dir, 'data', 'chanks');
        assert.deepStrictEqual(
          fs.readdirSync(chunksDir).sort(),
          ['data_001.js', 'data_002.js', 'data_003.js']
        );
        assert.deepStrictEqual(titlesFromChunk(path.join(chunksDir, 'data_001.js')), ['Второй диалог']);
        assert.deepStrictEqual(titlesFromChunk(path.join(chunksDir, 'data_003.js')), ['Первый диалог']);
      } finally {
        cleanup(dir);
      }
    }
  },
  {
    id: 'issue-p1-15c',
    name: 'convert.py создаёт недостающие каталоги для --output и --chunks-dir',
    run() {
      const dir = makeWorkdir();
      try {
        runConvert(dir, [
          '--input', 'data/conversations.json',
          '--output', 'out/sub/data.js',
          '--chunks-dir', 'out/sub/chanks',
          '--chunk-size', '2'
        ]);
        assert.ok(fs.existsSync(path.join(dir, 'out', 'sub', 'data.js')), 'нет out/sub/data.js');
        assert.deepStrictEqual(
          fs.readdirSync(path.join(dir, 'out', 'sub', 'chanks')).sort(),
          ['data_001.js', 'data_002.js']
        );
      } finally {
        cleanup(dir);
      }
    }
  },

  // ---- guard-тесты: поведение явных аргументов и ошибок ----

  {
    id: 'guard-convert-explicit-args',
    name: 'convert.py с явными путями работает как раньше (относительно каталога скрипта)',
    run() {
      const dir = makeWorkdir({ dataFile: false });
      try {
        fs.writeFileSync(path.join(dir, 'conversations.json'), JSON.stringify(SAMPLE), 'utf8');
        runConvert(dir, [
          '--input', 'conversations.json',
          '--output', 'data.js',
          '--chunk-size', '2',
          '--chunks-dir', 'chanks'
        ]);
        assert.ok(fs.existsSync(path.join(dir, 'data.js')), 'нет data.js в корне');
        assert.deepStrictEqual(
          fs.readdirSync(path.join(dir, 'chanks')).sort(),
          ['data_001.js', 'data_002.js']
        );
      } finally {
        cleanup(dir);
      }
    }
  },
  {
    id: 'issue-p1-15d',
    name: 'convert.py сообщает об отсутствии входного файла (с путём по умолчанию)',
    run() {
      const dir = makeWorkdir({ dataFile: false });
      try {
        const out = runConvert(dir, []);
        assert.ok(/не найден/.test(out), 'нет сообщения об ошибке: ' + out);
        assert.ok(
          /data[\\/]conversations\.json/.test(out),
          'в сообщении нет пути по умолчанию data/conversations.json: ' + out
        );
      } finally {
        cleanup(dir);
      }
    }
  }
];
