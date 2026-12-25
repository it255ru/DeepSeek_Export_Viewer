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
лежат в `data/` (каталог в `.gitignore`) и читаются без распаковки:

```shell
python3 archives.py scan        # -> data/meta/archives.json, data/meta/chats.jsonl
python3 archives.py duplicates  # -> data/meta/duplicates.md
python3 archives.py export      # -> data/chanks/data_###.js + index.json (+ files/ с картинками)
python3 archives.py export --rebuild   # полная пересборка чанков, индекса и files/
python3 archives.py export --chunk-size 1 --out data/chanks   # явные параметры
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
- `data/chanks/index.json` — индекс: `schema`, `export_version` (сейчас `4`), `chunk_size`,
  `chats` (`id` → `file`, `content_hash`, `updated_at`, `message_count`);
- `data/chanks/files/<chat_id>/<file_name>` — копии изображений-вложений чата.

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

