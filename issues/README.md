# Issues — DeepSeek Export Viewer

Каталог дефектов и задач (открытые и закрытые). Формат имени файла:
`issue-<важность>-<номер>-<описание>.md`, где важность — `p0` (ломает отображение/данные)
или `p1` (интерфейс, поддерживаемость).

Критерий приёмки каждого issue — соответствующий тест в `tests/` зелёный
(`node tests/run-tests.js <id>`). Тесты написаны заранее и сейчас красные.

**Файлы issue не удаляются.** Закрытый issue остаётся в `issues/`, в его шапке
появляется строка `Статус` (дата и коммит фикса), а строка из таблицы открытых
переносится в раздел «Закрытые».

## Открытые

Открытых issue нет — все 32 закрыты (см. «Закрытые» ниже). Новые заводятся по правилам
из раздела «Порядок работы»: файл `issue-<p0|p1>-<NN>-<slug>.md` + красный тест.

## Порядок работы

1. Взять issue, прочитать «Проблема / Причина / Как исправить / Impact».
2. Внести правку в `data.html` (и при необходимости в `convert.py`).
3. Прогнать `node tests/run-tests.js` — тест(ы) issue и все `guard-*` должны быть зелёными.
4. Обновить `CHANGELOG.md` (раздел текущей даты, например `## 2026-12-25`).
5. Закрыть issue: файл **остаётся** в `issues/`, в его шапку добавляется строка
   `| Статус | ✅ Закрыт <дата>, коммит <хеш> |`, строка переносится из таблицы открытых
   в таблицу «Закрытые» (со ссылкой на файл), GitHub-issue закрывается.

## Закрытые

| № | Файл | GitHub | Суть | Тесты (остаются как регрессионные) | Закрыт |
|---|---|---|---|---|---|
| 01 | [issue-p0-01-markdown-lists-as-yaml.md](issue-p0-01-markdown-lists-as-yaml.md) | [#1](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/1) | Markdown-списки через `-` рендерились как YAML-код-блок | `issue-p0-01`, `issue-p0-01b` | 25.12.2026, `c14a502` |
| 15 | [issue-p1-15-convert-data-dir-defaults.md](issue-p1-15-convert-data-dir-defaults.md) | [#15](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/15) | `convert.py` по умолчанию работает с `data/` (`data/conversations.json` → `data/data.js` + `data/chanks`) | `issue-p1-15`, `issue-p1-15b`, `issue-p1-15c`, `issue-p1-15d` | 25.12.2026, `6060390` |
| 16 | [issue-p1-16-archives-metadata-duplicates.md](issue-p1-16-archives-metadata-duplicates.md) | [#16](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/16) | `archives.py`: метаданные архивов из `data/` и поиск дублей чатов (ADR-0001) | `issue-p1-16a` … `issue-p1-16i` | 25.12.2026, `35467bd` |
| 02 | [issue-p0-02-powershell-hyphen-words.md](issue-p0-02-powershell-hyphen-words.md) | [#2](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/2) | Дефисные латинские слова → PowerShell-блок | `issue-p0-02` | 25.12.2026, `5ea0f93` |
| 03 | [issue-p0-03-latin-key-value-as-yaml.md](issue-p0-03-latin-key-value-as-yaml.md) | [#3](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/3) | Проза «Key: value» → YAML-блок | `issue-p0-03` | 25.12.2026, `5ea0f93` |
| 04 | [issue-p0-04-crlf-breaks-markdown.md](issue-p0-04-crlf-breaks-markdown.md) | [#4](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/4) | CRLF ломает фенсы и таблицы | `issue-p0-04` | 25.12.2026, `5ea0f93` |
| 05 | [issue-p0-05-fence-languages.md](issue-p0-05-fence-languages.md) | [#5](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/5) | Фенсы ```c++, ```shell-session, `~~~`, 4 бэктика | `issue-p0-05` | 25.12.2026, `5ea0f93` |
| 06 | [issue-p0-06-unclosed-fence.md](issue-p0-06-unclosed-fence.md) | [#6](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/6) | Незакрытый фенс оставляет ``` в тексте | `issue-p0-06` | 25.12.2026, `5ea0f93` |
| 07 | [issue-p0-07-bash-without-shebang.md](issue-p0-07-bash-without-shebang.md) | [#7](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/7) | Bash без shebang не распознаётся | `issue-p0-07` | 25.12.2026, `5ea0f93` |
| 08 | [issue-p1-08-setstatus-noop.md](issue-p1-08-setstatus-noop.md) | [#8](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/8) | `setStatus()` — пустышка, нет `#status` | `issue-p1-08` | 25.12.2026, `5ea0f93` |
| 09 | [issue-p1-09-title-undefined.md](issue-p1-09-title-undefined.md) | [#9](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/9) | «undefined» в заголовке диалога | `issue-p1-09` | 25.12.2026, `5ea0f93` |
| 10 | [issue-p1-10-dead-code-autoload.md](issue-p1-10-dead-code-autoload.md) | [#10](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/10) | Мёртвый код URL-загрузки, недоделанный автоподхват `chanks/` | `issue-p1-10` | 25.12.2026, `5ea0f93` |
| 11 | [issue-p1-11-innerhtml-append.md](issue-p1-11-innerhtml-append.md) | [#11](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/11) | `innerHTML +=` пересобирает DOM диалога | `issue-p1-11` | 25.12.2026, `5ea0f93` |
| 12 | [issue-p1-12-duplicate-css.md](issue-p1-12-duplicate-css.md) | [#12](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/12) | Дубли селекторов в `<style>` | `issue-p1-12` | 25.12.2026, `5ea0f93` |
| 13 | [issue-p1-13-escapemd-noop.md](issue-p1-13-escapemd-noop.md) | [#13](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/13) | `escapeMd()` не экранирует ``` в экспорте | `issue-p1-13` | 25.12.2026, `5ea0f93` |
| 14 | [issue-p1-14-search-filter-reset.md](issue-p1-14-search-filter-reset.md) | [#14](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/14) | Фильтр поиска сбрасывается при перестроении списка | `issue-p1-14` | 25.12.2026, `5ea0f93` |
| 17 | [issue-p1-17-export-adapter.md](issue-p1-17-export-adapter.md) | [#17](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/17) | `archives.py export`: адаптер «архив DeepSeek (v3/v4) → `data_###.js`» для вьюера | `issue-p1-17a` … `issue-p1-17g` | 25.12.2026, `997bf06` |
| 19 | [issue-p1-19-incremental-export.md](issue-p1-19-incremental-export.md) | [#19](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/19) | Инкрементальный `export`: `index.json`, добор только новых чатов, `--rebuild` | `issue-p1-19a` … `issue-p1-19e` | 25.12.2026, `536edae` |
| 20 | [issue-p1-20-attachments.md](issue-p1-20-attachments.md) | [#20](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/20) | Вложения в экспорте: копии картинок в `data/chanks/files/<chat_id>/`, кликабельные `<img>` | `issue-p1-20a` … `issue-p1-20f` | 25.12.2026, `6decf92` |
| 18 | [issue-p1-18-shorten-links.md](issue-p1-18-shorten-links.md) | [#18](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/18) | Длинные «голые» URL → короткая кликабельная ссылка | `issue-p1-18a`, `issue-p1-18b` | 25.12.2026, `cbcf0fb` |
| 21 | [issue-p1-21-think-export.md](issue-p1-21-think-export.md) | [#21](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/21) | Экспорт `THINK` (размышления) и сообщений ассистента без `RESPONSE` | `issue-p1-21a` … `issue-p1-21e` | 25.12.2026, `f8ab1ec` |
| 22 | [issue-p1-22-sources-export.md](issue-p1-22-sources-export.md) | [#22](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/22) | Экспорт источников веб-поиска (`TOOL_SEARCH`/`TOOL_OPEN`/`READ_LINK`/`TOOL_IMAGE_SEARCH`) в чанки | `issue-p1-22a` … `issue-p1-22c` | 25.12.2026, `2ed0398` |
| 23 | [issue-p1-23-attachments-meta.md](issue-p1-23-attachments-meta.md) | [#23](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/23) | Строка `_Вложения:_`: размер файла и пометка «файл не входит в выгрузку» | `issue-p1-23a` … `issue-p1-23d` | 25.12.2026, `48a7071` |
| 24 | [issue-p1-24-share-download.md](issue-p1-24-share-download.md) | [#24](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/24) | `archives.py share`: скачивание публичной share-ссылки DeepSeek и её вложений (включая не-картинки) | `issue-p1-24a` … `issue-p1-24f` | 26.12.2026, `8cbe0c9` |
| 25 | [issue-p1-25-attach-files.md](issue-p1-25-attach-files.md) | [#25](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/25) | `attach`: прикрепление скачанных файлов к чату (`attachments.json`), ссылки в `export`, блок в вьюере | `issue-p1-25a` … `issue-p1-25f` | 26.12.2026, `ddf6de0` |
| 26 | [issue-p1-26-attachments-report.md](issue-p1-26-attachments-report.md) | [#26](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/26) | Реестр ожидаемых файлов и отчёт «чаты с вложенными файлами» (`attachments.jsonl`/`.md`) | `issue-p1-26a` … `issue-p1-26c` | 26.12.2026, `29328bd` |
| 27 | [issue-p1-27-attach-local-files.md](issue-p1-27-attach-local-files.md) | [#27](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/27) | `attach --file/--files-dir`: локальные файлы по реестру + фикс `attachments_hash` | `issue-p1-27a` … `issue-p1-27d` | 26.12.2026, `29328bd` |
| 28 | [issue-p1-28-legacy-cleanup.md](issue-p1-28-legacy-cleanup.md) | [#28](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/28) | Чистка легаси: мёртвый CSS/JS, `chat_id`, `localStorage`, `DirSource`, `<title>`, роль `assistant` | `issue-p1-28a` … `issue-p1-28g`, `guard-dirsource-unpacked` | 26.12.2026, `e7d9ae7` |
| 29 | [issue-p1-29-message-rail.md](issue-p1-29-message-rail.md) | [#29](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/29) | Перемотка по сообщениям (rail как в веб-чате DeepSeek): тики, панель превью, клик-скролл | `issue-p1-29a` … `issue-p1-29e` | 26.12.2026, `6c2f584` |
| 30 | [issue-p1-30-rail-hover.md](issue-p1-30-rail-hover.md) | [#30](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/30) | Перемотка: панель по наведению (не пропадает при переходе курсора), без нативного тултипа, лента в экран | `issue-p1-30a` … `issue-p1-30c` | 26.12.2026, `2e3b190` |
| 31 | [issue-p1-31-rail-panel-rows.md](issue-p1-31-rail-panel-rows.md) | [#31](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/31) | Перемотка: панель не сжимает пункты (~9 строк + прокрутка) и показывает подсказку `title` | `issue-p1-31a` … `issue-p1-31c` | 26.12.2026, `f9fa8cd` |
| 32 | [issue-p1-32-rail-window.md](issue-p1-32-rail-window.md) | [#32](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/32) | Перемотка: лента тиков показывает окно ~9 сообщений вокруг текущего (а не сплошную полосу из 388) | `issue-p1-32a` … `issue-p1-32c` | 26.12.2026, `479d2f5` |

## Статус на 26.12.2026

Открытых issue нет. Закрыто 32 issue (P0: 01–07, P1: 08–32).
`node tests/run-tests.js` → **115 passed, 0 failed** (16 guard + 99 приёмочных).

Зеркалированы в GitHub: [it255ru/DeepSeek_Export_Viewer issues #1–#32](https://github.com/it255ru/DeepSeek_Export_Viewer/issues?q=is%3Aissue)
(метки `P0` — #1–#7, `P1` — #8–#32). Локальные файлы в `issues/` — источник правды
для формулировок и критериев приёмки; при закрытии issue закрывается и GitHub-запись.

После закрытия issue его файл остаётся в `issues/` со строкой `Статус` в шапке,
строка переносится в таблицу «Закрытые», а тесты с `id` этого issue остаются
в `tests/` как регрессионные. Файлы закрытых issue не удаляются.
