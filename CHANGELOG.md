# CHANGELOG

## 2026-12-26

### Новое

- **P1-24** ([#24](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/24)):
  `archives.py share <url|share_id>` — скачивание публичной share-ссылки DeepSeek
  (`https://chat.deepseek.com/share/<id>`): `share.json` (ответ
  `GET /api/v0/share/content?share_id=…`), вложения чата — включая не-картинки, которых нет
  в выгрузке (`.html`, `.pdf`, `.log`, `.json`, `.txt`…) — и `meta.json` (`file_id`,
  `file_size`, `saved_size`, `sha256`, `ty`, привязка `local_chat` к локальному чату и его
  чанку). Файлы сохраняются в `data/share/<share_id>/` (в git не попадает).
  Опции: `--out`, `--api-base`, `--file-base`, `--timeout`. Имена файлов обезвреживаются
  (`../evil.txt` → `evil.txt`), дубли имён получают `.2`, `.3`…, повторный запуск
  идемпотентен (уже скачанные файлы не перекачиваются), ошибка отдельного файла пишется в
  `meta.json` (`error`) и даёт код возврата 1.
- Проверено на реальной ссылке `https://chat.deepseek.com/share/n5miu2o9odigcqc9v6`:
  `#!binbash.txt` 19 169 Б, sha256 `eae5dd7f15eba6899fdfb8c60cd59e81fe05df3e4767c5af2115cee7aa32445b`,
  `local_chat` → «Скрипт установки Nextcloud» (`ca816af0-…`, `data/chanks/data_089.js`).
- **P1-25** ([#25](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/25)):
  `archives.py attach <share_id|путь> [--chat <chat_id>]` — файлы из шары копируются в
  `data/chanks/files/<chat_id>/` и описываются в `data/chanks/attachments.json` (`schema`,
  `chats`: `file_name`, `path`, `file_id`, `file_size`, `sha256`, `share_id`,
  `message_index`); `chat_id` — из `local_chat` или `--chat`; слияние идемпотентно.
  `export` (`export_version` → 5) читает `attachments.json`: в тексте сообщения
  `_Вложения:_ [имя](data/chanks/files/<chat_id>/имя) (размер)` вместо пометки «файл не
  входит в выгрузку» (неприкреплённые файлы — с пометкой, как раньше); в `index.json` —
  `attachments_hash`, изменившиеся чаты обновляются инкрементально при следующем `export`;
  `export --rebuild` сохраняет прикреплённые файлы. `data.html` читает `attachments.json`
  из выбранной папки и показывает блок «Прикреплённые файлы:» (ссылка, размер, номер
  сообщения). Проверено на реальной ссылке: `attach n5miu2o9odigcqc9v6` →
  `data/chanks/files/ca816af0-…/#!binbash.txt`, `export` → в `data_089.js`
  `_Вложения:_ [#!binbash.txt](data/chanks/files/ca816af0-…/#!binbash.txt) (18,7 КБ)`.
- **P1-26** ([#26](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/26)):
  `archives.py attachments` — реестр ожидаемых файлов и отчёт «чаты с вложенными файлами»:
  `data/meta/attachments.jsonl` (`id`, `title`, `updated_at`, `files_count`, `total_size`,
  `restored_count`, `files`: `file_name`, `file_size`, `message_index`, `restored`; сортировка
  по `total_size` убыв.) и `data/meta/attachments.md` (сводка, таблица чатов с файлами и
  отметкой восстановленных ✔, раздел «Как восстановить»). На реальных архивах:
  **60 чатов, 334 файла, 8,8 МБ, восстановлено 1** — сразу видно, какие чаты расшарить.
- **P1-27** ([#27](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/27)):
  `archives.py attach --file/--files-dir` — прикрепление локальных файлов (скачанных вручную)
  по реестру `data/meta/attachments.jsonl`: `--chat <id>` или `--title <подстрока>`,
  `--name` (если локальное имя отличается), `--message-index` (по умолчанию — из реестра,
  иначе `null`), предупреждение при несовпадении размера; слияние идемпотентно. Исправлен
  `attachments_hash()` (сортировка с `message_index` = `int`/`-1`, раньше падало
  `TypeError` на смешанных записях «шара + ручная»). Проверено на реальном чате:
  `attach --file '<локальная копия>' --name '#!binbash.txt' --title Nextcloud` → запись
  заменена без дублей (`скопировано: 0`), `export` — `без изменений: 290`.

### Перемотка: окно тиков (P1-32)

- `data.html`: лента больше не показывает все тики на длинном чате (на 388 сообщениях они
  сливались в сплошную серую полосу): `RAIL_WINDOW_SIZE = 9`, `railWindowRange(center)`,
  `renderRailTicks(center)` — в ленте окно из ~9 тиков вокруг активного сообщения; при
  прокрутке `setRailActive` сдвигает окно; активный тик определяется по `data-rail-index`.
  Панель превью по-прежнему содержит все сообщения (со скроллом).
- CSS: `.rail-tick { max-height: 40px; }` — тики с шагом (как в веб-чате DeepSeek).
- Тесты: `issue-p1-32a` (30 сообщений → 9 тиков 0…8, панель — 30 строк), `issue-p1-32b`
  (`setRailActive(20)` → окно 16…24, `setRailActive(29)` → 21…29), `issue-p1-32c`
  (`max-height` тика ≥ 24px). Проверено скриншотами headless Chrome (30 и 388 сообщений).
- Документация: `docs.md`, `docs/CONTRIBUTING.md`.

### Перемотка: панель строк и подсказка (P1-31)

- `data.html`: `.rail-panel-item` больше не сжимается flex-ом (`flex: 0 0 auto; min-height:
  22px`), у панели `max-height: 268px` (~9 строк) и `gap: 2px` — лишние строки уходят в
  прокрутку (`overflow-y: auto`), а не наезжают друг на друга (на 388 сообщениях было 388
  сплющенных строк без скролла).
- Подсказка `title` (нативный тултип) снова на тике и на строке панели: `buildRailItems`
  добавляет `tooltip = messagePreviewText(text, 240)`; `messagePreviewText(text, maxLen)`
  получил второй параметр (по умолчанию 60).
- Тесты: `issue-p1-31a` (`title` у тика и строки = подсказка до 240 символов),
  `issue-p1-31b` (лимит превью параметром), `issue-p1-31c` (CSS: `flex: 0 0 auto`,
  `max-height` 200–340px, `gap`, `overflow-y: auto`); тест `issue-p1-30b` («у тиков нет
  title») удалён — требование изменено.
- Документация: `docs.md` (интерфейс), `docs/CONTRIBUTING.md`.

### Перемотка: наведение и панель (P1-30)

- `data.html`: панель превью открывается по наведению через JS-класс `open` (а не CSS `:hover`):
  `openRailPanel()`, `hideRailPanel()`, `scheduleRailPanelClose()` (закрытие через 250 мс —
  курсор успевает перейти с тика на панель); слушатели `mouseenter`/`mouseleave` на ленте и
  панели; при перерисовке панель закрывается.
- Панель вплотную к тикам (`right: 100%; margin-right: 8px`) и с серым фоном `#f3f4f6`.
- У тиков убран атрибут `title` (нативный тултип перекрывал панель); зона попадания — весь
  слот тика (`flex: 1 1 0; max-height: 14px`), видимая линия — `::before` (3px).
- Лента ограничена по высоте (`height: 60vh; max-height: 560px`, `justify-content: center`):
  для чата из 388 сообщений тики сжимаются и вписываются в экран.
- Тесты: `issue-p1-30a` (mouseenter/mouseleave/таймер/hideRailPanel), `issue-p1-30b` (нет
  `title` у тиков), `issue-p1-30c` (CSS: `.message-rail.open .rail-panel`, `::before`, `flex`,
  `max-height`); `EXPORTS` в `tests/load-app.js` (`openRailPanel`, `hideRailPanel`,
  `scheduleRailPanelClose`, `setupMessageRail`).
- Документация: `docs.md` (интерфейс), `docs/CONTRIBUTING.md` (функции вьюера).

### Перемотка по сообщениям (P1-29)

- `data.html`: вертикальная лента-«перемотка» справа от диалога (как в веб-чате DeepSeek):
  `#message-rail` в `#main` (absolute, по центру), по тику `.rail-tick` на сообщение
  (активный — синий и длиннее), панель `.rail-panel` с превью (показывается по CSS-наведению),
  клик по тику/строке — плавный скролл к сообщению; активный тик обновляется при скролле
  `#workspace` (порог 80px).
- Якоря сообщений: `.timeline-item` получает `id = msg-<chat_id>-<N>`; новые функции
  `messagePreviewText` (без кода/markdown, до 60 символов), `buildRailItems`,
  `renderMessageRail`, `setRailActive`, `scrollToMessage`, `updateRailActive`,
  `setupMessageRail` (вызовы из `renderChunk` и `init`); при пустом диалоге лента скрыта.
- Тесты: `issue-p1-29a` … `issue-p1-29e` (`tests/ui.test.js`); `EXPORTS` в `tests/load-app.js`.
  Проверено на реальном чате из 388 сообщений (`data_118.js`): 388 тиков и 388 превью,
  якоря `msg-<uuid>-<N>` совпадают с тиками.
- Документация: `README.md` (возможности), `docs.md` (интерфейс — «Перемотка по сообщениям»),
  `docs/CONTRIBUTING.md` (функции вьюера).

### Чистка легаси (P1-28)

- `data.html`: удалены 6 неиспользуемых CSS-классов (`.toolbar`, `.path-control`,
  `.path-input`, `.btn-primary`, `.btn-ghost`, `.ascii-text` — следы удалённой панели
  «путь/URL» и старого рендера ASCII); убран мёртвый `getElementById('status')`
  (`statusLabel = #sidebar-status`); `<title>` → «DeepSeek Export Viewer» (был «ChatGPT
  Data Export»); роль ассистента в `getConversationMessages` — `'assistant'` (было `'ChatGPT'`).
- `archives.py`: у `message_text()` и `build_conversation()` убран неиспользуемый параметр
  `chat_id`.
- `tests/load-app.js`, `tests/minidom.js`: убран `localStorage` (приложение его не использует
  после P1-10).
- `DirSource` (распакованный архив в `data/<имя>/` с `manifest.json`) узаконен: тест
  `guard-dirsource-unpacked` + абзац в `README.md`/`docs.md`.
- `docs/CONTRIBUTING.md`: исправлен список DOM-id (вместо несуществующего `status` —
  `sidebar-status`, сверяется тестом `issue-p1-28g`); `README.md`: уточнено, что `data.js`
  (выход `convert.py`) вьюер не читает.
- Новые тесты: `issue-p1-28a` (нет неиспользуемых CSS-классов), `issue-p1-28b` (все
  `getElementById` — на существующие `id`), `issue-p1-28c` (`message_text` без `chat_id`),
  `issue-p1-28d` (стенд без `localStorage`), `issue-p1-28e` (`<title>`),
  `issue-p1-28f` (роль `assistant`), `issue-p1-28g` (DOM-id из CONTRIBUTING),
  `guard-dirsource-unpacked`; обновлены ожидания в `tests/parsers.test.js` и
  `tests/archives.test.js` (`'ChatGPT'` → `'assistant'`).

### Тесты

- `tests/archives.test.js` → `issue-p1-24a` … `issue-p1-24f` (6 тестов) на локальной
  HTTP-заглушке `tests/share-stub.js` (127.0.0.1, эфемерный порт) — **без выхода в сеть**.
- `tests/archives.test.js` → `issue-p1-25a` … `issue-p1-25e`, `tests/ui.test.js` →
  `issue-p1-25f` (attach, ссылки в export, блок в вьюере).
- `tests/archives.test.js` → `issue-p1-26a` … `issue-p1-26c` (реестр/отчёт),
  `issue-p1-27a` … `issue-p1-27d` (локальные файлы по реестру, ошибки, смешанные записи).
- Итог: `node tests/run-tests.js` → **115 passed, 0 failed** (16 guard + 99 приёмочных).

### Документация

- `README.md`: команда `share`, формат `data/share/<share_id>/`, раздел «Публичная
  share-ссылка: восстановление файлов», ограничения (не-картинки восстанавливаются по шаре);
  команда `attach`, `data/chanks/attachments.json`, раздел «Прикрепление файлов к чату»;
  разделы «Реестр «что должно быть в чате» и отчёт `attachments`» и «Файлы, скачанные
  вручную (`attach --file/--files-dir`)».
- `docs.md`: разделы «Публичные share-ссылки (`archives.py share`)», «Прикрепление файлов к
  чату (`archives.py attach`)», «Реестр ожидаемых файлов и отчёт (`archives.py attachments`)»,
  «Файлы, скачанные вручную (`attach --file/--files-dir`)», блок «Прикреплённые файлы» в
  интерфейсе.
- `AGENTS.md`: команды `share`/`attach`/`attachments`, назначение `archives.py`;
  `CHANGELOG.md`, `issues/README.md`.
- `docs/CONTRIBUTING.md` — руководство для сопровождающих (разработчиков и агентов):
  карта репозитория и кода, контракты форматов (чанк, `index.json`, `attachments.json`,
  реестр `meta/attachments.jsonl`, `share/meta.json`), таблица «меняешь X → обнови Y»,
  рецепты правок (`archives.py`, `data.html`), описание тестового стенда, процесс issue,
  правила приватности (`data/`), CI, грабли, глоссарий, чек-лист перед коммитом.
  Ссылки на него добавлены в `README.md`, `docs.md`, `AGENTS.md`; в `AGENTS.md` также
  актуализировано описание проекта (V4.1-Flash-1214, `export_format_version: 3`, #1–#27).



## 2026-12-25

Крупное обновление: поддержка актуальных выгрузок DeepSeek (**DeepSeek-V4.1-Flash-1214**,
декабрь 2026; формат архива `export_format_version: 3`), инструмент `archives.py`
(метаданные, поиск дублей, экспорт для вьюера), тесты и CI. Закрыты все 23 issue
(GitHub #1–#23). Итог: `node tests/run-tests.js` → **75 passed, 0 failed**
(15 guard-тестов + 60 приёмочных).

### Инфраструктура и тесты

- `tests/` — Node-тесты без зависимостей (`node tests/run-tests.js`): мини-DOM, загрузчик
  инлайн-скрипта из `data.html`, синтетические zip-фикстуры; режим `--markdown` для сводки
  в GitHub Actions Job Summary. Изначально 25 тестов (10 guard + 15 приёмочных), сейчас
  75 (15 guard + 60 приёмочных).
- `issues/` — реестр `issue-<p0|p1>-<NN>-<slug>.md` + индекс `issues/README.md`; 23 issue
  (P0: #1–#7, P1: #8–#23) зеркалированы в GitHub. Правило: закрытые issue не удаляются —
  файл остаётся со строкой `Статус` (дата, коммит), строка переносится в «Закрытые»;
  согласованность проверяет `guard-issues-registry` (`tests/repo.test.js`).
- `AGENTS.md` — требования к работе: стиль (ES5 в `data.html`), обязательные тесты, процесс
  issue, Definition of Done, запрет новых зависимостей.
- `.github/workflows/tests.yml` — GitHub Actions (Node 20, `push`/`pull_request`/`dispatch`):
  guard-тесты блокирующие, тесты открытых issue — отчёт в Job Summary,
  `python3 -m py_compile convert.py archives.py`.
- `.gitignore`: каталог `data/` для архивов выгрузки (`data/*`, `!data/.gitkeep`),
  `__pycache__/`.
- `docs/adr/0001-data-archives-metadata-and-duplicates.md` — ADR-0001 (принят 2026-12-25):
  формат архивов v3, метаданные в `data/meta/`, `content_hash`, правила дублей; DuckDB —
  опциональный локальный «читатель» (не зависимость проекта/тестов/CI).
- Исправлена историческая опечатка `data.hml` → `data.html` в `README.md` и `docs.md`.

### Новое

- **P1-15 / #15 — `convert.py` и каталог `data/`:** по умолчанию вход
  `data/conversations.json`, выход `data/data.js`, чанки `data/chanks/`; недостающие
  каталоги создаются автоматически; пути в сообщениях — относительно каталога скрипта.
  Явные `--input`/`--output`/`--chunk-size`/`--chunks-dir` работают как раньше.
  Тесты `tests/convert.test.js` (4 приёмочных + guard).
- **P1-16 / #16 — `archives.py` (`scan`, `duplicates`):** чтение `data/*.zip` без распаковки;
  `data/meta/archives.json` (размер, `sha256`, `export_format_version`, `user_id`, сессии,
  сообщения, вложения, `pinned_chats`, `chats_with_thinking`, `chats_with_search`, типы
  фрагментов, статусы сообщений, даты), `data/meta/chats.jsonl` (по уникальному чату:
  `pinned`, `has_thinking`, `has_search`, `message_count`, `content_hash`, `status`, архивы,
  вложения), `data/meta/duplicates.md` (статусы `duplicate`/`extended`/`conflict`/
  `content-copy`/`title-collision`/`unique`). `content_hash` — sha256 по нормализованным
  `messages` (без `results[].signature`, `elapsed_secs`, `accumulated_token_usage`,
  `export_path`). Прогон: 271 + 290 сессий → 290 уникальных чатов (270 `duplicate`,
  1 `extended` — «Security Harbor пентест» 32→44, 19 `unique`; `conflict`/`content-copy` — 0,
  6 `title-collision`).
- **P1-17 / #17 — `archives.py export`:** адаптер «архив → `data_###.js`» для вьюера:
  актуальная версия чата (max `updated_at`, затем max сообщений), один чат на чанк (новые
  сначала), `mapping` `root → msg1 → msg2 → …`, `USER` → `REQUEST`, `ASSISTANT` → `RESPONSE`;
  `--chunk-size`, `--out` (`data/chanks`), `--data-dir`; при полной сборке устаревшие
  `data_*.js` удаляются. *(Состав текста сообщения расширен в P1-18…P1-23.)*
- **P1-18 / #18 — короткие кликабельные ссылки (вьюер):** `linkifyBareUrls()`/`shortenUrl()`
  в `parseMarkdownText()`: URL ≤ 40 символов — целиком, длиннее — `host/…`; полный URL в
  `href` и `title`, `target="_blank" rel="noopener noreferrer"`; хвостовая пунктуация вне
  ссылки; инлайн-код, блоки кода и markdown-ссылки/картинки не затрагиваются.
- **P1-19 / #19 — инкрементальный `export`:** `data/chanks/index.json` (`id` → файл,
  `content_hash`, `updated_at`, `message_count`); повторный запуск после нового архива
  добавляет только новые чаты (новыми файлами `data_<max+1>.js`), дописанные (`extended`)
  обновляет в их файле, остальные не переписывает; `--rebuild` — полная пересборка;
  в stdout — `новых/обновлено/без изменений` + списки чатов.
- **P1-20 / #20 — вложения-изображения:** копии картинок в
  `data/chanks/files/<chat_id>/<file_name>`, в тексте — markdown-картинка
  `![имя](data/chanks/files/<chat_id>/имя)`; `data.html` рендерит картинки кликабельными
  (`<a target="_blank"><img></a>`), исправлен порядок разбора (раньше `![alt](url)` ломалось,
  т.к. ссылки обрабатывались первыми). `--rebuild` очищает `files/`; инкрементальный режим
  восстанавливает пропавшие картинки. Прогон: 41 чат, 255 изображений (12 МБ).
- **P1-21 / #21 — `THINK` и сообщения без ответа:** `message_text()` добавляет размышления
  блоком «_Размышления:_» с markdown-цитатой перед ответом; сообщения ассистента без
  `RESPONSE`/`TEMPLATE_RESPONSE` (только `THINK`/поиск) не теряются — пометка
  «_Ответ не сформирован (THINK/поиск)_». В `index.json` добавлен `export_version`
  (старые чанки пересобираются). Прогон: 227 чатов с размышлениями, 21 чат с пометкой,
  9 019 639 символов THINK дошли до чанков (0 потерь).
- **P1-22 / #22 — источники веб-поиска:** `fragment_sources()` собирает ссылки из
  `TOOL_SEARCH.results[]`, `TOOL_OPEN`, `READ_LINK.results[]`, `TOOL_IMAGE_SEARCH.results[]`
  (`url`/`source_page_url`, `title`, `site_name`); `sources_block()` выводит блок
  «_Источники (веб-поиск):_» — `- [Заголовок](url) — Site Name` (дедуп по URL; `signature`,
  сниппеты, иконки не переносятся). `export_version` → 3. Прогон: 148 чатов с источниками,
  31 503 ссылки — 0 потерь; «Выбор аккумулятора для Dell Latitude 7420» (`data_182.js`) —
  4 блока, 38 уникальных ссылок.
- **P1-23 / #23 — метаданные вложений:** строка «_Вложения:_ CIS Downloads.html (3,4 КБ) —
  файл не входит в выгрузку» (для нескольких — «— файлы не входят в выгрузку»); размер из
  `file_size` (`human_size()`: Б/КБ/МБ с запятой; без размера — только имя); курсив только
  на метке `_Вложения:_` (имена с `_` не ломают разметку). `export_version` → 4. Прогон:
  60 чатов с пометкой. Содержимое не-картинок в выгрузку DeepSeek не входит (только
  метаданные: `file_name`, `file_size`, `token_usage`, `export_path: null`).
- **ADR-0001:** `docs/adr/0001-data-archives-metadata-and-duplicates.md` — чтение архивов v3,
  метаданные, `content_hash`, правила дублей; решения по открытым вопросам (Q1–Q4);
  DuckDB как опциональный локальный «читатель» (примеры SQL, не зависимость).

### Исправления (вьюер `data.html`)

- **P0-01 / #1:** markdown-списки через `-` больше не рендерятся YAML-код-блоком
  (`isYamlLine()` не считает `- item` началом YAML; добавлена `isYamlListItem()`).
- **P0-02 / #2:** PowerShell-детектор: убрано общее правило `-Name`; блок признаётся только
  при наличии «ядра» (`isPowerShellCore()`: `$var`, командлет, `param(`, `function`,
  сравнение, конвейер).
- **P0-03 / #3:** авто-YAML только при структурных признаках (`isYamlStructuralLine()`:
  вложенный отступ, список, ключ без значения, `---`).
- **P0-04 / #4:** нормализация переводов строк (`normalizeNewlines()`: CRLF/CR → LF) в
  `parseContent()` и `parseMarkdownText()`.
- **P0-05 / #5:** фенсы разбираются построчно (`matchFenceOpen()`/`isFenceClose()`):
  `c++`, `shell-session` (→ bash), `~~~`, 4+ бэктиков, пробелы после языка.
- **P0-06 / #6:** незакрытый фенс трактуется как код до конца текста.
- **P0-07 / #7:** bash-скрипт без shebang распознаётся (порог ≥3 строк и ≥3 уверенности).
- **P1-08 / #8:** `setStatus()` снова работает: `statusLabel` берётся из `#status` или `#sidebar-status`.
- **P1-09 / #9:** в заголовке диалога фолбэк «Без названия» вместо «undefined».
- **P1-10 / #10:** удалён мёртвый код (URL-загрузка `discoverChunks`/`buildChunkUrls`/
  `loadChunkFromUrl`, `buildSidebarFromIndexes`, `loadChunkMetaByIndex`, окно чанков
  `enforceChunkWindow`/`removeChunkFromDom`, `downloadCurrentChunkZip`, `chunksDir`/`pad3`/
  `normalizeChunksDir`, чтение `localStorage['chunksDir']`); `loadChunkFile()` читает только
  выбранные файлы через `FileReader`.
- **P1-11 / #11:** `renderConversation()` без `innerHTML +=`: «Конец диалога» — через
  `createElement`/`appendChild`.
- **P1-12 / #12:** удалены дублирующиеся селекторы в `<style>` (`.sidebar-header-top`,
  `.conversation`, `.conversation.alt`, `.dialog-start`, `.dialog-start .author`, `.dialog-end`).
- **P1-13 / #13:** `escapeMd()` нейтрализует серии бэктиков (U+200B) — экспорт в Obsidian не
  ломается на ``` в тексте сообщения.
- **P1-14 / #14:** `buildSidebarList()` заново применяет текущий фильтр поиска.

### Документация

- `README.md` переписан под **DeepSeek-V4.1-Flash-1214**: версия и формат, возможности,
  требования, быстрый старт, инструкция по вьюеру, работа с новым архивом (инкрементальный
  `export`), формат выгрузки, команды `archives.py`, структура проекта, тесты, ограничения,
  ссылки на документацию.
- `docs.md`: версия DeepSeek, `archives.py` (`scan`/`duplicates`/`export`), вложения,
  размышления, источники, рендеринг вьюера, зависимости, примечания.
- ADR-0001: уточнение версии (V4.1-Flash-1214), Follow-up (адаптер реализован в P1-17).

## Выполненные работы (до 2026-12-25)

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


