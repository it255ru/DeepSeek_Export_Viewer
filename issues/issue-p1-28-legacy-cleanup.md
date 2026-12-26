# issue-p1-28 — Чистка легаси: мёртвый CSS/JS-остатки, `chat_id` в `message_text`, `localStorage` в стенде, `DirSource`, `<title>`, роль `assistant`

| | |
|---|---|
| GitHub | [#28](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/28) |
| Статус | ✅ Закрыт 26.12.2026, коммит `e7d9ae7` |
| Важность | **P1** — поддерживаемость (мёртвый код и легаси-остатки) |
| Компонент | `data.html`, `archives.py`, `tests/load-app.js`, `tests/minidom.js`, `tests/parsers.test.js`, `tests/archives.test.js`, `docs/CONTRIBUTING.md` |
| Тесты | `issue-p1-28a` … `issue-p1-28g`, `guard-dirsource-unpacked` |

## Проблема

Статический разбор (AST для Python, разбор инлайн-скрипта и `<style>` для `data.html`)
показал, что в проекте остались легаси-остатки, не влияющие на работу, но вводящие в
заблуждение при сопровождении:

1. **6 мёртвых CSS-классов** в `data.html`: `.toolbar` (162–171), `.path-control` (172–178),
   `.path-input` (179–186), `.btn-primary` (204–205), `.btn-ghost` (212–213), `.ascii-text`
   (541–543) — встречаются только в `<style>`, 0 упоминаний в разметке и JS (следы удалённой
   панели «путь/URL» из P1-10 и старого рендера ASCII-диаграмм).
2. **`document.getElementById('status')`** (`data.html:2591`) — элемента `id="status"` в
   разметке нет (есть `#sidebar-status`), ветка всегда `null`.
3. **Неиспользуемый параметр `chat_id`** у `message_text()` (`archives.py:748`) — в теле не
   используется (проверено AST), передаётся только из `build_conversation`.
4. **`localStorage` в тестовом стенде** (`tests/load-app.js:67–68`, `tests/minidom.js:199,208`) —
   приложение `localStorage` не использует после P1-10.
5. **`DirSource`** (`archives.py:120`) — поддержка распакованного архива (каталог с
   `manifest.json`) есть и подхватывается `find_sources`, но нет ни теста, ни описания.
6. **`<title>ChatGPT Data Export</title>`** (`data.html:3`) и литерал
   `"ChatGPT"` для роли ассистента (`data.html:679`) — наследие ChatGPT-экспорта;
   логически роль называется `assistant` (на `'ChatGPT'` завязаны 2 теста).
7. **`docs/CONTRIBUTING.md`**: в списке DOM-идентификаторов указан `status`, которого нет
   в разметке (ошибка при составлении документа).
8. `convert.py` + выход `data.js` — легаси по назначению (старый формат
   `conversations.json`), остаётся; но в README не сказано, что `data.js` вьюер не читает.

## Причина

Функциональность удалялась (P1-10 — автозагрузка по URL, старый рендер ASCII), а стили,
ветки кода и параметры оставались; тесты проверяли только поведение, но не «мусор».
`DirSource` появился в P1-16 без теста и документации.

## Как исправить

1. `data.html`: удалить 6 неиспользуемых CSS-классов; `statusLabel =
   document.getElementById('sidebar-status')`; `<title>DeepSeek Export Viewer</title>`;
   в `getConversationMessages` — `"assistant"` вместо `"ChatGPT"`.
2. `archives.py`: убрать параметр `chat_id` у `message_text()` (и из вызова в
   `build_conversation`).
3. `tests/load-app.js`, `tests/minidom.js`: убрать `localStorage` из фабрики и мини-DOM.
4. `DirSource` — узаконить: тест `guard-dirsource-unpacked` (распакованный архив в
   `data/<архив>/` с `manifest.json` + `chat_sessions/` читается `scan`/`export`) и абзац в
   `README.md`/`docs.md`.
5. `docs/CONTRIBUTING.md`: в списке DOM-id заменить `status` на `sidebar-status`
   (и оговорить, что `statusLabel` — это `#sidebar-status`).
6. `README.md`: уточнить, что `convert.py` пишет `data.js` для старых инструментов, а вьюер
   читает только `data_<N>.js`; `AGENTS.md`: обновить договорённость про `<title>`
   (теперь «DeepSeek Export Viewer»).
7. Новые тесты: `issue-p1-28a` (нет неиспользуемых CSS-классов), `issue-p1-28b` (все
   `getElementById('…')` ссылаются на существующие `id`), `issue-p1-28c` (у `message_text`
   нет `chat_id`), `issue-p1-28d` (стенд не передаёт `localStorage`), `issue-p1-28e`
   (`<title>`), `issue-p1-28f` (роль `assistant`), `issue-p1-28g` (DOM-id из CONTRIBUTING
   существуют), `guard-dirsource-unpacked`.
8. Обновить существующие тесты, где зафиксирован `'ChatGPT'` (`tests/parsers.test.js`,
   `tests/archives.test.js`).

## Impact

- В `data.html` не остаётся «мёртвых» стилей и веток — проще читать и сопровождать.
- Тесты-«пылесосы» (`issue-p1-28a/b/g`) не дадут мусору накопиться снова: новый CSS-класс
  без использования или `getElementById` на несуществующий `id` сразу валит прогон.
- `DirSource` либо работает и описан, либо его нет — сейчас он есть, но о нём никто не знает.
- Вкладка браузера показывает «DeepSeek Export Viewer» вместо «ChatGPT Data Export»;
  роль ассистента называется `assistant`, а не `ChatGPT`.
- Поведение и форматы данных не меняются.

## Критерий приёмки

- [x] `issue-p1-28a`: каждый класс из `<style>` встречается вне `<style>` (разметка/JS).
- [x] `issue-p1-28b`: все `getElementById('…')` в скрипте — на существующие `id` разметки.
- [x] `issue-p1-28c`: `inspect.signature(archives.message_text)` без `chat_id`.
- [x] `issue-p1-28d`: `tests/load-app.js` и `tests/minidom.js` не упоминают `localStorage`.
- [x] `issue-p1-28e`: `<title>` в `data.html` — «DeepSeek Export Viewer» (без `ChatGPT`).
- [x] `issue-p1-28f`: `getConversationMessages` возвращает `author: 'assistant'` для ответов.
- [x] `issue-p1-28g`: все DOM-id из `docs/CONTRIBUTING.md` есть в разметке `data.html`.
- [x] `guard-dirsource-unpacked`: распакованный архив (каталог с `manifest.json`) читается
      `scan` и `export`.
- [x] `node tests/run-tests.js` — все тесты зелёные; `docs/CONTRIBUTING.md`, `README.md`,
      `docs.md`, `AGENTS.md`, `CHANGELOG.md` обновлены.
