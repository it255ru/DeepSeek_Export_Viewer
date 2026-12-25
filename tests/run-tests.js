'use strict';

// Раннер тестов без зависимостей.
//   node tests/run-tests.js [фильтр]              — обычный вывод
//   node tests/run-tests.js --markdown [фильтр]   — markdown-сводка (для GitHub Actions Job Summary)
//   node tests/run-tests.js guard-                — только регрессионные тесты
// Каждый файл *.test.js экспортирует массив { id, name, run }.
// Красные тесты соответствуют открытым issue из issues/ (см. issues/README.md).

const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const markdown = args.indexOf('--markdown') !== -1;
const filter = args.filter(a => a.indexOf('--') !== 0)[0] || '';

const dir = __dirname;
const files = fs.readdirSync(dir)
  .filter(f => f.endsWith('.test.js'))
  .sort();

const results = [];
for (const file of files) {
  const tests = require(path.join(dir, file));
  for (const t of tests) {
    if (filter && t.id.indexOf(filter) === -1) continue;
    try {
      t.run();
      results.push({ file: file, id: t.id, name: t.name, ok: true });
    } catch (err) {
      results.push({
        file: file,
        id: t.id,
        name: t.name,
        ok: false,
        msg: err && err.message ? String(err.message) : String(err)
      });
    }
  }
}

const passed = results.filter(r => r.ok).length;
const failed = results.length - passed;
const failedIds = results.filter(r => !r.ok).map(r => r.id);

if (markdown) {
  console.log('## Результаты тестов');
  console.log('');
  console.log('Всего: ' + results.length + ', passed: ' + passed + ', failed: ' + failed);
  console.log('');
  console.log('| | ID | Тест |');
  console.log('|---|---|---|');
  for (const r of results) {
    console.log('| ' + (r.ok ? '✅' : '❌') + ' | `' + r.id + '` | ' + String(r.name).replace(/\|/g, '\\|') + ' |');
  }
  if (failed > 0) {
    console.log('');
    console.log('Открытые issue (красные тесты): ' + failedIds.join(', '));
  }
} else {
  console.log('DeepSeek Export Viewer — тесты (node ' + process.version + ')');
  console.log('Каталог: ' + dir);
  console.log('');
  let currentFile = '';
  for (const r of results) {
    if (r.file !== currentFile) {
      currentFile = r.file;
      console.log('== ' + currentFile + ' ==');
    }
    console.log('  ' + (r.ok ? 'PASS' : 'FAIL') + '  ' + r.id + '  ' + r.name);
    if (!r.ok) {
      r.msg.split('\n').forEach(line => console.log('          ' + line));
    }
  }
  console.log('');
  console.log('Итого: ' + passed + ' passed, ' + failed + ' failed');
  if (failed > 0) {
    console.log('Красные тесты (открытые issue): ' + failedIds.join(', '));
  }
}

process.exit(failed > 0 ? 1 : 0);
