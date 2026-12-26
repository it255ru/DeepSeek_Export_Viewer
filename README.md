# DeepSeek Export Viewer

Локальный просмотрщик экспортированных диалогов DeepSeek: метаданные архивов, поиск дублей
чатов, экспорт в чанки для браузерного вьюера и чтение истории в удобном интерфейсе.

![Интерфейс](images/image.png)

## Поддерживаемая версия DeepSeek

| | |
|---|---|
| Проверено на выгрузках | **DeepSeek-V4.1-Flash-1214** (декабрь 2026; веб-версия, приложение, API) |
| Формат архива | `export_format_version: 3`: `manifest.json`, `user.json`, `chat_sessions/<uuid>.json`, вложения `*_files/` |
| Старый формат | `conversations.json` (массив диалогов с `mapping`) — через `convert.py` |

Архивы выгрузки складывайте в каталог `data/` — всё его содержимое исключено из git
(`.gitignore`), в репозитории остаётся только `data/.gitkeep`.

## Возможности

- `archives.py` — метаданные архивов (`scan`), отчёт по дублям (`duplicates`), экспорт чатов
  в чанки для вьюера (`export`; повторный запуск инкрементальный — добавляет только новые чаты
  из нового архива), скачивание публичных share-ссылок (`share` — вложения, которых нет в
  выгрузке, включая не-картинки);
- `data.html` — локальный вьюер: список диалогов с поиском и группировкой по датам,
  рендеринг Markdown, подсветка кода (Prism), ASCII-диаграммы, размышления (`THINK`),
  источники веб-поиска, кликабельные изображения-вложения, короткие кликабельные ссылки,
  перемотка по сообщениям (лента тиков справа с превью при наведении, как в веб-чате
  DeepSeek), экспорт в Markdown и ZIP;
- `convert.py` — поддержка старого экспорта `conversations.json`.

## Требования

- Python 3.8+ (проверено на 3.10) — `archives.py`/`convert.py`, только stdlib;
- браузер: Chrome/Chromium (кнопка «📂 Открыть» — выбор папки) или Firefox (кнопка «🧩 Файлы»);
- Node.js 18+ (проверено на 20) — только для запуска тестов;
- интернет при открытии `data.html` — для Prism и JSZip (cdnjs). Без него просмотр и экспорт
  в Markdown работают, подсветка кода и ZIP — нет.

## Быстрый старт

1. Положите zip-архив выгрузки DeepSeek в `data/` (например `deepseek_data-2026-12-25.zip`).
2. Соберите метаданные и отчёт по дублям:

   ```bash
   python3 archives.py scan
   python3 archives.py duplicates
   ```

3. Выгрузите чаты в чанки для просмотра:

   ```bash
   python3 archives.py export
   ```

4. Откройте `data.html` (`xdg-open data.html`) → «📂 Открыть» → выберите папку `data/chanks`.
   В Firefox: «🧩 Файлы» → зайти в `data/chanks` → `Ctrl+A` → «Открыть».

Ожидаемый вывод на двух архивах из `data/`:

```text
$ python3 archives.py scan
  deepseek_data-2026-11-24.zip: сессий 271, сообщений 7986
  deepseek_data-2026-12-25.zip: сессий 290, сообщений 8693
Уникальных чатов: 290 (duplicate: 270, extended: 1, unique: 19)
$ python3 archives.py duplicates
  duplicate: 270, extended: 1, conflict: 0, content-copy: 0, unique: 19
$ python3 archives.py export
Полная пересборка: чатов: 290, чанков: 290 (размер 1) -> data/chanks
```

## Как пользоваться вьюером (`data.html`)

- **Загрузка.** «📂 Открыть» — выбрать папку с чанками `data_###.js` (Chrome/Chromium);
  «🧩 Файлы» — выбрать отдельные `data_*.js` (работает и в Firefox). После выбора строится
  список диалогов, в сайдбаре виден прогресс и статус.
- **Сайдбар.** Диалоги сгруппированы по датам (`DD.MM.YYYY`), новые сверху. Поиск по
  заголовкам фильтрует список (пустые группы скрываются), фильтр сохраняется при повторной
  загрузке списка.
- **Диалог.** Клик по пункту списка открывает переписку: сообщения `User`/`Assistant`,
  время сообщения, плашка «Конец диалога». Поддерживаются Markdown (заголовки, таблицы,
  списки, цитаты, ссылки, код), авто-определение и подсветка кода (Python, Bash, YAML,
  PowerShell и др.), ASCII-диаграммы, размышления модели (`THINK`) — блоком «_Размышления:_»
  с цитатой перед ответом, сообщения без ответа — с пометкой «_Ответ не сформирован (THINK/поиск)_»,
  источники веб-поиска — блоком «_Источники (веб-поиск):_» со списком кликабельных ссылок,
  изображения-вложения (показываются в диалоге,
  по клику открываются в полном размере), не-картинки — строкой
  «_Вложения:_ имя (30,4 КБ) — файл не входит в выгрузку».
  «Голые» URL в тексте становятся короткими кликабельными ссылками (например,
  `learn.cisecurity.org/…`, полный адрес — в подсказке и при переходе).
- **Экспорт** (меню «⬇ Экспорт»):
  - «В Obsidian» — текущий чанк в Markdown (`chunk_<N>.md`);
  - «Все чанки в zip» — все диалоги отдельными `.md`-файлами в `all_chunks.zip`.
- **Кнопка «↑»** появляется при прокрутке и возвращает к началу.

## Новый архив: добор только новых чатов

Положите новый `deepseek_data-YYYY-MM-DD.zip` в `data/` и повторите:

```bash
python3 archives.py scan
python3 archives.py duplicates
python3 archives.py export
```

`export` ведёт `data/chanks/index.json` и при повторном запуске работает инкрементально:
новые чаты пишутся новыми файлами (`data_291.js`…), дописанные (`extended`) обновляются
в своём файле, остальные не переписываются. Если формат экспорта изменился (поле
`export_version` в `index.json` не совпадает с текущим), `export` сам делает полную
пересборку:

```text
Инкрементально: новых: 19, обновлено: 1, без изменений: 270 (новых чанков: 19) -> data/chanks
Новые чаты:
  + <id> — <название>
Обновлённые чаты:
  ~ <id> — <название>
```

Полная пересборка (удалить прежние `data_*.js`, `index.json` и `files/`, собрать всё заново) —
`python3 archives.py export --rebuild`. При несовпадении `export_version` в `index.json`
полная пересборка запускается автоматически.

## Формат выгрузки DeepSeek-V4.1-Flash-1214 (`export_format_version: 3`)

```
deepseek_data-YYYY-MM-DD.zip
├── manifest.json                          {"export_format_version": 3}
├── user.json                              user_id, email (замаскирован), oauth_profiles
├── chat_sessions/<uuid>.json              один чат: id, title, pinned, inserted_at,
│                                          updated_at, messages[]
└── chat_sessions/<uuid>_files/<id>_<name> вложения (экспортируются только изображения)
```

Сообщение: `id`, `parent_id`, `role` (`USER`/`ASSISTANT`), `status`, `thinking_enabled`,
`search_enabled`, `accumulated_token_usage`, `inserted_at`, `fragments[]`.
Фрагменты: `REQUEST`, `RESPONSE`, `TEMPLATE_RESPONSE`, `THINK`, `FILE`, `CONTENT_RISK`,
`TIP`, `TOOL_SEARCH`, `TOOL_OPEN`, `TOOL_IMAGE_SEARCH`, `TOOL_FIND`, `READ_LINK`,
`PARTIAL_FILE_READ`.

Во вьюер (`archives.py export`) попадают `REQUEST`/`RESPONSE`/`TEMPLATE_RESPONSE`, а также
`THINK` (размышления модели) — блоком «_Размышления:_» с markdown-цитатой перед ответом.
Сообщения ассистента без ответа (только `THINK`/поиск) не теряются: узел с пометкой
«_Ответ не сформирован (THINK/поиск)_». Источники веб-поиска (`TOOL_SEARCH`, `TOOL_OPEN`,
`READ_LINK`, `TOOL_IMAGE_SEARCH`) экспортируются блоком «_Источники (веб-поиск):_» —
markdown-список ссылок `- [Заголовок](url) — Site Name` (дедуп по URL в сообщении).
Не экспортируются: сниппеты/иконки сайтов/подписи, `CONTENT_RISK`, `TIP`, `TOOL_FIND`,
`PARTIAL_FILE_READ`. Изображения (`FILE`, `is_image: true`) копируются в
`data/chanks/files/<chat_id>/<file_name>` и вставляются в текст markdown-картинками
(`![имя](data/chanks/files/<chat_id>/имя)`); остальные вложения (не-картинки — их содержимое
в выгрузку не входит) показываются строкой
`_Вложения:_ имя (30,4 КБ) — файл не входит в выгрузку` (для нескольких — «— файлы не входят
в выгрузку»).
Цепочка сообщений линейная — в порядке `messages[]`.

## `archives.py` — команды

```bash
python3 archives.py scan        # -> data/meta/archives.json, data/meta/chats.jsonl
python3 archives.py duplicates  # -> data/meta/duplicates.md
python3 archives.py attachments # -> data/meta/attachments.jsonl, data/meta/attachments.md
python3 archives.py export      # -> data/chanks/data_###.js + data/chanks/index.json
python3 archives.py export --rebuild   # полная пересборка чанков и индекса

# публичная share-ссылка на чат: share.json + вложения + meta.json
python3 archives.py share https://chat.deepseek.com/share/<share_id>
python3 archives.py attach <share_id>   # прикрепить файлы к чату -> data/chanks/attachments.json
# файл, скачанный вручную (чат — по id или по подстроке заголовка)
python3 archives.py attach --file ~/Downloads/'CIS Downloads.html' --title "Скрипт для скачивания PDF"

# явные пути и размер чанка
python3 archives.py scan --data-dir data --out data/meta
python3 archives.py export --chunk-size 1 --out data/chanks
```

Архивы читаются **без распаковки** (`zipfile`), исходные zip не изменяются. Поддерживаются
и распакованные архивы: каталог `data/<имя>/` с `manifest.json` и `chat_sessions/`
(`DirSource`, тест `guard-dirsource-unpacked`).

- `data/meta/archives.json` — сводка по архиву: размер, `sha256`, `export_format_version`,
  `user_id`, число сессий/сообщений/вложений, `pinned_chats`, `chats_with_thinking`,
  `chats_with_search`, типы фрагментов, статусы сообщений, границы дат;
- `data/meta/chats.jsonl` — по строке на уникальный чат (`id`): `title`, `pinned`,
  `has_thinking`, `has_search`, `message_count`, `content_hash`, `status`, вхождения в архивы,
  вложения;
- `data/meta/attachments.jsonl` (`attachments`) — **реестр**: какие файлы (не-картинки) и с
  каким именем должны быть в чате: `id`, `title`, `updated_at`, `files_count`, `total_size`,
  `restored_count`, `files`: `file_name`, `file_size`, `message_index`, `restored`
  (сортировка по `total_size` убыв.);
- `data/meta/attachments.md` (`attachments`) — отчёт «чаты с вложенными файлами»: сводка,
  таблица чатов (по убыванию объёма файлов, с отметкой восстановленных ✔) и раздел
  «Как восстановить» (какие чаты расшарить);
- `data/meta/duplicates.md` — отчёт: `duplicate` (точные дубли), `extended` (чат дописан
  в новом архиве), `conflict` (расхождение — ручной разбор), `content-copy` (одинаковое
  содержимое под разными `id` — ручной разбор), `title-collision` (одинаковые заголовки —
  НЕ дубли), `unique`;
- `data/chanks/data_###.js` — чанки для вьюера: `var jsonData = [...];`, один чат на чанк
  (по умолчанию), новые сначала; `data/chanks/index.json` — индекс выгруженных чатов
  (`schema`, `export_version` — сейчас `5`, `chunk_size`, `chats`: `id` → `file`,
  `content_hash`, `attachments_hash`, `updated_at`, `message_count`);
- `data/chanks/files/<chat_id>/<file_name>` — копии изображений-вложений чата (для показа
  во вьюере; ссылки в чанках относительны каталогу проекта) и файлов, прикреплённых по
  share-ссылке (`attach`);
- `data/chanks/attachments.json` (команда `attach`) — прикреплённые файлы по чатам:
  `chats`: `chat_id` → `[{file_name, path, file_id, file_size, sha256, share_id,
  message_index}]`;
- `data/share/<share_id>/` (команда `share`) — из публичной share-ссылки: `share.json`
  (ответ `GET /api/v0/share/content?share_id=…`), вложения чата (в том числе не-картинки:
  `.html`, `.pdf`, `.log`, `.json`…) и `meta.json` (`share_id`, `title`, `local_chat` —
  локальный чат и его чанк, `files`: `file_id`, `file_size`, `saved_size`, `sha256`, `ty`).

### Публичная share-ссылка: восстановление файлов (`share`)

В выгрузке DeepSeek содержимого не-картинок нет (только метаданные), но если у чата есть
публичная ссылка `https://chat.deepseek.com/share/<share_id>`, вложения можно скачать:
страница шары закрыта WAF-челленджем, однако SPA-API отдаёт JSON с подписанными путями
файлов (`signed_path`), а сами файлы лежат на `files.deepseeksvc.com`
(`…/api<sign_path>&ty=r` — текст, `ty=p` — изображения).

```bash
python3 archives.py share https://chat.deepseek.com/share/n5miu2o9odigcqc9v6
# share n5miu2o9odigcqc9v6: чат «Shared Conversation», сообщений 2
#   + #!binbash.txt (18,7 КБ, ty=r) -> data/share/n5miu2o9odigcqc9v6/#!binbash.txt
# Файлов: 1 (ошибок: 0) -> data/share/n5miu2o9odigcqc9v6
#   локальный чат: ca816af0-… — Скрипт установки Nextcloud (data/chanks/data_089.js)
```

- имена файлов обезвреживаются (без `../`), дубли получают суффикс `.2`, `.3`…;
- повторный запуск идемпотентен (уже скачанные файлы с тем же размером не перекачиваются);
- ошибка отдельного файла не прерывает остальные: в `meta.json` у записи появляется `error`,
  команда возвращает код 1;
- `--out` (по умолчанию `data/share`), `--api-base`, `--file-base`, `--timeout` — для
  отладки/тестов (тесты используют локальную HTTP-заглушку `tests/share-stub.js`);
- `local_chat` ищется по чанкам `data/chanks/data_*.js` (текст первого `REQUEST` шары,
  затем имена не-картинок); если чанков нет — `null`.

### Прикрепление файлов к чату (`attach`) и показ во вьюере

`share` только скачивает файлы; чтобы они стали вложениями чата, выполните `attach`:

```bash
python3 archives.py attach n5miu2o9odigcqc9v6
# attach n5miu2o9odigcqc9v6 -> чат ca816af0-… 
#   + #!binbash.txt (18,7 КБ) -> data/chanks/files/ca816af0-…/#!binbash.txt
# Файлов прикреплено: 1 (скопировано: 1), чатов в индексе: 1 -> data/chanks/attachments.json
python3 archives.py export     # при следующем запуске ссылки появятся в тексте чанков
```

- файлы копируются в `data/chanks/files/<chat_id>/` (рядом с картинками) и описываются в
  `data/chanks/attachments.json`; `chat_id` берётся из `local_chat` шары, иначе `--chat <id>`;
  повторный `attach` идемпотентен;
- `attach` **не пересобирает чанки**: блок «Прикреплённые файлы:» в `data.html` появляется
  сразу (вьюер читает `attachments.json` из выбранной папки), а ссылка в тексте сообщения —
  при следующем `export` (он увидит изменившийся `attachments_hash` и обновит только этот чат):
  ```markdown
  _Вложения:_ [#!binbash.txt](data/chanks/files/ca816af0-…/#!binbash.txt) (18,7 КБ)
  ```
  (у неприкреплённых файлов остаётся пометка «файл не входит в выгрузку»);
- `export --rebuild` сохраняет прикреплённые файлы в `data/chanks/files/`.

### Реестр «что должно быть в чате» и отчёт `attachments`

`attachments` читает архивы и пишет реестр ожидаемых файлов + отчёт:

```bash
python3 archives.py attachments
# Чатов с файлами (не-картинками): 60, файлов: 334, восстановлено: 1
# Записано: data/meta/attachments.jsonl, data/meta/attachments.md
```

- `data/meta/attachments.jsonl` — **реестр**: по чату список `files` с `file_name`,
  `file_size`, `message_index`, `restored` (сверка с `data/chanks/attachments.json`);
- `data/meta/attachments.md` — отчёт: сводка, таблица чатов по убыванию объёма файлов и
  раздел «Как восстановить» — сразу видно, **какие чаты расшарить**;
- отчёт перегенерируется по архивам, `attachments.json` (что прикреплено) — отдельный файл.

### Файлы, скачанные вручную (`attach --file/--files-dir`)

Если файл скачан не через `share`, а вручную, его прикрепляют по реестру
`data/meta/attachments.jsonl` — оттуда берутся каноническое имя и `message_index`:

```bash
# чат по подстроке заголовка или по --chat <id>; можно несколько --file / --files-dir
python3 archives.py attach --file ~/Downloads/'CIS Downloads.html' --title "Скрипт для скачивания PDF"
# локальное имя отличается от имени в чате
python3 archives.py attach --file ~/Downloads/'document (1).html' --name 'CIS Downloads.html' --title '…'
python3 archives.py attach --files-dir ~/Downloads/cis --chat 4e0c81e3-5552-489f-aa7d-81579fbf85b5
```

- в `data/chanks/files/<chat_id>/` файл сохраняется под именем из реестра (или `--name`),
  `message_index` берётся из реестра (или `--message-index`, иначе `null` — ссылка
  подставится в сообщение, где встречается файл с таким именем);
- если размер локального файла не совпадает с `file_size` из реестра — предупреждение
  (файл всё равно прикрепляется);
- `share_id` у такой записи пустой; `--title` при нескольких совпадениях печатает кандидатов
  и просит уточнить `--chat`.

Ключ идентичности чата — `id` (uuid); актуальная версия — max(`updated_at`), затем
max(`message_count`). `content_hash` считается по нормализованным `messages` (без эфемерных
полей `results[].signature`, `elapsed_secs`, `accumulated_token_usage`, `export_path`).
Подробно — `docs/adr/0001-data-archives-metadata-and-duplicates.md`. Для ad-hoc SQL по
метаданным можно локально использовать DuckDB:
`duckdb -c "SELECT status, count(*) FROM read_json_auto('data/meta/chats.jsonl') GROUP BY 1"`.

## `convert.py` — старый формат (`conversations.json`)

Если у вас экспорт старого формата — `conversations.json` (массив диалогов со `mapping`),
положите его в `data/conversations.json` и выполните:

```bash
python3 convert.py --chunk-size 1     # data/conversations.json -> data/data.js + data/chanks/data_###.js
```

Пути по умолчанию (относительно каталога скрипта): вход `data/conversations.json`,
выход `data/data.js`, чанки `data/chanks/`; недостающие каталоги создаются автоматически. `data/data.js` —
одиночный файл для старых инструментов; вьюер его не читает (он грузит только `data_###.js`).
Явные `--input`, `--output`, `--chunk-size`, `--chunks-dir` работают как раньше.
Результат открывается в `data.html` так же — кнопкой «📂 Открыть» → `data/chanks`.

## Структура проекта

```
archives.py   # архивы data/*.zip: scan, duplicates, export (чанки) + share (публичные ссылки)
convert.py    # старый формат: conversations.json -> data_###.js
data.html     # вьюер: разметка + стили + вся логика (открывается локально, без сервера)
data/         # архивы выгрузки и результаты (в git не попадает, только data/.gitkeep)
tests/        # Node-тесты без зависимостей: node tests/run-tests.js (+ share-stub.js)
issues/       # реестр задач: issue-*.md + README.md (индекс, закрытые/открытые)
docs/adr/     # архитектурные решения (ADR-0001 — формат архивов, метаданные, дубли)
AGENTS.md     # правила работы над проектом (стиль, тесты, процесс issue)
CHANGELOG.md  # история изменений
docs.md       # описание интерфейса и форматов
```

## Тесты

```bash
node tests/run-tests.js            # все тесты
node tests/run-tests.js guard-     # только регрессионные (обязательны к зелёному)
node tests/run-tests.js issue-p1-  # фильтр по id
```

Тесты не требуют зависимостей (Node 18+, Python 3 для тестов `archives.py`/`convert.py`):
фикстуры-архивы собираются во временных каталогах, `archives.py share` проверяется на локальной
HTTP-заглушке `tests/share-stub.js` (сеть не нужна). Сейчас: **115 passed, 0 failed**
(16 guard-тестов + 99 приёмочных); все 32 issue закрыты — см. `issues/README.md`.

## Ограничения

- Из служебного не экспортируются сниппеты/иконки сайтов и подписи источников, `CONTENT_RISK`,
  `TIP`, `TOOL_FIND`, `PARTIAL_FILE_READ`; ссылки источников веб-поиска экспортируются блоком
  «_Источники (веб-поиск):_», размышления (`THINK`) — блоком «_Размышления:_» (цитата перед
  ответом);
- из вложений в архив попадают только изображения (`is_image: true`); остальные файлы
  (`CIS Downloads.html`, `debug.log`, `doc.pdf` и т.п.) в выгрузке DeepSeek отсутствуют —
  у них только метаданные (`file_name`, `file_size`, `token_usage`, `export_path: null`),
  поэтому в чанке выводится `_Вложения:_ имя (размер) — файл не входит в выгрузку`;
  содержимое таких файлов можно получить по публичной share-ссылке на чат —
  `python3 archives.py share <ссылка>` (см. раздел про `share` выше);
- ссылки на картинки в чанках относительны каталогу проекта (`data/chanks/files/...`),
  поэтому изображения видны, когда `data.html` открыт из каталога проекта; при `--out`
  вне проекта картинки не загрузятся (в тексте останутся ссылки);
- диалоги с «ветвлением» (`parent_id` с разрывами) показываются линейно в порядке `messages[]`;
- Firefox не поддерживает выбор папки — используйте кнопку «🧩 Файлы»;
- `data.html` подключает Prism и JSZip с CDN: офлайн не будет подсветки кода и ZIP-экспорта.

## Документация

- `docs.md` — описание интерфейса, форматов данных и экспорта;
- `docs/CONTRIBUTING.md` — как сопровождать проект: карта кода, контракты, тесты, процесс issue;
- `docs/adr/0001-data-archives-metadata-and-duplicates.md` — ADR по архивам DeepSeek
  (`export_format_version: 3`), метаданным, `content_hash` и правилам дублей;
- `issues/README.md` — реестр задач (открытые/закрытые, ссылки на GitHub);
- `AGENTS.md` — требования к работе над проектом; `CHANGELOG.md` — история изменений.


