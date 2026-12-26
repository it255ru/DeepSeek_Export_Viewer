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
  },
  {
    id: 'guard-issues-registry',
    name: 'issues/: файлы на месте, ссылки из README живые, закрытые помечены статусом',
    run() {
      const issuesDir = path.join(ROOT, 'issues');
      const readme = fs.readFileSync(path.join(issuesDir, 'README.md'), 'utf8');
      const files = fs.readdirSync(issuesDir).filter(f => /^issue-.*\.md$/.test(f));
      assert.ok(files.length > 0, 'в issues/ нет ни одного issue-файла');

      const required = ['## Проблема', '## Причина', '## Как исправить', '## Impact', '## Критерий приёмки'];
      const nameRe = /^issue-p[01]-\d{2}-[a-z0-9-]+\.md$/;
      for (const f of files) {
        assert.ok(nameRe.test(f), 'имя файла не по формату issue-<p0|p1>-<NN>-<slug>.md: ' + f);
        const text = fs.readFileSync(path.join(issuesDir, f), 'utf8');
        for (const sec of required) {
          assert.ok(text.indexOf(sec) !== -1, 'в ' + f + ' нет раздела «' + sec + '»');
        }
        assert.ok(/\|\s*GitHub\s*\|/.test(text), 'в ' + f + ' нет строки GitHub в шапке');
      }

      // Ссылки из README должны вести на существующие файлы (закрытые issue не удаляются)
      const linked = new Set(readme.match(/issue-p[01]-\d{2}-[a-z0-9-]+\.md/g) || []);
      for (const link of linked) {
        assert.ok(files.indexOf(link) !== -1, 'битая ссылка в issues/README.md (файл удалён?): ' + link);
      }
      for (const f of files) {
        assert.ok(linked.has(f), 'файл ' + f + ' не упомянут в issues/README.md');
      }

      // Закрытые issue помечаются строкой «Статус» в шапке
      const closedPart = readme.split('## Закрытые')[1] || '';
      const closedLinks = new Set(closedPart.match(/issue-p[01]-\d{2}-[a-z0-9-]+\.md/g) || []);
      assert.ok(closedLinks.size > 0, 'в разделе «Закрытые» нет ссылок на файлы issue');
      for (const f of closedLinks) {
        const text = fs.readFileSync(path.join(issuesDir, f), 'utf8');
        assert.ok(/\|\s*Статус\s*\|/.test(text), 'закрытый issue ' + f + ' без строки «Статус» в шапке');
      }
    }
  },
  {
    id: 'issue-p1-28g',
    name: 'DOM-id, перечисленные в docs/CONTRIBUTING.md, есть в разметке data.html',
    run() {
      const contrib = fs.readFileSync(path.join(ROOT, 'docs', 'CONTRIBUTING.md'), 'utf8');
      const html = fs.readFileSync(path.join(ROOT, 'data.html'), 'utf8');
      const ids = new Set((html.match(/\bid="([^"]+)"/g) || []).map(s => s.slice(4, -1)));
      const lines = contrib.split('\n');
      const start = lines.findIndex(l => l.indexOf('DOM-идентификаторы') !== -1);
      assert.ok(start !== -1, 'в CONTRIBUTING не найден список DOM-идентификаторов');
      let block = lines[start];
      for (let i = start + 1; i < lines.length; i++) {
        block += ' ' + lines[i];
        if (lines[i].indexOf('— на них') !== -1) break;
      }
      const listed = (block.match(/`([a-z][\w-]*)`/g) || []).map(s => s.slice(1, -1));
      assert.ok(listed.length >= 5, 'список DOM-id в CONTRIBUTING слишком короткий: ' + listed.join(', '));
      const missing = listed.filter(id => !ids.has(id));
      assert.deepStrictEqual(missing, [], 'DOM-id из CONTRIBUTING отсутствуют в data.html: ' + missing.join(', '));
    }
  }

];
