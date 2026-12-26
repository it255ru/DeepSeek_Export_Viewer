# Документация проекта DeepSeek Export Viewer

## Назначение

Проект предназначен для локального просмотра экспортированных данных из DeepSeek.
Проверено на выгрузках **DeepSeek-V4.1-Flash-1214** (декабрь 2026; веб-версия, приложение,
API; формат архива `export_format_version: 3`); старый формат `conversations.json`
поддерживается через `convert.py`. Интерфейс позволяет удобно читать диалоги, искать по
заголовкам и экспортировать данные в Markdown/ZIP без серверной части.

![Интерфейс](images/image.png)

## Основные файлы

- `data.html` — вьюер: разметка, стили и вся логика интерфейса (открывается локально);
- `archives.py` — архивы выгрузки `data/*.zip`: `scan` (метаданные), `duplicates` (отчёт по
  дублям), `export` (чанки для вьюера, инкрементально);
- `convert.py` — старый формат `conversations.json` → чанки `data_###.js`.
- `docs/CONTRIBUTING.md` — руководство для сопровождающих (разработчиков и агентов):
  карта кода, контракты форматов, тестовый стенд, процесс issue.

## Формат чанков (вход вьюера)

- файлы `data_###.js` (например `data_001.js`, …, `data_290.js`);
- содержимое: `var jsonData = [ ... ];`;
- элемент массива — диалог: `id`, `title`, `inserted_at`, `updated_at`, `mapping`
  (`root` → `1` → `2` → …; у узла `message.inserted_at` и `message.fragments[]` с `type`:
  `REQUEST` у пользователя, `RESPONSE` у ассистента, и `content`).

Чанки получаются двумя путями:

- `python3 archives.py export` — архивы выгрузки из `data/*.zip` (DeepSeek-V4.1-Flash-1214);
- `python3 convert.py --chunk-size 1` — старый файл `data/conversations.json`.

## Архивы выгрузки в `data/` и метаданные (`archives.py`)

Архивы выгрузки DeepSeek (`deepseek_data-YYYY-MM-DD.zip`, `export_format_version: 3`)
лежат в `data/` (каталог в `.gitignore`) и читаются без распаковки (а также поддерживается
распакованный каталог `data/<имя>/` с `manifest.json` — `DirSource`):

```shell
python3 archives.py scan        # -> data/meta/archives.json, data/meta/chats.jsonl
python3 archives.py duplicates  # -> data/meta/duplicates.md
python3 archives.py export      # -> data/chanks/data_###.js + index.json (+ files/ с картинками)
python3 archives.py export --rebuild   # полная пересборка чанков, индекса и files/
python3 archives.py export --chunk-size 1 --out data/chanks   # явные параметры
python3 archives.py attachments # -> data/meta/attachments.jsonl (реестр) + attachments.md (отчёт)
python3 archives.py share https://chat.deepseek.com/share/<id>  # -> data/share/<id>/
python3 archives.py attach <share_id>   # файлы к чату -> data/chanks/attachments.json
```

Что пишется:

- `data/meta/archives.json` — сводка по архиву: размер, `sha256`, `export_format_version`,
  `user_id`, число сессий/сообщений/вложений, `pinned_chats`, `chats_with_thinking`,
  `chats_with_search`, типы фрагментов, статусы сообщений, границы дат;
- `data/meta/chats.jsonl` — по строке на уникальный чат (`id`): `title`, `pinned`,
  `has_thinking`, `has_search`, `message_count`, `content_hash`, `status`, вхождения в
  архивы, вложения (`images`, `refs_without_file`);
- `data/meta/duplicates.md` — отчёт: `duplicate` (точные дубли), `extended` (чат дописан в
  новом архиве), `conflict` (расхождение — ручной разбор), `content-copy` (одинаковое
  содержимое под разными `id` — ручной разбор), `title-collision` (одинаковые заголовки —
  НЕ дубли), `unique`; правила — `docs/adr/0001-data-archives-metadata-and-duplicates.md`;
- `data/chanks/data_###.js` — чанки для вьюера: один чат на чанк (по умолчанию), новые сначала;
- `data/chanks/index.json` — индекс: `schema`, `export_version` (сейчас `5`), `chunk_size`,
  `chats` (`id` → `file`, `content_hash`, `attachments_hash`, `updated_at`, `message_count`);
- `data/chanks/files/<chat_id>/<file_name>` — копии изображений-вложений чата;
- `data/share/<share_id>/` (`share`) — `share.json`, вложения из шары, `meta.json`;
- `data/chanks/attachments.json` (`attach`) — прикреплённые файлы: `chats` (`chat_id` →
  `file_name`, `path`, `file_size`, `sha256`, `share_id`, `message_index`).
- `data/meta/attachments.jsonl` (`attachments`) — реестр ожидаемых файлов: `id`, `title`,
  `updated_at`, `files_count`, `total_size`, `restored_count`, `files` (`file_name`, `file_size`,
  `message_index`, `restored`); `data/meta/attachments.md` — отчёт «чаты с вложенными файлами».

Правила экспорта:

- актуальная версия чата — max(`updated_at`), затем max(`message_count`);
- повторный `export` инкрементальный: новые чаты — новыми файлами (`data_<max+1>.js`),
  дописанные (`extended`) — в своём файле, остальные не переписываются; при несовпадении
  `export_version` запускается полная пересборка;
- текст сообщения:
  - `REQUEST`/`RESPONSE`/`TEMPLATE_RESPONSE` — основной текст;
  - `THINK` — блоком «_Размышления:_» с markdown-цитатой перед ответом;
  - сообщения ассистента без ответа — пометкой «_Ответ не сформирован (THINK/поиск)_»;
  - источники веб-поиска (`TOOL_SEARCH`, `TOOL_OPEN`, `READ_LINK`, `TOOL_IMAGE_SEARCH`) —
    блоком «_Источники (веб-поиск):_» со списком `- [Заголовок](url) — Site Name` (дедуп по
    URL; `signature`, сниппеты, иконки не переносятся);
  - изображения — `![имя](data/chanks/files/<chat_id>/имя)`;
  - не-картинки — строкой «_Вложения:_ имя (30,4 КБ) — файл не входит в выгрузку» (их
    содержимое в выгрузку DeepSeek не входит — только метаданные).

## Публичные share-ссылки (`archives.py share`)

Если у чата есть публичная ссылка `https://chat.deepseek.com/share/<share_id>`, её вложения
(включая не-картинки, которых нет в выгрузке) можно скачать:

```shell
python3 archives.py share https://chat.deepseek.com/share/n5miu2o9odigcqc9v6
python3 archives.py share <id|url> --out data/share --timeout 90   # явные параметры
```

Как это работает:

1. `GET {api-base}/api/v0/share/content?share_id=<id>` (по умолчанию
   `https://chat.deepseek.com`) — JSON с `data.biz_data.messages`; ответ сохраняется как
   `share.json`. HTML вместо JSON (WAF-челлендж, 202/403) → ошибка, код возврата 1.
2. У файлов в `messages[].fragments[]` (`type: FILE`) есть `signed_path`
   (`/file?file_id=…&state=…`); файл скачивается с `{file-base}/api<signed_path>&ty=r`
   (текст) или `&ty=p` (изображения), по умолчанию `https://files.deepseeksvc.com`; при
   не-200 пробуется второй вариант `ty`.
3. `data/share/<share_id>/`: файлы (имена обезврежены, дубли — `.2`, `.3`…; уже скачанные
   файлы того же размера не перекачиваются) + `share.json` + `meta.json`:

```json
{
  "schema": 1, "generated_at": "…", "share_url": "…", "share_id": "…",
  "title": "Shared Conversation", "model_type": "default", "messages": 2,
  "local_chat": {"id": "ca816af0-…", "title": "Скрипт установки Nextcloud",
                 "chunk": "data/chanks/data_089.js"},
  "files": [{"file_name": "#!binbash.txt", "file_id": "7f032408-…", "is_image": false,
             "file_size": 19169, "saved_size": 19169, "sha256": "eae5dd7f…",
             "token_usage": 5538, "ty": "r", "downloaded": true, "message_index": 0}],
  "failed": 0
}
```

`local_chat` — привязка к локальному чату по чанкам `data/chanks/data_*.js` (текст первого
`REQUEST` шары, затем имена не-картинок); если чанков нет — `null`. Ошибка отдельного файла
пишется в `meta.json` как `error`, остальные файлы скачиваются, код возврата 1.
`data/share/` покрыт `.gitignore` (`data/*`) — в git ничего не попадает.


## Прикрепление файлов к чату (`archives.py attach`)

`share` только скачивает файлы в `data/share/<share_id>/`; чтобы они стали вложениями чата:

```shell
python3 archives.py attach <share_id|путь-к-шаре> [--chat <chat_id>] [--out data/chanks]
```

1. `chat_id` — из `meta.json` шары (`local_chat.id`) или `--chat`; если ни того, ни другого нет —
   ошибка и код 1.
2. Файлы копируются в `data/chanks/files/<chat_id>/` (рядом с картинками из архивов;
   одинаковые по размеру не перекачиваются).
3. Пишется/обновляется `data/chanks/attachments.json`:
   ```json
   {"schema": 1, "generated_at": "…",
    "chats": {"<chat_id>": [{"file_name": "#!binbash.txt",
      "path": "data/chanks/files/<chat_id>/#!binbash.txt", "file_id": "…",
      "file_size": 19169, "sha256": "…", "share_id": "n5miu2o9odigcqc9v6",
      "message_index": 0}]}}
   ```
   Слияние идемпотентно (ключ `file_name` + `message_index`).
4. `attach` **не пересобирает чанки**. Дальше:
   - вьюер (`data.html`) читает `attachments.json` из выбранной папки (рядом с `data_###.js`)
     и показывает в диалоге блок «Прикреплённые файлы:» со ссылками, размером и номером
     сообщения — сразу, без `export`;
   - `export` (обычный, инкрементальный) видит изменившийся `attachments_hash` в `index.json`
     и обновляет только затронутые чаты: в тексте сообщения появляется ссылка
     `_Вложения:_ [имя](data/chanks/files/<chat_id>/имя) (размер)` вместо пометки «файл не
     входит в выгрузку» (неприкреплённые файлы сохраняют пометку);
   - `export --rebuild` сохраняет прикреплённые файлы в `data/chanks/files/` (удаляются
     только посторонние файлы).


## Реестр ожидаемых файлов и отчёт (`archives.py attachments`)

```shell
python3 archives.py attachments [--data-dir data] [--out data/meta] [--chanks data/chanks]
```

Читает архивы (актуальные версии чатов) и собирает все `FILE` с `is_image: false`
(картинки не учитываются), сверяя с прикреплёнными (`data/chanks/attachments.json`):

- `data/meta/attachments.jsonl` — **реестр**: по строке на чат —
  `id`, `title`, `updated_at`, `files_count`, `total_size`, `restored_count`,
  `files`: `[{file_name, file_size, message_index, restored}]`
  (сортировка по `total_size` убыв., затем по `id`);
- `data/meta/attachments.md` — отчёт: сводка (чатов/файлов/размер/восстановлено), таблица
  чатов по убыванию объёма (id, заголовок, дата, файлов, размер, «восстановлено N/M»,
  список файлов с ✔ у восстановленных) и раздел «Как восстановить» с командами
  `share` → `attach` → `export` (и `attach --file` для ручных файлов).

Реестр — источник правды «какие файлы и с каким именем должны быть в чате»: им пользуется
`attach` (P1-27), по нему видно, какие чаты расшарить.

## Файлы, скачанные вручную (`attach --file/--files-dir`)

```shell
python3 archives.py attach --file ~/Downloads/'CIS Downloads.html' --title "Скрипт для скачивания PDF"
python3 archives.py attach --file ~/Downloads/'document (1).html' --name 'CIS Downloads.html' --chat <id>
python3 archives.py attach --files-dir ~/Downloads/cis --chat <id>
```

- чат: `--chat <id>` (сверяется с `data/chanks/index.json`) или `--title <подстрока>`
  (0 совпадений — ошибка, >1 — список кандидатов и код 1);
- имя: `--name` или basename локального файла; `message_index` — из реестра
  `data/meta/attachments.jsonl` по `(chat_id, file_name)`, иначе `--message-index`, иначе
  `null` (ссылка подставится в сообщение, где встречается файл с таким именем);
- несовпадение размера с `file_size` из реестра — предупреждение, файл прикрепляется;
- запись в `data/chanks/attachments.json`: `share_id: ""`, `file_id: ""`, `sha256`/`file_size`
  по локальному файлу; слияние идемпотентно (ключ `file_name` + `message_index`).


## `convert.py` (старый формат `conversations.json`)

```shell
python3 convert.py --chunk-size 1     # data/conversations.json -> data/data.js + data/chanks/data_###.js
```

Пути по умолчанию (относительно каталога скрипта): вход `data/conversations.json`,
выход `data/data.js`, чанки `data/chanks/`; недостающие каталоги создаются автоматически.
Явные `--input`, `--output`, `--chunk-size`, `--chunks-dir` работают как раньше.
Логика: массив диалогов делится на группы по `N` элементов, каждая — в отдельный
`data_###.js`; `--chunk-size 1` — один диалог на файл (рекомендуется).

## Загрузка данных

Два режима выбора:

- **Открыть** — выбор папки с чанками (Chrome/Chromium, `webkitdirectory`);
- **Файлы** — выбор отдельных `.js` (работает и в Firefox).

После выбора строится список диалогов в сайдбаре, загружается первый чанк, отображается
прогресс загрузки и статус.

## Интерфейс

- **Сайдбар**: список диалогов, поиск по заголовкам, группировка по датам, прогресс-бар,
  статус (`Диалогов: N`), кнопки «📂 Открыть», «🧩 Файлы», меню «⬇ Экспорт».
- **Контент**: лента сообщений `User`/`Assistant` с временем, плашка «Конец диалога»,
  таймлайн, кнопка «↑» (возврат к началу области контента).
- **Перемотка по сообщениям** (rail, как в веб-чате DeepSeek): справа от переписки —
  вертикальная лента тиков высотой 60vh: окно из ~9 тиков вокруг текущего сообщения
  (`RAIL_WINDOW_SIZE = 9`, шаг до 40px; при прокрутке окно едет за активным, для коротких
  чатов — тик на каждое сообщение);
  активный — синий и длиннее; зона попадания тика — весь слот, линия рисуется `::before`), при
  наведении на ленту или тик открывается серая панель (`#f3f4f6`) с превью сообщений (до 60
  символов, без кода и markdown): строки фиксированной высоты (`flex: 0 0 auto`, `min-height:
  22px`, `gap: 2px`), видно ~9 строк (`max-height: 268px`), остальное — прокруткой; у тика и
  строки панели есть всплывающая подсказка `title` (до 240 символов); панель остаётся, пока
  курсор на ленте или панели, и
  закрывается через 250 мс после ухода (`openRailPanel`/`scheduleRailPanelClose`); клик по
  тику или строке плавно прокручивает к сообщению; активный тик обновляется при скролле
  (`#message-rail`, якоря `msg-<chat_id>-<N>`; при пустом диалоге лента скрыта).
- **Прикреплённые файлы** (если рядом с чанками есть `attachments.json`): блок
  «Прикреплённые файлы:» в начале диалога — ссылки на `data/chanks/files/<chat_id>/…` с
  размером и номером сообщения (`<a target="_blank">`).
- **Экспорт** (меню «⬇ Экспорт»):
  - «В Obsidian» — текущий чанк в Markdown (`chunk_<N>.md`);
  - «Все чанки в zip» — все диалоги отдельными `.md`-файлами в `all_chunks.zip` (с прогрессом).

## Рендеринг сообщений

- Markdown: заголовки, таблицы, списки (`-`, `*`, `1.`), цитаты (`> `), горизонтальные
  линии, ссылки `[текст](url)`, картинки `![alt](url)` (кликабельные:
  `<a href target="_blank"><img></a>`);
- «голые» URL → короткие кликабельные ссылки (`learn.cisecurity.org/…`; полный URL в
  `href`/`title`, `target="_blank"`, `rel="noopener noreferrer"`; хвостовая пунктуация вне
  ссылки; код и markdown-ссылки не затрагиваются);
- блоки кода: фенсы ```` ``` ````/`~~~` (в т.ч. `c++`, `shell-session`, 4+ бэктиков,
  пробелы после языка, незакрытый фенс), авто-распознавание Python, Bash (в т.ч. без
  shebang), YAML (только при структурных признаках), PowerShell (при наличии «ядра»);
  подсветка Prism;
- ASCII-диаграммы — отдельный блок с подсветкой рамок/стрелок;
- `_Размышления:_` (markdown-цитата с `THINK`), `_Ответ не сформирован (THINK/поиск)_`,
  `_Источники (веб-поиск):_` (маркированный список ссылок), `_Вложения:_` (размер + пометка);
- экспорт в Markdown нейтрализует ```` ``` ```` внутри текста (вставка U+200B).

## Зависимости

- Python 3.8+ (проверено на 3.10) — только stdlib: `zipfile`, `json`, `hashlib`, `argparse`;
- CDN при открытии `data.html`: Prism.js (подсветка синтаксиса), JSZip (архивация).
  Офлайн: просмотр и экспорт в Markdown работают, подсветка кода и ZIP — нет;
- Node.js 18+ (проверено на 20) — только для тестов: `node tests/run-tests.js`
  (сейчас 75 тестов: 15 guard + 60 приёмочных; все зелёные).

## Примечания

- `data.html` открывается как локальный файл (`xdg-open data.html`); данные никуда не
  отправляются, кроме загрузки Prism/JSZip с cdnjs.
- Картинки-вложения в чанках — ссылки относительно каталога проекта
  (`data/chanks/files/…`), поэтому видны, когда `data.html` открыт из каталога проекта.
- Firefox не поддерживает выбор папки — используйте кнопку «🧩 Файлы».
- Фильтр расширений в выборе папки может игнорироваться браузером — для этого и добавлена
  кнопка «🧩 Файлы».
- Диалоги с «ветвлением» (`parent_id` с разрывами) показываются линейно в порядке
  `messages[]`.
- Содержимое `data/` в git не попадает (`.gitignore`: `data/*`, `!data/.gitkeep`).

