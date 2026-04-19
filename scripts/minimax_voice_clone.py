#!/usr/bin/env python3
"""
MiniMax 音色克隆工具 - 上传参考音频获取 voice_id
"""

import requests
import json
import sys
import os

API_KEY = "sk-cp-N8I9W4DHSk1NysFWc__RD3arsxHzd3j8I8VouM3OTr-zoJNAfBAFxsmCN2kVG33qbAqjbeEP41U72wYxx7VvzYkJv6R7bDWrahmXsSPhf7bm8Yk3sElmAdo"
BASE_URL = "https://api.minimax.chat/v1"

def upload_audio(file_path):
    """上传音频文件获取 file_id"""
    url = f"{BASE_URL}/files/upload"

    with open(file_path, 'rb') as f:
        files = {'file': ('reference.wav', f, 'audio/wav')}
        data = {'purpose': 'voice_clone'}
        headers = {'Authorization': f'Bearer {API_KEY}'}

        print(f"[minimax] 上传音频: {file_path}", file=sys.stderr)
        resp = requests.post(url, files=files, data=data, headers=headers, timeout=60)
        resp.raise_for_status()
        result = resp.json()

        print(f"[minimax] 上传响应: {json.dumps(result, ensure_ascii=False)}", file=sys.stderr)
        return result.get('file', {}).get('file_id')

def clone_voice(file_id, voice_name="zyongzhu"):
    """克隆音色获取 voice_id"""
    url = f"{BASE_URL}/voice_clone"

    headers = {
        'Authorization': f'Bearer {API_KEY}',
        'Content-Type': 'application/json'
    }

    payload = {
        "file_id": file_id,
        "voice_id": voice_name  # voice_id 作为自定义标识
    }

    print(f"[minimax] 发起音色克隆请求...", file=sys.stderr)
    resp = requests.post(url, json=payload, headers=headers, timeout=60)
    resp.raise_for_status()
    result = resp.json()

    print(f"[minimax] 克隆响应: {json.dumps(result, ensure_ascii=False)}", file=sys.stderr)
    return result.get('voice', {}).get('voice_id') or result.get('voice_id')

def main():
    if len(sys.argv) < 2:
        print("用法: python minimax_voice_clone.py <音频文件路径> [音色名称]")
        sys.exit(1)

    file_path = sys.argv[1]
    voice_name = sys.argv[2] if len(sys.argv) > 2 else "zyongzhu"

    if not os.path.exists(file_path):
        print(f"[minimax] 错误: 文件不存在: {file_path}", file=sys.stderr)
        sys.exit(1)

    file_id = upload_audio(file_path)
    if not file_id:
        print("[minimax] 错误: 无法获取 file_id", file=sys.stderr)
        sys.exit(1)

    voice_id = clone_voice(file_id, voice_name)
    if not voice_id:
        print("[minimax] 错误: 无法获取 voice_id", file=sys.stderr)
        sys.exit(1)

    print(f"[minimax] 音色克隆成功!")
    print(f"[minimax] voice_id: {voice_id}")
    print(f"voice_id={voice_id}")

if __name__ == "__main__":
    main()
