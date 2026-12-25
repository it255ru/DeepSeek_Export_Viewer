# issue-p1-15 — `convert.py` по умолчанию должен работать с каталогом `data/`

| | |
|---|---|
| GitHub | [#15](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/15) |
| Статус | ✅ Закрыт 25.12.2026, коммит `6060390` |
| Важность | **P1** — удобство и поддерживаемость |
| Компонент | `convert.py`: `DEFAULT_JSON`/`DEFAULT_JS`/`DEFAULT_CHUNKS_DIR` (стр. 16–18), `write_js_file()` (21), `convert()` (49), `__main__` (83) |
| Тесты | `tests/convert.test.js` → `issue-p1-15`, `issue-p1-15b`, `issue-p1-15c`, `issue-p1-15d` |

## Проблема

Архивы выгрузки DeepSeek теперь складываются в `data/` (см. `.gitignore`: `data/*`),
но `convert.py` по-прежнему ищет `conversations.json` рядом со скриптом и пишет
`data.js` и `chanks/` в корень проекта:

```
$ python3 convert.py
Ошибка: файл /.../DeepSeek_Export_Viewer-main/conversations.json не найден
```

Приходится каждый раз указывать пути явно (`--input data/conversations.json
--chunks-dir data/chanks`), а `chanks/` и `data.js` в корне захламляют рабочую копию
и требуют отдельных строк в `.gitignore`. Плюс `write_js_file()` не создаёт
родительский каталог для `--output`, поэтому `--output out/data.js` в новый каталог
падает с `FileNotFoundError`.

## Причина

```python
DEFAULT_JSON = 'conversations.json'
DEFAULT_JS = 'data.js'
DEFAULT_CHUNKS_DIR = 'chanks'
```
(стр. 16–18) и склейка с `script_dir` (стр. 92–94). Для чанков `os.makedirs` уже есть
(`write_chunks`), для `--output` — нет.

## Как исправить

1. Значения по умолчанию — внутри `data/`:
   ```python
   DEFAULT_JSON = os.path.join('data', 'conversations.json')
   DEFAULT_JS = os.path.join('data', 'data.js')
   DEFAULT_CHUNKS_DIR = os.path.join('data', 'chanks')
   ```
2. В `write_js_file()` создавать родительский каталог (`os.makedirs(parent, exist_ok=True)`),
   как уже сделано для чанков.
3. Явные `--input`/`--output`/`--chunk-size`/`--chunks-dir` работают как раньше
   (пути относительно каталога скрипта), имена чанков `data_###.js` и сортировка
   «новые сначала» не меняются.
4. В сообщениях печатать пути относительно каталога скрипта (`data/conversations.json`,
   `data/data.js`, `data/chanks`) — короче и понятнее, чем абсолютные.
5. Обновить примеры запуска в `README.md`, `docs.md`, `AGENTS.md`.

## Impact

- `data/` становится единственной рабочей папкой: распаковал архив в `data/` →
  `python3 convert.py --chunk-size 1` → чанки в `data/chanks/`; ничего указывать не нужно.
- Корень проекта остаётся чистым: `chanks/` и `data.js` там больше не появляются
  (старые строки `.gitignore` сохраняем для обратной совместимости).
- Автосоздание каталогов убирает падение при `--output out/data.js` и
  `--chunks-dir out/chanks`.
- Меньше шансов ошибиться с путями у нового пользователя: базовый сценарий из README
  работает «из коробки».

## Критерий приёмки

- [x] `issue-p1-15`: запуск без аргументов при наличии `data/conversations.json` создаёт
      `data/data.js` и `data/chanks/data_001.js`; в корне `data.js`/`chanks/` не появляются.
- [x] `issue-p1-15b`: `--chunk-size 1` → `data/chanks/data_001..003.js`, порядок «новые сначала».
- [x] `issue-p1-15c`: `--output out/sub/data.js --chunks-dir out/sub/chanks` создают каталоги.
- [x] `issue-p1-15d`: при отсутствии `data/conversations.json` сообщение содержит именно
      этот путь по умолчанию.
- [x] `guard-convert-explicit-args` — зелёный.
