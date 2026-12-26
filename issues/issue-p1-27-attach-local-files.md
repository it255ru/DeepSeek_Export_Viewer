# issue-p1-27 — `attach` локальных файлов по реестру `data/meta/attachments.jsonl` (скачанные вручную)

| | |
|---|---|
| GitHub | [#27](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/27) |
| Статус | ✅ Закрыт 26.12.2026, коммит `29328bd` |
| Важность | **P1** — работа с файлами, скачанными вручную (не через `share`) |
| Компонент | `archives.py`: `attach` (`--file`, `--files-dir`, `--chat`, `--title`, `--name`, `--message-index`), `attachments_hash`; тесты `tests/archives.test.js` |
| Тесты | `issue-p1-27a` … `issue-p1-27d` |

## Проблема

`archives.py attach <share_id>` умеет прикреплять файлы только из каталога шары
(`data/share/<share_id>/meta.json`, результат `archives.py share`). Если файл скачан
**вручную** (из веб-интерфейса DeepSeek или со страницы шары) — прикрепить его нечем:
приходится руками копировать файл в `data/chanks/files/<chat_id>/` и править
`data/chanks/attachments.json` (в т.ч. угадывать `message_index`).

Кроме того, `attachments_hash()` падает с
`TypeError: '<' not supported between instances of 'int' and 'NoneType'`, если у чата есть
две записи с одинаковым `file_name`, у одной `message_index` — число (из шары), у другой
`null` (ручная) — смешанный случай ломает `export`.

## Причина

`attach` принимает только `share_id`/каталог шары; реестр ожидаемых файлов
(`data/meta/attachments.jsonl`, issue P1-26) не используется; в `attachments_hash()` кортежи
сортируются с `message_index` разных типов.

## Как исправить

1. `archives.py attach` — новый режим для локальных файлов (позиционный `share` становится
   необязательным):
   ```bash
   # один файл; чат — по заголовку (подстрока) или по id
   python3 archives.py attach --file ~/Downloads/'CIS Downloads.html' --title "Скрипт для скачивания PDF"
   # несколько файлов из каталога
   python3 archives.py attach --files-dir ~/Downloads/cis --chat 4e0c81e3-5552-489f-aa7d-81579fbf85b5
   # если локальное имя отличается от имени в чате
   python3 archives.py attach --file ~/Downloads/'document (1).html' --name 'CIS Downloads.html' --title '…'
   ```
   - чат: `--chat <id>` (проверяется по `data/chanks/index.json`) или `--title <подстрока>`
     (поиск по заголовкам чатов; 0 совпадений — ошибка, >1 — список кандидатов и код 1);
   - **реестр**: `data/meta/attachments.jsonl` (issue P1-26) — по `(chat_id, file_name)`
     берутся каноническое `file_name` и `message_index`; если реестра нет или файла в нём нет —
     имя = basename (или `--name`), `message_index` = `--message-index` или `null`
     (ссылка подставится в сообщение, где встречается файл с таким именем);
   - если в реестре есть `file_size` и он не совпадает с размером локального файла —
     предупреждение в stderr (файл всё равно прикрепляется);
   - файл копируется в `data/chanks/files/<chat_id>/<имя из реестра>`, запись в
     `data/chanks/attachments.json`: `share_id: ""`, `file_id: ""`, `sha256`/`file_size` —
     по локальному файлу, `message_index` — из реестра/опции; слияние идемпотентно;
   - `export` после этого подставляет ссылку в текст сообщения (как в P1-25).
2. `attachments_hash()` — сортировка с нормализованным `message_index`
   (`int` или `-1` для `null`), чтобы смешанные записи не ломали `export`.
3. Тесты: `issue-p1-27a…d` (по реестру; `--name`; ошибки выбора чата; смешанный случай
   `share` + ручная запись).
4. Документация: `README.md`, `docs.md`, `AGENTS.md`, `CHANGELOG.md`, `issues/README.md`.

## Impact

- Файлы, скачанные вручную, прикрепляются одной командой — без ручной правки JSON, с
  автоматическим `message_index` и каноническим именем из реестра `data/meta/attachments.jsonl`.
- `export` больше не падает на смешанных (шара + ручная) записях.
- `attach <share_id>` продолжает работать как раньше (обратная совместимость).

## Критерий приёмки

- [x] `issue-p1-27a`: `attach --file <локальный a.log> --title "Чат с файлами"` — файл скопирован
      в `data/chanks/files/<chat_id>/a.log`, в `attachments.json` запись с `message_index` из
      реестра (`0`), `share_id: ""`, `sha256`/`file_size` локального файла; `export` даёт
      ссылку `_Вложения:_ [a.log](…) (30,4 КБ)`.
- [x] `issue-p1-27b`: локальный файл с другим именем + `--name b.json` — прикрепляется как
      `b.json` с `message_index` из реестра (0); `export` даёт ссылку на `b.json`.
- [x] `issue-p1-27c`: ошибки — несуществующий `--chat`, неоднозначный `--title` (список
      кандидатов), отсутствие `--file/--files-dir`/`share` → код 1 и понятное сообщение.
- [x] `issue-p1-27d`: смешанные записи (шара `message_index: 0` + ручная `null`) с одинаковым
      `file_name` — `export` не падает, ссылка в тексте есть.
- [x] `node tests/run-tests.js` — все тесты зелёные; проверено на реальных данных в `data/`.
