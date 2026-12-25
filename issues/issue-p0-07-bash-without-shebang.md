# issue-p0-07 — Bash-скрипт без shebang не распознаётся

| | |
|---|---|
| GitHub | [#7](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/7) |
| Статус | ✅ Закрыт 25.12.2026, коммит `5ea0f93` |
| Важность | **P0** — ломает отображение диалогов (заявленная в docs поддержка bash не работает) |
| Компонент | `data.html`: `extractBashScripts()` (стр. 1502–1607), `isBashLine()` (1465–1499) |
| Тесты | `tests/parsers.test.js` → `issue-p0-07` |

## Проблема

`docs.md` обещает автоопределение Bash, но блок без shebang остаётся обычным текстом:

```
вход:  echo $HOME
       cd /tmp && ls
       export PATH=$PATH:/usr/bin
выход: <p>echo $HOME<br>cd /tmp && ls<br>export PATH=$PATH:/usr/bin</p>
```

В реальных ответах ассистента команды почти всегда идут без `#!/bin/bash`, поэтому вся «bash-подсветка» на практике не срабатывает.

## Причина

В `extractBashScripts()` (стр. 1514) скрипт стартует **только** по shebang:
```js
if (trimmed.match(/^#!.*\b(bash|sh|zsh)\b/)) { ...; inScript = true; scriptConfidence = 5; continue; }
```
Ветки «начать блок по `isBashLine(line)`» нет вообще — при `inScript === false` любая строка просто уходит в текст (стр. 1590–1592). Механизм уверенности (`scriptConfidence`) при этом уже написан.

## Как исправить

1. Добавить старт без shebang:
   ```js
   if (!inScript && isBashLine(line) && !isYamlLine(line) && !isPythonLine(line)) {
       inScript = true;
       scriptLines = [line];
       scriptConfidence = 1;
       continue;
   }
   ```
2. Порог вывода для блока без shebang — `scriptConfidence >= 3 && scriptLines.length >= 3` (как уже сделано в `extractBashScripts`); для shebang-блоков оставить текущие условия.
3. Учитывать порядок конвейера: `extractBashScripts` вызывается после PowerShell/Python/YAML (см. `processTextForBash`, стр. 1641), поэтому риск перехвата ниже; после фиксов issue-p0-01/02/03 ложных срабатываний станет ещё меньше.
4. `isBashLine()` (стр. 1474) содержит `^\s*#(?!\!).*$` (любой комментарий) — при старте без shebang одна строка-комментарий не должна давать блок: порог в 3 строки это закрывает.

## Impact

- Команды и скрипты в ответах ассистента подсвечиваются как bash — как и обещает документация.
- Пользователь быстрее отличает команды от текста (визуальный блок + копирование без «перемешивания» с прозой).
- Shebang-скрипты продолжают работать как раньше (регрессий нет).

## Критерий приёмки

- [x] `node tests/run-tests.js issue-p0-07` — зелёный.
- [x] `node tests/run-tests.js guard-` — зелёный.
- [x] Ручная проверка: текст из трёх строк прозы с `#` не превращается в bash-блок.
