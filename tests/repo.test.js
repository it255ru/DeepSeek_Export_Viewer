'use strict';

// Проверки состояния репозитория (не логики приложения).
// Требуют git и запускаются из рабочей копии (локально / GitHub Actions).

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');

function isIgnored(relPath) {
  try {
    execFileSync('git', ['check-ignore', '-q', relPath], {
      cwd: ROOT,
      stdio: ['ignore', 'ignore', 'ignore']
    });
    return true;
  } catch (e) {
    return false;
  }
}

module.exports = [
  {
    id: 'guard-gitignore-data',
    name: 'каталог data/ есть в репозитории, а его содержимое игнорируется git',
    run() {
      assert.ok(
        fs.existsSync(path.join(ROOT, 'data', '.gitkeep')),
        'нет data/.gitkeep — каталог data/ не попадёт в репозиторий'
      );
      assert.ok(isIgnored('data/archive.zip'), 'data/archive.zip должен игнорироваться');
      assert.ok(isIgnored('data/conversations.json'), 'data/conversations.json должен игнорироваться');
      assert.ok(isIgnored('data/chanks/data_001.js'), 'вложенные файлы в data/ должны игнорироваться');
      assert.ok(!isIgnored('data/.gitkeep'), 'data/.gitkeep не должен игнорироваться');
    }
  }
];
