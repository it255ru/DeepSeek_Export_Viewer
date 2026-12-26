# issue-p1-24 — `archives.py share`: скачивание публичной share-ссылки DeepSeek и её вложений

| | |
|---|---|
| GitHub | [#24](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/24) |
| Статус | ✅ Закрыт 26.12.2026, коммит `8cbe0c9` |
| Важность | **P1** — новые возможности (восстановление файлов, которых нет в выгрузке) |
| Компонент | `archives.py`: новая подкоманда `share`; тесты `tests/archives.test.js` + `tests/share-stub.js` |
| Тесты | `tests/archives.test.js` → `issue-p1-24a` … `issue-p1-24f` (сначала красные) |

## Проблема

В выгрузке DeepSeek (V4.1-Flash-1214, `export_format_version: 3`) содержимого не-картинок нет:
у `FILE`-фрагментов с `is_image: false` всегда `export_path: null`, а в `*_files/` архивов лежат
только изображения (467 `.png` + 21 `.webp`). Поэтому в чанках для таких файлов остаётся лишь
строка `_Вложения:_ CIS Downloads.html (3,4 КБ) — файл не входит в выгрузку` (issue P1-23), а
самого файла нет.

При этом содержимое доступно, если у чата есть **публичная share-ссылка**
(`https://chat.deepseek.com/share/<share_id>`): страница шары закрыта AWS WAF-челленджем
(`HTTP 202`, `x-amzn-waf-action: challenge`), но SPA-бэкенд отдаёт JSON по
`GET /api/v0/share/content?share_id=<id>`, а в нём у файлов есть **подписанный путь**
`signed_path` (например `/file?file_id=7f032408-…&state=…`), по которому файл скачивается с
`https://files.deepseeksvc.com/api<sign_path>&ty=r` (`ty=p` для изображений).

Проверено вручную на чате «Скрипт установки Nextcloud»: ссылка
`https://chat.deepseek.com/share/n5miu2o9odigcqc9v6` → `signed_path` →
`#!binbash.txt`, 19 169 байт, sha256 `eae5dd7f15eba6899fdfb8c60cd59e81fe05df3e4767c5af2115cee7aa32445b`
(совпал с `file_size` из архива). Делать это вручную (`curl` + разбор JSON + склейка URL)
неудобно и не воспроизводимо.

## Причина

В `archives.py` нет работы с публичными share-ссылками: `scan`/`duplicates`/`export` читают
только локальные архивы `data/*.zip`, а файлы без `export_path` принципиально недоступны из
выгрузки.

## Как исправить

1. Новая подкоманда (только stdlib — `urllib.request`, `json`, `hashlib`):
   ```bash
   python3 archives.py share <url|share_id> [--out data/share]
                             [--api-base https://chat.deepseek.com]
                             [--file-base https://files.deepseeksvc.com]
                             [--timeout 60]
   ```
   - `share_id` извлекается из ссылки (`share/<id>` или `share_id=<id>`); если не найден —
     ошибка и код возврата 1;
   - `GET {api-base}/api/v0/share/content?share_id=<id>` (User-Agent браузера, `Referer` —
     исходная ссылка); ответ сохраняется как `share.json` (pretty JSON);
   - валидация: ответ должен быть JSON с `code == 0` и `data.biz_data.messages`; HTML/челлендж
     (WAF, 202/403) → понятная ошибка «ответ не JSON (возможно, WAF-челлендж…)» и код 1;
   - файлы ищутся в `messages[].fragments[]` с `type == "FILE"`: `file_name`, `file_id`
     (из `id: "file-<uuid>"`), `file_size`, `is_image`, `token_usage`, `signed_path`;
   - URL файла: `{file-base}/api<signed_path>&ty=<r|p>` — `ty=r` для текста, `ty=p` для
     изображений; при не-200 пробуется второй вариант (`r` ↔ `p`), в `meta.json` пишется
     фактически сработавший `ty`;
   - файлы сохраняются в `{out}/<share_id>/<имя>`: имя обезвреживается `safe_file_name()`
     (без `../` и разделителей пути), дубли имён в одной шаре получают суффикс `.2`, `.3`…;
     уже скачанный файл с тем же размером не перекачивается (повторный запуск идемпотентен);
   - ошибка скачивания отдельного файла не прерывает остальные: в `meta.json` у записи
     появляется `error` (например `HTTP 403`), команда возвращает 1.
2. `meta.json` в `{out}/<share_id>/`:
   ```json
   {
     "schema": 1,
     "generated_at": "2026-12-26T…Z",
     "share_url": "https://chat.deepseek.com/share/n5miu2o9odigcqc9v6",
     "share_id": "n5miu2o9odigcqc9v6",
     "title": "Shared Conversation",
     "model_type": "default",
     "messages": 2,
     "local_chat": {"id": "ca816af0-…", "title": "Скрипт установки Nextcloud",
                    "chunk": "data/chanks/data_089.js"},
     "files": [
       {"file_name": "#!binbash.txt", "file_id": "7f032408-…", "is_image": false,
        "file_size": 19169, "saved_size": 19169, "sha256": "eae5dd7f…",
        "token_usage": 5538, "ty": "r", "downloaded": true, "message_index": 0}
     ],
     "failed": 0
   }
   ```
   - `local_chat` — необязательная привязка к локальному чату: поиск по чанкам
     `data/chanks/data_*.js` (префикс первого `REQUEST` шары в JSON-экранированном виде, затем
     имена не-картинок); не найден — `null`.
3. `data/share/` уже покрыт `.gitignore` (`data/*`) — в git ничего не попадает.
4. Тесты — на локальной HTTP-заглушке (`tests/share-stub.js`, `127.0.0.1`, эфемерный порт),
   **без выхода в сеть**; `--api-base`/`--file-base` указывают на заглушку.
5. Документация: `README.md`, `docs.md`, `CHANGELOG.md`; пункт в `AGENTS.md` (команды).

## Impact

- Файлы, которых нет в выгрузке (`.html`, `.pdf`, `.log`, `.json`, `.txt`…), восстанавливаются
  по публичной ссылке на чат — одной командой, с `meta.json` (размер, sha256, `file_id`).
- `meta.json` показывает, какому локальному чату/чанку соответствует шара (`local_chat`) —
  основа для следующего шага (прикрепление скачанных файлов к чанку).
- Ничего не ломает: новая подкоманда, существующие `scan`/`duplicates`/`export` и формат
  чанков (`export_version` = 4) не меняются; зависимостей не добавляется (только stdlib).
- Тесты не требуют сети и не зависят от доступности DeepSeek.

## Критерий приёмки

- [x] `issue-p1-24a`: `share <url>` сохраняет `share.json`, файлы и `meta.json` в
      `data/share/<share_id>/`; в `meta.json` — `share_id`, `title`, `messages`, `files[]`
      с `sha256`, `saved_size`, `ty`; содержимое файла совпадает с отданным заглушкой.
- [x] `issue-p1-24b`: текст запрашивается с `ty=r`, изображение — с `ty=p`; сохранены оба файла.
- [x] `issue-p1-24c`: имена обезврежены (`../evil.txt` → `evil.txt` внутри каталога шары),
      дубли имён получают `.2`; повторный запуск не перекачивает файлы (число запросов к
      `/api/file` не растёт).
- [x] `issue-p1-24d`: `meta.json` связывает шару с локальным чатом: `local_chat.id`, `title`
      и `chunk` (чанк `data/chanks/data_*.js`, в котором лежит этот чат).
- [x] `issue-p1-24e`: ошибки — нет `share_id` в ссылке; HTML-челлендж вместо JSON; файл
      недоступен (`HTTP 403`) → код возврата 1, понятное сообщение, `meta.json` с `error`.
- [x] `issue-p1-24f`: `--out` задаёт каталог (`out/share/<share_id>/`).
- [x] `node tests/run-tests.js` — 81 passed, 0 failed; `guard-*` не сломаны.
- [x] Проверено на реальной ссылке: `share https://chat.deepseek.com/share/n5miu2o9odigcqc9v6`
      → `data/share/n5miu2o9odigcqc9v6/#!binbash.txt` (19 169 Б, `ty=r`, sha256 `eae5dd7f…`),
      `local_chat` → «Скрипт установки Nextcloud» (`data/chanks/data_089.js`).
