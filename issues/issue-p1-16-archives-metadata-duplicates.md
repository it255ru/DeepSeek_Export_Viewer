# issue-p1-16 — `archives.py`: метаданные архивов из `data/` и поиск дублей чатов

| | |
|---|---|
| GitHub | [#16](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/16) |
| Статус | ✅ Закрыт 25.12.2026, коммит `35467bd` |
| Важность | **P1** — новый инструмент (по согласованному ADR) |
| Компонент | новый `archives.py` (Python 3, stdlib), вывод в `data/meta/*`; тесты `tests/archives.test.js` |
| Спецификация | `docs/adr/0001-data-archives-metadata-and-duplicates.md` (принят 2026-12-25, Приложения A/B) |
| Тесты | `tests/archives.test.js` → `issue-p1-16a` … `issue-p1-16i` (сейчас красные) |

## Проблема

Архивы выгрузки DeepSeek лежат в `data/` (`deepseek_data-2026-11-24.zip`,
`deepseek_data-2026-12-25.zip`), но:

- `convert.py` ждёт `conversations.json` со старой схемой (`mapping`), а архив имеет
  формат `export_format_version: 3` (`manifest.json`, `user.json`,
  `chat_sessions/<uuid>.json`, вложения `chat_sessions/<uuid>_files/*`) — содержимое
  `data/` не читается вообще. `export_format_version: 3` — версия **формата экспорта**;
  сама выгрузка, вероятно, сделана из DeepSeek v4, а просмотрщик и `convert.py`
  ориентированы на ещё более старый формат (`conversations.json` + `mapping`);
- нет инструмента, который показал бы метаданные архивов (сколько чатов, период,
  вложения) и объяснил бы, какие чаты в двух архивах дублируются, а какие — разные версии
  одного чата;
- без этого нельзя безопасно удалять старые архивы и строить экспорт во вьюер.

## Причина

Функциональность чтения архивов v3 и сравнения выгрузок в проекте отсутствует.
Согласованное решение — ADR-0001 (формат, метаданные, `content_hash`, правила дублей).
Красные тесты-приёмка уже написаны (`tests/archives.test.js`).

## Как исправить

По ADR-0001 (разделы «Решение» и «Приложение B»):

1. `archives.py` рядом с `convert.py` (только stdlib: `zipfile`, `json`, `hashlib`,
   `argparse`), пути по умолчанию — `data/` и `data/meta/` (относительно каталога скрипта,
   как в `convert.py` после P1-15).
2. Команда `scan`:
   - читает `data/*.zip` без распаковки; `manifest.json` (`export_format_version`),
     `user.json` (`user_id`, `email`), `chat_sessions/<uuid>.json`;
   - пишет `data/meta/archives.json` (`schema: 1`, по архиву: `file`, `size_bytes`,
     `sha256`, `export_format_version`, `user_id`, `email`, `sessions`, `messages`,
     `attachment_files`, `attachment_refs`, `attachments_missing`, `pinned_chats`,
     `chats_with_thinking`, `chats_with_search`, `fragment_types`, `message_statuses`,
     `inserted_at_min/max`, `updated_at_min/max`);
   - пишет `data/meta/chats.jsonl` (по строке на уникальный `id`: `id`, `title`, `pinned`,
     `has_thinking`, `has_search`, `inserted_at`, `updated_at`, `message_count`,
     `content_hash`, `status`, `archives[]`, `attachments {images, refs_without_file}`);
   - `has_thinking` = есть сообщение с `thinking_enabled: true`, `has_search` = есть сообщение
     с `search_enabled: true`; счётчики по архиву — количество чатов (не сообщений).
3. `content_hash = sha256(canonical_json(normalize(messages)))`, где `normalize` выбрасывает
   `messages[].accumulated_token_usage`, `fragments[].elapsed_secs`,
   `files[].export_path`, `results[].signature`; `title/pinned/updated_at/current_message_id`
   в хеш не входят.
4. Команда `duplicates` → `data/meta/duplicates.md`: статусы `duplicate` / `extended` /
   `conflict` / `content-copy` / `title-collision` (не дубль) / `unique`.
   `extended` — только если сообщений строго больше и старая версия — префикс новой
   (по `messages[].id`); при равном числе сообщений и другом хеше — `conflict`.
   `content-copy` — каноническую версию **не выбирать**, группа выводится в отчёт как
   ручной разбор (аналогично `conflict`).
5. `attachments_missing` считать только по `is_image: true` с непустым `export_path`
   (у не-картинок `export_path` в экспорте отсутствует — это норма).
6. Архивы не изменяются, в `data/` не появляется ничего, кроме `data/meta/{archives.json,
   chats.jsonl, duplicates.md}`.

Вне объёма этого issue: адаптер «v3 → `data_###.js`» для `data.html`, фильтры/поиск
по метаданным, вывод отчёта по одному архиву (отдельные issue после этого).

## Impact

- Появляется «индекс» `data/`: сколько архивов и чатов, чей аккаунт, период, вложения,
  какие чаты дублируются и какая версия актуальна — по двум реальным архивам:
  271 общий чат → 270 `duplicate` + 1 `extended` («Security Harbor пентест»), 19 новых,
  `conflict` и `content-copy` — 0.
- Можно безопасно удалять старые архивы (отчёт показывает, что уникального в них нет).
- `content_hash` — стабильный ключ для будущего экспорта в чанки/вьюер.
- Нормализация хеша устраняет ложные расхождения: «сырой» хеш давал 6 отличий вместо 1
  (виновато поле `results[].signature`).

## Критерий приёмки

- [ ] `issue-p1-16a`: `scan` двух синтетических архивов → корректные `sessions`, `messages`,
      `attachment_files`, `user_id`, `export_format_version`, границы дат; 8 уникальных чатов.
- [ ] `issue-p1-16b`: одинаковый чат с разными `signature`/`elapsed_secs`/`usage` → `duplicate`
      (хеши совпали).
- [ ] `issue-p1-16c`: дописанные сообщения → `extended`, актуальная версия — новая (4 сообщения).
- [ ] `issue-p1-16d`: расхождение не-префикс → `conflict` и запись в `duplicates.md`.
- [ ] `issue-p1-16e`: разные id с одинаковым содержимым → `content-copy`.
- [ ] `issue-p1-16f`: одинаковый `title` у разных id → `title-collision` в отчёте, статус `unique`.
- [ ] `issue-p1-16g`: не-картинка без `export_path` не считается отсутствующим вложением.
- [ ] `issue-p1-16h`: архивы не изменились (sha256), в `data/` только архивы и `meta/`.
- [ ] `issue-p1-16i`: `pinned`/`has_thinking`/`has_search` у чата и счётчики
      `pinned_chats`/`chats_with_thinking`/`chats_with_search` по архиву.
- [ ] `node tests/run-tests.js` — все `guard-*` зелёные; `CHANGELOG.md`, `README.md`/`docs.md`
      обновлены (раздел «Архивы в `data/`»).
