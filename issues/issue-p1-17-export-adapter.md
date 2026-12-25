# issue-p1-17 — `archives.py export`: адаптер «архив DeepSeek (v3/v4 export) → `data_###.js`»

| | |
|---|---|
| GitHub | [#17](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/17) |
| Статус | ✅ Закрыт 25.12.2026, коммит `997bf06` |
| Важность | **P1** — новый инструмент (продолжение ADR-0001) |
| Компонент | `archives.py` (подкоманда `export`), вывод в `data/chanks/`; тесты `tests/archives.test.js` |
| Спецификация | `docs/adr/0001-data-archives-metadata-and-duplicates.md` (раздел «Follow-up» + Приложение B) |
| Тесты | `tests/archives.test.js` → `issue-p1-17a` … `issue-p1-17g` (сейчас красные) |

## Проблема

Архивы выгрузки DeepSeek в `data/` (`export_format_version: 3`: `chat_sessions/<uuid>.json`
с массивом `messages[]`) не открываются во вьюере: `data.html` умеет читать только чанки
`data_###.js` со структурой `mapping`/`node.message.fragments`, а `convert.py` ждёт старый
`conversations.json`. Сейчас можно получить только метаданные (`archives.py scan`/`duplicates`),
но **прочитать сами диалоги в интерфейсе нельзя**.

## Причина

Между форматом архива (v3/v4) и форматом вьюера нет адаптера. Он должен:

- переиспользовать чтение архивов и правила выбора актуальной версии чата из ADR-0001;
- превратить `messages[]` в `mapping` (`root → msg1 → msg2 → …`), где `USER` → фрагмент
  `REQUEST`, `ASSISTANT` → `RESPONSE` (вьюер считает `REQUEST` сообщением пользователя,
  всё остальное — ассистентом);
- писать чанки в `data/chanks/` в том же формате, что `convert.py`:
  `var jsonData = [ ... ];`, один чат на чанк (по умолчанию).

## Как исправить

1. Подкоманда `python3 archives.py export` (пути по умолчанию — как у `scan`/`duplicates`):
   - `--data-dir data`, `--out data/chanks`, `--chunk-size 1`.
2. Актуальная версия чата: та же логика, что в `scan` — max(`updated_at`), затем
   max(`message_count`); при полном равенстве побеждает более поздний архив (по имени файла).
   Дубли/расширенные версии в экспорт попадают один раз (актуальные).
3. Сортировка чатов: `inserted_at` по убыванию (новые сначала), при равенстве — `id`
   по убыванию; чанки нумеруются `data_001.js`, `data_002.js`, …
4. Конвертация сообщения:
   - текст собирается из фрагментов `REQUEST`, `RESPONSE`, `TEMPLATE_RESPONSE` (непустой
     `content`); `THINK`, `TOOL_*`, `CONTENT_RISK`, `TIP`, `READ_LINK`, `PARTIAL_FILE_READ`
     в v1 не экспортируются (метаданные/служебное);
   - фрагменты `FILE` → к тексту сообщения добавляется строка
     `_Вложения: file1, file2_` (имена файлов; сами файлы не встраиваются);
   - сообщения без текста и без вложений пропускаются;
   - узел `mapping`: `{"message": {"inserted_at": ..., "fragments": [{"type": "REQUEST"|"RESPONSE",
     "content": ...}]}, "children": [...]}`; `mapping.root.children` — первый узел;
     цепочка линейная в порядке `messages[]` (`current_message_id` = последнее сообщение).
5. Объект диалога в чанке: `id`, `title` (фолбэк «Без названия»), `inserted_at`,
   `updated_at`, `mapping`.
6. Перед записью удалять прежние `data_*.js` в каталоге вывода (чтобы не оставались
   устаревшие чанки); архивы не изменяются.
7. `data.js` (всё одним файлом) не пишем — вьюер грузит чанки; это можно добавить позже.

Вне объёма: экспорт `THINK`/инструментов, встраивание картинок, фильтры по статусам
(`unique`/`extended`/`conflict`), `--output data.js`.

## Impact

- Диалоги из `data/` снова открываются в `data.html`: `archives.py export` → «Открыть»
  → выбрать `data/chanks` → читать все 290 чатов (с учётом актуальных версий дублей).
- Единый конвейер: `scan`/`duplicates` (метаданные и дубли) → `export` (просмотр) → `data.html`.
- Ничего не копируется в git: `data/chanks/` внутри `data/` (`.gitignore`).

## Критерий приёмки

- [x] `issue-p1-17a`: `export` создаёт 8 чанков `data/chanks/data_001..008.js`, формат
      `var jsonData = [...]`, по одному диалогу, порядок — новые сначала (`inserted_at` desc).
- [x] `issue-p1-17b`: `mapping`: `root → 1 → 2`, `REQUEST` → `REQUEST`, `RESPONSE` → `RESPONSE`,
      `THINK`/`TOOL_SEARCH` в экспорт не попадают, `inserted_at` сообщений сохранён.
- [x] `issue-p1-17c`: для дописанного чата (extended) экспортируется актуальная версия
      (4 сообщения, новый `updated_at`).
- [x] `issue-p1-17d`: вложения (`FILE`) — имена файлов в тексте сообщения (`_Вложения: …_`).
- [x] `issue-p1-17e`: `--chunk-size 3` → 3 чанка (3 + 3 + 2 диалога), порядок сохранён.
- [x] `issue-p1-17f`: повторный `export` удаляет устаревшие `data_*.js`; архивы не изменились.
- [x] `issue-p1-17g`: интеграция с вьюером — `parseChunkContent()` + `getConversationMessages()`
      из `data.html` читают экспортированный чанк: `user`/`ChatGPT`, тексты на месте.
- [x] `node tests/run-tests.js` — все `guard-*` зелёные; `CHANGELOG.md`, `README.md`/`docs.md`,
      `AGENTS.md` обновлены.
