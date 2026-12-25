# ADR-0001. Чтение архивов выгрузки DeepSeek из `data/`, метаданные и поиск дублей

| | |
|---|---|
| Статус | Принято (Accepted), 2026-12-25 |
| Дата | 2026-12-25 (решения по открытым вопросам — 2026-12-25) |
| Затрагивает | `data/` (архивы), новый `archives.py`, `data/meta/*`, `tests/`, `README.md`/`docs.md` |
| Связанные документы | `AGENTS.md` (правило 9: содержимое `data/` не коммитится), `issues/issue-p1-16-*.md` (реализация), `tests/archives.test.js` |

## Контекст

Архивы выгрузки DeepSeek складываются в `data/` (каталог целиком в `.gitignore`,
в репозитории только `data/.gitkeep`). На 2026-12-25 в `data/` лежат два архива одного
аккаунта: `deepseek_data-2026-11-24.zip` и `deepseek_data-2026-12-25.zip`.

Фактическое содержимое (проверено разбором обоих архивов):

| | deepseek_data-2026-11-24.zip | deepseek_data-2026-12-25.zip |
|---|---|---|
| размер, байт | 216 030 575 | 227 875 376 |
| sha256 | `53596129…af030` | `02592ad0…3d23fe` |
| `export_format_version` | 3 | 3 |
| `user_id` | `Google-d1222f62-…` | тот же |
| сессий `chat_sessions/<uuid>.json` | 271 | 290 |
| файлов вложений `*_files/*` | 233 | 255 |
| сообщений всего | 7 986 | 8 693 |
| `inserted_at` | 2026-01-25 … 2026-11-23 | 2026-01-25 … 2026-12-25 |
| `updated_at` | 2026-03-04 … 2026-11-23 | 2026-03-04 … 2026-12-25 |

Структура архива (это **не** `conversations.json`, который ждёт `convert.py`):

```
manifest.json                              {"export_format_version": 3}
user.json                                  {"user_id": "...", "email": "fr****6@gmail.com", "oauth_profiles": [...]}
chat_sessions/<uuid>.json                  одна сессия (чат)
chat_sessions/<uuid>_files/<file_id>_<name> вложение (в текущих данных — только изображения)
```

> **Терминология «v3/v4».** `export_format_version: 3` в `manifest.json` — это версия **формата
> экспорта**, а не версия продукта. Проверенные выгрузки сделаны из **DeepSeek-V4.1-Flash-1214**
> (декабрь 2026; веб-версия, приложение, API), тогда как `convert.py`/`data.html` рассчитаны
> на ещё более старый формат выгрузки (`conversations.json` + `mapping`/`node.message.fragments`).
> Ниже «v3» означает «формат экспорта v3» (значение `export_format_version` из `manifest.json`).

Схема сессии `chat_sessions/<uuid>.json`:

| Поле | Тип | Смысл |
|---|---|---|
| `id` | uuid | идентификатор чата, совпадает с именем файла |
| `title` | string | заголовок (генерируется DeepSeek, может совпадать у разных чатов) |
| `pinned` | bool | закреплён |
| `current_message_id` | int | id последнего сообщения (во всех 290 сессиях равен последнему в `messages`) |
| `inserted_at`, `updated_at` | ISO-8601 UTC | создание / последнее изменение |
| `messages[]` | array | сообщения |

Сообщение: `id` (int, порядковый), `parent_id` (int|null), `role` (`USER`|`ASSISTANT`),
`status` (`FINISHED`|`INCOMPLETE`|`CONTENT_FILTER`), `thinking_enabled`, `search_enabled`,
`accumulated_token_usage`, `inserted_at`, `fragments[]`.

Фрагменты (встречаются в данных): `REQUEST`, `RESPONSE`, `TEMPLATE_RESPONSE`, `THINK`
(`content`, `elapsed_secs`), `FILE` (`files[]`: `id`, `file_name`, `file_size`, `token_usage`,
`inserted_at`, `export_path`, `is_image`, `width`, `height`), `CONTENT_RISK` (`content`, `style`),
`TIP` (`content`, `style`), `TOOL_SEARCH` (`queries[]`, `results[]`, `status`, `stage_id`),
`TOOL_OPEN` (`url`, `title`, `snippet`, `site_name`, `published_at`, `site_icon`, `stage_id`),
`TOOL_IMAGE_SEARCH` (`results[]`, `status`), `TOOL_FIND` (`pattern`, `status`, `stage_id`),
`READ_LINK` (`results[]`), `PARTIAL_FILE_READ` (`ratio`).
Элемент `results[]` в текущих данных имеет ключи `published_at`, `site_icon`, `site_name`,
`snippet`, `title`, `url` (+ `source_page_url` в декабрьском архиве) или `signature`, `title`, `url`.

Ограничения и требования:

- текущий пайплайн просмотра (`convert.py` → `data_###.js` → `data.html`) работает со старым
  форматом (`conversations.json`, структура `mapping`/`node.message.fragments`), поэтому
  содержимое `data/` им сейчас не читается вообще;
- архивы не должны изменяться или распаковываться «на постоянку» (≈270 МБ JSON на архив);
- инструмент — на Python stdlib (`zipfile`, `json`, `hashlib`, `argparse`), без новых зависимостей
  (`AGENTS.md`, правило 2);
- нужно: (а) читать архивы из `data/`, (б) собирать метаданные по архивам и чатам,
  (в) определять, какие чаты в архивах дублируются.

## Решение

### 1. Как читать `data/`

- Источник — `data/*.zip` (по умолчанию). Дополнительно поддерживаются распакованные
  каталоги `data/<имя>/` с той же структурой (на случай, если архив уже развёрнут).
- Читать **без распаковки**, через `zipfile.ZipFile`, по одному члену архива — память
  O(размер одной сессии), архивы не модифицируются.
- `manifest.json`: проверить `export_format_version == 3`; при другой версии — предупреждение
  и попытка читать по тем же правилам (schema-tolerant), без падения.
- `user.json`: `user_id` и `email` (в экспорте уже замаскирован). Архивы с разными `user_id`
  не сравнивать как «версии одного аккаунта» — выводить предупреждение.
- Сессии — члены `chat_sessions/<uuid>.json`; проверять, что `id` внутри совпадает с именем файла.
- Вложения — члены `chat_sessions/<uuid>_files/*`: в метаданные идут только как счётчики
  и сверка путей (`export_path` из `FILE`-фрагментов). Сами файлы не читаются.

Минимальный пример чтения:

```python
import json, zipfile
with zipfile.ZipFile('data/deepseek_data-2026-12-25.zip') as z:
    manifest = json.loads(z.read('manifest.json'))       # {'export_format_version': 3}
    for name in z.namelist():
        if name.startswith('chat_sessions/') and name.endswith('.json'):
            session = json.loads(z.read(name))           # один чат
```

### 2. Метаданные: что и куда пишем

Всё складывается в `data/meta/` (каталог внутри `data/`, в git не попадает):

`data/meta/archives.json` — по одному объекту на архив:

```json
{
  "schema": 1,
  "generated_at": "2026-12-25T21:30:00Z",
  "archives": [
    {
      "file": "deepseek_data-2026-12-25.zip",
      "size_bytes": 227875376,
      "sha256": "02592ad0…",
      "export_format_version": 3,
      "user_id": "Google-d1222f62-…",
      "email": "fr****6@gmail.com",
      "sessions": 290,
      "messages": 8693,
      "attachment_files": 255,
      "attachment_refs": 589,
      "attachments_missing": 0,
      "pinned_chats": 0,
      "chats_with_thinking": 227,
      "chats_with_search": 222,
      "fragment_types": {"REQUEST": 288, "RESPONSE": 290, "THINK": 227, "…": 0},
      "message_statuses": {"FINISHED": 8667, "INCOMPLETE": 25, "CONTENT_FILTER": 1},
      "inserted_at_min": "2026-01-25T02:39:09.234Z",
      "inserted_at_max": "2026-12-25T10:00:25.763Z",
      "updated_at_min": "2026-03-04T15:14:22.340Z",
      "updated_at_max": "2026-12-25T10:37:42.732Z"
    }
  ]
}
```

`data/meta/chats.jsonl` — одна строка на уникальный `id` чата (объединение всех архивов).
Значения ниже иллюстративные; `pinned`, `has_thinking`, `has_search` берутся из актуальной
версии чата (`has_thinking` — есть сообщение с `thinking_enabled: true`, `has_search` — есть
сообщение с `search_enabled: true`):

```json
{
  "id": "85c5bd01-e390-4c4c-b8f1-4e063b1abdad",
  "title": "Security Harbor пентест",
  "pinned": false,
  "has_thinking": true,
  "has_search": true,
  "inserted_at": "2026-11-...Z",
  "updated_at": "2026-11-27T09:15:09.294Z",
  "message_count": 44,
  "content_hash": "sha256:…",
  "status": "extended",
  "archives": [
    {"file": "deepseek_data-2026-11-24.zip", "message_count": 32, "updated_at": "2026-11-23T17:31:33.715Z", "content_hash": "sha256:…"},
    {"file": "deepseek_data-2026-12-25.zip", "message_count": 44, "updated_at": "2026-11-27T09:15:09.294Z", "content_hash": "sha256:…"}
  ],
  "attachments": {"images": 2, "refs_without_file": 1}
}
```

Счётчики по архиву (`pinned_chats`, `chats_with_thinking`, `chats_with_search` в
`archives.json`) — это количество **чатов** этого архива с соответствующим признаком
(не количество сообщений).

`data/meta/duplicates.md` — человекочитаемый отчёт: сводка по архивам, список групп
дублей/расхождений и что считать актуальной версией.

### 3. `content_hash`: как сравнивать содержимое чатов

`content_hash = sha256(canonical_json(normalize(session.messages)))`, где
`canonical_json` — `json.dumps(..., ensure_ascii=False, sort_keys=True, separators=(',', ':'))`.

`normalize` выбрасывает **эфемерные / не относящиеся к содержимому поля**:

| Что выбрасываем | Почему |
|---|---|
| `messages[].accumulated_token_usage` | метрика, не контент |
| `messages[].fragments[].elapsed_secs` | тайминг размышлений (`THINK`) |
| `messages[].fragments[].files[].export_path` | путь зависит от раскладки архива |
| `messages[].fragments[].results[].signature` | подписанный токен поисковика, **меняется между выгрузками** |

Остаются значимые поля: `id`, `parent_id`, `role`, `status`, `inserted_at`,
`thinking_enabled`, `search_enabled`, `fragments[]` (`type`, `content`, `style`, `files[]`
без `export_path`, `results[]` без `signature`, `queries`, `url`, `title`, `snippet`,
`site_name`, `published_at`, `site_icon`, `stage_id`, `status`, `pattern`, `ratio`).

`title`, `pinned`, `updated_at`, `current_message_id` в хеш **не входят** — это метаданные
(переименование чата не делает его другим содержимым); их отличия показываются отдельно.

Почему это важно (проверено на реальных архивах): «сырой» хеш по `messages` дал
265 совпадений и 6 расхождений; после нормализации — **270 совпадений и 1 расхождение**.
Пять «ложных» расхождений объяснялись исключительно полем `results[].signature`.

### 4. Как определить дубликаты

Ключ идентичности — **`id` сессии (uuid)**: он стабилен между выгрузками одного аккаунта
(все 271 id ноябрьского архива присутствуют в декабрьском, 0 «потерянных»).

| Ситуация | Статус в отчёте | Что делать |
|---|---|---|
| один `id`, `content_hash` совпадает во всех архивах | `duplicate` (точный дубль) | одна запись в `chats.jsonl`; для экспорта годится любой архив |
| один `id`, хеши различаются, сообщений **строго больше** и сообщения «старой» версии — **префикс** «новой» (сравнение по `messages[].id`), `updated_at` растёт | `extended` | актуальная версия = max(`updated_at`), при равенстве — max(`message_count`) |
| один `id`, хеши различаются, но префикс не выполняется (в т.ч. равное число сообщений с другим содержимым) | `conflict` | **не выбирать автоматически**: в отчёт с diff по сообщениям, решение — за человеком |
| разные `id`, одинаковый `content_hash` | `content-copy` | дубль содержимого под другим id: пометить; **каноническую версию не выбирать** — группа выводится в отчёт как ручной разбор (аналогично `conflict`) |
| разные `id`, одинаковый `title` | `title-collision` — **не дубль** | только предупреждение в отчёте (в данных: 6 заголовков встречаются у 2–3 разных id) |
| `id` только в одном архиве | `unique` | — |

Вложения: `export_path` — путь внутри архива; одинаковый путь в разных архивах означает
один и тот же файл (в данных: 233 общих пути из 233 и 255). `export_path` есть только
у изображений (`is_image: true`); у прочих файлов (`is_image: false`, 282/334 шт.)
экспортируется только метадата (`file_name`, `file_size`, `token_usage`) — считать их
«потерянными вложениями» нельзя, `attachments_missing` считать только по `is_image: true`.

Проверка на реальных данных (после нормализации хеша):

- общих `id`: 271 → `duplicate` 270, `extended` 1 (`85c5bd01-…`, «Security Harbor пентест»:
  32 → 44 сообщения, `updated_at` 2026-11-23 → 2026-11-27), `conflict` 0;
- только в декабрьском: 19 (`unique`), только в ноябрьском: 0;
- `content-copy`: 0; `title-collision`: 6 заголовков;
- итог: **290 уникальных чатов**, из них 271 встречается в двух архивах.

### 5. Инструмент и CLI

Новый скрипт `archives.py` рядом с `convert.py` (Python 3, только stdlib):

```bash
python3 archives.py scan                 # data/*.zip -> data/meta/archives.json, data/meta/chats.jsonl
python3 archives.py duplicates           # data/meta/duplicates.md + краткая сводка в stdout
python3 archives.py scan --data-dir data --out data/meta   # явные пути
```

- `scan` идемпотентен (один и тот же вход → один и тот же выход, `generated_at` — единственное
  поле, зависящее от времени; для тестов предусмотреть `--no-timestamps` или фиксировать в тесте).
- `convert.py` не трогаем: он отвечает за чанки старого формата (`conversations.json`).
  Адаптер «v3 → `data_###.js`» — отдельная задача (см. «Последствия»).

### 6. Рассмотренные альтернативы

- **Хэшировать файл сессии целиком** — нельзя: различаются `signature`, `export_path` и т.п.
- **Дедуп по `title`** — нельзя: 6 заголовков повторяются у разных id.
- **Дедуп по `(title, inserted_at)`** — избыточно: `id` уже уникален и стабилен; оставить
  как эвристику только для форматов без id.
- **Распаковывать архивы в `data/unpacked/`** — лишние ~270 МБ на архив и риск рассинхрона;
  `zipfile` читает по требованию.
- **SQLite как основной формат** — встроен в Python, но хуже работает с JSON/вложенными
  структурами и не диффается; для сотен чатов избыточен. Оставляем как запасной вариант,
  если понадобится «настоящая» БД без внешних зависимостей.
- **DuckDB как обязательная зависимость** — не сейчас: ломает правило «без зависимостей»
  (`AGENTS.md`, правило 2), требует установки в CI и локально, тесты зависят от версии.
  DuckDB — лучший кандидат, если объём вырастет (см. раздел 7).

### 7. Опциональная аналитика: DuckDB (не зависимость проекта)

Канонический формат метаданных — JSONL/JSON (stdlib). Для ad-hoc запросов можно
использовать [DuckDB](https://duckdb.org/) локально: он читает JSONL напрямую
(`read_json_auto`), без импорта и без изменений в проекте.

```sql
-- сколько чатов в каждом статусе
SELECT status, count(*) AS chats
FROM read_json_auto('data/meta/chats.jsonl')
GROUP BY 1 ORDER BY 2 DESC;

-- самые длинные чаты с веб-поиском
SELECT title, message_count, updated_at
FROM read_json_auto('data/meta/chats.jsonl')
WHERE has_search
ORDER BY message_count DESC LIMIT 20;

-- по каким архивам разложены чаты (развёртка массива archives)
SELECT a.file, count(*) AS chats
FROM read_json_auto('data/meta/chats.jsonl') AS c, UNNEST(c.archives) AS t(a)
GROUP BY 1 ORDER BY 1;
```

Правила: DuckDB **не** входит в зависимости проекта, тестов и CI (`archives.py` работает
на stdlib); в документации — только примеры команд `duckdb -c "…"`. Порог, когда стоит
заводить отдельный issue на БД, — > 5 000 чатов; кандидат — DuckDB (а не SQLite).

## Последствия

Положительные:

- появляется «индекс» `data/`: видно, сколько архивов, чей аккаунт, сколько чатов, что
  дублируется и какая версия актуальна;
- можно безопасно удалять старые архивы — отчёт показывает, что уникального в них нет;
- `content_hash` даёт стабильный ключ для будущего экспорта в чанки/вьюер и для поиска
  «тот же чат, но новее».

Отрицательные и риски:

- схема экспорта DeepSeek не документирована и может меняться: в декабрьском архиве
  в `results[]` уже появилось поле `source_page_url` (52 элемента) — нормализация должна
  быть явным списком игнорируемых полей + тесты на фикстурах;
- новое эфемерное поле приведёт к ложным `conflict` — лечится добавлением поля в
  `DROP_*`-список (одна строка + тест);
- `data/meta/*` не коммитится (внутри `data/`), индекс нужно перегенерировать локально;
- `archives.py` дублирует часть логики чтения JSON, но не пересекается с `convert.py`.

Follow-up (вне рамок этого ADR):

- адаптер «v3 → формат вьюера»: `messages[]` → чанки `data_###.js` (или прямой рендер v3
  в `data.html`). Открытый вопрос — ветвление: 18 из 271 и 21 из 290 сессий имеют разрывы
  `parent_id` (регенерации/ветки, напр. `id=17, parent_id=14`); при этом `current_message_id`
  во всех 290 сессиях равен последнему сообщению, т.е. «текущая ветка» = линейный проход
  по `messages[]` до конца. **Реализовано в P1-17:** `archives.py export` →
  `data/chanks/data_###.js` (`USER` → `REQUEST`, `ASSISTANT` → `RESPONSE`, `THINK`/`TOOL_*`
  не экспортируются, вложения — строкой `_Вложения: …_`, цепочка `mapping` линейная);
- фильтры и поиск по метаданным; учёт `status` сообщений (`INCOMPLETE`, `CONTENT_FILTER`);
- вывод метаданных в отчёт по конкретному архиву (для будущих экспортов).

## Решения по открытым вопросам (утверждено 2026-12-25)

1. **Хранение метаданных — `data/meta/`** (единый индекс: `archives.json`, `chats.jsonl`,
   `duplicates.md`). Отклонено: мета рядом с каждым архивом (нет сводного индекса) и копия
   индекса в репозитории (PII + синхронизация).
2. **`pinned`, `has_thinking`, `has_search` включаем**: у чата в `chats.jsonl` — флаги
   (`has_thinking` = есть сообщение с `thinking_enabled: true`, `has_search` = есть сообщение
   с `search_enabled: true`); по архиву в `archives.json` — счётчики `pinned_chats`,
   `chats_with_thinking`, `chats_with_search` (количество чатов, не сообщений). Значения —
   из актуальной версии чата.
3. **`content-copy` — каноническую версию не выбирать**: группа выводится в отчёт как ручной
   разбор (аналогично `conflict`). Автовыбор (ранний `inserted_at` или «чаще встречается
   в архивах») отклонён как риск потери данных.
4. **Хранилище — JSONL (stdlib) как канон, DuckDB — опциональный локальный «читатель»**
   (примеры SQL — раздел 7); в зависимости проекта, тестов и CI не входит. SQLite как основной
   формат отклонён; DuckDB — кандидат при росте > 5 000 чатов.

## Приложение A. Факты по архивам (2026-12-25)

| Показатель | 11-24 | 12-25 |
|---|---|---|
| сессий | 271 | 290 |
| сообщений | 7 986 | 8 693 |
| роли | USER 3 987 / ASSISTANT 3 999 | USER 4 340 / ASSISTANT 4 353 |
| статусы сообщений | FINISHED 7 961, INCOMPLETE 24, CONTENT_FILTER 1 | FINISHED 8 667, INCOMPLETE 25, CONTENT_FILTER 1 |
| сессий с нелинейным `parent_id` | 18 | 21 |
| сессий без `REQUEST` / с несколькими `REQUEST` | 2 / 239 | 2 / 257 |
| сообщений с `THINK` / с `TOOL_*` | 2 426 / 708 | 2 743 / 901 |
| чатов с `thinking_enabled` / `search_enabled` | 210 / 204 | 227 / 222 |
| сообщений с `thinking_enabled` / `search_enabled` | 4 840 / 5 571 | 5 473 / 6 260 |
| `pinned`-чатов | 0 | 0 |
| `FILE`-файлов: с `export_path` / без | 233 / 282 | 255 / 334 |
| файлов вложений в архиве | 233 | 255 |
| общих путей вложений | 233 | 233 |
| `inserted_at` | 2026-01-25 … 2026-11-23 | 2026-01-25 … 2026-12-25 |

Сравнение архивов по `id`: общих 271, только в 11-24 — 0, только в 12-25 — 19.
После нормализации хеша: 270 `duplicate`, 1 `extended`, 0 `conflict`, 0 `content-copy`;
6 заголовков повторяются у разных id (`title-collision`, не дубли).

## Приложение B. План реализации и критерии приёмки

Заводится отдельным issue (P1) после утверждения ADR:

1. `archives.py`: `scan` (метаданные архивов и чатов, `data/meta/archives.json`,
   `data/meta/chats.jsonl`) и `duplicates` (`data/meta/duplicates.md`).
2. Нормализация `content_hash` по разделу 3 (списки `DROP_*` в одном месте).
3. Тесты `tests/archives.test.js` (запуск `python3 archives.py` в изолированном temp-каталоге,
   как в `tests/convert.test.js`), фикстуры — синтетические zip-архивы, собираемые в тесте:
   - `issue-…-a`: `scan` двух архивов → корректные счётчики, диапазоны дат, `user_id`;
   - `issue-…-b`: одинаковый чат с разным `results[].signature` → `duplicate` (хеш совпал);
   - `issue-…-c`: чат с дописанными сообщениями → `extended`, актуальная версия — новая;
   - `issue-…-d`: расхождение не-префикс → `conflict` и запись в отчёт;
   - `issue-…-e`: разные id с одинаковым содержимым → `content-copy` (канон не выбирается,
     ручной разбор в отчёте);
   - `issue-…-f`: одинаковый `title` у разных id → `title-collision`, но не дубль;
   - `issue-…-g`: `is_image: false` без `export_path` не считается отсутствующим вложением;
   - `issue-…-h`: архивы не изменяются (sha256 до/после), `data/` не засоряется;
   - `issue-…-i`: `pinned`, `has_thinking`, `has_search` у чата и счётчики по архиву.
4. Документация: раздел «Архивы в `data/`» в `README.md` и `docs.md`, ссылка из `AGENTS.md`.
5. DoD: тесты зелёные, `CHANGELOG.md` обновлён, `data/` в git не попал.



