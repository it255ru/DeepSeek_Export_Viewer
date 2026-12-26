# issue-p1-25 — `attach`: прикрепление скачанных файлов к чату (`attachments.json`), ссылки в `export` и блок в вьюере

| | |
|---|---|
| GitHub | [#25](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/25) |
| Статус | ✅ Закрыт 26.12.2026, коммит `ddf6de0` |
| Важность | **P1** — новые возможности (файлы из share-ссылки становятся частью чата) |
| Компонент | `archives.py`: подкоманда `attach`, `export` (`export_version` → 5); `data.html`; тесты `tests/archives.test.js`, `tests/ui.test.js` |
| Тесты | `issue-p1-25a` … `issue-p1-25f` |

## Проблема

`archives.py share` (P1-24) скачивает вложения в `data/share/<share_id>/` и пишет в `meta.json`
привязку `local_chat` (чат + чанк), но дальше файлы ни с чем не связаны:

- в чанке чата по-прежнему `_Вложения:_ CIS Downloads.html (3,4 КБ) — файл не входит в выгрузку`;
- в `data/chanks/files/<chat_id>/` (где лежат картинки из P1-20) скачанных файлов нет;
- вьюер про них не знает и показать их не может.

Итог: файл есть на диске, но пользователь во вьюере этого не видит и ссылки не имеет.

## Причина

`attach` нет; `export` не умеет подставлять ссылки на файлы, отсутствующие в архиве;
`data.html` читает из выбранной папки только `data_###.js`.

## Как исправить

1. **Новая подкоманда** (только stdlib):
   ```bash
   python3 archives.py attach <share_id|путь-к-каталогу-шары> [--chat <chat_id>] [--out data/chanks]
   ```
   - `chat_id` — `--chat`, иначе `meta.json → local_chat.id`; если ни того, ни другого —
     ошибка и код 1 («укажите --chat»);
   - файлы из каталога шары копируются в `data/chanks/files/<chat_id>/` (рядом с картинками
     из P1-20), повторно не перекачиваются (совпал размер);
   - пишется/обновляется `data/chanks/attachments.json`:
     ```json
     {
       "schema": 1,
       "generated_at": "2026-12-26T…Z",
       "chats": {
         "<chat_id>": [
           {"file_name": "CIS Downloads.html",
            "path": "data/chanks/files/<chat_id>/CIS Downloads.html",
            "file_id": "7f032408-…", "file_size": 3433, "sha256": "…",
            "share_id": "n5miu2o9odigcqc9v6", "message_index": 0}
         ]
       }
     }
     ```
   - слияние идемпотентно: ключ `(file_name, message_index)`, повторный `attach` не плодит дубли.
2. **`export`** (`export_version` → `5`):
   - читает `data/chanks/attachments.json`; для сообщения с индексом `mi` и файла из `FILE`,
     если есть запись с тем же `file_name` и `message_index == mi` (или `message_index`
     не задан), вместо «файл не входит в выгрузку» выводится ссылка:
     ```markdown
     _Вложения:_ [CIS Downloads.html](data/chanks/files/<chat_id>/CIS%20Downloads.html) (3,4 КБ)
     ```
     (URL экранируется `sanitize_md_url`: пробелы → `%20`); если часть файлов не
     прикреплена — как раньше: несвязанные `имя (размер)` + ` — файл не входит в выгрузку`
     (` — файлы не входят в выгрузку` для нескольких);
   - в `data/chanks/index.json` у чата появляется `attachments_hash` (хеш прикреплённых
     файлов); при изменении — чат обновляется при следующем **обычном** `export`
     (инкрементально, без `--rebuild`); `attach` сам чанки не трогает;
   - полная пересборка (`--rebuild`/новая версия формата) сохраняет прикреплённые файлы в
     `data/chanks/files/` (удаляются только не прикреплённые файлы).
3. **Вьюер `data.html`**:
   - при выборе папки рядом с `data_###.js` читается `attachments.json`
     (`parseAttachmentsIndex`), индекс хранится в `attachmentsIndex`;
   - в диалоге, для которого есть прикреплённые файлы, выводится блок:
     ```html
     <div class="attachments-block">
       <div class="attachments-title">Прикреплённые файлы:</div>
       <ul><li><a href="data/chanks/files/<chat_id>/CIS Downloads.html" target="_blank"
                  rel="noopener noreferrer">CIS Downloads.html</a> (3,4 КБ) — сообщение 1</li></ul>
     </div>
     ```
     (`formatFileSize`: `N Б` / `X,X КБ` / `X,X МБ`); для чатов без вложений блок не выводится.
4. Документация: `README.md`, `docs.md`, `AGENTS.md`, `CHANGELOG.md`, `issues/README.md`.

## Impact

- Файлы, восстановленные по share-ссылке, становятся полноценными вложениями чата: лежат
  рядом с картинками (`data/chanks/files/<chat_id>/`), видны в чанке ссылкой и отдельным
  блоком в вьюере — без ручного копирования.
- Работает сразу после `attach` (блок в вьюере читается из `attachments.json`), а ссылка в
  тексте сообщения появляется при следующей естественной пересборке (`export` сам увидит
  `attachments_hash` и обновит только затронутые чаты).
- Формат чанков и `data.html`-загрузчик остаются обратно совместимыми: без
  `attachments.json` поведение прежнее.

## Критерий приёмки

- [x] `issue-p1-25a`: `attach` копирует файл в `data/chanks/files/<chat_id>/` и пишет
      `attachments.json` (`file_name`, `path`, `file_size`, `sha256`, `share_id`,
      `message_index`); повторный запуск не плодит дубли.
- [x] `issue-p1-25b`: нет `local_chat` и нет `--chat` → код 1 и сообщение про `--chat`;
      с `--chat <id>` — файлы привязываются к указанному чату.
- [x] `issue-p1-25c`: `export` после `attach` — в тексте сообщения ссылка
      `[doc.pdf](data/chanks/files/<chat_id>/doc.pdf) (2,0 КБ)`, `export_version` = 5, в
      `index.json` есть `attachments_hash`; чат обновляется инкрементально (`обновлено: 1`).
- [x] `issue-p1-25d`: часть файлов прикреплена, часть нет → ссылка у прикреплённого,
      у остальных прежняя пометка «файл не входит в выгрузку».
- [x] `issue-p1-25e`: `export --rebuild` сохраняет прикреплённые файлы и ссылку в тексте.
- [x] `issue-p1-25f`: вьюер (`parseAttachmentsIndex` + `renderConversation`) выводит блок
      «Прикреплённые файлы:» со ссылкой, размером и номером сообщения; без вложений блока нет.
- [x] `node tests/run-tests.js` — 87 passed, 3 failed (красные — открытый P1-26);
      проверено на реальной ссылке `https://chat.deepseek.com/share/n5miu2o9odigcqc9v6`
      (чат «Скрипт установки Nextcloud»): `attach` → `data/chanks/files/ca816af0-…/#!binbash.txt`,
      `export` → в `data_089.js` `_Вложения:_ [#!binbash.txt](…/#!binbash.txt) (18,7 КБ)`.
