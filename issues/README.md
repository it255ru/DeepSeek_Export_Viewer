# Issues — DeepSeek Export Viewer

Каталог дефектов и задач (открытые и закрытые). Формат имени файла:
`issue-<важность>-<номер>-<описание>.md`, где важность — `p0` (ломает отображение/данные)
или `p1` (интерфейс, поддерживаемость).

Критерий приёмки каждого issue — соответствующий тест в `tests/` зелёный
(`node tests/run-tests.js <id>`). Тесты написаны заранее и сейчас красные.

**Файлы issue не удаляются.** Закрытый issue остаётся в `issues/`, в его шапке
появляется строка `Статус` (дата и коммит фикса), а строка из таблицы открытых
переносится в раздел «Закрытые».

## P0 — отображение диалогов (парсер)

| № | Файл | Суть | Тест | GitHub |
|---|---|---|---|---|
| 02 | [issue-p0-02-powershell-hyphen-words.md](issue-p0-02-powershell-hyphen-words.md) | Дефисные латинские слова → PowerShell-блок | `issue-p0-02` | [#2](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/2) |
| 03 | [issue-p0-03-latin-key-value-as-yaml.md](issue-p0-03-latin-key-value-as-yaml.md) | Проза «Key: value» → YAML-блок | `issue-p0-03` | [#3](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/3) |
| 04 | [issue-p0-04-crlf-breaks-markdown.md](issue-p0-04-crlf-breaks-markdown.md) | CRLF ломает фенсы и таблицы | `issue-p0-04` | [#4](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/4) |
| 05 | [issue-p0-05-fence-languages.md](issue-p0-05-fence-languages.md) | Фенсы ```c++, ```shell-session, `~~~`, 4 бэктика | `issue-p0-05` | [#5](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/5) |
| 06 | [issue-p0-06-unclosed-fence.md](issue-p0-06-unclosed-fence.md) | Незакрытый фенс оставляет ``` в тексте | `issue-p0-06` | [#6](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/6) |
| 07 | [issue-p0-07-bash-without-shebang.md](issue-p0-07-bash-without-shebang.md) | Bash без shebang не распознаётся | `issue-p0-07` | [#7](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/7) |

## P1 — интерфейс и поддерживаемость

| № | Файл | Суть | Тест | GitHub |
|---|---|---|---|---|
| 08 | [issue-p1-08-setstatus-noop.md](issue-p1-08-setstatus-noop.md) | `setStatus()` — пустышка, нет `#status` | `issue-p1-08` | [#8](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/8) |
| 09 | [issue-p1-09-title-undefined.md](issue-p1-09-title-undefined.md) | «undefined» в заголовке диалога | `issue-p1-09` | [#9](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/9) |
| 10 | [issue-p1-10-dead-code-autoload.md](issue-p1-10-dead-code-autoload.md) | Мёртвый код URL-загрузки, недоделанный автоподхват `chanks/` | `issue-p1-10` | [#10](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/10) |
| 11 | [issue-p1-11-innerhtml-append.md](issue-p1-11-innerhtml-append.md) | `innerHTML +=` пересобирает DOM диалога | `issue-p1-11` | [#11](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/11) |
| 12 | [issue-p1-12-duplicate-css.md](issue-p1-12-duplicate-css.md) | Дубли селекторов в `<style>` | `issue-p1-12` | [#12](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/12) |
| 13 | [issue-p1-13-escapemd-noop.md](issue-p1-13-escapemd-noop.md) | `escapeMd()` не экранирует ``` в экспорте | `issue-p1-13` | [#13](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/13) |
| 14 | [issue-p1-14-search-filter-reset.md](issue-p1-14-search-filter-reset.md) | Фильтр поиска сбрасывается при перестроении списка | `issue-p1-14` | [#14](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/14) |

## Порядок работы

1. Взять issue, прочитать «Проблема / Причина / Как исправить / Impact».
2. Внести правку в `data.html` (и при необходимости в `convert.py`).
3. Прогнать `node tests/run-tests.js` — тест(ы) issue и все `guard-*` должны быть зелёными.
4. Обновить `CHANGELOG.md` (пункт «Выполненные работы»).
5. Закрыть issue: файл **остаётся** в `issues/`, в его шапку добавляется строка
   `| Статус | ✅ Закрыт <дата>, коммит <хеш> |`, строка переносится из таблицы открытых
   в таблицу «Закрытые» (со ссылкой на файл), GitHub-issue закрывается.

## Закрытые

| № | Файл | GitHub | Суть | Тесты (остаются как регрессионные) | Закрыт |
|---|---|---|---|---|---|
| 01 | [issue-p0-01-markdown-lists-as-yaml.md](issue-p0-01-markdown-lists-as-yaml.md) | [#1](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/1) | Markdown-списки через `-` рендерились как YAML-код-блок | `issue-p0-01`, `issue-p0-01b` | 25.12.2026, `c14a502` |
| 15 | [issue-p1-15-convert-data-dir-defaults.md](issue-p1-15-convert-data-dir-defaults.md) | [#15](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/15) | `convert.py` по умолчанию работает с `data/` (`data/conversations.json` → `data/data.js` + `data/chanks`) | `issue-p1-15`, `issue-p1-15b`, `issue-p1-15c`, `issue-p1-15d` | 25.12.2026, `6060390` |
| 16 | [issue-p1-16-archives-metadata-duplicates.md](issue-p1-16-archives-metadata-duplicates.md) | [#16](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/16) | `archives.py`: метаданные архивов из `data/` и поиск дублей чатов (ADR-0001) | `issue-p1-16a` … `issue-p1-16i` | 25.12.2026, `35467bd` |

## Статус на 25.12.2026

Открыты 13 issue (P0: 02–07, P1: 08–14): `node tests/run-tests.js` → 28 passed, 13 failed
(13 guard-тестов, 4 теста P0-01, 4 теста P1-15 и 9 тестов P1-16 зелёные; 13 тестов
P0-02…P1-14 красные). Закрыто 3 issue (P0-01, P1-15, P1-16).

Зеркалированы в GitHub: [it255ru/DeepSeek_Export_Viewer issues #1–#14](https://github.com/it255ru/DeepSeek_Export_Viewer/issues?q=is%3Aissue)
(метки `P0` — #1–#7, `P1` — #8–#14). Локальные файлы в `issues/` — источник правды
для формулировок и критериев приёмки; при закрытии issue закрывать и GitHub-запись.

После закрытия issue его файл остаётся в `issues/` со строкой `Статус` в шапке,
строка переносится в таблицу «Закрытые», а тесты с `id` этого issue остаются
в `tests/` как регрессионные. Файлы закрытых issue не удаляются.
