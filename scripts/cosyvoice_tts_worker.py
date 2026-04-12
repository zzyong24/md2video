#!/usr/bin/env python3
"""
CosyVoice TTS Worker - 优化版本
- 模型单例复用，避免重复加载
- 流式进度输出
- 支持批量并行处理

使用方法:
    python cosyvoice_tts_worker.py --check          # 检查环境
    python cosyvoice_tts_worker.py --model <model>  # 查看可用模型
"""

import argparse
import json
import sys
import os
import time
from pathlib import Path
from typing import Optional, Dict, Any

# CosyVoice 项目根目录
COSYVOICE_DIR = Path(__file__).parent.parent.parent / "CosyVoice"
sys.path.insert(0, str(COSYVOICE_DIR))
sys.path.insert(0, str(COSYVOICE_DIR / "third_party" / "Matcha-TTS"))

# 全局模型缓存
_model_cache: Dict[str, Any] = {}

def log(msg: str, flush: bool = True):
    """输出日志并立即刷新"""
    print(msg, flush=flush)

def log_progress(current: int, total: int, msg: str):
    """输出进度信息"""
    log(f"[PROGRESS] {current}/{total} | {msg}")

def check_environment():
    """检查 CosyVoice 环境"""
    log("[cosyvoice] ========== 环境检查 ==========")
    try:
        import torch
        log(f"[cosyvoice] ✓ torch {torch.__version__}")
        log(f"[cosyvoice]   - MPS 可用: {torch.backends.mps.is_available()}")
        log(f"[cosyvoice]   - CUDA 可用: {torch.cuda.is_available()}")
    except ImportError:
        log("[cosyvoice] ✗ torch not installed")
        return False

    try:
        import torchaudio
        log(f"[cosyvoice] ✓ torchaudio {torchaudio.__version__}")
    except ImportError:
        log("[cosyvoice] ✗ torchaudio not installed")
        return False

    try:
        from cosyvoice.cli.cosyvoice import AutoModel
        log("[cosyvoice] ✓ CosyVoice AutoModel available")
    except ImportError as e:
        log(f"[cosyvoice] ✗ CosyVoice import failed: {e}")
        return False

    return True

def get_model(model_dir: str):
    """获取或创建模型实例（单例模式）"""
    global _model_cache
    
    if model_dir not in _model_cache:
        import torch
        # 禁用 SDPA，使用传统的 eager attention，避免 Sliding Window Attention 冲突
        torch.backends.cuda.enable_flash_sdp(False)
        torch.backends.cuda.enable_mem_efficient_sdp(False)
        torch.backends.cuda.enable_math_sdp(True)
        
        from cosyvoice.cli.cosyvoice import AutoModel
        log(f"[cosyvoice] [模型] 首次加载: {model_dir}")
        t0 = time.time()
        _model_cache[model_dir] = AutoModel(model_dir=model_dir)
        log(f"[cosyvoice] [模型] 加载完成，耗时 {time.time() - t0:.1f}s")
    
    return _model_cache[model_dir]

def synthesize_speech(
    text: str, 
    output_path: str, 
    reference_audio: str, 
    model_dir: str = 'pretrained_models/FunAudioLLM/Fun-CosyVoice3-0.5B-2512', 
    speed: float = 1.0,
    prompt_text: str = ""
) -> dict:
    """
    使用 CosyVoice 合成语音 - 优化版本
    复用已加载的模型实例
    """
    from cosyvoice.utils.common import set_all_random_seed
    import scipy.io.wavfile as wav
    import torch
    
    result_info = {
        "text": text[:60] + "..." if len(text) > 60 else text,
        "output_path": output_path,
        "model_load_time": 0,
        "inference_time": 0,
        "save_time": 0,
        "total_time": 0,
        "audio_duration": 0,
        "file_size": 0
    }
    
    total_start = time.time()
    
    # 1. 检查参考音频
    if not os.path.exists(reference_audio):
        raise FileNotFoundError(f"参考音频不存在: {reference_audio}")
    
    # 检查音频文件有效性
    try:
        sr, data = wav.read(reference_audio)
        log(f"[cosyvoice] [合成] 参考音频信息: {sr}Hz, {len(data)} samples, {len(data)/sr:.2f}s")
        if len(data) < sr * 3:  # 少于3秒
            log(f"[cosyvoice] [警告] 参考音频太短 ({len(data)/sr:.2f}s)，建议至少3秒")
    except Exception as e:
        log(f"[cosyvoice] [警告] 无法读取参考音频: {e}")
    
    # 2. 获取/加载模型（使用缓存）
    model_start = time.time()
    cosyvoice = get_model(model_dir)
    result_info["model_load_time"] = time.time() - model_start
    
    # 3. 准备 prompt（已在 process_batch 中处理，这里做二次确认）
    if not prompt_text:
        prompt_text = "小猫咪的一天，清晨，小猫咪推开窗户，阳光暖暖的。它走到院子里，追着蝴蝶跑，累了就趴在草地上晒太阳。中午，妈妈端来一碗鱼饭，它吃得香香的。傍晚，小鸟飞回窝里，小猫咪也回到家，蜷在沙发上，安安静静地睡着了。"
    if "<|endofprompt|>" not in prompt_text:
        prompt_text = f"You are a helpful assistant.<|endofprompt|>{prompt_text}"
    
    log(f"[cosyvoice] [合成] prompt_text: {prompt_text[:80]}...")
    
    # 4. 执行合成
    inference_start = time.time()
    set_all_random_seed(0)
    
    # 收集所有音频片段（inference_zero_shot 会按句子分割文本，每句返回一个片段）
    audio_chunks = []
    
    try:
        for output in cosyvoice.inference_zero_shot(text, prompt_text, reference_audio, stream=False, speed=speed):
            audio_chunks.append(output['tts_speech'])
    except Exception as e:
        log(f"[cosyvoice] [合成] 推理失败: {str(e)}")
        raise
    
    if not audio_chunks:
        raise RuntimeError("合成失败: 没有输出音频")
    
    # 拼接所有音频片段
    tts_speech = torch.cat(audio_chunks, dim=1)
    
    result_info["inference_time"] = time.time() - inference_start
    
    # 5. 保存文件
    save_start = time.time()
    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    wav.write(output_path, cosyvoice.sample_rate, tts_speech.cpu().numpy().T)
    result_info["save_time"] = time.time() - save_start
    
    # 6. 统计信息
    result_info["audio_duration"] = tts_speech.shape[1] / cosyvoice.sample_rate
    result_info["file_size"] = os.path.getsize(output_path)
    result_info["total_time"] = time.time() - total_start
    
    return result_info

# 全局变量，用于 worker 进程
_worker_model = None
_worker_model_dir = None
_worker_sample_rate = None

def _init_worker(model_dir: str):
    """Worker 进程初始化，加载一次模型"""
    global _worker_model, _worker_model_dir, _worker_sample_rate
    from cosyvoice.cli.cosyvoice import AutoModel
    _worker_model = AutoModel(model_dir=model_dir)
    _worker_model_dir = model_dir
    _worker_sample_rate = _worker_model.sample_rate

def synthesize_single(args: tuple) -> dict:
    """单个合成任务（供并行调用）"""
    global _worker_model, _worker_sample_rate
    
    i, item, reference_audio, speed, prompt_text = args
    from cosyvoice.utils.common import set_all_random_seed
    import scipy.io.wavfile as wav
    import os
    
    item_start = time.time()
    
    try:
        # 使用已加载的模型
        set_all_random_seed(0)
        for output in _worker_model.inference_zero_shot(item['text'], prompt_text, reference_audio, stream=False, speed=speed):
            tts_speech = output['tts_speech']
        
        # 保存文件
        os.makedirs(os.path.dirname(item['outputPath']), exist_ok=True)
        wav.write(item['outputPath'], _worker_sample_rate, tts_speech.cpu().numpy().T)
        
        audio_duration = tts_speech.shape[1] / _worker_sample_rate
        elapsed = time.time() - item_start
        
        return {"success": True, "index": i, "elapsed": elapsed, "audio_duration": audio_duration}
        
    except Exception as e:
        elapsed = time.time() - item_start
        return {"success": False, "index": i, "elapsed": elapsed, "error": str(e)}


def process_batch(items: list, model_dir: str, reference_audio: str, speed: float, prompt_text: str = "") -> list:
    """处理一批音频生成任务 - 顺序版本（模型常驻内存复用）"""
    from cosyvoice.utils.common import set_all_random_seed
    import scipy.io.wavfile as wav
    import os
    import torch
    
    results = []
    total = len(items)
    
    log(f"[cosyvoice] ========== 开始批量合成: {total} 个任务 ==========")
    batch_start = time.time()
    
    # 默认 prompt_text
    if not prompt_text:
        prompt_text = "小猫咪的一天，清晨，小猫咪推开窗户，阳光暖暖的。它走到院子里，追着蝴蝶跑，累了就趴在草地上晒太阳。中午，妈妈端来一碗鱼饭，它吃得香香的。傍晚，小鸟飞回窝里，小猫咪也回到家，蜷在沙发上，安安静静地睡着了。"
    
    # 确保 prompt_text 包含 <|endofprompt|> 标记
    if "<|endofprompt|>" not in prompt_text:
        prompt_text = f"You are a helpful assistant.<|endofprompt|>{prompt_text}"
    
    # 模型预加载（只加载一次，全程复用）
    model_start = time.time()
    cosyvoice = get_model(model_dir)
    log(f"[cosyvoice] [模型] 预加载完成，耗时 {time.time() - model_start:.1f}s")
    
    # 顺序执行，每个任务复用同一个模型实例
    for i, item in enumerate(items):
        item_start = time.time()
        log_progress(i + 1, total, f"开始: {item['text'][:30]}...")
        
        try:
            set_all_random_seed(0)
            
            # 收集所有音频片段（inference_zero_shot 会按句子分割文本，每句返回一个片段）
            audio_chunks = []
            for output in cosyvoice.inference_zero_shot(item['text'], prompt_text, reference_audio, stream=False, speed=speed):
                audio_chunks.append(output['tts_speech'])
            
            # 拼接所有音频片段
            if audio_chunks:
                tts_speech = torch.cat(audio_chunks, dim=1)
            else:
                raise RuntimeError("合成失败: 没有输出音频")
            
            # 保存文件
            os.makedirs(os.path.dirname(item['outputPath']), exist_ok=True)
            wav.write(item['outputPath'], cosyvoice.sample_rate, tts_speech.cpu().numpy().T)
            
            audio_duration = tts_speech.shape[1] / cosyvoice.sample_rate
            elapsed = time.time() - item_start
            log_progress(i + 1, total, f"✓ 完成 ({elapsed:.1f}s) | 音频时长: {audio_duration:.1f}s")
            
            results.append({"success": True, "index": i, "elapsed": elapsed, "audio_duration": audio_duration})
            
        except Exception as e:
            elapsed = time.time() - item_start
            log_progress(i + 1, total, f"✗ 失败 ({elapsed:.1f}s): {str(e)}")
            results.append({"success": False, "index": i, "elapsed": elapsed, "error": str(e)})
    
    total_elapsed = time.time() - batch_start
    success_count = sum(1 for r in results if r["success"])
    failed_count = sum(1 for r in results if not r["success"])
    
    log(f"[cosyvoice] ========== 批量完成 ==========")
    log(f"[cosyvoice] 总耗时: {total_elapsed:.1f}s")
    log(f"[cosyvoice] 成功: {success_count}, 失败: {failed_count}")
    log(f"[cosyvoice] 平均每个: {total_elapsed/total:.1f}s")
    
    return results

def main():
    parser = argparse.ArgumentParser(description='CosyVoice TTS Worker')
    parser.add_argument('--check', action='store_true', help='检查环境')
    parser.add_argument('--model', type=str, help='查看可用模型')
    parser.add_argument('--input-file', type=str, help='输入任务文件路径')
    args = parser.parse_args()

    if args.check:
        ok = check_environment()
        sys.exit(0 if ok else 1)

    if args.model:
        log("Available models:")
        log("  - pretrained_models/FunAudioLLM/Fun-CosyVoice3-0.5B-2512 (推荐)")
        log("  - pretrained_models/CosyVoice-300M-SFT")
        log("  - pretrained_models/CosyVoice-300M")
        log("  - pretrained_models/CosyVoice-300M-Instruct")
        return

    # ========== 从文件读取任务（避免 stdin 问题）==========
    if args.input_file:
        with open(args.input_file, 'r') as f:
            input_data = json.load(f)
    else:
        log("[cosyvoice] 等待输入数据...")
        input_data = json.load(sys.stdin)
    
    items = input_data.get('items', [])
    model_dir = input_data.get('model', 'pretrained_models/FunAudioLLM/Fun-CosyVoice3-0.5B-2512')
    reference_audio = input_data.get('reference_audio', '')
    speed = float(input_data.get('speed', 1.0))
    prompt_text = input_data.get('prompt_text', '')
    
    log("========================================")
    log(f"[cosyvoice] 配置信息:")
    log(f"[cosyvoice]   - 模型: {model_dir}")
    log(f"[cosyvoice]   - 参考音频: {reference_audio}")
    log(f"[cosyvoice]   - 语速: {speed}")
    log(f"[cosyvoice]   - prompt_text: {prompt_text[:50] if prompt_text else '(使用默认)'}...")
    log(f"[cosyvoice]   - 待合成数量: {len(items)}")
    log("========================================")
    
    if not reference_audio:
        log("[cosyvoice] ✗ 错误: 未提供参考音频", flush=True)
        print(json.dumps({"error": "Missing reference_audio"}), flush=True)
        sys.exit(1)
    
    if not items:
        log("[cosyvoice] 没有待合成任务")
        print(json.dumps({"success": True, "results": []}), flush=True)
        return
    
    # 处理批量任务
    results = process_batch(items, model_dir, reference_audio, speed, prompt_text)
    
    # 输出最终结果
    output = {
        "success": all(r["success"] for r in results),
        "total": len(items),
        "completed": sum(1 for r in results if r["success"]),
        "failed": sum(1 for r in results if not r["success"]),
        "results": results
    }
    
    print(json.dumps(output), flush=True)
    
    # 如果有失败，返回非零退出码
    if output["failed"] > 0:
        sys.exit(1)

if __name__ == '__main__':
    main()
