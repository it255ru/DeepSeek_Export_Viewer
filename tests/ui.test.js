'use strict';

// Тесты UI-логики и структуры data.html (issues P1 + guard-тесты).
// Используют мини-DOM (tests/minidom.js) и загрузчик инлайн-скрипта.

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { loadApp } = require('./load-app');

function load() {
  const ctx = loadApp();
  ctx.api.setupControls();
  return ctx;
}

function makeConversation() {
  return {
    id: 'c1',
    mapping: {
      root: { children: ['n1'] },
      n1: {
        message: {
          inserted_at: '2026-12-25T10:00:00',
          fragments: [{ type: 'REQUEST', content: 'привет' }]
        },
        children: []
      }
    }
  };
}

module.exports = [
  {
    id: 'issue-p1-08',
    name: 'setStatus() обновляет видимый пользователю статус',
    run() {
      const { api, dom } = load();
      const state = api.__state();
      assert.ok(state.statusLabel, 'statusLabel = null: getElementById("status") не находит элемент');

      api.setStatus('Проверка статуса');
      const candidates = [dom.byId('status'), dom.byId('sidebar-status')].filter(Boolean);
      const updated = candidates.some(el => el.textContent === 'Проверка статуса');
      assert.ok(updated, 'после setStatus() ни #status, ни #sidebar-status не изменились');
    }
  },
  {
    id: 'issue-p1-09',
    name: 'renderConversation подставляет "Без названия" при отсутствии title',
    run() {
      const { api, dom } = load();
      const root = dom.document.createElement('div');
      api.renderConversation(makeConversation(), root, 0);
      const convEl = root.children[0];
      const html = convEl.innerHTML;
      assert.ok(!/undefined/.test(html), 'в разметке диалога выводится "undefined":\n' + html.slice(0, 200));
      assert.ok(/Без названия/.test(html), 'нет фолбэка "Без названия":\n' + html.slice(0, 200));
    }
  },
  {
    id: 'issue-p1-10',
    name: 'в data.html нет мёртвого кода (только определение, без вызовов)',
    run() {
      const { source } = loadApp();
      const symbols = [
        'discoverChunks',
        'buildSidebarFromIndexes',
        'loadChunkMetaByIndex',
        'enforceChunkWindow',
        'removeChunkFromDom',
        'downloadCurrentChunkZip'
      ];
      const dead = symbols.filter(s => {
        const n = (source.match(new RegExp('\\b' + s + '\\b', 'g')) || []).length;
        return n === 1;
      });
      assert.deepStrictEqual(dead, [], 'мёртвые функции (есть только определение): ' + dead.join(', '));

      const hasGet = /getItem\(\s*['"]chunksDir['"]\s*\)/.test(source);
      const hasSet = /setItem\(\s*['"]chunksDir['"]/.test(source);
      assert.ok(!hasGet || hasSet, 'chunksDir читается из localStorage, но никогда не сохраняется');
    }
  },
  {
    id: 'issue-p1-11',
    name: 'renderConversation не использует innerHTML += (пере-сериализацию DOM)',
    run() {
      const { source } = loadApp();
      assert.ok(!/innerHTML\s*\+=/.test(source), 'в коде остался innerHTML += — использовать appendChild');
    }
  },
  {
    id: 'issue-p1-12',
    name: 'в <style> нет повторно определённых селекторов',
    run() {
      const { html } = loadApp();
      const styleMatch = html.match(/<style>([\s\S]*?)<\/style>/);
      assert.ok(styleMatch, 'не найден блок <style>');
      const style = styleMatch[1];

      const selectors = [];
      const re = /^\s*([^{\n]+?)\s*\{/gm;
      let m;
      while ((m = re.exec(style)) !== null) {
        const sel = m[1].trim().replace(/\s+/g, ' ');
        if (!sel || sel.indexOf('/*') !== -1) continue;
        selectors.push(sel);
      }
      const dups = Array.from(new Set(selectors.filter((s, i) => selectors.indexOf(s) !== i)));
      assert.deepStrictEqual(dups, [], 'селекторы определены более одного раза: ' + dups.join(' | '));
    }
  },
  {
    id: 'issue-p1-13',
    name: 'escapeMd нейтрализует тройные бэктики в экспорте Markdown',
    run() {
      const { api } = loadApp();
      const out = api.escapeMd('текст ```python\nprint(1)\n``` конец');
      assert.ok(out.indexOf('```') === -1, 'escapeMd не нейтрализует ```: ' + JSON.stringify(out));
      assert.ok(/print\(1\)/.test(out), 'потеряно содержимое сообщения: ' + JSON.stringify(out));
    }
  },
  {
    id: 'issue-p1-14',
    name: 'фильтр сайдбара сохраняется после перестроения списка',
    run() {
      const { api, dom } = load();
      const search = dom.byId('sidebar-search');
      const list = dom.byId('sidebar-list');
      const items = [
        { index: 1, title: 'Альфа диалог', group: '25.12.2026', dateShort: '10:00' },
        { index: 2, title: 'Бета диалог', group: '25.12.2026', dateShort: '11:00' }
      ];

      api.buildSidebarList(items);
      search.value = 'альфа';
      api.filterSidebar('альфа');
      // Имитация повторного выбора файлов: список перестраивается с нуля.
      api.buildSidebarList(items);

      const nodes = list.querySelectorAll('.sidebar-item');
      assert.strictEqual(nodes.length, 2, 'ожидалось 2 пункта списка');
      const hidden = nodes.filter(n => n.style.display === 'none');
      assert.strictEqual(hidden.length, 1, 'фильтр сбросился после перестроения списка');
      assert.ok(hidden[0].textContent.indexOf('Бета') !== -1, 'скрыт не тот пункт: ' + hidden[0].textContent);
    }
  },

  // ---- guard-тесты: текущее корректное поведение ----

  {
    id: 'guard-export-markdown',
    name: 'conversationToMarkdown формирует заголовок, роли и дату',
    run() {
      const { api } = loadApp();
      const md = api.conversationToMarkdown(makeConversation());
      assert.ok(/^# Без названия/.test(md), md);
      assert.ok(/## User/.test(md), md);
      assert.ok(/_25\.12\.2026 \d\d:\d\d_/.test(md), md);
      assert.ok(/привет/.test(md), md);
    }
  },
  {
    id: 'guard-sanitize-filename',
    name: 'sanitizeFileName убирает запрещённые символы и ограничивает длину',
    run() {
      const { api } = loadApp();
      assert.strictEqual(api.sanitizeFileName('a/b\\c:d*e?f"g<h>i|j'), 'abcdefghij');
      assert.strictEqual(api.sanitizeFileName(''), 'dialog');
      assert.ok(api.sanitizeFileName('x'.repeat(200)).length <= 80);
    }
  },
  {
    id: 'guard-sidebar-build',
    name: 'buildSidebarList создаёт группы по датам и пункты диалогов',
    run() {
      const { api, dom } = load();
      const list = dom.byId('sidebar-list');
      api.buildSidebarList([
        { index: 1, title: 'Альфа', group: '24.12.2026', dateShort: '10:00' },
        { index: 2, title: 'Бета', group: '25.12.2026', dateShort: '11:00' },
        { index: 3, title: 'Гамма', group: '25.12.2026', dateShort: '12:00' }
      ]);
      assert.strictEqual(list.querySelectorAll('.sidebar-group').length, 2);
      assert.strictEqual(list.querySelectorAll('.sidebar-item').length, 3);
    }
  },
  {
    id: 'guard-shorten-title',
    name: 'shortenTitle даёт фолбэк и обрезает длинные заголовки',
    run() {
      const { api } = loadApp();
      assert.strictEqual(api.shortenTitle('', 70), 'Без названия');
      assert.strictEqual(api.shortenTitle('abc', 10), 'abc');
      assert.strictEqual(api.shortenTitle('x'.repeat(100), 10).length, 10);
    }
  },
  {
    id: 'issue-p1-25f',
    name: 'вьюер показывает блок «Прикреплённые файлы:» из attachments.json',
    run() {
      const { api, dom } = load();
      api.parseAttachmentsIndex(JSON.stringify({
        schema: 1,
        chats: {
          c1: [{
            file_name: 'CIS Downloads.html',
            path: 'data/chanks/files/c1/CIS Downloads.html',
            file_size: 3433,
            message_index: 0
          }]
        }
      }));

      const root = dom.document.createElement('div');
      api.renderConversation(makeConversation(), root, 0);
      const html = root.children[0].innerHTML;
      assert.ok(/attachments-block/.test(html), 'нет блока вложений:\n' + html);
      assert.ok(html.indexOf('Прикреплённые файлы:') !== -1, 'нет заголовка блока:\n' + html);
      assert.ok(
        html.indexOf('<a href="data/chanks/files/c1/CIS Downloads.html" target="_blank"') !== -1,
        'нет ссылки на прикреплённый файл:\n' + html
      );
      assert.ok(html.indexOf('CIS Downloads.html</a> (3,4 КБ)') !== -1,
        'нет размера файла:\n' + html);
      assert.ok(/сообщение 1/.test(html), 'нет номера сообщения:\n' + html);

      const other = makeConversation();
      other.id = 'c2';
      const root2 = dom.document.createElement('div');
      api.renderConversation(other, root2, 0);
      assert.ok(!/attachments-block/.test(root2.children[0].innerHTML),
        'без вложений блок выводиться не должен:\n' + root2.children[0].innerHTML);
    }
  },

  // ---- P1-28: чистка легаси (мёртвый CSS/JS, chat_id, localStorage, title, assistant) ----
  {
    id: 'issue-p1-28a',
    name: 'в <style> нет классов, которые не используются в разметке или скрипте',
    run() {
      const { html } = loadApp();
      const style = html.match(/<style>([\s\S]*?)<\/style>/)[1];
      const rest = html.replace(style, '');
      const classes = new Set();
      const re = /\.([a-zA-Z][\w-]*)/g;
      let m;
      while ((m = re.exec(style)) !== null) classes.add(m[1]);
      const unused = [];
      for (const c of classes) {
        const needle = new RegExp('(^|[^\\w-])' + c.replace(/-/g, '\\-') + '($|[^\\w-])');
        if (!needle.test(rest)) unused.push(c);
      }
      assert.deepStrictEqual(unused, [], 'неиспользуемые CSS-классы: ' + unused.join(', '));
    }
  },
  {
    id: 'issue-p1-28b',
    name: 'все getElementById в скрипте ссылаются на существующие id разметки',
    run() {
      const { html, source } = loadApp();
      const ids = new Set((html.match(/\bid="([^"]+)"/g) || []).map(s => s.slice(4, -1)));
      const looked = new Set();
      const re = /getElementById\(\s*['"]([^'"]+)['"]\s*\)/g;
      let m;
      while ((m = re.exec(source)) !== null) looked.add(m[1]);
      const missing = [];
      for (const id of looked) if (!ids.has(id)) missing.push(id);
      assert.deepStrictEqual(missing, [], 'getElementById на несуществующие id: ' + missing.join(', '));
    }
  },
  {
    id: 'issue-p1-28d',
    name: 'тестовый стенд не передаёт в приложение localStorage',
    run() {
      for (const f of ['load-app.js', 'minidom.js']) {
        const text = fs.readFileSync(path.join(__dirname, f), 'utf8');
        assert.ok(text.indexOf('localStorage') === -1, f + ': осталось упоминание localStorage');
      }
    }
  },
  {
    id: 'issue-p1-28e',
    name: '<title> в data.html — «DeepSeek Export Viewer» (без ChatGPT)',
    run() {
      const { html } = loadApp();
      const m = html.match(/<title>([^<]*)<\/title>/);
      assert.ok(m, 'не найден <title>');
      assert.strictEqual(m[1].trim(), 'DeepSeek Export Viewer');
      assert.ok(!/ChatGPT/.test(m[1]), 'в <title> остался ChatGPT');
    }
  },
  {
    id: 'issue-p1-28f',
    name: 'getConversationMessages: роль ассистента — assistant (не ChatGPT)',
    run() {
      const { api } = loadApp();
      const conv = {
        id: 'c1',
        mapping: {
          root: { children: ['1'] },
          '1': {
            message: {
              inserted_at: '2026-12-25T10:00:00',
              fragments: [{ type: 'REQUEST', content: 'вопрос' }]
            },
            children: ['2']
          },
          '2': {
            message: {
              inserted_at: '2026-12-25T10:00:05',
              fragments: [{ type: 'RESPONSE', content: 'ответ' }]
            },
            children: []
          }
        }
      };
      const messages = api.getConversationMessages(conv);
      assert.deepStrictEqual(messages.map(m => m.author), ['user', 'assistant']);
    }
  },

  // ---- P1-29: перемотка по сообщениям (rail как в веб-чате DeepSeek) ----
  {
    id: 'issue-p1-29a',
    name: 'messagePreviewText: схлопывает разметку, убирает код, обрезает до 60 символов',
    run() {
      const { api } = loadApp();
      assert.strictEqual(api.messagePreviewText('  привет   мир  '), 'привет мир');
      assert.strictEqual(api.messagePreviewText(''), '(пустое сообщение)');
      assert.strictEqual(api.messagePreviewText(null), '(пустое сообщение)');
      assert.strictEqual(api.messagePreviewText('```js\nconst a = 1;\n```\nпосле кода'), 'после кода');
      const long = api.messagePreviewText('x'.repeat(100));
      assert.strictEqual(long.length, 60);
      assert.ok(/…$/.test(long), 'длинный текст должен обрезаться с «…»: ' + long);
    }
  },
  {
    id: 'issue-p1-29b',
    name: 'buildRailItems: по элементу на сообщение всех диалогов чанка (id, index, author, preview)',
    run() {
      const { api } = loadApp();
      const conv1 = makeConversation();          // id c1, одно сообщение «привет» (user)
      const conv2 = {
        id: 'c2',
        mapping: {
          root: { children: ['1'] },
          '1': {
            message: { inserted_at: '2026-12-25T10:00:00', fragments: [{ type: 'REQUEST', content: 'вопрос' }] },
            children: ['2']
          },
          '2': {
            message: { inserted_at: '2026-12-25T10:00:05', fragments: [{ type: 'RESPONSE', content: 'ответ' }] },
            children: []
          }
        }
      };
      const items = api.buildRailItems([conv1, conv2]);
      assert.deepStrictEqual(items.map(i => i.id), ['msg-c1-0', 'msg-c2-0', 'msg-c2-1']);
      assert.deepStrictEqual(items.map(i => i.index), [0, 1, 2]);
      assert.deepStrictEqual(items.map(i => i.author), ['user', 'user', 'assistant']);
      assert.deepStrictEqual(items.map(i => i.preview), ['привет', 'вопрос', 'ответ']);
    }
  },
  {
    id: 'issue-p1-29c',
    name: 'renderConversation ставит id-якоря, renderMessageRail строит тики и панель превью',
    run() {
      const { api, dom } = load();
      const conv = {
        id: 'c2',
        mapping: {
          root: { children: ['1'] },
          '1': {
            message: { inserted_at: '2026-12-25T10:00:00', fragments: [{ type: 'REQUEST', content: 'вопрос' }] },
            children: ['2']
          },
          '2': {
            message: { inserted_at: '2026-12-25T10:00:05', fragments: [{ type: 'RESPONSE', content: 'ответ' }] },
            children: []
          }
        }
      };
      const root = dom.document.createElement('div');
      api.renderConversation(conv, root, 0);
      const convEl = root.children[0];
      const timeline = convEl.children[0];
      assert.strictEqual(timeline.children.length, 2);
      assert.strictEqual(timeline.children[0].id, 'msg-c2-0');
      assert.strictEqual(timeline.children[1].id, 'msg-c2-1');

      const items = api.renderMessageRail([conv]);
      assert.strictEqual(items.length, 2);
      const rail = dom.byId('message-rail');
      assert.ok(rail, 'нет элемента #message-rail');
      assert.ok(rail.classList.contains('show'), 'лента должна быть показана');
      assert.strictEqual(rail.querySelectorAll('.rail-tick').length, 2);
      const rows = rail.querySelectorAll('.rail-panel-item');
      assert.strictEqual(rows.length, 2);
      const texts = rail.querySelectorAll('.rail-panel-text');
      assert.deepStrictEqual(texts.map(t => t.textContent), ['вопрос', 'ответ']);
    }
  },
  {
    id: 'issue-p1-29d',
    name: 'setRailActive и scrollToMessage переключают активный тик и строку панели',
    run() {
      const { api, dom } = load();
      const conv = {
        id: 'c3',
        mapping: {
          root: { children: ['1'] },
          '1': {
            message: { inserted_at: '2026-12-25T10:00:00', fragments: [{ type: 'REQUEST', content: 'раз' }] },
            children: ['2']
          },
          '2': {
            message: { inserted_at: '2026-12-25T10:00:05', fragments: [{ type: 'RESPONSE', content: 'два' }] },
            children: []
          }
        }
      };
      api.renderMessageRail([conv]);
      const rail = dom.byId('message-rail');
      api.setRailActive(1);
      let ticks = rail.querySelectorAll('.rail-tick');
      let rows = rail.querySelectorAll('.rail-panel-item');
      assert.ok(ticks[1].classList.contains('active'), 'второй тик должен быть активным');
      assert.ok(!ticks[0].classList.contains('active'), 'первый тик должен быть неактивным');
      assert.ok(rows[1].classList.contains('active'), 'вторая строка панели должна быть активной');

      api.scrollToMessage(0);   // в мини-DOM нет геометрии — должен просто переключить активный
      ticks = rail.querySelectorAll('.rail-tick');
      assert.ok(ticks[0].classList.contains('active'), 'scrollToMessage(0) должен активировать первый тик');
      assert.ok(!ticks[1].classList.contains('active'));
    }
  },
  {
    id: 'issue-p1-29e',
    name: 'пустой чанк — лента скрыта и тиков нет',
    run() {
      const { api, dom } = load();
      api.renderMessageRail([]);
      const rail = dom.byId('message-rail');
      assert.ok(rail, 'нет элемента #message-rail');
      assert.ok(!rail.classList.contains('show'), 'лента не должна показываться без сообщений');
      assert.strictEqual(rail.querySelectorAll('.rail-tick').length, 0);
    }
  },

  // ---- P1-30: перемотка — панель по наведению, без нативного тултипа, лента в экран ----
  {
    id: 'issue-p1-30a',
    name: 'панель перемотки открывается по наведению и не закрывается сразу при уходе курсора',
    run() {
      const { api, dom } = load();
      api.setupMessageRail();
      const conv = {
        id: 'c4',
        mapping: {
          root: { children: ['1'] },
          '1': {
            message: { inserted_at: '2026-12-25T10:00:00', fragments: [{ type: 'REQUEST', content: 'раз' }] },
            children: ['2']
          },
          '2': {
            message: { inserted_at: '2026-12-25T10:00:05', fragments: [{ type: 'RESPONSE', content: 'два' }] },
            children: []
          }
        }
      };
      api.renderMessageRail([conv]);
      const rail = dom.byId('message-rail');
      assert.ok(!rail.classList.contains('open'), 'до наведения панель должна быть скрыта');

      rail.dispatch('mouseenter');
      assert.ok(rail.classList.contains('open'), 'mouseenter на ленте должен открыть панель');

      rail.dispatch('mouseleave');
      assert.ok(rail.classList.contains('open'),
        'после mouseleave панель должна оставаться открытой (закрытие по таймеру)');

      const panel = rail.querySelector('.rail-panel');
      assert.ok(panel, 'нет .rail-panel');
      panel.dispatch('mouseenter');
      assert.ok(rail.classList.contains('open'), 'mouseenter на панели должен продлевать показ');

      api.hideRailPanel();
      assert.ok(!rail.classList.contains('open'), 'hideRailPanel должен закрыть панель');
    }
  },
  {
    id: 'issue-p1-30c',
    name: 'CSS перемотки: показ панели по классу open, тики с ::before и flex, лента с max-height',
    run() {
      const { html } = loadApp();
      const style = html.match(/<style>([\s\S]*?)<\/style>/)[1];
      assert.ok(style.indexOf('.message-rail.open .rail-panel') !== -1,
        'нет правила .message-rail.open .rail-panel');
      assert.ok(style.indexOf('.message-rail:hover .rail-panel') === -1,
        'осталось :hover-правило для панели');
      assert.ok(/\.rail-tick::before\s*\{/.test(style), 'нет .rail-tick::before (видимая линия)');
      assert.ok(/\.rail-tick\s*\{[^}]*flex\s*:/.test(style), 'у .rail-tick нет flex-распределения');
      assert.ok(/\.message-rail\s*\{[^}]*max-height\s*:/.test(style), 'у .message-rail нет max-height');
    }
  },

  // ---- P1-31: панель перемотки — строки не сжимаются, ~9 видимых + прокрутка, подсказка title ----
  {
    id: 'issue-p1-31a',
    name: 'у тиков и строк панели есть всплывающая подсказка (title) с полным превью',
    run() {
      const { api, dom } = load();
      const longText = 'а'.repeat(400);
      const conv = {
        id: 'c5',
        mapping: {
          root: { children: ['1'] },
          '1': {
            message: {
              inserted_at: '2026-12-25T10:00:00',
              fragments: [{ type: 'REQUEST', content: longText }]
            },
            children: []
          }
        }
      };
      api.renderMessageRail([conv]);
      const rail = dom.byId('message-rail');
      const tick = rail.querySelectorAll('.rail-tick')[0];
      const row = rail.querySelectorAll('.rail-panel-item')[0];
      const expected = api.messagePreviewText(longText, 240);
      assert.strictEqual(tick.getAttribute('title'), expected, 'у тика нет подсказки title');
      assert.strictEqual(row.getAttribute('title'), expected, 'у строки панели нет подсказки title');
      assert.ok(expected.length <= 240 && /…$/.test(expected),
        'подсказка должна быть обрезана до 240 символов: ' + expected.length);
    }
  },
  {
    id: 'issue-p1-31b',
    name: 'messagePreviewText: лимит длины задаётся параметром (по умолчанию 60)',
    run() {
      const { api } = loadApp();
      assert.strictEqual(api.messagePreviewText('x'.repeat(100)).length, 60);
      const long = api.messagePreviewText('x'.repeat(400), 240);
      assert.strictEqual(long.length, 240);
      assert.ok(/…$/.test(long), 'длинный текст должен обрезаться с «…»');
    }
  },
  {
    id: 'issue-p1-31c',
    name: 'CSS панели перемотки: строки не сжимаются, ~9 строк (max-height), gap, прокрутка',
    run() {
      const { html } = loadApp();
      const style = html.match(/<style>([\s\S]*?)<\/style>/)[1];
      const item = /\.rail-panel-item\s*\{([^}]*)\}/.exec(style);
      assert.ok(item, 'нет правила .rail-panel-item');
      assert.ok(/flex\s*:\s*0\s+0\s+auto|flex-shrink\s*:\s*0/.test(item[1]),
        'строка панели сжимается flex-ом: ' + item[1].replace(/\s+/g, ' '));
      const panel = /\.rail-panel\s*\{([^}]*)\}/.exec(style);
      assert.ok(panel, 'нет правила .rail-panel');
      const mh = /max-height\s*:\s*(\d+)px/.exec(panel[1]);
      assert.ok(mh, 'у .rail-panel нет max-height в px: ' + panel[1].replace(/\s+/g, ' '));
      const px = parseInt(mh[1], 10);
      assert.ok(px >= 200 && px <= 340,
        'max-height должен быть ~9 строк (200–340px), а не ' + px);
      assert.ok(/gap\s*:/.test(panel[1]), 'нет gap между пунктами панели');
      assert.ok(/overflow-y\s*:\s*auto/.test(panel[1]), 'нет прокрутки (overflow-y: auto) панели');
    }
  },

  // ---- P1-32: лента перемотки — окно из ~9 тиков вокруг активного сообщения ----
  {
    id: 'issue-p1-32a',
    name: 'на длинном чате лента показывает 9 тиков (окно), панель — все сообщения',
    run() {
      const { api, dom } = load();
      const count = 30;
      const mapping = { root: { children: ['0'] } };
      for (let i = 0; i < count; i++) {
        mapping[String(i)] = {
          message: {
            inserted_at: '2026-12-25T10:00:00',
            fragments: [{ type: i % 2 === 0 ? 'REQUEST' : 'RESPONSE', content: 'Сообщение ' + (i + 1) }]
          },
          children: i + 1 < count ? [String(i + 1)] : []
        };
      }
      const conv = { id: 'c30', mapping: mapping };
      const items = api.renderMessageRail([conv]);
      assert.strictEqual(items.length, count);

      const rail = dom.byId('message-rail');
      const ticks = rail.querySelectorAll('.rail-tick');
      assert.strictEqual(ticks.length, 9, 'в ленте должно быть окно из 9 тиков, а не ' + ticks.length);
      assert.deepStrictEqual(ticks.map(t => t.getAttribute('data-rail-index')),
        ['0', '1', '2', '3', '4', '5', '6', '7', '8']);
      assert.ok(ticks[0].classList.contains('active'), 'активным должен быть тик 0');
      assert.strictEqual(rail.querySelectorAll('.rail-panel-item').length, count,
        'в панели должны быть все сообщения');
    }
  },
  {
    id: 'issue-p1-32b',
    name: 'setRailActive сдвигает окно тиков за активным сообщением',
    run() {
      const { api, dom } = load();
      const count = 30;
      const mapping = { root: { children: ['0'] } };
      for (let i = 0; i < count; i++) {
        mapping[String(i)] = {
          message: {
            inserted_at: '2026-12-25T10:00:00',
            fragments: [{ type: 'REQUEST', content: 'Сообщение ' + (i + 1) }]
          },
          children: i + 1 < count ? [String(i + 1)] : []
        };
      }
      api.renderMessageRail([{ id: 'c30', mapping: mapping }]);
      const rail = dom.byId('message-rail');

      api.setRailActive(20);
      let ticks = rail.querySelectorAll('.rail-tick');
      assert.strictEqual(ticks.length, 9);
      assert.deepStrictEqual(ticks.map(t => t.getAttribute('data-rail-index')),
        ['16', '17', '18', '19', '20', '21', '22', '23', '24']);
      assert.ok(ticks[4].classList.contains('active'), 'активным должен быть тик 20');
      const rows = rail.querySelectorAll('.rail-panel-item');
      assert.strictEqual(rows.length, count);
      assert.ok(rows[20].classList.contains('active'), 'активная строка панели — 20');

      api.setRailActive(29);
      ticks = rail.querySelectorAll('.rail-tick');
      assert.deepStrictEqual(ticks.map(t => t.getAttribute('data-rail-index')),
        ['21', '22', '23', '24', '25', '26', '27', '28', '29']);
      assert.ok(ticks[8].classList.contains('active'), 'активным должен быть тик 29');
    }
  },
  {
    id: 'issue-p1-32c',
    name: 'CSS: тик ленты с шагом (max-height >= 24px), чтобы тики не сливались',
    run() {
      const { html } = loadApp();
      const style = html.match(/<style>([\s\S]*?)<\/style>/)[1];
      const tick = /\.rail-tick\s*\{([^}]*)\}/.exec(style);
      assert.ok(tick, 'нет правила .rail-tick');
      const mh = /max-height\s*:\s*(\d+)px/.exec(tick[1]);
      assert.ok(mh, 'у .rail-tick нет max-height в px: ' + tick[1].replace(/\s+/g, ' '));
      assert.ok(parseInt(mh[1], 10) >= 24,
        'max-height тика слишком маленький для отступов: ' + mh[1] + 'px');
    }
  }

];

