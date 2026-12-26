'use strict';

// HTTP-заглушка для тестов `archives.py share` (issue P1-24): тесты не выходят в сеть.
// Запуск: node share-stub.js <файл-с-портом> <файл-с-маршрутами.json> <файл-лога-запросов>
// Маршруты: { "/путь?query": { status, headers, body } | { status, headers, body_base64 } }.

const http = require('http');
const fs = require('fs');

const portFile = process.argv[2];
const routesFile = process.argv[3];
const logFile = process.argv[4];
const routes = JSON.parse(fs.readFileSync(routesFile, 'utf8'));

const server = http.createServer(function(req, res) {
  if (logFile) {
    fs.appendFileSync(logFile, req.method + ' ' + req.url + '\n');
  }
  const route = routes[req.url];
  if (!route) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('not found: ' + req.url);
    return;
  }
  const headers = Object.assign({ 'Content-Type': 'application/octet-stream' }, route.headers || {});
  res.writeHead(route.status || 200, headers);
  if (route.body_base64) {
    res.end(Buffer.from(route.body_base64, 'base64'));
  } else {
    res.end(route.body === undefined ? '' : String(route.body));
  }
});

server.listen(0, '127.0.0.1', function() {
  fs.writeFileSync(portFile, String(server.address().port));
});

process.on('SIGTERM', function() {
  server.close(function() { process.exit(0); });
});
