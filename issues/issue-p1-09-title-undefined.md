# issue-p1-09 — В заголовке диалога выводится «undefined» при отсутствии `title`

| | |
|---|---|
| GitHub | [#9](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/9) |
| Статус | ✅ Закрыт 25.12.2026, коммит `5ea0f93` |
| Важность | **P1** — интерфейс |
| Компонент | `data.html`: `renderConversation()` (стр. 2245–2285, строка 2249) |
| Тесты | `tests/ui.test.js` → `issue-p1-09` |

## Проблема

Если у диалога нет поля `title` (пустой/битый элемент чанка), в шапке диалога печатается `undefined`:

```
<h4>undefined</h4>
```

В остальных местах код уже подстрахован: `shortenTitle()` (стр. 1873), `chunkToMarkdown()` (2443), `conversationToMarkdown()` (2485), ZIP-экспорт (2520, 2564) — везде есть фолбэк `'Без названия'`/`'dialog'`. Не подстрахован только рендер в DOM.

## Причина

```js
div.innerHTML = "<h4>" + escapeHtml(conversation.title) + "<\/h4>";
```
`escapeHtml()` делает `div.textContent = undefined` → по DOM-спецификации это строка `"undefined"` (в тесте мини-DOM воспроизводит это же поведение).

## Как исправить

```js
var title = conversation && conversation.title ? conversation.title : 'Без названия';
div.innerHTML = "<h4>" + escapeHtml(title) + "<\/h4>";
```
(Либо переиспользовать `shortenTitle(conversation.title, 1000)` — но в шапке лучше полный заголовок, обрезка уже есть в сайдбаре.)

## Impact

- Нет «undefined» в интерфейсе при неполных данных — просмотрщик не выглядит сломанным.
- Поведение согласовано с сайдбаром и экспортом (единый фолбэк «Без названия»).
- Устойчивость к битым/частичным экспортам DeepSeek.

## Критерий приёмки

- [x] `node tests/run-tests.js issue-p1-09` — зелёный.
- [x] `node tests/run-tests.js guard-` — зелёный.
