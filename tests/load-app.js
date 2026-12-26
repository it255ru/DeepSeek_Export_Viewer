'use strict';

// Загружает инлайн-скрипт из data.html в Node-контекст с мини-DOM.
// Позволяет тестировать реальный код приложения без браузера и без сборки.

const fs = require('fs');
const path = require('path');
const { createMiniDom } = require('./minidom');

const HTML_PATH = path.join(__dirname, '..', 'data.html');

// Имена, которые отдаём наружу для тестов.
const EXPORTS = [
  'parseContent',
  'parseMarkdown',
  'parseMarkdownText',
  'extractYamlBlocks',
  'extractBashScripts',
  'extractPowerShellBlocks',
  'extractPythonCode',
  'extractAsciiDiagrams',
  'getConversationMessages',
  'escapeHtml',
  'escapeMd',
  'conversationToMarkdown',
  'chunkToMarkdown',
  'renderConversation',
  'buildSidebarList',
  'filterSidebar',
  'setActiveSidebar',
  'setStatus',
  'setProgress',
  'updateButtons',
  'setupControls',
  'init',
  'sanitizeFileName',
  'parseChunkContent',
  'formatDate',
  'formatDateParts',
  'formatFileSize',
  'parseAttachmentsIndex',
  'attachmentsHtml',
  'messagePreviewText',
  'buildRailItems',
  'renderMessageRail',
  'setRailActive',
  'scrollToMessage',
  'openRailPanel',
  'hideRailPanel',
  'scheduleRailPanelClose',
  'setupMessageRail',
  'shortenTitle'
];

function readHtml() {
  return fs.readFileSync(HTML_PATH, 'utf8');
}

// Инлайн-скрипт — единственный <script> без атрибутов.
function extractInlineScript(html) {
  const m = html.match(/<script>([\s\S]*?)<\/script>/);
  if (!m) throw new Error('В data.html не найден инлайн-скрипт');
  return m[1];
}

function loadApp() {
  const html = readHtml();
  const source = extractInlineScript(html);
  const dom = createMiniDom(html);

  const tail = '\nreturn { ' + EXPORTS.join(', ') + ', ' +
    '__state: function() { return { statusLabel: statusLabel, sidebarStatus: sidebarStatus, ' +
    'sidebarList: sidebarList, sidebarSearch: sidebarSearch, chunkMeta: chunkMeta, ' +
    'displayedChunks: displayedChunks, allConversations: allConversations, totalChunks: totalChunks }; } };';

  const factory = new Function('document', 'window', 'console', source + tail);
  const api = factory(dom.document, dom.window, console);

  return { api, dom, html, source };
}

module.exports = { loadApp, readHtml, extractInlineScript, HTML_PATH };
