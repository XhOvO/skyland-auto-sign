#!/usr/bin/env python3
"""把 Auto Sign 的运行日志整理成一条适合 QQ 推送的短文。

用法：python tools/notify_body.py sign.log <outcome> <run_number>
输出：第一行是状态头，后面每个账号一行签到结果。
"""

import re
import sys

MAX_LEN = 600

PREFIX_RE = re.compile(
    r'^\d{4}-\d{2}-\d{2}[ T][\d:,.]+\s*-\s*\S+\s*-\s*[A-Z]+\s*-\s*(?P<msg>.*)$'
)

WRAPPERS = (("[[", "]]"), ("['", "']"), ('["', '"]'), ("[", "]"), ("'", "'"), ('"', '"'))


def clean(line: str) -> str:
    """去掉日志前缀和 python 列表/字符串 repr 的外层包装。"""
    match = PREFIX_RE.match(line)
    text = (match.group("msg") if match else line).strip()

    changed = True
    while changed:
        changed = False
        for left, right in WRAPPERS:
            if len(text) > len(left) + len(right) and text.startswith(left) and text.endswith(right):
                text = text[len(left) : -len(right)].strip()
                changed = True
    return text


def build(log_path: str, outcome: str, run_number: str) -> str:
    try:
        with open(log_path, encoding="utf-8", errors="replace") as fh:
            raw = fh.read().splitlines()
    except OSError:
        raw = []

    accounts: list[str] = []
    fallback: list[str] = []
    for line in raw:
        if "算出签名" in line:  # 每个账号都会打印一次的调试噪声
            continue
        text = clean(line)
        if not text:
            continue
        if "签到" in text:
            accounts.append(text)
        elif "success" in text.lower() or "失败" in text:
            fallback.append(text)

    icon = "✅" if outcome == "success" else "❌"
    header = f"{icon} Auto Sign {outcome} · 第 {run_number} 次运行"

    if accounts:
        body = "\n".join(accounts)
    elif fallback:
        body = "\n".join(fallback[-3:])
    else:
        body = "(日志中没有签到结果)"

    message = f"{header}\n{body}"
    if len(message) > MAX_LEN:
        message = message[:MAX_LEN] + "…"
    return message


if __name__ == "__main__":
    if len(sys.argv) < 4:
        sys.exit("用法: python tools/notify_body.py <log> <outcome> <run_number>")
    # 显式按 UTF-8 输出，避免 Windows 控制台默认 GBK 导致 emoji 编码失败
    sys.stdout.buffer.write((build(sys.argv[1], sys.argv[2], sys.argv[3]) + "\n").encode("utf-8"))
