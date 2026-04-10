#!/usr/bin/env python3
"""
CosyVoice TTS Worker - 声音克隆 TTS
支持零样本声音克隆，只需 15-30 秒参考音频

使用方法:
    python cosyvoice_tts_worker.py --check          # 检查环境
    python cosyvoice_tts_worker.py --model <model>  # 查看可用模型
"""

import argparse
import json
import sys
import os
from pathlib import Path

def check_environment():
    """检查 CosyVoice 环境"""
    try:
        from modelscope import snapshot_download
        print("✓ modelscope installed")
    except ImportError:
        print("✗ modelscope not installed. Run: pip install modelscope")
        return False

    try:
        import torch
        print(f"✓ torch installed (version: {torch.__version__})")
    except ImportError:
        print("✗ torch not installed")
        return False

    try:
        import soundfile
        print("✓ soundfile installed")
    except ImportError:
        print("✗ soundfile not installed. Run: pip install soundfile")
        return False

    try:
        import librosa
        print("✓ librosa installed")
    except ImportError:
        print("✗ librosa not installed. Run: pip install librosa")
        return False

    return True


def synthesize_speech(text, output_path, reference_audio, model='CosyVoice-300M-SFT'):
    """
    使用 CosyVoice 合成语音
    
    Args:
        text: 要合成的文本
        output_path: 输出音频路径
        reference_audio: 参考音频路径（用于克隆声音）
        model: 模型名称
    """
    from modelscope import snapshot_download, AutoModelForTextToSpeech, AutoProcessor
    
    # 下载/加载模型
    model_dir = snapshot_download(f'AI-CosyVoice/{model}', cache_dir='./.cache/modelscope')
    
    # 加载模型和处理器
    processor = AutoProcessor.from_pretrained(model_dir)
    model = AutoModelForTextToSpeech.from_pretrained(model_dir)
    
    # 如果有参考音频，使用音色克隆
    if reference_audio and os.path.exists(reference_audio):
        # CosyVoice-300M-SFT 支持参考音频克隆
        import torch
        with torch.no_grad():
            # 加载参考音频
            import librosa
            ref_audio, ref_sr = librosa.load(reference_audio, sr=16000)
            
            # 合成
            input_ids = processor(text, return_tensors="pt")
            
            # 如果是 SFT 模型，使用 speaker embedding
            if hasattr(processor, 'speaker_embedding') and ref_audio is not None:
                # 使用参考音频的 embedding
                output = model.tts(input_ids['text'], 
                                 prompt_audio=ref_audio,
                                 prompt_sr=ref_sr)
            else:
                output = model.tts(input_ids['text'])
            
            # 保存
            import scipy.io.wavfile as wav
            wav.write(output_path, 22050, output.cpu().numpy())
    else:
        # 不使用克隆，直接合成
        import torch
        with torch.no_grad():
            input_ids = processor(text, return_tensors="pt")
            output = model.tts(input_ids['text'])
            import scipy.io.wavfile as wav
            wav.write(output_path, 22050, output.cpu().numpy())
    
    print(f"Generated: {output_path}")


def main():
    parser = argparse.ArgumentParser(description='CosyVoice TTS Worker')
    parser.add_argument('--check', action='store_true', help='Check environment')
    parser.add_argument('--model', type=str, help='Show model info')
    args = parser.parse_args()
    
    if args.check:
        check_environment()
        return
    
    if args.model:
        print(f"Model: {args.model}")
        print("Available models:")
        print("  - CosyVoice-300M-SFT (中文预训练，推荐)")
        print("  - CosyVoice-300M (零样本克隆)")
        print("  - CosyVoice-300M-Instruct (指令控制)")
        return
    
    # 从 stdin 读取任务
    input_data = json.load(sys.stdin)
    
    items = input_data.get('items', [])
    model = input_data.get('model', 'CosyVoice-300M-SFT')
    reference_audio = input_data.get('reference_audio')
    speed = input_data.get('speed', 1.0)
    
    print(f"[cosyvoice] Model: {model}")
    print(f"[cosyvoice] Reference audio: {reference_audio}")
    print(f"[cosyvoice] Speed: {speed}")
    print(f"[cosyvoice] Items: {len(items)}")
    
    for i, item in enumerate(items):
        try:
            text = item['text']
            output_path = item['outputPath']
            
            print(f"[{i+1}/{len(items)}] Synthesizing: {text[:50]}...")
            
            synthesize_speech(
                text=text,
                output_path=output_path,
                reference_audio=reference_audio,
                model=model
            )
            
            print(f"[{i+1}/{len(items)}] Done: {output_path}")
            
        except Exception as e:
            print(f"[{i+1}/{len(items)}] Error: {str(e)}", file=sys.stderr)
            import traceback
            traceback.print_exc()
            sys.exit(1)
    
    print("[cosyvoice] All done!")


if __name__ == '__main__':
    main()
