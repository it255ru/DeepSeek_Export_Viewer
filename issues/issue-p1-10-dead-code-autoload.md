# issue-p1-10 — Мёртвый код загрузки по URL и недоделанная автозагрузка из `chanks/`

| | |
|---|---|
| GitHub | [#10](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/10) |
| Статус | ✅ Закрыт 25.12.2026, коммит `5ea0f93` |
| Важность | **P1** — поддерживаемость / незавершённая функция |
| Компонент | `data.html`: `discoverChunks()` (2223), `buildSidebarFromIndexes()` (2041), `loadChunkMetaByIndex()` (1994), `enforceChunkWindow()` (2328), `removeChunkFromDom()` (2317), `downloadCurrentChunkZip()` (2507), `buildChunkUrls()` (2149), `chunksDir` (1852, 2153–2177), `localStorage.getItem('chunksDir')` (2622) |
| Тесты | `tests/ui.test.js` → `issue-p1-10` |

## Проблема

В файле ~150 строк функционала, который «висит в воздухе»:

| Символ | Вхождений в файле | Статус |
|---|---|---|
| `discoverChunks` | 1 | определение, не вызывается |
| `buildSidebarFromIndexes` | 1 | определение, не вызывается |
| `loadChunkMetaByIndex` | 2 | вызывается только из мёртвой `buildSidebarFromIndexes` |
| `enforceChunkWindow` | 1 | определение, не вызывается |
| `removeChunkFromDom` | 2 | вызывается только из мёртвой `enforceChunkWindow` |
| `downloadCurrentChunkZip` | 1 | определение, не привязано к кнопке меню |
| `buildChunkUrls` | 2 | вызывается только в ветке `fileChunks == null`, которая недостижима (кнопки всегда заполняют `fileChunks`) |
| `localStorage.getItem('chunksDir')` | 1 | читается (2622), но `setItem('chunksDir', …)` нет нигде |

Итог: `chunksDir`, «абсолютные/относительные URL» и `discoverChunks()` существуют, но автозагрузка папки `chanks/` рядом с `data.html` не работает — код недоделан. Пользователь каждый раз вынужден вручную выбирать папку.

Тест-приёмка формализует «нет мёртвых символов»: каждый из перечисленных символов либо отсутствует (удалён), либо имеет ≥ 2 вхождений (определение + реальный вызов). Плюс: если `chunksDir` читается из `localStorage`, он должен и записываться.

## Причина

Функционал «дозагрузка чанков при скролле» и «автоподхват папки по URL» был заменён ручным выбором файлов (`handleChunkFileList`), но старый код не вычистили: `displayedChunks`, `totalChunks`, `buildChunkUrls`, `discoverChunks` остались.

## Как исправить (на выбор)

**Вариант A — удалить (рекомендуется, если автозагрузка не нужна):**
- удалить `discoverChunks`, `buildSidebarFromIndexes`, `loadChunkMetaByIndex`, `enforceChunkWindow`, `removeChunkFromDom`, `downloadCurrentChunkZip`;
- удалить `buildChunkUrls`, `chunksDir`, `normalizeChunksDir`, чтение `localStorage.getItem('chunksDir')`, ветку URL в `loadChunkFile` (оставить только `FileReader`), `loadChunkFromUrl`/`loadChunkFromFile` упростить;
- `displayedChunks` можно заменить на `currentChunkIndex` там, где он используется как «текущий чанк».

**Вариант B — доделать автозагрузку:**
- в `handleChunkFileList`/`setupControls` сохранять `localStorage.setItem('chunksDir', chunksDir)`;
- в `init()` вызывать `discoverChunks()` → `buildSidebarFromIndexes(total)` и грузить первый чанк без выбора папки;
- продумать поведение для `file://` (Chrome блокирует `<script src>` на file:// в некоторых версиях) и оставить кнопку «Открыть» как фолбэк;
- привязать `downloadCurrentChunkZip` к пункту меню «Текущий чанк в zip» либо удалить его.

В обоих вариантах формат чанков (`var jsonData = [...]`) и публичное поведение кнопок «Открыть»/«Файлы» не меняются.

## Impact

- Минус ~150 строк неработающего кода → проще поддерживать и читать `data.html` (2767 строк сейчас).
- Снимается путаница «почему есть `chunksDir`, но он ничего не делает».
- Если выбран вариант B: пользователь может открыть `data.html` и сразу читать диалоги из `chanks/`, без выбора папки на каждый запуск (экономия 3–5 кликов на сессию).

## Критерий приёмки

- [x] `node tests/run-tests.js issue-p1-10` — зелёный (нет одиночных «мёртвых» символов; `chunksDir` не читается без записи).
- [x] `node tests/run-tests.js guard-` — зелёный.
- [x] Ручная проверка: выбор папки/файлов работает как раньше.
