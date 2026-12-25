#!/usr/bin/env python3
"""
Конвертер экспорта DeepSeek в data.js и чанки data_###.js.

По умолчанию читает data/conversations.json, пишет data/data.js и чанки в data/chanks.
Запуск:
  python convert.py
  python convert.py --chunk-size 1
  python convert.py --input conversations.json --output data.js --chunks-dir chanks
"""

import json
import os
import argparse

# Получаем путь к директории скрипта
script_dir = os.path.dirname(os.path.abspath(__file__))

# Рабочая папка по умолчанию — data/ (её содержимое не коммитится, см. .gitignore)
DEFAULT_JSON = os.path.join('data', 'conversations.json')
DEFAULT_JS = os.path.join('data', 'data.js')
DEFAULT_CHUNKS_DIR = os.path.join('data', 'chanks')
DEFAULT_CHUNK_SIZE = 50

def rel_path(path):
    """Путь относительно каталога скрипта — для читаемых сообщений."""
    try:
        return os.path.relpath(path, script_dir)
    except ValueError:
        return path

def write_js_file(output_path, data):
    parent = os.path.dirname(output_path)
    if parent:
        os.makedirs(parent, exist_ok=True)
    json_str = json.dumps(data, ensure_ascii=False, indent=4)
    with open(output_path, 'w', encoding='utf-8') as f:
        f.write(f'var jsonData = {json_str};\n')

def write_chunks(chunks_dir, data, chunk_size):
    if chunk_size <= 0:
        return 0

    os.makedirs(chunks_dir, exist_ok=True)
    total = len(data)
    chunks_written = 0

    for idx in range(0, total, chunk_size):
        chunk = data[idx:idx + chunk_size]
        chunk_name = f'data_{(idx // chunk_size) + 1:03d}.js'
        chunk_path = os.path.join(chunks_dir, chunk_name)
        write_js_file(chunk_path, chunk)
        chunks_written += 1

    return chunks_written

def sort_conversations(data):
    def parse_ts(item):
        ts = item.get('inserted_at') if isinstance(item, dict) else None
        return ts or ""
    return sorted(data, key=parse_ts, reverse=True)

def convert(json_path, js_path, chunk_size, chunks_dir):
    if not os.path.exists(json_path):
        print(f'Ошибка: файл {rel_path(json_path)} не найден')
        return False
    
    try:
        with open(json_path, 'r', encoding='utf-8') as f:
            data = json.load(f)

        if not isinstance(data, list):
            print('Ошибка: ожидался массив диалогов в JSON')
            return False

        # Сортируем по дате (новые сначала)
        data = sort_conversations(data)

        # Записываем основной data.js
        write_js_file(js_path, data)

        # Записываем чанки, если нужно
        chunks_written = write_chunks(chunks_dir, data, chunk_size)

        print(f'Успешно: {rel_path(json_path)} -> {rel_path(js_path)}')
        if chunk_size > 0:
            print(f'Чанки: {chunks_written} файлов в {rel_path(chunks_dir)} (размер {chunk_size})')
        return True
        
    except json.JSONDecodeError as e:
        print(f'Ошибка JSON: {e}')
        return False
    except Exception as e:
        print(f'Ошибка: {e}')
        return False

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description='Конвертер JSON в data.js и чанки')
    parser.add_argument('--input', default=DEFAULT_JSON, help='Входной JSON файл')
    parser.add_argument('--output', default=DEFAULT_JS, help='Выходной JS файл')
    parser.add_argument('--chunk-size', type=int, default=DEFAULT_CHUNK_SIZE, help='Размер чанка в диалогах (0 = без чанков)')
    parser.add_argument('--chunks-dir', default=DEFAULT_CHUNKS_DIR, help='Директория для чанков')

    args = parser.parse_args()

    json_path = os.path.join(script_dir, args.input)
    js_path = os.path.join(script_dir, args.output)
    chunks_dir = os.path.join(script_dir, args.chunks_dir)

    convert(json_path, js_path, args.chunk_size, chunks_dir)
