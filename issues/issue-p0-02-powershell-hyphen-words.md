# issue-p0-02 — Дефисные латинские слова превращаются в PowerShell-код-блок

| | |
|---|---|
| GitHub | [#2](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/2) |
| Статус | ✅ Закрыт 25.12.2026, коммит `5ea0f93` |
| Важность | **P0** — ломает отображение диалогов |
| Компонент | `data.html`: `isPowerShellLine()` (стр. 1333–1359), `extractPowerShellBlocks()` (1362–1462), `processTextWithDiagrams()` (1610) |
| Тесты | `tests/parsers.test.js` → `issue-p0-02` |

## Проблема

Любые две и более строки, содержащие дефисные латинские слова, принимаются за PowerShell и рисуются блоком кода:

```
вход:  state-of-the-art
       well-known
       full-text-search
выход: <pre class="language-powershell"><code class="language-powershell">state-of-the-art
       well-known
       full-text-search</code></pre>
```

## Причина

В списке триггеров `isPowerShellLine()` (стр. 1348) есть общее правило `/\b-([A-Za-z]+)\b/` — «есть параметр вида `-Name`». Оно ложно срабатывает на любом английском составном слове (`state-of-the-art`, `full-text`, `e-mail`), на markdown-заголовке с дефисом, на фрагментах URL. PowerShell-детектор запускается первым в `processTextWithDiagrams()`, поэтому перехватывает текст раньше всех остальных эвристик.

## Как исправить

1. Убрать общее правило `/\b-([A-Za-z]+)\b/` из триггеров.
2. Оставить/усилить «настоящие» признаки PowerShell:
   - командлеты `Verb-Noun` из списка (стр. 1347: `Get-|Set-|New-|Remove-|...`);
   - переменные `$var` в начале строки (стр. 1343);
   - `param(`, `function`, управляющие конструкции (стр. 1344–1346);
   - сравнения `-eq/-ne/-like/-match` (стр. 1349–1350);
   - конвейеры `| Select-|Where-|ForEach-|Out-` (стр. 1351).
3. Поднять порог уверенности: считать блок PowerShell только при `psConfidence >= 3` (сейчас `>= 2`) и наличии хотя бы одной строки с командлетом или `$var`.
4. Требовать, чтобы строка-параметр `-Name value` засчитывалась только если в блоке уже есть строка PowerShell-«ядра».

## Impact

- Англоязычные тексты про «state-of-the-art», «full-text-search», «well-known» перестают выглядеть как код.
- Меньше ложных `<pre>` и работы для Prism — быстрее рендер длинных сообщений.
- Повышается точность определения PowerShell для настоящих скриптов (меньше «случайных» попаданий).

## Критерий приёмки

- [x] `node tests/run-tests.js issue-p0-02` — зелёный.
- [x] `node tests/run-tests.js guard-` — зелёный.
- [x] Проверить вручную: скрипт `Get-ChildItem -Path C:\ | Select-Object Name` по-прежнему в `<pre class="language-powershell">`.
