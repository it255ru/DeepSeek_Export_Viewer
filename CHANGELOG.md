# CHANGELOG

## 2026-12-25

### Инфраструктура и тесты
- Добавлен каталог `tests/` (без зависимостей, Node >= 18): `node tests/run-tests.js` —
  мини-DOM, загрузчик инлайн-скрипта из `data.html`, 25 тестов (10 guard-тестов на текущее
  корректное поведение + 15 приёмочных тестов на открытые issue). Добавлен режим
  `--markdown` для сводки в GitHub Actions Job Summary.
- Добавлен каталог `issues/` с 14 дефектами (P0: 1–7, P1: 8–14) и индексом
  `issues/README.md`; issues зеркалированы в GitHub (#1–#14, метки `P0`/`P1`).
- Добавлен `AGENTS.md` — правила работы с проектом (стиль, обязательные тесты,
  процесс issue, Definition of Done).
- Добавлен GitHub Actions workflow `.github/workflows/tests.yml`: guard-тесты блокирующие,
  тесты открытых issue — отчёт в Job Summary, `python3 -m py_compile convert.py`.
- В `.gitignore` добавлен `__pycache__/`.
- Добавлен каталог `data/` для архивов выгрузки DeepSeek: всё содержимое исключено из git
  (`.gitignore`: `data/*`, `!data/.gitkeep`), сам каталог в репозитории — через `data/.gitkeep`.
- Исправлена опечатка `data.hml` → `data.html` в `README.md` и `docs.md`.
- Правило реестра issue: закрытые issue **не удаляются** — файл остаётся в `issues/`
  со строкой `Статус` (дата и коммит фикса), строка переносится в раздел «Закрытые»
  `issues/README.md`. Восстановлены файлы закрытых P0-01 и P1-15; согласованность
  реестра проверяет `guard-issues-registry` (`tests/repo.test.js`).

### Новое
- **P1-16 / issue #16:** добавлен `archives.py` (Python 3, только stdlib: `zipfile`, `json`,
  `hashlib`, `argparse`): `scan` → `data/meta/archives.json` + `data/meta/chats.jsonl`,
  `duplicates` → `data/meta/duplicates.md`. Архивы `data/*.zip` читаются без распаковки;
  `content_hash` — sha256 по нормализованным `messages` (без `results[].signature`,
  `elapsed_secs`, `accumulated_token_usage`, `export_path`); статусы `duplicate`/`extended`/
  `conflict`/`content-copy`/`title-collision`/`unique`; в индексе `pinned`, `has_thinking`,
  `has_search` и счётчики по архиву. Прогон на реальных архивах из `data/`: 271 + 290 сессий,
  **290 уникальных чатов: 270 `duplicate`, 1 `extended`** («Security Harbor пентест», 32→44),
  **19 `unique`**, `conflict` и `content-copy` — 0, 6 `title-collision`.
  Тесты `tests/archives.test.js` (`issue-p1-16a` … `issue-p1-16i`) зелёные.
- `README.md`, `docs.md`, `AGENTS.md`: раздел «Архивы выгрузки в `data/` и метаданные
  (`archives.py`)».

- **P1-17 / issue #17:** `archives.py export` — адаптер «архив DeepSeek (v3/v4 export) →
  `data_###.js`»: актуальная версия каждого чата (max `updated_at`, затем max сообщений),
  один чат на чанк (новые сначала), формат вьюера (`mapping`: `root → msg1 → msg2 → …`,
  `USER` → `REQUEST`, `ASSISTANT` → `RESPONSE`), `THINK`/`TOOL_*` не экспортируются, вложения —
  строкой `_Вложения: …_`; устаревшие `data_*.js` удаляются; `--chunk-size`, `--out`
  (по умолчанию `data/chanks`). Прогон на реальных архивах: 290 чатов → 290 чанков (53 МБ),
  чанки читаются вьюером. Тесты `tests/archives.test.js` (`issue-p1-17a` … `issue-p1-17g`,
  включая интеграцию с `data.html`) зелёные.
- **P1-23 / issue #23:** строка вложений: `_Вложения:_ CIS Downloads.html (3,4 КБ) — файл не
  входит в выгрузку` (для нескольких файлов — «— файлы не входят в выгрузку»); размер из
  `file_size` (`human_size()`: Б / КБ / МБ с запятой, без размера — только имя); курсив только
  на метке `_Вложения:_` (имена с `_` больше не ломают разметку). `export_version` → `4`
  (старые чанки пересобираются). Прогон на реальных архивах: полная пересборка 290 чанков,
  60 чатов с пометкой; в чате «Скрипт для скачивания PDF» (`data_005.js`):
  `_Вложения:_ CIS Downloads.html (3,4 КБ) — файл не входит в выгрузку`,
  `debug.log (30,4 КБ), json_https___…json (11,5 КБ) — файлы не входят в выгрузку`.
  Тесты `issue-p1-23a` … `issue-p1-23d` зелёные; всего 75 passed, 0 failed.
- **P1-22 / issue #22:** экспорт источников веб-поиска: `fragment_sources()` собирает ссылки
  из `TOOL_SEARCH.results[]`, `TOOL_OPEN`, `READ_LINK.results[]`, `TOOL_IMAGE_SEARCH.results[]`
  (`url`/`source_page_url`, `title`, `site_name`), `sources_block()` выводит блок
  «_Источники (веб-поиск):_» — markdown-список `- [Заголовок](url) — Site Name` (дедуп по URL
  в сообщении, `signature`/сниппеты/иконки не переносятся). `export_version` → `3` (старые
  чанки пересобираются). Прогон на реальных архивах: полная пересборка 290 чанков, 148 чатов
  с блоком источников, 31 503 ссылки — 0 потерь; чат «Выбор аккумулятора для Dell Latitude 7420»
  (`data_182.js`): 4 блока, 38 уникальных ссылок. Тесты `issue-p1-22a` … `issue-p1-22c` зелёные;
  всего 71 passed, 0 failed.
- **P1-21 / issue #21:** экспорт `THINK` и сообщений ассистента без ответа:
  `message_text()` добавляет размышления блоком «_Размышления:_» с markdown-цитатой перед
  ответом (`quote_block()`), а сообщения без `RESPONSE`/`TEMPLATE_RESPONSE` (только `THINK`
  или поиск) больше не пропускаются — узел с пометкой «_Ответ не сформирован (THINK/поиск)_».
  В `index.json` добавлено поле `export_version` (`2`): старый индекс без версии вызывает
  полную пересборку (миграция существующих чанков). Прогон на реальных архивах: полная
  пересборка 290 чанков, 227 чатов с блоком размышлений, 21 чат с пометкой, 9 019 639
  символов THINK дошли до чанков (0 потерь), повторный экспорт — `0/0/290`.
  Тесты `issue-p1-21a` … `issue-p1-21e` зелёные; всего 68 passed, 0 failed.
- **P1-18 / issue #18:** длинные «голые» URL в сообщениях рендерятся короткими кликабельными
  ссылками: `linkifyBareUrls()`/`shortenUrl()` в `parseMarkdownText()` — URL ≤ 40 символов
  показывается целиком, длиннее — `host/…` (например `learn.cisecurity.org/…`), полный адрес
  в `href` и `title`, `target="_blank"`, `rel="noopener noreferrer"`; хвостовая пунктуация
  остаётся вне ссылки; инлайн-код, блоки кода и markdown-ссылки/картинки не затрагиваются.
  Тесты `issue-p1-18a`, `issue-p1-18b` зелёные; всего 63 passed, 0 failed.
- **P1-20 / issue #20:** вложения-изображения в экспорте: `archives.py export` копирует
  картинки чата из архива в `data/chanks/files/<chat_id>/<file_name>` и вставляет в текст
  markdown-картинку `![имя](data/chanks/files/<chat_id>/имя)` (не-картинки остаются строкой
  `_Вложения: …_`); `data.html` рендерит картинки кликабельными
  (`<a href target="_blank"><img></a>`) — заодно исправлен порядок разбора: markdown-картинки
  раньше ломались (обрабатывались после ссылок). `export --rebuild` очищает `files/`;
  инкрементальный режим сохраняет `files/` и считает чат обновлённым, если картинки не
  скопированы. Прогон на реальных архивах: 41 чат с картинками обновлён, 255 изображений
  (12 МБ) в `data/chanks/files/`, повторный экспорт — `0/0/290`. Тесты `issue-p1-20a` … `issue-p1-20f` зелёные.
- `README.md` переписан: указана поддерживаемая версия DeepSeek (**DeepSeek-V4.1-Flash-1214**,
  декабрь 2026, формат `export_format_version: 3`; старый `conversations.json` — через
  `convert.py`), добавлены быстрый старт, инструкция по вьюеру, работа с новым архивом
  (инкрементальный `export`), формат выгрузки, команды `archives.py`, структура проекта,
  тесты, ограничения и документация. Версия уточнена также в `docs.md` и ADR-0001.
- `README.md`, `docs.md`, `AGENTS.md`, ADR-0001 (Follow-up): описание `archives.py export`.
- **P1-19 / issue #19:** инкрементальный `export`: рядом с чанками ведётся `data/chanks/index.json`
  (`id` → файл, `content_hash`, `updated_at`, `message_count`). Первый запуск / `--rebuild` —
  полная пересборка; повторный запуск после нового архива добавляет только новые чаты
  (новыми файлами `data_<max+1>.js`), дописанные (`extended`) обновляет в их файле, остальные
  не переписывает; в stdout — `новых/обновлено/без изменений` и список новых чатов.
  Прогон на реальных архивах: полная пересборка 290 чанков + `index.json`, повторный запуск —
  `новых: 0, обновлено: 0, без изменений: 290`. Тесты `issue-p1-19a` … `issue-p1-19e` зелёные.

### Исправления
- **P0-02 / issue #2:** PowerShell-детектор: убрано общее правило `-Name` (ловило любые
  дефисные латинские слова); блок признаётся только при наличии «ядра» PowerShell
  (`$var`, командлет, `param(`, `function`, сравнение, конвейер) — `isPowerShellCore()`.
- **P0-03 / issue #3:** авто-YAML включается только при структурных признаках
  (`isYamlStructuralLine()`: вложенный отступ, список, ключ без значения, `---`);
  строки «Note: …» / «Status: …» больше не превращаются в YAML-блок.
- **P0-04 / issue #4:** нормализация переводов строк (`normalizeNewlines()`): CRLF/CR → LF
  в `parseContent()` и `parseMarkdownText()` — фенсы и таблицы с `\r\n` работают.
- **P0-05 / issue #5:** фенсы разбираются построчно (`matchFenceOpen()`/`isFenceClose()`):
  поддерживаются c++, shell-session (→ bash), `~~~`, 4+ бэктиков, пробелы после языка;
  маппинг `shell-session`/`console`/`text` в `languageMap`.
- **P0-06 / issue #6:** незакрытый фенс трактуется как код до конца текста, маркер в вывод
  не попадает.
- **P0-07 / issue #7:** bash-скрипт без shebang распознаётся (старт по `isBashLine()`
  с порогом ≥3 строк и ≥3 уверенности; строки-комментарии/заголовки и YAML/Python не стартуют).
- **P1-08 / issue #8:** `setStatus()` снова работает: `statusLabel` берётся из `#status`
  или `#sidebar-status`.
- **P1-09 / issue #9:** в заголовке диалога фолбэк «Без названия» вместо «undefined».
- **P1-10 / issue #10:** удалён мёртвый код (URL-загрузка `discoverChunks`/`buildChunkUrls`/
  `loadChunkFromUrl`, `buildSidebarFromIndexes`, `loadChunkMetaByIndex`, окно чанков
  `enforceChunkWindow`/`removeChunkFromDom`, `downloadCurrentChunkZip`, `chunksDir`/`pad3`/
  `normalizeChunksDir` и чтение `localStorage['chunksDir']`); `loadChunkFile()` читает только
  выбранные файлы через `FileReader`.
- **P1-11 / issue #11:** `renderConversation()` больше не использует `innerHTML +=`:
  «Конец диалога» добавляется через `createElement`/`appendChild`.
- **P1-12 / issue #12:** удалены дублирующиеся селекторы в `<style>` (`.sidebar-header-top`,
  `.conversation`, `.conversation.alt`, `.dialog-start`, `.dialog-start .author`, `.dialog-end`).
- **P1-13 / issue #13:** `escapeMd()` нейтрализует серии бэктиков (вставляет U+200B) — экспорт
  в Obsidian не ломается на ``` в тексте сообщения.
- **P1-14 / issue #14:** `buildSidebarList()` заново применяет текущий фильтр поиска.
- Итог: `node tests/run-tests.js` → **41 passed, 0 failed**; все 16 issue закрыты.
- **P0-01 / issue #1:** markdown-списки через `-` больше не рендерятся как YAML-код-блок.
  `isYamlLine()` не считает `- item` началом YAML-блока; добавлена `isYamlListItem()` —
  строки списка принимаются только как продолжение уже открытого YAML-блока
  (авто-YAML `key: value` + `- item` продолжает работать).
- **P1-15 / issue #15:** `convert.py` по умолчанию работает с каталогом `data/`:
  вход `data/conversations.json`, выход `data/data.js`, чанки `data/chanks`.
  Недостающие каталоги для `--output`/`--chunks-dir` создаются автоматически,
  сообщения печатают пути относительно каталога скрипта. Явные
  `--input`/`--output`/`--chunk-size`/`--chunks-dir` работают как раньше.
- Добавлены тесты `tests/convert.test.js` (запуск `python3 convert.py` в изолированном
  временном каталоге): 4 приёмочных теста P1-15 + guard на явные аргументы.
- Обновлены примеры запуска `convert.py` в `README.md`, `docs.md`, `AGENTS.md`.
- Добавлен ADR-0001 `docs/adr/0001-data-archives-metadata-and-duplicates.md`: как читать архивы
  выгрузки DeepSeek из `data/` (`export_format_version` 3: `manifest.json`, `user.json`,
  `chat_sessions/<uuid>.json`, вложения `*_files/`), какие метаданные собирать
  (`data/meta/archives.json`, `data/meta/chats.jsonl`, `data/meta/duplicates.md`) и как
  определять дубли чатов (ключ — `id` сессии; `content_hash` с нормализацией эфемерных полей
  `results[].signature`, `elapsed_secs`, `accumulated_token_usage`, `export_path`).
  Проверено на двух архивах из `data/`: 271 общий чат → 270 точных дублей, 1 дописанный
  (`extended`), 19 новых; `content-copy` и `conflict` — 0.
- ADR-0001 принят (2026-12-25). Решения по открытым вопросам: метаданные в `data/meta/`;
  в индекс включены `pinned`, `has_thinking`, `has_search` у чата и счётчики по архиву
  (`pinned_chats`, `chats_with_thinking`, `chats_with_search`); `content-copy` — без
  автовыбора канонической версии (ручной разбор); JSONL — канон, DuckDB — опциональный
  локальный «читатель» (примеры SQL в ADR, не зависимость проекта/тестов/CI). Добавлены
  уточнение v3/v4 (`export_format_version` — версия формата, не продукта) и правило
  `extended` (строго больше сообщений + префикс; иначе `conflict`).
- Заведён issue **P1-16** (#16) и красные тесты `tests/archives.test.js` (`issue-p1-16a` …
  `issue-p1-16i`) по ADR-0001: `archives.py` (`scan`, `duplicates`) — метаданные архивов
  и поиск дублей; фикстуры — синтетические zip-архивы, собираемые в тесте. Реализация —
  следующий шаг.

## Выполненные работы

- Добавлен интерфейс с левым сайдбаром, поиском и группировкой по датам.
- Реализована загрузка чанков `data_###.js` через выбор папки и выбор файлов.
- Добавлено начальное приветственное сообщение и подсказки по формату чанков.
- Внедрено динамическое управление DOM (отображение активного чанка).
- Настроено форматирование времени сообщений в виде `DD.MM.YYYY HH:MM`.
- Улучшена визуализация диалогов: выделение первого запроса и линия конца диалога.
- Добавлен таймлайн‑вид сообщений и стилизация блоков.
- Реализована подсветка Markdown (таблицы, списки, ссылки, цитаты, и др.).
- Добавлено авто‑распознавание и подсветка Python, Bash, YAML и PowerShell.
- Добавлено распознавание ASCII‑диаграмм и их визуализация.
- Добавлены экспортные функции: Markdown (текущий чанк) и ZIP (все чанки).
- Экспорт объединен в выпадающее меню и перенесен в сайдбар.
- Исправлено поведение поиска (скрытие нерелевантных дат).
- Добавлен индикатор прогресса при загрузке списка и экспорте ZIP.
- Добавлено автоматическое прокручивание вверх при выборе чанка.
- Возвращена кнопка прокрутки вверх и привязана к области контента.
- Добавлены подсказки по выбору файлов и альтернативная кнопка “Файлы”.
