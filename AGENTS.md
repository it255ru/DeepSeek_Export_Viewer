# AGENTS.md — требования к работе над DeepSeek Export Viewer

## Что это за проект

Просмотрщик выгрузки диалогов DeepSeek (**DeepSeek-V4.1-Flash-1214**,
`export_format_version: 3`); дополнительно поддерживается старый формат ChatGPT-экспорта
(`conversations.json` со `mapping`) через `convert.py`. Без сервера, без сборки, без
npm/pip-зависимостей.

```
archives.py           # data/*.zip -> data/meta/, data/chanks/, data/share/ (scan, duplicates, attachments, export, share, attach)
convert.py            # conversations.json -> data_###.js (чанки) + data.js
data.html             # весь фронтенд: CSS + инлайн-скрипт + разметка
data/                 # архивы выгрузки DeepSeek (содержимое НЕ коммитится, в git только .gitkeep)
docs/CONTRIBUTING.md  # как сопровождать проект (для разработчиков и агентов)
docs/adr/             # архитектурные решения (ADR): NNNN-<тема>.md
issues/               # реестр задач: issue-<p0|p1>-<NN>-<slug>.md + README.md (индекс)
tests/                # Node-тесты без зависимостей: node tests/run-tests.js
images/, README.md, docs.md, CHANGELOG.md, LICENSE
```

Поток данных: `data/*.zip` → `archives.py export` → `data/chanks/data_###.js`
(`var jsonData = [...];`) → `data.html` (кнопки «📂 Открыть» / «🧩 Файлы», чтение через
`FileReader`). Подробная карта, контракты и рецепты правок — в `docs/CONTRIBUTING.md`.

## Запуск и проверка

```bash
# приложение (по умолчанию: data/conversations.json -> data/data.js + data/chanks)
python3 convert.py --chunk-size 1
# открыть data.html в браузере (Chromium; для папки используется webkitdirectory)

# тесты (Node >= 18, проверено на v20.20.2)
node tests/run-tests.js              # все тесты
node tests/run-tests.js issue-p0-01  # фильтр по id
node tests/run-tests.js guard-       # только регрессионные
```

Архивы выгрузки DeepSeek (zip с `conversations.json`) складывайте в `data/` — каталог
целиком в `.gitignore` (в репозитории только `data/.gitkeep`). Пример работы с архивом
из `data/`:

```bash
unzip -o data/<архив>.zip conversations.json -d data/
python3 convert.py --chunk-size 1
```

Метаданные архивов и отчёт по дублям (ADR-0001):

```bash
python3 archives.py scan        # -> data/meta/archives.json, data/meta/chats.jsonl
python3 archives.py duplicates  # -> data/meta/duplicates.md
python3 archives.py export      # -> data/chanks/data_###.js + index.json (инкрементально)
python3 archives.py export --rebuild   # полная пересборка
python3 archives.py share <url>        # публичная share-ссылка -> data/share/<id>/ (файлы + meta.json)
python3 archives.py attach <share_id>  # прикрепить файлы к чату -> data/chanks/attachments.json
python3 archives.py attach --file <файл> --title <заголовок>   # локальный файл (скачанный вручную)
python3 archives.py attachments # реестр ожидаемых файлов + отчёт (data/meta/attachments.jsonl/md)
```

Красные тесты — это открытые issue (см. `issues/README.md`). Зелёные `guard-*` — уже
корректное поведение, ломать их нельзя.

CI: `.github/workflows/tests.yml` (GitHub Actions, Node 20, `push`/`pull_request`/`workflow_dispatch`).
Шаг `node tests/run-tests.js guard-` — блокирующий (регрессии ломают сборку), шаг
`node tests/run-tests.js issue-` — информационный (красные тесты = ещё открытые issue,
не валит main), сводка пишется в Job Summary через `--markdown`, плюс проверка
`python3 -m py_compile convert.py`.

## Жёсткие правила

1. **Тесты обязательны.** Любое изменение поведения `data.html`/`convert.py` сопровождается
   тестом в `tests/`:
   - исправление issue → тест с `id` этого issue должен стать зелёным (он уже есть, если
     issue создан по процессу ниже);
   - новая функциональность → новый `guard-*` тест.
   Тест пишется до правки и должен падать на старом коде.
2. **Никаких новых зависимостей.** Запрещено добавлять `package.json`-зависимости, `npm install`,
   `pip install`, сборщики (webpack/vite), транспиляторы. Разрешены только CDN, уже подключённые
   в `data.html`: Prism.js 1.29.0 (+ языковые компоненты), JSZip 3.10.1. Тестовые файлы —
   только модули Node (`assert`, `fs`, `path`) и собственный мини-DOM `tests/minidom.js`.
3. **Стиль `data.html`:** ES5 — `var`, `function`, без `let/const`, стрелочных функций, классов,
   шаблонных строк; отступ 2 пробела в разметке и 6 пробелов в `<style>`/`<script>` (как сейчас);
   комментарии и весь UI-текст — на русском. Не переводить существующие сообщения на английский.
4. **Формат данных неизменен:** чанк — это файл с `var jsonData = [...];`, массив диалогов;
   `convert.py` сохраняет CLI (`--input`, `--output`, `--chunk-size`, `--chunks-dir`), имена
   `data_###.js` и сортировку «новые сначала». Значения по умолчанию — внутри `data/`
   (`data/conversations.json`, `data/data.js`, `data/chanks`); недостающие каталоги для
   `--output` и `--chunks-dir` создаются автоматически. Любое изменение CLI или дефолтов →
   обновить `README.md` и `docs.md` в той же правке.
5. **Обратная совместимость:** старые чанки, сконвертированные прежними версиями, должны
   открываться; формат `conversations.json` не менять.
6. **DOM-идентификаторы и разметка:** не удалять/не переименовывать существующие `id`
   (`sidebar-list`, `sidebar-search`, `sidebar-status`, `root`, `workspace`, `empty-state`,
   `chunks-picker`, `chunks-picker-files`, `export-menu`, `modal`, …) без обновления
   `tests/ui.test.js` и `docs.md`. Тесты ищут элементы по `id` и классам.
7. **Безопасность:** пользовательский текст экранируется (`escapeHtml`/`parseMarkdownText`);
   не вставлять данные из `conversations.json` в `innerHTML` без экранирования. Внешние
   ссылки — только `http/https/mailto`.
8. **Работает офлайн (частично):** без CDN должны продолжать работать просмотр и экспорт
   в Markdown; отсутствие Prism/JSZip не должно ломать страницу (проверки `window.Prism`,
   `window.JSZip` уже есть — сохранять их).
9. Не коммитить в репозиторий `conversations.json`, `chanks/`, `data.js`, `examples/` и
   содержимое `data/` (архивы выгрузки DeepSeek) — всё это в `.gitignore`; в `data/`
   отслеживается только `data/.gitkeep`. Каталог `data/` — штатное место для архивов
   выгрузки и распакованных `conversations.json`.
10. **Issue-файлы не удаляются:** закрытый issue остаётся в `issues/` со строкой `Статус`
    в шапке (дата и коммит фикса) и строкой в разделе «Закрытые» `issues/README.md`.
    Согласованность реестра проверяет тест `guard-issues-registry`.

## Тесты: как устроены и как добавлять

- `tests/minidom.js` — мини-DOM (элементы, классы, `style`, `querySelectorAll('.class')`,
  `textContent`/`innerHTML`, события). Расширять по необходимости, не заменять на jsdom.
- `tests/load-app.js` — читает `data.html`, вытаскивает инлайн-`<script>` (единственный
  `<script>` без атрибутов) и исполняет его через `new Function` с подставленными
  `document/window/localStorage`. Экспортируемые имена — в массиве `EXPORTS`;
  при добавлении нового тестируемого имени дополнить его.
- `tests/parsers.test.js` — конвейер разбора (`parseContent`, экстракторы кода/YAML/диаграмм,
  `getConversationMessages`, `parseChunkContent`).
- `tests/ui.test.js` — UI-логика (сайдбар, статус, рендер диалога, экспорт) + статические
  проверки (`innerHTML +=`, дубли CSS-селекторов, мёртвые символы).
- `tests/run-tests.js` — раннер: `node tests/run-tests.js [фильтр]`, код возврата 1 при падении.

Формат теста:
```js
{ id: 'issue-p0-01', name: 'что проверяем', run() { /* assert(...) */ } }
```
`id`: `issue-<p0|p1>-<NN>[(буква)]` для тестов-приёмок, `guard-<область>` для регрессий.
Обязательно осмысленное сообщение в `assert` (что именно получено).

## Процесс работы с issue

1. Дефект/задача заводится файлом `issues/issue-<p0|p1>-<NN>-<slug>.md` (латиница, kebab-case).
   Обязательные разделы: **Проблема** (с примером входа/выхода), **Причина** (файл + строки),
   **Как исправить** (план, при необходимости сниппет), **Impact** (выгода: что улучшится
   у пользователя/в поддержке), **Критерий приёмки** (какие тесты/ручные проверки).
2. Сразу добавляется красный тест(ы) с `id` issue и строка в `issues/README.md`.
3. Исправление: правка кода → `node tests/run-tests.js` полностью зелёный (для закрываемого
   issue и все `guard-*`) → проверка вручную в браузере (открыть `data.html`, загрузить
   чанки) → запись в `CHANGELOG.md` → issue закрывается: файл **остаётся** в `issues/`
   и получает в шапку строку `Статус` (дата + коммит фикса), строка переносится в раздел
   «Закрытые» в `issues/README.md`, GitHub-issue закрывается, тесты с его `id` остаются
   в `tests/` как регрессионные. Файлы issue не удалять.
4. Один issue = одна логическая правка. Не смешивать P0 и рефакторинг в одной правке.
5. Issues зеркалируются в GitHub: `it255ru/DeepSeek_Export_Viewer`, метки `P0`/`P1`
   (сейчас заведены #1–#30, все закрыты).
   Заголовок там — `<P0-01>: <текст из H1>`, тело — файл без первой строки-H1.
   Локальные `issues/*.md` — источник правды по формулировкам и критериям приёмки;
   при закрытии закрывать и GitHub-issue (и наоборот).

## Definition of Done

- [ ] Код изменён минимально и в стиле проекта (ES5 в `data.html`).
- [ ] `node tests/run-tests.js` — все тесты зелёные (0 failed).
- [ ] Новые/изменённые тесты покрывают новое поведение; `guard-*` не изменены без причины.
- [ ] Ручная проверка в браузере: `data.html` открывается, чанки грузятся, диалог рендерится,
      экспорт работает.
- [ ] `CHANGELOG.md` обновлён; при изменении поведения/CLI — `README.md` и `docs.md`.
- [ ] Формат чанков и внешние контракты не изменены (или изменение описано в issue).

## Известные договорённости

- Опечатка `data.hml` в `README.md`/`docs.md` — историческая; правильное имя файла `data.html`.
  Исправлять при любом касании этих документов (не является отдельным issue).
- `<title>` в `data.html` — «DeepSeek Export Viewer» (был «ChatGPT Data Export»; переименован в P1-28).
- Сортировка диалогов в сайдбаре и экспорте — по номеру чанка (после `convert.py` это
  «новые сначала»).
- «Один диалог = один чанк» (`--chunk-size 1`) — рекомендуемый и подразумеваемый UI режим:
  метаданные сайдбара берутся из `data[0]` каждого чанка.
- P2-дефекты (санитайзинг URL, ветвящиеся диалоги, `data.js` в UI) пока не заведены в issue;
  при работе над ними — сначала issue + красный тест.
- Архитектурные решения (форматы данных, инструменты, схема хранения) фиксируются в ADR:
  `docs/adr/NNNN-<тема>.md` (контекст → решение → последствия → открытые вопросы). Пример:
  `docs/adr/0001-data-archives-metadata-and-duplicates.md` — чтение архивов выгрузки из `data/`,
  метаданные и поиск дублей чатов.
