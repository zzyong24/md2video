#!/usr/bin/env python3
"""
MiniMax TTS Worker - 使用音色克隆后的 voice_id 生成语音

音色克隆（一次性）:
    python minimax_tts_worker.py --clone /path/to/audio.wav

语音合成:
    echo '{"text": "...", "output_path": "...", "speed": 1.2}' | python minimax_tts_worker.py
    # 或批量:
    echo '{"items": [{"text": "...", "output_path": "..."}], "voice_id": "...", "speed": 1.2}' | python minimax_tts_worker.py
"""

import argparse
import base64
import json
import os
import sys
import time
from pathlib import Path

# ── MiniMax API ──────────────────────────────────────────────

MINIMAX_BASE_URL = "https://api.minimax.chat"


def get_api_key():
    key = os.environ.get("MINIMAX_API_KEY") or os.environ.get("ANTHROPIC_API_KEY")
    if not key:
        raise ValueError("请设置 MINIMAX_API_KEY 或 ANTHROPIC_API_KEY 环境变量")
    return key


def clone_voice(audio_path: str, api_key: str) -> str:
    """上传音频并克隆音色，返回 voice_id"""
    import requests

    file_size = os.path.getsize(audio_path)
    file_name = Path(audio_path).name

    # Step 1: 获取上传 URL
    headers = {"Authorization": f"Bearer {api_key}"}
    resp = requests.post(
        f"{MINIMAX_BASE_URL}/v1/files/upload",
        headers=headers,
        data={
            "purpose": "voice_clone",
            "filename": file_name,
        },
        files={"file": open(audio_path, "rb")},
        timeout=60,
    )
    resp.raise_for_status()
    data = resp.json()
    file_id = data.get("file_id")
    print(f"[minimax] 上传完成，file_id: {file_id}", file=sys.stderr)

    # Step 2: 克隆音色
    resp2 = requests.post(
        f"{MINIMAX_BASE_URL}/v1/voice_clone",
        headers=headers,
        json={"file_id": file_id},
        timeout=30,
    )
    resp2.raise_for_status()
    voice_data = resp2.json()
    voice_id = voice_data.get("voice_id")
    print(f"[minimax] 音色克隆完成，voice_id: {voice_id}", file=sys.stderr)
    return voice_id


def synthesize(text: str, output_path: str, voice_id: str, speed: float = 1.0, api_key: str = None) -> dict:
    """合成单个音频"""
    import requests

    if not api_key:
        api_key = get_api_key()

    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }

    payload = {
        "model": "speech-02-hd",
        "text": text,
        "stream": False,
        "voice_setting": {
            "voice_id": voice_id,
            "speed": speed,
            "pitch": 0,
            "volume": 0,
            "export": "mp3",
        },
        "audio_setting": {
            "sample_rate": 32000,
            "bitrate": 128000,
            "format": "mp3",
        },
    }

    resp = requests.post(
        f"{MINIMAX_BASE_URL}/v1/t2a_v2",
        headers=headers,
        json=payload,
        timeout=120,
    )
    resp.raise_for_status()

    content_type = resp.headers.get("Content-Type", "")
    if "audio" in content_type or "mpeg" in content_type or len(resp.content) > 1000:
        # 二进制音频直接写文件
        output_dir = os.path.dirname(output_path)
        if output_dir:
            os.makedirs(output_dir, exist_ok=True)
        with open(output_path, "wb") as f:
            f.write(resp.content)
        return {"ok": True, "output_path": output_path, "size": len(resp.content)}
    else:
        # JSON 响应（可能包含错误）
        data = resp.json()
        raise Exception(f"API error: {data}")


def synthesize_batch(items: list, voice_id: str, speed: float = 1.0) -> list:
    """批量合成"""
    import multiprocessing as mp

    api_key = get_api_key()
    results = []

    for i, item in enumerate(items):
        text = item.get("text", "")
        output_path = item.get("output_path", "")
        print(f"[minimax] [{i+1}/{len(items)}] 开始合成: {text[:30]}...", file=sys.stderr)
        t0 = time.time()
        try:
            result = synthesize(text, output_path, voice_id, speed, api_key)
            elapsed = time.time() - t0
            size_kb = result.get("size", 0) / 1024
            print(f"[minimax] [{i+1}/{len(items)}] ✓ 完成 ({elapsed:.1f}s, {size_kb:.0f}KB)", file=sys.stderr)
            results.append({"ok": True, "output_path": output_path, "elapsed": elapsed})
        except Exception as e:
            elapsed = time.time() - t0
            print(f"[minimax] [{i+1}/{len(items)}] ✗ 失败 ({elapsed:.1f}s): {e}", file=sys.stderr)
            results.append({"ok": False, "output_path": output_path, "error": str(e)})

    return results


# ── 主入口 ───────────────────────────────────────────────────

def main():
    parser = argparse.ArgumentParser(description="MiniMax TTS Worker")
    parser.add_argument("--check", action="store_true", help="检查环境")
    parser.add_argument("--clone", type=str, help="克隆音色（传入音频路径）")
    parser.add_argument("--voice-id", type=str, help="直接指定 voice_id 合成")
    parser.add_argument("--speed", type=float, default=1.0, help="语速，默认 1.0")
    args = parser.parse_args()

    if args.check:
        try:
            key = get_api_key()
            print(f"[minimax] API Key: {key[:8]}...", file=sys.stderr)
            print(json.dumps({"ok": True}))
        except ValueError as e:
            print(json.dumps({"ok": False, "error": str(e)}))
        return

    if args.clone:
        api_key = get_api_key()
        voice_id = clone_voice(args.clone, api_key)
        print(json.dumps({"ok": True, "voice_id": voice_id}))
        return

    # 从 stdin 读取批量任务
    input_data = json.load(sys.stdin)
    items = input_data.get("items", [])
    voice_id = args.voice_id or input_data.get("voice_id")
    speed = args.speed or input_data.get("speed", 1.0)

    if not voice_id:
        raise ValueError("必须提供 voice_id（通过 --voice-id 或 items 中的 voice_id）")

    print(f"[minimax] 待合成: {len(items)} 个 | voice_id: {voice_id} | 语速: {speed}", file=sys.stderr)

    t0 = time.time()
    results = synthesize_batch(items, voice_id, speed)
    total_elapsed = time.time() - t0

    ok_count = sum(1 for r in results if r.get("ok"))
    print(f"[minimax] 完成: {ok_count}/{len(items)} | 总耗时: {total_elapsed:.1f}s", file=sys.stderr)
    print(json.dumps({"ok": True, "results": results, "total": len(items), "ok_count": ok_count}))


if __name__ == "__main__":
    main()
