#!/usr/bin/env python3
"""Cài hook ghi phiên làm việc Claude Code vào Daily note.

    python3 install.py                        tự tìm vault Obsidian
    python3 install.py --vault "/đường/dẫn"   chỉ định vault
    python3 install.py --skip ten-thu-muc     không ghi các phiên trong thư mục này (lặp lại được)
    python3 install.py --uninstall            gỡ hook
"""
import argparse
import json
import shutil
import sys
from datetime import datetime
from pathlib import Path

HOME = Path.home() / '.claude'
SCRIPT = HOME / 'hooks' / 'sc_log_session.py'
SETTINGS = HOME / 'settings.json'


def find_vaults():
    for p in (Path.home() / 'Library/Application Support/obsidian/obsidian.json',
              Path.home() / '.config/obsidian/obsidian.json'):
        if p.is_file():
            data = json.loads(p.read_text(encoding='utf-8'))
            return [v['path'] for v in data.get('vaults', {}).values() if (Path(v['path']) / '.obsidian').is_dir()]
    return []


def choose_vault(given):
    if given:
        return Path(given).expanduser().resolve()
    vaults = find_vaults()
    if len(vaults) == 1:
        return Path(vaults[0])
    if not vaults:
        sys.exit('Không tìm thấy vault. Chạy lại với --vault "/đường/dẫn/tới/vault".')
    for i, v in enumerate(vaults, 1):
        print('%d. %s' % (i, v))
    n = input('Ghi vào vault số mấy? ').strip()
    if not n.isdigit() or not 1 <= int(n) <= len(vaults):
        sys.exit('Số không hợp lệ.')
    return Path(vaults[int(n) - 1])


def load_settings():
    if not SETTINGS.exists():
        return {}
    try:
        return json.loads(SETTINGS.read_text(encoding='utf-8'))
    except ValueError:
        sys.exit('%s không phải JSON hợp lệ, chưa sửa gì.' % SETTINGS)


def save_settings(data):
    if SETTINGS.exists():
        backup = SETTINGS.with_name('settings.json.bak-' + datetime.now().strftime('%Y%m%d-%H%M%S'))
        shutil.copy2(SETTINGS, backup)
        print('Đã sao lưu cài đặt cũ:', backup)
    SETTINGS.write_text(json.dumps(data, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')


def without_ours(groups):
    out = []
    for g in groups:
        hooks = [h for h in g.get('hooks', []) if SCRIPT.name not in h.get('command', '')]
        if hooks:
            out.append(dict(g, hooks=hooks))
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--vault')
    ap.add_argument('--skip', action='append', default=[])
    ap.add_argument('--uninstall', action='store_true')
    a = ap.parse_args()
    data = load_settings()
    hooks = data.setdefault('hooks', {})
    rest = without_ours(hooks.get('SessionEnd', []))

    if a.uninstall:
        hooks['SessionEnd'] = rest
        save_settings(data)
        SCRIPT.unlink(missing_ok=True)
        print('Đã gỡ hook.')
        return

    vault = choose_vault(a.vault)
    if not (vault / '.obsidian').is_dir():
        sys.exit('%s không phải vault Obsidian.' % vault)
    SCRIPT.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(Path(__file__).with_name('log_session.py'), SCRIPT)
    (HOME / 'sc-log.json').write_text(json.dumps(
        {'vault': str(vault), 'claude': shutil.which('claude'), 'skip': a.skip}, indent=2, ensure_ascii=False),
        encoding='utf-8')
    command = '"%s" "%s"' % (sys.executable, SCRIPT)
    hooks['SessionEnd'] = rest + [{'hooks': [{'type': 'command', 'command': command, 'timeout': 10}]}]
    save_settings(data)

    print('Đã cài. Vault:', vault)
    if not shutil.which('claude'):
        print('Chú ý: không thấy lệnh claude, dòng ghi sẽ là câu yêu cầu đầu tiên thay vì bản tóm tắt.')
    if not (vault / '.obsidian/plugins/small-compounding-sync/data.json').is_file():
        print('Chú ý: plugin Small Compounding Sync chưa cài hoặc chưa kết nối trong vault này.\n'
              'Dòng vẫn được ghi vào Daily note, nhưng chưa lên app. Xem HUONG-DAN.md, mục Obsidian.')


if __name__ == '__main__':
    main()
