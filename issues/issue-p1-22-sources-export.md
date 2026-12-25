# issue-p1-22 — Экспорт источников веб-поиска (`TOOL_SEARCH`/`TOOL_OPEN`/`READ_LINK`/`TOOL_IMAGE_SEARCH`) в чанки

| | |
|---|---|
| GitHub | [#22](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/22) |
| Статус | ✅ Закрыт 25.12.2026, коммит `2ed0398` |
| Важность | **P1** — полнота диалогов (ссылки на источники) |
| Компонент | `archives.py`: `message_text()` (`export`), `index.json` (`export_version` → 3); тесты `tests/archives.test.js` |
| Тесты | `tests/archives.test.js` → `issue-p1-22a` … `issue-p1-22c` (сейчас красные) |

## Проблема

Чат «Выбор аккумулятора для Dell Latitude 7420» (`7a3952f6-56ce-493d-a51e-18b245951347`,
чанк `data_182.js`) — 4 ответа ассистента с веб-поиском: 4 фрагмента `TOOL_SEARCH`
(9 + 10 + 10 + 10 результатов, 38 уникальных URL). **В чанке — 0 ссылок**: источники,
которые ассистент использовал для ответа, во вьюере не видны.

В архиве (`data/deepseek_data-2026-12-25.zip`) всё сохранилось:

- `TOOL_SEARCH.results[]`: `url`, `title`, `snippet`, `site_name`, `site_icon`, `published_at`;
- `TOOL_OPEN`: `url`, `title`, `site_name`, `snippet`, …;
- `READ_LINK.results[]`: `url`, `title`, `signature`;
- `TOOL_IMAGE_SEARCH.results[]`: `source_page_url`, `title`, `site_name`, `snippet`;
- `TOOL_FIND` — без ссылок.

## Причина

`message_text()` (экспорт) собирает только `REQUEST`/`RESPONSE`/`TEMPLATE_RESPONSE`, `THINK`
и `FILE`; результаты поиска (`TOOL_*`, `READ_LINK`) игнорируются (учитываются лишь для
пометки «_Ответ не сформирован (THINK/поиск)_»).

## Как исправить

1. Собирать источники из фрагментов сообщения в порядке следования:
   `TOOL_OPEN.url`, а также `results[].url` / `results[].source_page_url`
   (`TOOL_SEARCH`, `TOOL_IMAGE_SEARCH`, `READ_LINK`); поля — `url`, `title`, `site_name`.
2. Дедупликация по URL в пределах сообщения (первое вхождение), `signature`/`snippet`/
   `site_icon` не переносятся.
3. Блок в тексте сообщения (после ответа/пометки, перед картинками и вложениями):
   ```markdown
   _Источники (веб-поиск):_

   - [Заголовок](https://url) — Site Name
   ```
   (суффикс « — Site Name» — только если есть `site_name`; заголовок без `[`/`]`,
   URL без пробелов/скобок — экранируются как `%20`/`%28`/`%29`; если заголовка нет —
   подпись = `site_name` или «ссылка»).
4. `export_version` в `index.json` → `3`: существующие чанки пересобираются полной пересборкой
   (иначе инкрементальный режим не добавит источники).
5. Вьюер не меняем: `_…_` (курсив), `- [Title](url)` (список + ссылка) уже поддерживаются
   `parseMarkdownText`; ссылки в списке источников — полные (не сокращаются).

## Impact

- Во вьюере у ответов с веб-поиском появляется список источников (кликабельные ссылки) —
  в частности, в «Выбор аккумулятора для Dell Latitude 7420» появится 38 уникальных ссылок.
- Источники видны и в экспорте в Obsidian (`chunk_N.md`/zip) — их можно сохранять/проверять.
- Формат чанков остаётся обычным markdown — `data.html` не меняется.

## Критерий приёмки

- [x] `issue-p1-22a`: у сообщения с `TOOL_SEARCH`/`TOOL_OPEN`/`TOOL_IMAGE_SEARCH`/`READ_LINK`
      после ответа появляется блок «_Источники (веб-поиск):_» со списком
      `- [Title](url) — Site`, дубли URL схлопываются, `signature` не попадает;
      `export_version` в `index.json` равен `3`.
- [x] `issue-p1-22b`: вьюер рендерит блок как `<em>Источники (веб-поиск):</em>` + `<ul>`
      с `<a href="полный url">Title</a>`.
- [x] `issue-p1-22c`: сообщения без результатов поиска блок источников не получают.
- [x] `node tests/run-tests.js` — все `guard-*` и тесты P1-16…P1-21 зелёные (в `17b`/`21a`
      ожидания обновлены: `Result 1` теперь в блоке источников); `README.md`/`docs.md`/`CHANGELOG.md`.
