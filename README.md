# DeepSeek Export Viewer

Инструмент для чтения экспортированных данных из DeepSeek V3.

![Интерфейс](images/image.png)

Проект предназначен для локального просмотра истории диалогов в удобном интерфейсе:
- загрузка чанков `data_###.js` из выбранной папки;
- боковой список диалогов с поиском и группировкой по датам;
- корректный рендеринг Markdown и подсветка кода;
- экспорт текущего чанка в Markdown и всех чанков в ZIP.

Архивы выгрузки DeepSeek складывайте в каталог `data/` — всё его содержимое исключено
из git (`.gitignore`), в репозитории остаётся только `data/.gitkeep`.

Основной файл интерфейса: `data.html`.

Перед использованием веб‑интерфейса `data.html`, выполните экспорт из Deepseek ваши диалоги.
В архиве найдете файл `conversations.json`. Распакуйте его в каталог `data/` — `convert.py`
по умолчанию ищет `data/conversations.json` и складывает чанки в `data/chanks`.
Этот файл `conversations.json` нужно сначала разделить на чанки (диалоги в *.js) при помощи `convert.py`, и только затем открывать `data.html`.
После открытия `data.html` используйте кнопки "Открыть" если надо указать каталог или "Файлы" если надо загрузить только некоторые чанки.

## Зачем нужен `convert.py`

`convert.py` преобразует исходный экспорт `conversations.json` в формат `data_###.js`,
который удобен для поэтапной загрузки в браузере. Это уменьшает время открытия
страницы и позволяет работать с большими экспортами без перегрузки памяти.

Пути по умолчанию (относительно каталога скрипта): вход — `data/conversations.json`,
выход — `data/data.js`, чанки — `data/chanks/`. Недостающие каталоги создаются
автоматически. Явные `--input`, `--output`, `--chunks-dir` работают как раньше.

Рекомендуется конвертировать с `--chunk-size 1`, чтобы каждый диалог был отдельным
чанком и быстро открывался через список. Параметр `--output` можно не
использовать, если нет планов загружать весь экспорт одним файлом.

Логика чанков простая: исходный массив диалогов делится на группы по `N` элементов,
каждая группа сохраняется в отдельный файл `data_###.js`. При `--chunk-size 1`
каждый файл содержит ровно один диалог.

## Примеры запуска `convert.py`

```shell
# Базовый запуск: читает data/conversations.json, пишет data/data.js и чанки в data/chanks
python3 convert.py

# Рекомендованный режим: по одному диалогу в файле (data/chanks/data_###.js)
python3 convert.py --chunk-size 1

# Указать вход/выход и размер чанка (пути — относительно каталога скрипта)
python3 convert.py --input conversations.json --output data.js --chunk-size 50

# Писать чанки в другую папку
python3 convert.py --chunk-size 100 --chunks-dir chanks
```

## Архивы выгрузки в `data/` и метаданные (`archives.py`)

Архивы выгрузки DeepSeek (`deepseek_data-YYYY-MM-DD.zip`, формат `export_format_version: 3`:
`manifest.json`, `user.json`, `chat_sessions/<uuid>.json`, вложения `*_files/`) складываются
в `data/` — каталог целиком в `.gitignore`. Читать их можно без распаковки:

```shell
# метаданные архивов и чатов -> data/meta/archives.json, data/meta/chats.jsonl
python3 archives.py scan

# отчёт по дублям -> data/meta/duplicates.md
python3 archives.py duplicates

# экспорт чатов в чанки для просмотра во вьюере -> data/chanks/data_###.js (+ index.json)
python3 archives.py export

# полная пересборка (удалить прежние чанки и index.json)
python3 archives.py export --rebuild

# явные пути / размер чанка
python3 archives.py scan --data-dir data --out data/meta
python3 archives.py export --chunk-size 1 --out data/chanks
```

Экспорт (`export`) берёт актуальную версию каждого чата (max `updated_at`) и пишет
`data/chanks/data_###.js` (по одному чату на чанк, новые сначала, формат вьюера `mapping`),
рядом ведётся `data/chanks/index.json` (`id` → файл, `content_hash`, `updated_at`).
Первый запуск (или `--rebuild`) — полная пересборка; повторный запуск — инкрементально:
новый архив добавляет **только новые чаты** (новыми файлами `data_291…`), дописанные чаты
(`extended`) обновляются в своём файле, остальные не переписываются. Для просмотра:
открыть `data.html` → «Открыть» → выбрать `data/chanks`.

Что получается в `data/meta/`:

- `archives.json` — сводка по архиву: размер, `sha256`, `export_format_version`, `user_id`,
  число сессий/сообщений/вложений, счётчики `pinned_chats`/`chats_with_thinking`/`chats_with_search`,
  типы фрагментов, статусы сообщений, границы дат;
- `chats.jsonl` — по строке на уникальный чат (`id`): `title`, `pinned`, `has_thinking`,
  `has_search`, `message_count`, `content_hash`, `status`, вхождения в архивы, вложения;
- `duplicates.md` — отчёт: `duplicate` (точные дубли), `extended` (чат дописан в новом архиве),
  `conflict` (расхождение — ручной разбор), `content-copy` (одинаковое содержимое под разными
  `id` — ручной разбор), `title-collision` (одинаковые заголовки — НЕ дубли).

Ключ идентичности — `id` чата (uuid). `content_hash` считается по нормализованным `messages`
(без эфемерных полей `results[].signature`, `elapsed_secs`, `accumulated_token_usage`,
`export_path`). Полное описание — `docs/adr/0001-data-archives-metadata-and-duplicates.md`;
для ad-hoc SQL по метаданным можно локально использовать DuckDB
(`duckdb -c "SELECT status, count(*) FROM read_json_auto('data/meta/chats.jsonl') GROUP BY 1"`).


