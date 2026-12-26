# CONTRIBUTING — как сопровождать и развивать DeepSeek Export Viewer

Документ для разработчиков и ИИ-агентов, которые продолжают работу над проектом: где что
лежит, что нельзя ломать, как проверить и как оформить правку.

Связанные документы:

| Документ | Зачем |
|---|---|
| `README.md` | пользовательская инструкция: версия DeepSeek, команды, работа с вьюером |
| `docs.md` | форматы данных, команды `archives.py`, интерфейс, рендеринг |
| `docs/adr/NNNN-*.md` | архитектурные решения; ADR-0001 — архивы выгрузки, метаданные, дубли |
| `AGENTS.md` | жёсткие правила проекта: стиль, запреты, Definition of Done |
| `issues/README.md` | реестр задач (открытые/закрытые, ссылки на GitHub) |
| `CHANGELOG.md` | история изменений по датам |

Если этот документ расходится с `AGENTS.md` — прав `AGENTS.md`; расхождение лучше исправить
сразу (одной правкой).

## 1. Что это за программа (одним экраном)

```
data/*.zip (выгрузка DeepSeek-V4.1-Flash-1214, export_format_version: 3)
   │
   ├─ archives.py scan        → data/meta/archives.json, data/meta/chats.jsonl
   ├─ archives.py duplicates  → data/meta/duplicates.md
   ├─ archives.py attachments → data/meta/attachments.jsonl (реестр) + attachments.md (отчёт)
   ├─ archives.py export      → data/chanks/data_###.js + index.json + files/<chat_id>/
   ├─ archives.py share <url> → data/share/<share_id>/{share.json, файлы, meta.json}
   └─ archives.py attach …    → data/chanks/files/<chat_id>/ + data/chanks/attachments.json
                                             │
                     data.html (браузер, «📂 Открыть» → папка data/chanks)
```

- **`archives.py`** (~1.9 тыс. строк, Python 3.8+, только stdlib) — вся работа с данными:
  чтение zip без распаковки (`zipfile`), метаданные и дубли, адаптер «архив → чанки вьюера»,
  скачивание публичных share-ссылок (`urllib`), прикрепление файлов.
- **`data.html`** (~2.7 тыс. строк: `<style>` + ES5-скрипт + разметка в одном файле) — вьюер.
  Никакой сборки: открывается как файл, чанки читает через `FileReader`, Prism/JSZip — с CDN.
- **`convert.py`** — поддержка устаревшего формата `conversations.json` (наследие
  ChatGPT-экспорта), к текущим архивам DeepSeek отношения не имеет.
- **`data/`** — рабочая папка для всего «сырого» и производного (в `.gitignore`, в репозитории
  только `data/.gitkeep`).

**Node.js в поставку не входит.** Он нужен только как раннер тестов (`node tests/run-tests.js`)
и в CI. Пользователю для работы достаточно Python 3 и браузера.

## 2. Быстрый старт для контрибьютора

```bash
# требования: python3 (3.8+, проверено 3.10), node (18+, проверено v20.20.2), браузер
cd DeepSeek_Export_Viewer-main

node tests/run-tests.js            # все тесты: сейчас 115 passed, 0 failed
node tests/run-tests.js guard-     # только регрессионные (их ломать нельзя)
node tests/run-tests.js issue-p1-  # фильтр по подстроке id
python3 -m py_compile archives.py convert.py

# реальные данные (если в data/ лежат архивы выгрузки)
python3 archives.py scan && python3 archives.py duplicates
python3 archives.py attachments
python3 archives.py export
xdg-open data.html                 # «📂 Открыть» → data/chanks (Firefox: «🧩 Файлы»)
```

Полный пользовательский сценарий — в `README.md`. Долгие операции на реальных данных
(290 чатов): `scan` ~1 мин, `export --rebuild` ~1,5 мин, `attachments` ~1,5 мин
(читает все сессии), инкрементальный `export` ~40–60 с.

## 3. Карта репозитория

| Путь | Что там |
|---|---|
| `archives.py` | данные: `scan`, `duplicates`, `attachments`, `export`, `share`, `attach` |
| `convert.py` | старый формат `conversations.json` → `data_###.js` |
| `data.html` | вьюер: стили, ES5-скрипт, разметка |
| `tests/run-tests.js` | раннер тестов (без зависимостей), режим `--markdown` |
| `tests/minidom.js` | мини-DOM для тестов вьюера |
| `tests/load-app.js` | загрузка инлайн-скрипта `data.html` в Node; список `EXPORTS` |
| `tests/archives.test.js` | тесты `archives.py` на синтетических zip + `share-stub.js` |
| `tests/ui.test.js`, `tests/parsers.test.js` | тесты вьюера и конвейера разбора |
| `tests/repo.test.js` | проверки состояния репозитория (`guard-gitignore-data`, `guard-issues-registry`) |
| `tests/share-stub.js` | локальный HTTP-стаб для `archives.py share` (сеть тестам не нужна) |
| `issues/` | `issue-<p0|p1>-<NN>-<slug>.md` + `README.md` (реестр) |
| `docs/adr/` | ADR; `0001-data-archives-metadata-and-duplicates.md` |
| `.github/workflows/tests.yml` | CI: guard-тесты (блокирующие) + отчёт по issue-тестам |
| `data/` | архивы и результаты (в git не попадает, кроме `data/.gitkeep`) |
| `README.md`, `docs.md`, `AGENTS.md`, `CHANGELOG.md`, `docs/CONTRIBUTING.md` | документация |

## 4. Контракты и инварианты (что нельзя ломать)

### 4.1. Чанк — вход вьюера

```js
var jsonData = [
  {
    "id": "<uuid чата>",
    "title": "…" | "Без названия",
    "inserted_at": "2026-12-25T10:00:25.763Z",
    "updated_at": "2026-12-25T10:37:42.732Z",
    "mapping": {
      "root": { "children": ["1"] },
      "1": {
        "message": {
          "inserted_at": "…",
          "fragments": [ { "type": "REQUEST" | "RESPONSE", "content": "текст с Markdown" } ]
        },
        "children": ["2"]
      }
    }
  }
]
```

- префикс строго `var jsonData = ` (вьюер ищет его в `parseChunkContent`);
- `mapping` — дерево; вьюер обходит его от `root` (`getConversationMessages`), поэтому
  ветвление не ломает просмотр, но `archives.py export` строит линейную цепочку;
- в `fragments[].content` — **готовый Markdown** (размышления цитатой, источники списком,
  ссылки на картинки, `_Вложения:_ …`);
- «один чат = один чанк» (`--chunk-size 1`) — режим, на который рассчитан сайдбар вьюера
  (метаданные берутся из `data[0]` чанка).

### 4.2. Файлы состояния в `data/chanks/`

| Файл | Схема | Кто пишет | Кто читает |
|---|---|---|---|
| `data_###.js` | см. 4.1 | `export` | `data.html` |
| `index.json` | `schema`, `export_version` (**сейчас 5**), `chunk_size`, `chats[id]`: `file`, `title`, `inserted_at`, `updated_at`, `message_count`, `content_hash`, `attachments_hash` | `export` | `export` (инкрементальность), `attach` (`--title`), `attachments` (`restored`) |
| `attachments.json` | `schema: 1`, `chats[chat_id]`: `[{file_name, path, file_id, file_size, sha256, share_id, message_index}]` | `attach` | `export`, `data.html`, `attachments` |
| `files/<chat_id>/<имя>` | — | `export` (картинки), `attach` | `data.html` (ссылки из чанка), пользователь |

**Главное правило экспорта:** изменил формат текста/структуры чанка → подними
`EXPORT_VERSION` в `archives.py`. Тогда первый же `export` (без `--rebuild`) увидит
несовпадение версии и сделает полную пересборку — иначе старые чанки останутся со старым
форматом. При полной пересборке прикреплённые файлы (из `attachments.json`) сохраняются,
удаляются только посторонние (`cleanup_files_dir`).

`attachments_hash` = хеш пар `(file_name, message_index, sha256)`; по нему `export` понимает,
что у чата изменились прикреплённые файлы, и обновляет **только этот чат** инкрементально.

### 4.3. Файлы состояния в `data/meta/` и `data/share/`

| Файл | Схема | Команда |
|---|---|---|
| `meta/archives.json` | `schema: 1`, `generated_at`, `archives[]` (размер, sha256, `export_format_version`, `user_id`, счётчики, `pinned_chats`, `chats_with_thinking`, `chats_with_search`, типы фрагментов, границы дат) | `scan` |
| `meta/chats.jsonl` | по строке: `id`, `title`, `pinned`, `has_thinking`, `has_search`, `inserted_at`, `updated_at`, `message_count`, `content_hash`, `status`, `archives`, `attachments` | `scan` |
| `meta/duplicates.md` | отчёт: `duplicate` / `extended` / `conflict` / `content-copy` / `title-collision` / `unique` | `duplicates` |
| `meta/attachments.jsonl` | **реестр ожидаемых файлов**: `id`, `title`, `updated_at`, `files_count`, `total_size`, `restored_count`, `files[{file_name, file_size, message_index, restored}]` | `attachments` |
| `meta/attachments.md` | отчёт «какие чаты расшарить» | `attachments` |
| `share/<share_id>/share.json` | сырой ответ `GET /api/v0/share/content?share_id=…` | `share` |
| `share/<share_id>/meta.json` | `schema: 1`, `share_id`, `share_url`, `title`, `messages`, `local_chat{id,title,chunk}`, `files[…, ty, sha256, downloaded]`, `failed` | `share` |

Реестр (`meta/attachments.jsonl`) — «что **должно** быть в чате»; `chanks/attachments.json` —
«что **прикреплено**». Не смешивать: первый перегенерируется по архивам, второй — результат
`attach`.

### 4.4. Внешние контракты и совместимость

- `convert.py`: CLI (`--input`, `--output`, `--chunk-size`, `--chunks-dir`), дефолты внутри
  `data/`, имена `data_###.js`, сортировка «новые сначала»;
- `archives.py`: дефолты внутри `data/` (`--data-dir data`, `--out data/meta|data/chanks`),
  подкоманды `scan`, `duplicates`, `attachments`, `export` (+`--rebuild`, `--chunk-size`,
  `--out`), `share` (`--api-base`, `--file-base`, `--timeout`), `attach`
  (`<share_id>` | `--file/--files-dir`, `--chat`, `--title`, `--name`, `--message-index`,
  `--meta`, `--out`);
- `data.html`: DOM-идентификаторы (`sidebar-list`, `sidebar-search`, `sidebar-status`,
  `sidebar-progress`, `root`, `workspace`, `empty-state`, `chunks-picker`,
  `chunks-picker-files`, `export-menu`, `modal`) — на них завязаны тесты и стили
  (`statusLabel` — это `#sidebar-status`; список сверяет тест `issue-p1-28g`);
- старые чанки должны открываться; формат `conversations.json` не менять.

### 4.5. Таблица «меняешь X → обнови Y»

| Изменение | Обязательно |
|---|---|
| текст/структура сообщения в `export` | `EXPORT_VERSION += 1`, тест в `tests/archives.test.js`, `docs.md` |
| структура `attachments.json` | `attachments_hash()`, тесты P1-25/P1-27, `docs.md` |
| поля диалога/узла в чанке | `data.html` (`getConversationMessages`/`renderConversation`), `EXPORT_VERSION`, тест, `docs.md` |
| CLI/дефолты `archives.py`/`convert.py` | `README.md`, `docs.md`, `AGENTS.md`, тесты |
| DOM id / классы в `data.html` | `tests/ui.test.js`, `docs.md` |
| схема `data/meta/*` | ADR (новый или правка ADR-0001), `docs.md`, тесты |
| новый файл в `data/` | проверить, что он покрыт `.gitignore` (`git check-ignore -v`) |


## 5. Как менять код

### 5.1. `archives.py` (Python, только stdlib)

Карта функций (по порядку в файле):

- константы: `SCHEMA_VERSION`, `INDEX_SCHEMA`, `ATTACHMENTS_SCHEMA`, `SHARE_SCHEMA`,
  `EXPORT_VERSION`, `ATTACHMENTS_FILE`, `ATTACHMENTS_REPORT_FILE/MD`, `SHARE_*`, `SESSION_RE`;
- источники: `ZipSource`, `DirSource`, `find_sources`, `SourceCache`;
- хеши/метаданные: `normalize_messages`, `content_hash`, `scan_archive`, `build_chats`,
  `build_duplicates_report`;
- экспорт: `human_size`, `sanitize_md_text/url`, `fragment_sources`, `sources_block`,
  `message_text`, `build_conversation`, `session_attachments`, `collect_active_sessions`,
  `index_entry`, `load_index/save_index`, `read_chunk_conversations`,
  `replace_conversation_in_chunk`, `copy_attachments`, `cleanup_files_dir`, `export_full`,
  `cmd_export`;
- вложения: `load_attachments`, `attachments_hash`, `find_attached`, `collect_file_refs`,
  `file_restored`, `build_attachments_report`, `attachments_report_md`, `load_expected_files`,
  `save_attachments_entries`, `attach_local_files`, `cmd_attach`, `cmd_attachments`;
- share: `parse_share_id`, `http_get`, `fetch_share`, `share_files`, `share_file_url`,
  `download_share_file`, `share_file_name`, `unique_share_name`, `find_local_chat`, `cmd_share`;
- CLI: `main(argv=None)` (argparse, подкоманды).

Рецепты:

- **Новое поле/блок в тексте сообщения** — править `message_text()` (и, если нужен контекст
  чата/номера сообщения, добавить параметр и передать его из `build_conversation`), поднять
  `EXPORT_VERSION`, добавить тест в `tests/archives.test.js` (фикстура сессии + `export` +
  проверка `conv.mapping['1'].message.fragments[0].content`), обновить `docs.md`.
- **Новая подкоманда** — `def cmd_<имя>(args)`, регистрация в `main()` (парсер + диспетчер),
  вывод в stdout по-русски, ошибки — `print(..., file=sys.stderr)` и код возврата 1.
  Тест: рабочая папка с `archives.py` и синтетическим архивом (см. `with*Workdir` в
  `tests/archives.test.js`), вызов через `runArchives`/`runArchivesRaw`.
- **Сеть** — только `urllib.request` с явными таймаутами; всё, что ходит наружу, должно
  принимать `--api-base`/`--file-base`, чтобы тесты подменяли их на `tests/share-stub.js`.
- **Ошибки парсинга** — не падать трейсбеком: `ValueError` с понятным текстом → `return 1`.

### 5.2. `data.html` (ES5, без сборки)

Структура файла: `<head>` со `<style>` и одним инлайн-`<script>`, `<body>` с разметкой в
конце. Порядок в скрипте: глобалы → утилиты (`escapeHtml`, `formatDate*`, `formatFileSize`,
`shortenTitle`) → конвейер Markdown (`parseContent`, `parseMarkdown`, `extract*`,
`parseMarkdownText`, `linkifyBareUrls`/`shortenUrl`) → загрузка файлов
(`parseChunkContent`, `loadChunkFromFile`, `buildSidebarFromFiles`, `handleChunkFileList`) →
рендер (`getConversationMessages`, `attachmentsHtml`, `renderConversation`, `renderChunk`,
`safeHighlight`) → перемотка по сообщениям (`messagePreviewText(text, maxLen)`, `buildRailItems`,
`renderMessageRail`, `renderRailTicks`/`railWindowRange`, `setRailActive`, `scrollToMessage`, `updateRailActive`,
`openRailPanel`/`hideRailPanel`/`scheduleRailPanelClose`, `setupMessageRail`) → экспорт (`chunkToMarkdown`, `downloadCurrentChunk`,
`downloadAllChunksZip`) → `setupControls`, `init`, `window.onload = init`.

Правила:

- **ES5**: `var`, `function`, без `let/const`, стрелок, шаблонных строк, классов;
- **`innerHTML +=` запрещён** (пере-сериализация DOM) — собирать строку и присваивать один раз
  или использовать `createElement`/`appendChild`;
- пользовательский текст — через `escapeHtml`/`parseMarkdownText`; ссылки — только
  `http/https/mailto`;
- новые блоки разметки — отдельной функцией, возвращающей HTML-строку (как
  `attachmentsHtml`), чтобы её можно было проверить в тесте через `innerHTML`;
- работа без CDN: проверки `window.Prism` / `window.JSZip` сохранять;
- новое тестируемое имя функции добавить в массив `EXPORTS` в `tests/load-app.js`.


### 5.3. Тестовый стенд

- `tests/run-tests.js` — синхронный раннер: `run()` **не может быть async** (промисы не
  ожидаются). Фильтр — подстрока `id`: `node tests/run-tests.js issue-p1-2`. `--markdown`
  печатает таблицу для Job Summary. Код возврата 1 при любом падении.
- `tests/minidom.js` — мини-DOM: `createElement`, `getElementById`, `appendChild`,
  `insertBefore`, `classList`, `style`, `textContent`, `innerHTML` (устанавливается строкой,
  **не сериализует детей**), `addEventListener`/`dispatch`, `querySelectorAll('.class')`.
  Нет `FileReader`, `fetch` — если тестируете загрузку файлов, сначала добавьте нужное
  в мини-DOM.
- `tests/load-app.js` — вырезает инлайн-`<script>` из `data.html` и исполняет через
  `new Function('document','window','localStorage','console', source + tail)`; `__state()`
  отдаёт внутренние переменные (`statusLabel`, `sidebarList`, `allConversations`, …).
- `tests/archives.test.js` — фикстуры: `buildArchive()` собирает zip через
  `python3 -m zipfile` во временном каталоге; `withShareStub()` поднимает
  `tests/share-stub.js` отдельным процессом (это важно: `execFileSync` блокирует event loop,
  поэтому сервер в том же процессе не ответил бы) и ждёт файл с портом; `runArchives()`
  бросает исключение при ненулевом коде, `runArchivesRaw()` возвращает `{status, stdout,
  stderr}` для проверки ошибок.
- `tests/repo.test.js` — проверки репозитория: `guard-gitignore-data` (содержимое `data/`
  игнорируется), `guard-issues-registry` (имена файлов issue, обязательные разделы, живые
  ссылки в `issues/README.md`, `Статус` у закрытых).

### 5.4. Как писать тест

```js
{
  id: 'issue-p1-28',              // приёмка issue: issue-<p0|p1>-<NN>[(буква)]
  name: 'что именно проверяем',   // по-русски, в изъявительном наклонении
  run() {                         // синхронно, без async/await
    assert.strictEqual(actual, expected, 'что получено и почему это плохо');
  }
}
```

- `guard-*` — регрессионные тесты уже корректного поведения (их ломать нельзя, они
  блокируют CI); `issue-*` — приёмка issue (после закрытия остаются как регрессия).
- Тест пишется **до** правки и должен падать на старом коде.
- Никакой сети: только временные каталоги (`os.tmpdir()`), локальная заглушка и
  синтетические данные.
- Сообщения `assert` — с фактическим значением (`'…:\n' + actual`), иначе разбирать падение
  в CI неудобно.

## 6. Процесс: issue → красный тест → фикс → закрытие

1. **Завести issue**: файл `issues/issue-<p0|p1>-<NN>-<slug>.md` (латиница, kebab-case).
   Обязательные разделы: `## Проблема` (с реальным входом/выходом), `## Причина` (файл и
   строки), `## Как исправить` (план), `## Impact`, `## Критерий приёмки`. В шапке — строка
   `| GitHub | [#N](…) |`.
2. **Красный тест**: в `tests/*.test.js` добавить тест(ы) с `id` этого issue; строка issue —
   в `issues/README.md` (раздел «Открытые»). `node tests/run-tests.js issue-<…>` — должен
   падать.
3. **Исправить**: минимальная правка в стиле проекта. Прогнать
   `node tests/run-tests.js` — зелёными должны быть тесты issue и **все** `guard-*`.
4. **Документация**: `CHANGELOG.md` (раздел текущей даты), при изменении поведения —
   `README.md`/`docs.md`/`AGENTS.md`.
5. **Закрыть issue**: файл **остаётся** в `issues/`, в шапку добавляется
   `| Статус | ✅ Закрыт <дата>, коммит `<хеш>` |`, критерии отмечаются `[x]`, строка
   переносится из «Открытых» в «Закрытые» (со ссылкой на файл и коммит), раздел «Статус»
   обновляется (число закрытых/открытых и результат прогона тестов). Согласованность
   проверяет `guard-issues-registry`.
6. **GitHub-зеркало**: issue в `it255ru/DeepSeek_Export_Viewer` (метки `P0`/`P1`),
   заголовок — как H1 файла, тело — файл без первой строки. В коммит-сообщение —
   `Closes #N` (GitHub закроет issue сам), затем комментарий с итогами прогона/проверки и
   хешем коммита. Локальные `issues/*.md` — источник правды.
7. **Коммиты**: один issue = одна логическая правка. Сообщение — в стиле
   `fix(p0-01): …` / `feat(p1-25): …` / `docs: …` / `test: …`. Коммиты подписываются
   (`gpg.format=x509`): локально `%G? = G`, на GitHub отображается «Unverified» — это
   нормально (GitHub верифицирует только GPG/SSH-подписи).
8. **Push**: сеть до `api.github.com`/GitHub бывает медленной, `git push`/`gh` иногда падают
   по TLS-таймауту — используйте повторы (цикл до ~10 попыток), а после пуша проверяйте
   `git status -sb` (ветка должна быть синхронизирована с `origin/main`).

## 7. Данные и приватность

- `data/` целиком в `.gitignore` (исключение — `data/.gitkeep`): там архивы выгрузки,
  `meta/`, `chanks/` (82 МБ+), `share/`, `files/`. **Никогда не коммитить содержимое `data/`** —
  в нём заголовки чатов, тексты переписки, e-mail из `user.json`.
- Проверка перед коммитом: `git status --short` (в списке не должно быть `data/…`) и
  `git check-ignore -v data/chanks/attachments.json`.
- `guard-gitignore-data` в `tests/repo.test.js` ловит случайное изменение `.gitignore`.
- Тестовые данные — только синтетика в `os.tmpdir()`; реальные архивы в тестах не
  используются.
- Публичная share-ссылка (`share`/`attach`) тянет данные из сети — это единственное место,
  где программа обращается наружу (плюс CDN Prism/JSZip в браузере).


## 8. CI (GitHub Actions)

`.github/workflows/tests.yml` — `push` в `main`, `pull_request`, `workflow_dispatch`; Node 20.

| Шаг | Что делает | Блокирует? |
|---|---|---|
| `python3 -m py_compile convert.py` | синтаксис Python | да |
| `node tests/run-tests.js guard-` | регрессии уже корректного поведения | **да** |
| `node tests/run-tests.js issue-` | отчёт по открытым issue | нет (`continue-on-error`) |
| `node tests/run-tests.js --markdown` | таблица в Job Summary | нет |

Локальный эквивалент: `python3 -m py_compile archives.py convert.py && node tests/run-tests.js`.

## 9. Грабли и частые ошибки

- **Забыли поднять `EXPORT_VERSION`** после изменения текста чанка → `export` считает старые
  чанки актуальными и не пересобирает их (в превью старый формат). Проверка: после правки
  формата всегда поднимаем константу и проверяем, что `export` пишет «формат экспорта
  изменился … — полная пересборка».
- **`attachments_hash` и `message_index: null`**: `message_index` может быть `int` или `None`
  (ручной `attach` без реестра); в хеше он нормализуется в `int`/`-1` — не сравнивайте
  кортежи напрямую (был `TypeError`).
- **`attach` без реестра**: если `data/meta/attachments.jsonl` не сгенерирован (`attachments`
  не запускался), `message_index` у локального файла будет `null`, и ссылка подставится в
  сообщение, где встречается файл с таким именем; имя — basename (или `--name`).
- **`__pycache__`**: после `py_compile` удаляйте каталог (`rm -rf __pycache__`) — в
  `.gitignore` он есть, но в `git status` может мелькать.
- **`innerHTML` в мини-DOM**: строка, установленная в `innerHTML`, не превращается в детей —
  проверяйте через `el.innerHTML`, а не `el.children`.
- **Промисы в тестах**: раннер синхронный; `async run()` будет «пройден» до завершения
  промиса. Для асинхронного кода — только через дочерний процесс (`execFileSync`).
- **Сеть в тестах**: реальный `chat.deepseek.com` / `files.deepseeksvc.com` в тестах не
  дёргается — только `tests/share-stub.js` через `--api-base`/`--file-base`.
- **Страница share за WAF**: `curl` по `https://chat.deepseek.com/share/<id>` отдаёт
  HTML-челлендж (`202`), а не JSON; для получения данных нужен SPA-API
  `/api/v0/share/content?share_id=…` (его и использует `archives.py share`).
- **Файлы из выгрузки**: в zip попадают только изображения (`is_image: true`,
  `export_path`); у остальных файлов `export_path: null`, и в чанке остаётся пометка «файл не
  входит в выгрузку» до тех пор, пока файл не прикреплён (`share`+`attach` или
  `attach --file`).
- **Пути к картинкам/файлам в чанках** относительны каталогу проекта
  (`data/chanks/files/…`) — вьюер должен открываться из корня проекта; при `--out` в другое
  место ссылки не сработают.
- **`data/` и git**: `git add -A` безопасен (каталог в `.gitignore`), но после ручных
  экспериментов проверяйте `git status --short`.
- **`--title` неоднозначен**: `attach --title Чат` при нескольких совпадениях печатает
  кандидатов и просит `--chat`.

## 10. Глоссарий

| Термин | Значение |
|---|---|
| **архив выгрузки** | zip от DeepSeek (`deepseek_data-YYYY-MM-DD.zip`), `export_format_version: 3`: `manifest.json`, `user.json`, `chat_sessions/<uuid>.json`, `chat_sessions/<uuid>_files/*` |
| **сессия / чат** | `chat_sessions/<uuid>.json`; ключ идентичности — `id` (uuid) |
| **чанк** | файл `data_###.js` с `var jsonData = [...]` — вход вьюера |
| **шара (share)** | публичная ссылка `https://chat.deepseek.com/share/<share_id>` и её данные в `data/share/<share_id>/` |
| **реестр** | `data/meta/attachments.jsonl` — какие файлы и с каким именем должны быть в чате |
| **прикреплённые файлы** | `data/chanks/attachments.json` + копии в `data/chanks/files/<chat_id>/` |
| **`export_version`** | версия формата экспорта (сейчас 5); при несовпадении — полная пересборка |
| **`content_hash`** | хеш нормализованных `messages` (без `signature`, `elapsed_secs`, `accumulated_token_usage`, `export_path`) — для дублей и инкрементальности |
| **`attachments_hash`** | хеш прикреплённых файлов чата — триггер инкрементального обновления чата |
| **guard-тест** | регрессионный тест (`guard-*`), блокирует CI |
| **issue-тест** | тест-приёмка (`issue-<p0|p1>-<NN>…`), остаётся после закрытия issue |

## 11. Чек-лист перед коммитом

- [ ] Тест написан до правки и падал на старом коде; сейчас зелёный.
- [ ] `node tests/run-tests.js` → 0 failed, все `guard-*` зелёные.
- [ ] `python3 -m py_compile archives.py convert.py` (если трогали Python).
- [ ] Ручная проверка: `data.html` → «📂 Открыть» → `data/chanks` → диалог рендерится,
      экспорт работает.
- [ ] Если менялся формат — поднят `EXPORT_VERSION`; `export` на реальных данных прошёл.
- [ ] `CHANGELOG.md` обновлён; при изменении поведения/CLI — `README.md`, `docs.md`
      (и `docs/CONTRIBUTING.md`, если менялся процесс или контракты).
- [ ] Issue-файл остался в `issues/`, в шапке `Статус`, строка в «Закрытых» `issues/README.md`;
      в коммите `Closes #N`.
- [ ] `git status --short` — в списке нет ничего из `data/`.
- [ ] Коммит подписан; push прошёл (`git status -sb` → `## main...origin/main`).

## 12. Куда смотреть дальше

- `docs/adr/0001-data-archives-metadata-and-duplicates.md` — почему архив читается без
  распаковки, как считаются дубли, что такое `content_hash` и почему вкладываются только
  картинки.
- `docs.md` — форматы и поведение по шагам (команда → файлы → что в них).
- `README.md` — пользовательские сценарии и ограничения.
- `issues/` — 32 закрытые задачи с реальными примерами входа/выхода: лучший источник
  «как это должно работать» (особенно P1-20…P1-27 — вложения, share, attach, реестр).
- `CHANGELOG.md` — хронология решений.

