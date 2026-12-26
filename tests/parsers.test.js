'use strict';

// Тесты конвейера разбора Markdown/кода из data.html.
// Префикс issue-p0-NN — тест-приёмка соответствующего issue (красный до фикса).
// Префикс guard — защита уже корректного поведения от регрессий.

const assert = require('assert');
const { loadApp } = require('./load-app');

let cached = null;
function api() {
  if (!cached) cached = loadApp().api;
  return cached;
}

module.exports = [
  {
    id: 'issue-p0-01',
    name: 'markdown-список через "-" рендерится как <ul>, а не YAML-блок',
    run() {
      const out = api().parseContent('Список:\n- один пункт\n- два пункта\n- три пункта');
      assert.ok(!/language-yaml/.test(out), 'список ушёл в YAML-код-блок:\n' + out);
      assert.ok(/<ul>/.test(out), 'нет <ul>:\n' + out);
      assert.strictEqual((out.match(/<li>/g) || []).length, 3, 'ожидалось 3 <li>:\n' + out);
    }
  },
  {
    id: 'issue-p0-01b',
    name: '"-" список после абзаца не ломает соседний текст',
    run() {
      const out = api().parseContent('Варианты:\n- первый\n- второй\n\nИтог: готово.');
      assert.ok(!/language-yaml/.test(out), 'список ушёл в YAML-код-блок:\n' + out);
      assert.ok(/Итог: готово\./.test(out), 'потерян текст после списка:\n' + out);
    }
  },
  {
    id: 'issue-p0-02',
    name: 'дефисные латинские слова не превращаются в PowerShell-блок',
    run() {
      const out = api().parseContent('state-of-the-art\nwell-known\nfull-text-search');
      assert.ok(!/language-powershell/.test(out), 'текст ушёл в PowerShell-код-блок:\n' + out);
      assert.ok(/state-of-the-art/.test(out), 'потерян текст:\n' + out);
    }
  },
  {
    id: 'issue-p0-03',
    name: 'латинские "Key: value" строки в прозе не превращаются в YAML-блок',
    run() {
      const out = api().parseContent('Note: this is just a sentence about builds\nStatus: everything is fine');
      assert.ok(!/language-yaml/.test(out), 'проза ушла в YAML-код-блок:\n' + out);
    }
  },
  {
    id: 'issue-p0-04',
    name: 'CRLF (\\r\\n) не ломает фенсы и таблицы',
    run() {
      const out = api().parseContent('```python\r\nprint(1)\r\n```');
      assert.ok(/language-python/.test(out), 'фенс с CRLF не распознан:\n' + out);
      assert.ok(out.indexOf('```') === -1, 'в выводе остались бэктики:\n' + out);

      const table = api().parseContent('| a | b |\r\n| --- | --- |\r\n| 1 | 2 |');
      assert.ok(/<table>/.test(table), 'таблица с CRLF не распознана:\n' + table);
    }
  },
  {
    id: 'issue-p0-05',
    name: 'фенсы с "нестандартным" языком, ~ и 4 бэктиками распознаются',
    run() {
      const cases = [
        { input: '```c++\nint main() { return 0; }\n```', expect: 'language-cpp' },
        { input: '```shell-session\n$ ls -la\n```', expect: 'language-bash' },
        { input: '```python \nprint(1)\n```', expect: 'language-python' },
        { input: '~~~python\nprint(1)\n~~~', expect: 'language-python' },
        { input: '````python\nprint(1)\n````', expect: 'language-python' }
      ];
      for (const c of cases) {
        const out = api().parseContent(c.input);
        assert.ok(new RegExp(c.expect).test(out), 'ожидался ' + c.expect + ' для входа:\n' + c.input + '\nполучено:\n' + out);
        assert.ok(out.indexOf('```') === -1, 'в выводе остались бэктики для входа:\n' + c.input + '\nполучено:\n' + out);
        assert.ok(out.indexOf('~~~') === -1, 'в выводе остались тильды для входа:\n' + c.input + '\nполучено:\n' + out);
      }
    }
  },
  {
    id: 'issue-p0-06',
    name: 'незакрытый фенс трактуется как код до конца текста',
    run() {
      const out = api().parseContent('```python\nprint(1)\nprint(2)');
      assert.ok(/language-python/.test(out), 'код не распознан:\n' + out);
      assert.ok(out.indexOf('```') === -1, 'в выводе остался маркер фенса:\n' + out);
    }
  },
  {
    id: 'issue-p0-07',
    name: 'bash-скрипт без shebang распознаётся как код',
    run() {
      const out = api().parseContent('echo $HOME\ncd /tmp && ls\nexport PATH=$PATH:/usr/bin');
      assert.ok(/language-bash/.test(out), 'bash без shebang остался текстом:\n' + out);
    }
  },

  // ---- guard-тесты: текущее корректное поведение ----

  {
    id: 'guard-yaml-fence',
    name: 'явный yaml-фенс остаётся YAML-блоком',
    run() {
      const out = api().parseContent('```yaml\nkey: value\nlist:\n  - a\n  - b\n```');
      assert.ok(/language-yaml/.test(out), 'yaml-фенс не распознан:\n' + out);
      assert.ok(/key: value/.test(out), 'потеряно содержимое:\n' + out);
    }
  },
  {
    id: 'guard-python-fence',
    name: 'явный python-фенс остаётся python-блоком',
    run() {
      const out = api().parseContent('```python\ndef f():\n    return 1\n```');
      assert.ok(/language-python/.test(out), out);
    }
  },
  {
    id: 'guard-table',
    name: 'markdown-таблица рендерится в table',
    run() {
      const out = api().parseContent('| a | b |\n| --- | --- |\n| 1 | 2 |');
      assert.ok(/<table>/.test(out) && /<th>a<\/th>/.test(out) && /<td>1<\/td>/.test(out), out);
    }
  },
  {
    id: 'guard-inline-markdown',
    name: 'жирный текст, inline-код и экранирование HTML работают',
    run() {
      const out = api().parseContent('Это **важно** и `<div class="x">` в коде');
      assert.ok(/<strong>важно<\/strong>/.test(out), out);
      assert.ok(/<code>&lt;div class="x"&gt;<\/code>/.test(out), out);
    }
  },
  {
    id: 'guard-messages-tree',
    name: 'getConversationMessages собирает сообщения по дереву mapping',
    run() {
      const conv = {
        title: 'T',
        mapping: {
          root: { children: ['n1'] },
          n1: {
            message: {
              inserted_at: '2025-01-02T10:00:00',
              fragments: [{ type: 'REQUEST', content: 'привет' }]
            },
            children: ['n2']
          },
          n2: {
            message: {
              inserted_at: '2025-01-02T10:00:05',
              fragments: [{ type: 'RESPONSE', content: 'здравствуйте' }]
            },
            children: []
          }
        }
      };
      const messages = api().getConversationMessages(conv);
      assert.strictEqual(messages.length, 2, JSON.stringify(messages));
      assert.strictEqual(messages[0].author, 'user');
      assert.strictEqual(messages[1].author, 'assistant');
      assert.strictEqual(messages[0].parts[0].text, 'привет');
    }
  },
  {
    id: 'guard-parse-chunk',
    name: 'parseChunkContent читает формат var jsonData = [...] и сообщает об ошибках',
    run() {
      const good = api().parseChunkContent('var jsonData = [{"title":"A"}];\n');
      assert.ok(Array.isArray(good.data) && good.data[0].title === 'A', JSON.stringify(good));
      assert.strictEqual(good.error, null);

      const bad = api().parseChunkContent('ничего похожего');
      assert.strictEqual(bad.data, null);
      assert.ok(bad.error && bad.error.length > 0, 'нет текста ошибки');
    }
  },
  {
    id: 'issue-p1-18a',
    name: 'длинный «голый» URL становится короткой кликабельной ссылкой',
    run() {
      const url = 'https://learn.cisecurity.org/e/799323/l-799323-2020-07-20-28mnm/2mnqr/2782745989/h/4CK_y3eni489dS1Pai92dRi7cy7tw6rSZuJC1sQI6S0';
      const out = api().parseContent('Скачай: ' + url);
      assert.ok(out.indexOf('href="' + url + '"') !== -1, 'нет href с полным URL:\n' + out);
      assert.ok(/<a [^>]*target="_blank"/.test(out), 'нет target="_blank":\n' + out);
      assert.ok(/learn\.cisecurity\.org\/…/.test(out), 'нет короткой подписи ссылки:\n' + out);
      const textOnly = out.replace(/<a [^>]*>[\s\S]*?<\/a>/g, '');
      assert.ok(textOnly.indexOf('learn.cisecurity.org') === -1, 'длинный URL остался текстом:\n' + out);
    }
  },
  {
    id: 'issue-p1-18b',
    name: 'короткий URL линкуется целиком; хвостовая пунктуация не входит в ссылку',
    run() {
      const short = api().parseContent('см. https://example.com/short');
      assert.ok(short.indexOf('href="https://example.com/short"') !== -1, short);
      assert.ok(/>https:\/\/example\.com\/short<\/a>/.test(short), 'короткий URL должен быть подписан целиком:\n' + short);

      const punct = api().parseContent('Открой https://example.com/a/b/c/d/e/f/g/h/i/j/k/l/m/n/o/p.');
      assert.ok(
        punct.indexOf('href="https://example.com/a/b/c/d/e/f/g/h/i/j/k/l/m/n/o/p"') !== -1,
        'точка в конце не должна попадать в href:\n' + punct
      );
      assert.ok(/<\/a>\./.test(punct), 'точка после ссылки потеряна:\n' + punct);
    }
  },
  {
    id: 'guard-code-url-not-linked',
    name: 'URL внутри кода (фенс и инлайн) не превращается в ссылку',
    run() {
      const url = 'https://example.com/a/b/c/d/e/f/g/h/i/j/k/l/m/n/o/p';
      const fence = api().parseContent('```\n' + url + '\n```');
      assert.ok(fence.indexOf('<a ') === -1, 'URL в блоке кода не должен линковаться:\n' + fence);
      const inline = api().parseContent('см. `' + url + '`');
      assert.ok(inline.indexOf('<a ') === -1, 'URL в инлайн-коде не должен линковаться:\n' + inline);
    }
  },
  {
    id: 'guard-markdown-link',
    name: 'markdown-ссылка [текст](url) остаётся ссылкой с исходным текстом',
    run() {
      const out = api().parseContent('См. [документацию](https://example.com/docs/a/b/c/d/e/f/g/h/i/j/k/l/m)');
      assert.ok(out.indexOf('href="https://example.com/docs/a/b/c/d/e/f/g/h/i/j/k/l/m"') !== -1, out);
      assert.ok(/>документацию<\/a>/.test(out), 'текст markdown-ссылки не должен сокращаться:\n' + out);
    }
  },
  {
    id: 'issue-p1-20f',
    name: 'markdown-картинка рендерится кликабельной ссылкой с <img> внутри',
    run() {
      const out = api().parseContent('Скриншот: ![image.png](data/chanks/files/x1/image.png)');
      assert.ok(out.indexOf('<img src="data/chanks/files/x1/image.png"') !== -1, 'нет <img>:\n' + out);
      assert.ok(out.indexOf('<a href="data/chanks/files/x1/image.png"') !== -1, 'картинка не кликабельная:\n' + out);
      assert.ok(/<a [^>]*target="_blank"/.test(out), 'нет target="_blank":\n' + out);
      assert.ok(out.indexOf('!<a') === -1, 'остался «!» перед ссылкой:\n' + out);
    }
  }
];
