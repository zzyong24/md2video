#!/usr/bin/env python3
"""
Whisper Alignment Worker — 用 faster-whisper 对 TTS 音频做 word-level 时间戳对齐

使用方法:
    echo '{"items": [{"audio_path": "...", "text": "..."}]}' | python whisper_align_worker.py
    python whisper_align_worker.py --check
"""

import argparse
import json
import os
import sys
import time


def check_environment():
    """检查 faster-whisper 是否可用"""
    try:
        from faster_whisper import WhisperModel
        print(json.dumps({"ok": True, "library": "faster-whisper"}))
        return True
    except ImportError:
        print(json.dumps({
            "ok": False,
            "error": "faster-whisper not installed. Run: pip install faster-whisper"
        }))
        return False


def align_audio(audio_path, text, model_size="base", device="cpu", compute_type="int8"):
    """
    对单个音频文件做 word-level 对齐

    Returns:
        list of {"text": str, "start": float, "end": float}
    """
    from faster_whisper import WhisperModel

    model = WhisperModel(model_size, device=device, compute_type=compute_type)

    segments, info = model.transcribe(
        audio_path,
        word_timestamps=True,
        language="zh",  # 中文优先
        initial_prompt=text[:200],  # 用原文做 prompt 提高准确率
    )

    words = []
    for segment in segments:
        if segment.words:
            for w in segment.words:
                words.append({
                    "text": w.word.strip(),
                    "start": round(w.start, 3),
                    "end": round(w.end, 3),
                })

    return words


def merge_short_segments(words, min_duration=0.4, max_chars=20):
    """
    将过短的 word-level 段合并为适合字幕显示的 caption 段

    - 相邻短词合并，直到总时长 >= min_duration 或字符数达到 max_chars
    - 遇到标点（。！？，）强制断句
    """
    if not words:
        return []

    import re
    punctuation = re.compile(r'[。！？!?；;：:，,、]$')

    captions = []
    buffer_text = ""
    buffer_start = words[0]["start"]

    for w in words:
        buffer_text += w["text"]
        duration = w["end"] - buffer_start

        # 断句条件：时长够 + 遇到标点，或字符数够长
        should_break = (
            (duration >= min_duration and punctuation.search(w["text"]))
            or len(buffer_text) >= max_chars
            or w is words[-1]
        )

        if should_break and buffer_text.strip():
            captions.append({
                "text": buffer_text.strip(),
                "start": round(buffer_start, 3),
                "end": round(w["end"], 3),
            })
            buffer_text = ""
            if w is not words[-1]:
                # 下一段的 start 从下一个词开始
                next_idx = words.index(w) + 1
                if next_idx < len(words):
                    buffer_start = words[next_idx]["start"]

    return captions


def main():
    parser = argparse.ArgumentParser(description="Whisper Alignment Worker")
    parser.add_argument("--check", action="store_true", help="Check environment")
    parser.add_argument("--model", default="base", help="Whisper model size (tiny/base/small/medium)")
    args = parser.parse_args()

    if args.check:
        ok = check_environment()
        sys.exit(0 if ok else 1)

    # 从 stdin 读取任务
    input_data = json.load(sys.stdin)

    items = input_data.get("items", [])
    model_size = input_data.get("model", args.model)
    device = "cpu"  # faster-whisper 在 MPS 上不稳定，CPU + int8 够快
    compute_type = "int8"

    print(f"[whisper] model: {model_size}, device: {device}, items: {len(items)}", file=sys.stderr)

    results = []

    for i, item in enumerate(items):
        audio_path = item["audio_path"]
        text = item.get("text", "")

        if not os.path.exists(audio_path):
            print(f"[whisper] [{i+1}/{len(items)}] audio not found: {audio_path}", file=sys.stderr)
            results.append({"audio_path": audio_path, "segments": [], "error": "file not found"})
            continue

        t0 = time.time()
        print(f"[whisper] [{i+1}/{len(items)}] aligning: {audio_path}", file=sys.stderr)

        try:
            words = align_audio(audio_path, text, model_size, device, compute_type)
            captions = merge_short_segments(words)
            elapsed = time.time() - t0

            print(f"[whisper] [{i+1}/{len(items)}] done ({elapsed:.1f}s): {len(words)} words → {len(captions)} captions", file=sys.stderr)

            results.append({
                "audio_path": audio_path,
                "segments": captions,
                "word_count": len(words),
                "time": round(elapsed, 1),
            })
        except Exception as e:
            print(f"[whisper] [{i+1}/{len(items)}] error: {e}", file=sys.stderr)
            results.append({"audio_path": audio_path, "segments": [], "error": str(e)})

    print(json.dumps({"ok": True, "results": results}))


if __name__ == "__main__":
    main()
