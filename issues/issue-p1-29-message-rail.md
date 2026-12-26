# issue-p1-29 — Перемотка по сообщениям (rail как в веб-чате DeepSeek)

| | |
|---|---|
| GitHub | [#29](https://github.com/it255ru/DeepSeek_Export_Viewer/issues/29) |
| Статус | ✅ Закрыт 26.12.2026, коммит `6c2f584` |
| Важность | **P1** — навигация по длинным диалогам |
| Компонент | `data.html` (разметка, CSS, JS), `tests/load-app.js` (`EXPORTS`), `tests/ui.test.js` |
| Тесты | `issue-p1-29a` … `issue-p1-29e` |

## Проблема

В веб-чате DeepSeek справа от переписки есть вертикальная лента-«перемотка»: по тику на
сообщение (активный — синий и длиннее), при наведении — панель с превью сообщений, клик
перематывает к нужному сообщению. Во вьюере `data.html` такого нет: чтобы попасть к
середине длинного диалога (в реальных чатах до 36–44 сообщений, а с размышлениями и
источниками блоки ещё длиннее), приходится долго крутить колесо; кнопка «↑» возвращает
только в начало.

## Причина

Вьюер рендерит сообщения в `#root` (`renderConversation` → `.timeline` →
`.timeline-item`), но у сообщений нет якорей (`id`), нет ленты навигации и обработчика
позиции скролла (кроме кнопки «↑» в `setupScrollTop`).

## Как исправить

1. **Якоря сообщений**: в `renderConversation` каждому `.timeline-item` ставить
   `id = 'msg-<convKey>-<j>'` (`convKey = conversation.id || 'c' + indexInChunk`).
2. **Лента (rail)**: в разметку `#main` добавить `<div id="message-rail"
   class="message-rail"></div>` (справа, по центру, `position: absolute`; `#main` —
   `position: relative`). Внутри — тики `.rail-tick` (по одному на сообщение) и панель
   `.rail-panel` со строками `.rail-panel-item` (превью). Панель показывается по
   CSS-наведению (`.message-rail:hover .rail-panel { display: flex; }`), активный тик и
   строка выделяются классом `active` (синий, тик длиннее) — как в DeepSeek.
3. **JS** (ES5, без зависимостей):
   - `messagePreviewText(text)` — превью: убрать блоки кода ```…``` и markdown-символы,
     схлопнуть пробелы, обрезать до 60 символов с «…»; пустое → `(пустое сообщение)`;
   - `buildRailItems(conversations)` — плоский список `{id, index, author, preview}` по всем
     сообщениям отображаемых диалогов (через `getConversationMessages`);
   - `renderMessageRail(conversations)` — строит тики и панель, показывает ленту
     (`.show`), сбрасывает активный на 0; при пустом списке — прячет;
   - `setRailActive(index)` — переключает класс `active` у тика и строки панели;
   - `scrollToMessage(index)` — плавный скролл `#workspace` к якорю (по
     `getBoundingClientRect`), затем `setRailActive`;
   - `updateRailActive()` + `setupMessageRail()` — делегированный клик по ленте/панели и
     обновление активного тика при скролле `#workspace` (порог 80px от верха);
   - вызовы: `renderChunk` → `renderMessageRail(conversations)`, `init` →
     `setupMessageRail()`.
4. Экспортировать новые функции в `tests/load-app.js` (`EXPORTS`) и покрыть тестами
   (`messagePreviewText`, `buildRailItems`, `renderMessageRail`/`setRailActive`/`scrollToMessage`
   — на мини-DOM, где `getBoundingClientRect` отсутствует и скролл деградирует до
   переключения активного).
5. Документация: `README.md` (возможности вьюера), `docs.md` (интерфейс: «Перемотка по
   сообщениям»), `CHANGELOG.md`.

## Impact

- Длинный диалог листается одним кликом: видно структуру (сколько сообщений, где вопросы
  пользователя и где ответы), наведение показывает превью, клик перематывает.
- Активный тик подсвечивается по мере прокрутки — понятно, где находишься.
- Ничего не ломает: лента — отдельный слой `#message-rail`, чанки и `archives.py` не
  меняются; при одном сообщении/пустом чанке лента скрыта.
- Новых зависимостей нет (CSS + ES5), работает офлайн (в отличие от CDN-подсветки).

## Критерий приёмки

- [x] `issue-p1-29a`: `messagePreviewText` схлопывает разметку/пробелы, убирает блоки кода,
      обрезает длинный текст до 60 символов с «…», пустой → `(пустое сообщение)`.
- [x] `issue-p1-29b`: `buildRailItems` возвращает элементы по всем сообщениям всех диалогов
      чанка: `id` (`msg-<convId>-<j>`), `index`, `author` (`user`/`assistant`), `preview`.
- [x] `issue-p1-29c`: `renderConversation` ставит `id` якоря на `.timeline-item`;
      `renderMessageRail` создаёт по тику и строке панели на сообщение и показывает ленту.
- [x] `issue-p1-29d`: `setRailActive`/`scrollToMessage` переключают класс `active` у тика и
      строки панели (без ошибок при отсутствии геометрии — мини-DOM).
- [x] `issue-p1-29e`: пустой список сообщений — лента скрыта (`.show` снят), тиков нет.
- [x] `node tests/run-tests.js` — все тесты зелёные; проверено на реальном чанке
      (`data_089.js`, 2 сообщения; и на диалоге с большим числом сообщений).
