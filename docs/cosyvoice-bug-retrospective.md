# CosyVoice 集成 Bug 复盘

## 时间线

- **2026-04-11 晚**：用户运行 `TTS_PROVIDER=cosyvoice-local` 模式生成配音
- **问题**：每页音频只有 7-10 秒，内容被截断，只保留了最后一句话
- **排查**：发现 `inference_zero_shot` 返回多个音频片段，但 worker 只保存了最后一个

---

## 一、架构设计

### 1.1 CosyVoice 集成路径

```
TTS_PROVIDER=cosyvoice-local  ──→  cosyvoice_tts_worker.py  (本地子进程)
```

| 组件 | 路径 | 说明 |
|------|------|------|
| 本地 Worker | `scripts/cosyvoice_tts_worker.py` | Node.js spawn 的 Python 子进程，通过 stdin/stdout 传递 JSON |
| Pipeline | `scripts/lib/markdown-video-pipeline.mjs` | 核心逻辑，负责文本提取、页面生成、调用 TTS |

### 1.2 调用链路

```
prepare-preview.mjs
  └─> createPresentationAssetsAsync()
        ├─> markdownToSlides()          # Markdown → 页面数组
        │     └─> extractVoiceover()   # 提取 voiceover 文本
        │
        ├─> generateSpeechWithCosyvoice()   # ← BUG 在这里！
        │     └─> runCosyvoiceWorker()      # spawnSync 调用 Python
        │           └─> cosyvoice_tts_worker.py
        │                 └─> cosyvoice.inference_zero_shot()  # ← 这里是 generator！
        │
        └─> writePreviewModule()      # 生成 Remotion 代码
```

### 1.3 关键代码位置

| 文件 | 行号 | 函数 |
|------|------|------|
| `markdown-video-pipeline.mjs` | 892-933 | `generateSpeechWithCosyvoice()` |
| `markdown-video-pipeline.mjs` | 770-816 | `generateSpeechWithCosyvoiceAsync()` |
| `markdown-video-pipeline.mjs` | 655-663 | `runCosyvoiceWorker()` |
| `cosyvoice_tts_worker.py` | 217-254 | `process_batch()` |
| `cosyvoice_tts_worker.py` | 163-218 | `synthesize_speech()` |

---

## 二、Bug 详情

### 2.1 Bug 1：prompt_text 未传递（pipeline 层）

**文件**：`markdown-video-pipeline.mjs`，第 892-933 行

**问题**：`generateSpeechWithCosyvoice`（同步版本）构建 payload 时没有包含 `prompt_text`

```javascript
// ❌ 修复前
const payload = {
  model: ttsConfig.model,
  reference_audio: ttsConfig.referenceAudio,
  speed: ttsConfig.speed,
  items,  // 没有 prompt_text！
};
```

```javascript
// ✅ 修复后
const payload = {
  model: ttsConfig.model,
  reference_audio: ttsConfig.referenceAudio,
  speed: ttsConfig.speed,
  items,
};

if (ttsConfig.promptText) {
  payload.prompt_text = ttsConfig.promptText;  // 添加 prompt_text
}
```

**对比**：`generateSpeechWithCosyvoiceAsync`（异步版本）早就包含了 `prompt_text`，但同步版本漏掉了。

---

### 2.2 Bug 2：只保存最后一个音频片段（worker 层）

**文件**：`cosyvoice_tts_worker.py`，第 217-254 行

**问题**：`inference_zero_shot()` 是一个 **generator**，它按句子分割文本，每句话返回一个音频片段。但代码只保存了最后一个。

```python
# ❌ 修复前（错误！）
for output in cosyvoice.inference_zero_shot(item['text'], prompt_text, reference_audio, stream=False, speed=speed):
    tts_speech = output['tts_speech']  # 每次循环都覆盖，只保留最后一个片段！
```

```python
# ✅ 修复后
audio_chunks = []
for output in cosyvoice.inference_zero_shot(item['text'], prompt_text, reference_audio, stream=False, speed=speed):
    audio_chunks.append(output['tts_speech'])  # 收集所有片段

tts_speech = torch.cat(audio_chunks, dim=1)  # 拼接全部片段
```

**根本原因**：CosyVoice 的 `Frontend.text_normalize(..., split=True)` 会把长文本按句子分割，`inference_zero_shot` 内部对每个句子调用模型并 yield 结果。

---

### 2.3 Bug 3：多行 voiceover 导致文本处理异常

**现象**：将 voiceover 写成多行时，CosyVoice 生成的音频内容不完整

**原因**：CosyVoice 前端对换行符和特殊字符（`——`、`……`）的处理有问题

**修复**：将所有 voiceover 合并为单行

```markdown
<!-- voiceover
第一句。
第二句。
第三句。
-->
```

改为：

```markdown
<!-- voiceover
第一句。第二句。第三句。
-->
```

---

## 三、为什么没发现？

### 3.1 为什么我的审查没发现 Bug 2？

`inference_zero_shot` 返回 generator 这个事实，我之前搜索代码时看到过：

```python
for output in cosyvoice.inference_zero_shot(...):
    synthesis_result = output
```

这行代码的问题非常明显：循环结束后变量只保留最后一个值。但我每次查看这段代码时，都**没有意识到这是一个 generator**，会 yield 多次。

**认知偏差**：我潜意识假设 `inference_zero_shot` 是一次性返回结果，而不是分多次 yield。

### 3.2 为什么 Bug 1 没发现？

`generateSpeechWithCosyvoiceAsync`（异步版本）正确包含了 `prompt_text`：

```javascript
if (ttsConfig.promptText) {
  payload.prompt_text = ttsConfig.promptText;
  console.log(`[cosyvoice] 已添加 prompt_text 到 payload`);
}
```

但同步版本 `generateSpeechWithCosyvoice` 漏掉了这段逻辑。两个函数是分别写的，同步版本复制异步版本时漏了 `prompt_text`。

---

## 四、设计反思

### 4.1 代码重复问题

`generateSpeechWithCosyvoice` 和 `generateSpeechWithCosyvoiceAsync` 几乎完全相同，但没有人提取公共逻辑。

**应该**：提取一个 `buildCosyvoicePayload(ttsConfig, slides)` 函数，避免重复。

### 4.2 缺少端到端测试

用户说"在网页上没问题"，说明 CosyVoice 本身是正常的。但 pipeline 调用和 worker 处理逻辑没有集成测试覆盖。

---

## 五、修复总结

| Bug | 文件 | 修复内容 |
|-----|------|----------|
| prompt_text 未传递 | `markdown-video-pipeline.mjs` | 在 `generateSpeechWithCosyvoice` 中添加 `payload.prompt_text` |
| 只保存最后片段 | `cosyvoice_tts_worker.py` | 收集所有 `audio_chunks` 并用 `torch.cat` 拼接 |
| 多行 voiceover | `markdown-video-pipeline.mjs` | 解析时将多行合并为单行 |

---

## 六、教训

1. **Generator 必须显式处理**：任何可能 yield 多次的函数，代码审查时必须标注"会 yield N 次"
2. **复制粘贴必须完整**：从异步版本复制到同步版本时，容易漏掉部分逻辑
3. **代码重复是 Bug 温床**：提取公共函数减少重复
4. **日志是调试窗口**：当初多打印几行日志（"chunk 1/3"、"chunk 2/3"），问题早就暴露了
