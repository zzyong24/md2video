import {createHash} from 'node:crypto';
import {spawn, spawnSync} from 'node:child_process';
import {copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, unlinkSync, writeFileSync} from 'node:fs';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createInterface} from 'node:readline';
import {normalizeForTTS} from './normalize-for-tts.mjs';

export const DEFAULT_FPS = 30;
export const AUDIO_TAIL_SECONDS = 0.45;
export const MIN_SLIDE_SECONDS = 3;
export const MAX_SLIDE_SECONDS = 9;

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const QWEN_WORKER_PATH = join(__dirname, '..', 'qwen_tts_worker.py');
const COSYVOICE_WORKER_PATH = join(__dirname, '..', 'cosyvoice_tts_worker.py');
const MINIMAX_WORKER_PATH = join(__dirname, '..', 'minimax_tts_worker.py');
const WHISPER_WORKER_PATH = join(__dirname, '..', 'whisper_align_worker.py');

// ── TTS 缓存 ────────────────────────────────────────────────
const TTS_CACHE_DIR = join(process.cwd(), '.cache', 'tts');

const ttsHash = (text, extraKeys = []) => {
  const h = createHash('md5');
  h.update(text);
  for (const k of extraKeys) h.update(String(k ?? ''));
  return h.digest('hex').slice(0, 16);
};

const checkTtsCache = (hash, outputPath) => {
  mkdirSync(TTS_CACHE_DIR, {recursive: true});
  const cachePath = join(TTS_CACHE_DIR, `${hash}.wav`);
  if (existsSync(cachePath)) {
    copyFileSync(cachePath, outputPath);
    return true;
  }
  return false;
};

const saveTtsCache = (hash, outputPath) => {
  mkdirSync(TTS_CACHE_DIR, {recursive: true});
  const cachePath = join(TTS_CACHE_DIR, `${hash}.wav`);
  if (existsSync(outputPath)) {
    copyFileSync(outputPath, cachePath);
  }
};

export const clamp = (value, min, max) => {
  return Math.min(Math.max(value, min), max);
};

export const sanitizeFileSegment = (value) => {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/gi, '-')
    .replace(/^-+|-+$/g, '');
};

export const normalize = (markdownText) => markdownText.replace(/\r\n/g, '\n').trim();

export const readMarkdownFile = (filePath) => readFileSync(filePath, 'utf8');

export const parseNumericValue = (value) => {
  const parsed = Number(value.trim());
  return Number.isFinite(parsed) ? parsed : undefined;
};

export const parseFrontmatter = (markdownText) => {
  const normalizedMarkdown = normalize(markdownText);

  if (!normalizedMarkdown.startsWith('---\n')) {
    return {body: normalizedMarkdown, meta: {}};
  }

  const closingIndex = normalizedMarkdown.indexOf('\n---\n', 4);

  if (closingIndex === -1) {
    return {body: normalizedMarkdown, meta: {}};
  }

  const rawMeta = normalizedMarkdown.slice(4, closingIndex);
  const body = normalizedMarkdown.slice(closingIndex + 5).trim();
  const meta = {};

  rawMeta.split('\n').forEach((line) => {
    const match = line.match(/^([a-zA-Z][\w-]*):\s*(.+)$/);

    if (!match) {
      return;
    }

    const [, key, rawValue] = match;
    const normalizedKey = key.toLowerCase();
    const value = rawValue.trim();

    if (normalizedKey === 'title') meta.title = value;
    if (normalizedKey === 'subtitle') meta.subtitle = value;
    if (normalizedKey === 'themecolor' || normalizedKey === 'theme-color') meta.themeColor = value;
    if (normalizedKey === 'ttsvoice' || normalizedKey === 'tts-voice') meta.ttsVoice = value;
    if (normalizedKey === 'ttsrate' || normalizedKey === 'tts-rate') meta.ttsRate = parseNumericValue(value);
    if (normalizedKey === 'ttsprovider' || normalizedKey === 'tts-provider') meta.ttsProvider = value;
    if (normalizedKey === 'ttsmodel' || normalizedKey === 'tts-model') meta.ttsModel = value;
    if (normalizedKey === 'ttslanguage' || normalizedKey === 'tts-language') meta.ttsLanguage = value;
    if (normalizedKey === 'ttsinstruction' || normalizedKey === 'tts-instruction') meta.ttsInstruction = value;
  });

  return {body, meta};
};

export const extractDurationInFrames = (markdownText, fps) => {
  const match = markdownText.match(/<!--\s*duration:\s*(\d+(?:\.\d+)?)\s*-->/i);

  if (!match) {
    return null;
  }

  return Math.max(Math.round(Number(match[1]) * fps), fps);
};

export const extractVoiceover = (markdownText) => {
  const parts = [];

  const withoutBlockVoiceover = markdownText.replace(
    /<!--\s*(?:voiceover|narration)\s*\n([\s\S]*?)-->/gi,
    (_match, text) => {
      const trimmed = text.trim();
      if (trimmed) parts.push(trimmed);
      return '';
    },
  );

  const withoutInlineVoiceover = withoutBlockVoiceover.replace(
    /<!--\s*(?:voiceover|narration):\s*([\s\S]*?)\s*-->/gi,
    (_match, text) => {
      const trimmed = text.trim();
      if (trimmed) parts.push(trimmed);
      return '';
    },
  );

  return {
    markdownWithoutVoiceover: withoutInlineVoiceover.trim(),
    voiceoverText: parts.join('\n\n').trim(),
  };
};

export const stripControlComments = (markdownText) => {
  const {markdownWithoutVoiceover} = extractVoiceover(markdownText);

  return markdownWithoutVoiceover
    .replace(/<!--\s*duration:\s*\d+(?:\.\d+)?\s*-->/gi, '')
    .trim();
};

export const markdownToPlainText = (markdownText) => {
  return markdownText
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^>\s?/gm, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/[>*_~|]/g, ' ')
    .replace(/\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
};

export const getWordCount = (markdownText) => {
  const latinWords = markdownText.match(/[A-Za-z0-9_]+/g)?.length ?? 0;
  const chineseCharacters = markdownText.match(/[\u4E00-\u9FFF]/g)?.length ?? 0;
  return latinWords + Math.ceil(chineseCharacters / 2);
};

export const getHeading = (markdownText, index) => {
  const match = markdownText.match(/^#{1,3}\s+(.+)$/m);
  return match?.[1]?.trim() ?? `第 ${index + 1} 页`;
};

export const splitCaptionSegments = (text) => {
  const normalizedText = text.replace(/\s+/g, ' ').trim();

  if (!normalizedText) {
    return [];
  }

  const sentenceLikeParts = normalizedText.match(/[^。！？!?；;：:]+[。！？!?；;：:]?/g) ?? [normalizedText];

  return sentenceLikeParts
    .flatMap((part) => {
      const trimmed = part.trim();
      if (!trimmed) return [];
      if (trimmed.length <= 26) return [trimmed];

      const commaParts = trimmed
        .split(/(?<=[，,、])/)
        .map((item) => item.trim())
        .filter(Boolean);

      if (commaParts.length > 1) {
        return commaParts;
      }

      const words = trimmed.split(/\s+/).filter(Boolean);
      if (words.length <= 8) return [trimmed];

      const chunks = [];
      for (let index = 0; index < words.length; index += 8) {
        chunks.push(words.slice(index, index + 8).join(' '));
      }

      return chunks;
    })
    .filter(Boolean);
};

const segmentWeight = (text) => {
  let w = 0;
  for (const ch of text.replace(/\s+/g, '')) {
    if (/\d/.test(ch)) w += 1.8;
    else if (/[a-zA-Z]/.test(ch)) w += 0.5;
    else if (/[\u4e00-\u9fff]/.test(ch)) w += 1.0;
    else w += 0.2;
  }
  return Math.max(w, 1);
};

export const buildCaptionCues = (text, durationInFrames, fps) => {
  const segments = splitCaptionSegments(text);

  if (segments.length === 0) {
    return [];
  }

  const minimumFrames = Math.max(Math.round(fps * 0.9), 12);
  const weights = segments.map((segment) => segmentWeight(segment));
  const totalWeight = weights.reduce((sum, value) => sum + value, 0);
  const cues = [];
  let cursor = 0;

  segments.forEach((segment, index) => {
    const remainingSegments = segments.length - index;
    const remainingFrames = durationInFrames - cursor;
    const remainingMinimum = minimumFrames * (remainingSegments - 1);
    const proportionalFrames = Math.round((durationInFrames * weights[index]) / totalWeight);
    const allocatedFrames =
      index === segments.length - 1
        ? remainingFrames
        : clamp(proportionalFrames, minimumFrames, Math.max(minimumFrames, remainingFrames - remainingMinimum));
    const safeEndFrame = Math.min(durationInFrames, cursor + allocatedFrames);

    cues.push({
      id: `cue-${index + 1}`,
      text: segment,
      startFrame: cursor,
      endFrame: Math.max(cursor + 1, safeEndFrame),
    });

    cursor = safeEndFrame;
  });

  return cues;
};

export const getAvailableVoices = () => {
  const result = spawnSync('say', ['-v', '?'], {encoding: 'utf8'});

  if (result.status !== 0) {
    return [];
  }

  return result.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.split(/\s{2,}|\t+/)[0])
    .filter(Boolean);
};

const normalizeTtsProvider = (value) => {
  const normalized = String(value ?? '').trim().toLowerCase();

  if (!normalized || normalized === 'system' || normalized === 'say' || normalized === 'macos') {
    return 'system';
  }

  if (normalized === 'qwen' || normalized === 'qwen-local' || normalized === 'qwen3' || normalized === 'qwen3-local') {
    return 'qwen-local';
  }

  if (normalized === 'cosyvoice' || normalized === 'cosyvoice-local') {
    return 'cosyvoice-local';
  }

  if (normalized === 'minimax' || normalized === 'minimax-local') {
    return 'minimax-local';
  }

  return normalized;
};

const normalizeTtsLanguage = (value, markdownText) => {
  const raw = String(value ?? '').trim().toLowerCase();

  if (!raw || raw === 'auto') {
    return /[\u4E00-\u9FFF]/.test(markdownText) ? 'Chinese' : 'English';
  }

  if (['zh', 'zh-cn', 'zh-hans', 'cn', 'chinese', 'mandarin'].includes(raw)) {
    return 'Chinese';
  }

  if (['en', 'en-us', 'en-gb', 'english'].includes(raw)) {
    return 'English';
  }

  return value;
};

const inferQwenMode = (model, voice) => {
  const normalized = String(model ?? '').toLowerCase();

  if (normalized.includes('voicedesign')) {
    return 'voice-design';
  }

  if (normalized.includes('customvoice')) {
    return 'custom-voice';
  }

  if (normalized.includes('base')) {
    return 'base';
  }

  return voice ? 'custom-voice' : 'voice-design';
};

const getDefaultQwenInstruction = (language) => {
  return language === 'Chinese'
    ? '自然、清晰、专业的中文视频讲解音色，语速稳定，适合技术教程和产品介绍。'
    : 'A clear, natural and professional narrator voice for tutorial videos.';
};

export const pickVoice = ({requestedVoice, availableVoices, markdownText}) => {
  if (requestedVoice && availableVoices.includes(requestedVoice)) {
    return requestedVoice;
  }

  const hasChinese = /[\u4E00-\u9FFF]/.test(markdownText);
  const preferredVoices = hasChinese
    ? ['Tingting', 'Meijia', 'Sin-ji', 'Yu-shu', 'Samantha']
    : ['Samantha', 'Daniel', 'Alex', 'Tingting'];

  return preferredVoices.find((voice) => availableVoices.includes(voice)) ?? availableVoices[0] ?? 'Samantha';
};

export const getTtsRate = (meta, markdownText) => {
  const envRate = parseNumericValue(process.env.TTS_RATE ?? '');
  if (envRate) return envRate;
  if (meta.ttsRate) return meta.ttsRate;
  return /[\u4E00-\u9FFF]/.test(markdownText) ? 185 : 175;
};

const resolveDefaultQwenPython = () => {
  if (process.env.QWEN_PYTHON) {
    return process.env.QWEN_PYTHON;
  }

  const localVenvPython = join(process.cwd(), '.venv-qwen', 'bin', 'python');
  return existsSync(localVenvPython) ? localVenvPython : 'python3';
};

const resolveDefaultCosyvoicePython = () => {
  if (process.env.COSYVOICE_PYTHON) {
    return process.env.COSYVOICE_PYTHON;
  }

  const localVenvPython = join(process.cwd(), '.venv-cosyvoice', 'bin', 'python');
  return existsSync(localVenvPython) ? localVenvPython : 'python3';
};

const resolveLocalQwenModelPath = (modelName) => {
  const normalized = String(modelName ?? '').trim();

  if (!normalized || normalized.startsWith('.') || normalized.startsWith('/') || normalized.includes('\\')) {
    return normalized;
  }

  const repoName = normalized.split('/').pop();
  if (!repoName) {
    return normalized;
  }

  const localMirrorDir = join(process.cwd(), '.models', repoName);
  return existsSync(localMirrorDir) ? localMirrorDir : normalized;
};

const resolveTtsConfig = ({meta, markdownText, availableVoices = []}) => {
  const provider = normalizeTtsProvider(process.env.TTS_PROVIDER ?? meta.ttsProvider ?? 'qwen-local');
  const language = normalizeTtsLanguage(process.env.TTS_LANGUAGE ?? meta.ttsLanguage ?? 'auto', markdownText);
  const requestedVoice = process.env.TTS_VOICE ?? meta.ttsVoice ?? (provider === 'qwen-local' ? process.env.QWEN_TTS_VOICE ?? 'Vivian' : undefined);
  const instruction = process.env.TTS_INSTRUCTION ?? meta.ttsInstruction;
  const rate = getTtsRate(meta, markdownText);

  if (provider === 'qwen-local') {
    const requestedModel = process.env.QWEN_TTS_MODEL ?? meta.ttsModel ?? 'Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice';
    const model = resolveLocalQwenModelPath(requestedModel);

    return {
      provider,
      language,
      requestedVoice,
      voice: requestedVoice,
      rate,
      instruction: instruction ?? (inferQwenMode(requestedModel, requestedVoice) === 'voice-design' ? getDefaultQwenInstruction(language) : ''),
      model,
      mode: inferQwenMode(requestedModel, requestedVoice),
      pythonCommand: resolveDefaultQwenPython(),
      device: process.env.QWEN_TTS_DEVICE ?? (process.platform === 'darwin' ? 'cpu' : 'auto'),
      dtype: process.env.QWEN_TTS_DTYPE ?? (process.platform === 'darwin' ? 'float32' : 'auto'),
      attnImplementation: process.env.QWEN_TTS_ATTENTION ?? process.env.QWEN_TTS_ATTN_IMPLEMENTATION ?? 'auto',
    };
  }

  if (provider === 'cosyvoice-local') {
    return {
      provider,
      language,
      requestedVoice,
      voice: requestedVoice,
      rate,
      instruction,
      referenceAudio: process.env.COSYVOICE_REFERENCE_AUDIO ?? meta.ttsReferenceAudio,
      model: process.env.COSYVOICE_MODEL ?? meta.ttsModel ?? 'CosyVoice-300M-SFT',
      speed: parseFloat(process.env.COSYVOICE_SPEED ?? '1.0'),
      pythonCommand: resolveDefaultCosyvoicePython(),
      promptText: process.env.COSYVOICE_PROMPT_TEXT ?? meta.ttsPromptText,
    };
  }

  if (provider === 'minimax-local') {
    return {
      provider,
      language,
      requestedVoice,
      voice: requestedVoice,
      rate,
      instruction,
      referenceAudio: process.env.MINIMAX_REFERENCE_AUDIO ?? meta.ttsReferenceAudio,
      voiceId: process.env.MINIMAX_VOICE_ID ?? meta.ttsVoiceId,
      speed: parseFloat(process.env.MINIMAX_SPEED ?? '1.0'),
    };
  }

  return {
    provider: 'system',
    language,
    requestedVoice,
    voice: pickVoice({requestedVoice, availableVoices, markdownText}),
    rate,
    instruction,
  };
};

export const generateSpeech = ({text, voice, rate, outputPath}) => {
  const tempAiffPath = outputPath.replace(/\.wav$/, '.aiff');

  rmSync(outputPath, {force: true});
  rmSync(tempAiffPath, {force: true});

  const sayResult = spawnSync('say', ['-v', voice, '-r', String(rate), '-o', tempAiffPath, text], {
    encoding: 'utf8',
  });

  if (sayResult.status !== 0) {
    throw new Error(sayResult.stderr || sayResult.stdout || 'say 执行失败');
  }

  const convertResult = spawnSync('afconvert', ['-f', 'WAVE', '-d', 'LEI16', tempAiffPath, outputPath], {
    encoding: 'utf8',
  });

  unlinkSync(tempAiffPath);

  if (convertResult.status !== 0) {
    throw new Error(convertResult.stderr || convertResult.stdout || 'afconvert 执行失败');
  }
};

// ========== 异步执行 Worker（带实时日志）==========

const runWorkerAsync = ({pythonCommand, workerPath, payload, label}) => {
  return new Promise((resolve, reject) => {
    const startTime = Date.now();
    const stdoutLines = [];
    const stderrLines = [];
    
    console.log(`[${label}] 启动 worker...`);
    
    const child = spawn(pythonCommand, ['-u', workerPath], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    
    // 实时转发 stdout
    const stdoutRl = createInterface({input: child.stdout});
    stdoutRl.on('line', (line) => {
      stdoutLines.push(line);
      // 实时打印进度信息
      if (line.includes('[PROGRESS]') || line.includes('[cosyvoice]')) {
        console.log(line);
      }
    });
    
    // 实时转发 stderr
    const stderrRl = createInterface({input: child.stderr});
    stderrRl.on('line', (line) => {
      stderrLines.push(line);
      // 错误信息实时打印
      if (line.includes('[cosyvoice]') || line.includes('Error') || line.includes('错误')) {
        console.error(line);
      }
    });
    
    // 发送输入数据
    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
    
    // 处理进程结束
    child.on('close', (code) => {
      const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
      console.log(`[${label}] Worker 完成，耗时 ${elapsed}s，退出码: ${code}`);
      
      if (code !== 0) {
        const errorMsg = stderrLines.join('\n') || stdoutLines.join('\n') || `${label} worker 执行失败`;
        reject(new Error(errorMsg));
        return;
      }
      
      // 解析最后的 JSON 输出
      const lastJsonLine = [...stdoutLines].reverse().find(line => {
        try {
          JSON.parse(line);
          return true;
        } catch {
          return false;
        }
      });
      
      if (lastJsonLine) {
        try {
          const result = JSON.parse(lastJsonLine);
          resolve(result);
        } catch {
          resolve({success: true, rawOutput: stdoutLines.join('\n')});
        }
      } else {
        resolve({success: true, rawOutput: stdoutLines.join('\n')});
      }
    });
    
    child.on('error', (err) => {
      reject(new Error(`Failed to start ${label} worker: ${err.message}`));
    });
  });
};

const runQwenWorkerAsync = ({pythonCommand, payload}) => {
  return runWorkerAsync({
    pythonCommand,
    workerPath: QWEN_WORKER_PATH,
    payload,
    label: 'qwen-local'
  });
};

const runCosyvoiceWorkerAsync = async ({pythonCommand, payload}) => {
  // 使用文件传递参数，避免 stdin 管道问题
  const fs = await import('fs');
  const os = await import('os');
  const path = await import('path');
  
  const tmpDir = os.tmpdir();
  const inputFile = path.join(tmpDir, `cosyvoice-input-${Date.now()}.json`);
  
  // 写入任务数据到临时文件
  fs.writeFileSync(inputFile, JSON.stringify(payload));
  
  // 调用 worker，传递文件路径
  return new Promise((resolve, reject) => {
    const startTime = Date.now();
    const stdoutLines = [];
    const stderrLines = [];
    
    console.log(`[cosyvoice] 启动 worker...`);
    
    const child = spawn(pythonCommand, ['-u', COSYVOICE_WORKER_PATH, '--input-file', inputFile], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    
    // 实时转发 stdout
    const stdoutRl = createInterface({input: child.stdout});
    stdoutRl.on('line', (line) => {
      stdoutLines.push(line);
      if (line.includes('[PROGRESS]') || line.includes('[cosyvoice]')) {
        console.log(line);
      }
    });
    
    // 实时转发 stderr
    const stderrRl = createInterface({input: child.stderr});
    stderrRl.on('line', (line) => {
      stderrLines.push(line);
      if (line.includes('[cosyvoice]') || line.includes('Error') || line.includes('错误')) {
        console.error(line);
      }
    });
    
    child.on('close', (code) => {
      const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
      console.log(`[cosyvoice] Worker 完成，耗时 ${elapsed}s，退出码: ${code}`);
      
      // 清理临时文件
      try {
        if (fs.existsSync(inputFile)) {
          fs.unlinkSync(inputFile);
        }
      } catch (e) {
        // ignore cleanup errors
      }
      
      if (code !== 0) {
        const errorMsg = stderrLines.join('\n') || stdoutLines.join('\n') || 'cosyvoice worker 执行失败';
        reject(new Error(errorMsg));
        return;
      }
      
      const lastJsonLine = [...stdoutLines].reverse().find(line => {
        try {
          JSON.parse(line);
          return true;
        } catch {
          return false;
        }
      });
      
      if (lastJsonLine) {
        try {
          const result = JSON.parse(lastJsonLine);
          resolve(result);
        } catch {
          resolve({success: true, rawOutput: stdoutLines.join('\n')});
        }
      } else {
        resolve({success: true, rawOutput: stdoutLines.join('\n')});
      }
    });
    
    child.on('error', (err) => {
      // 清理临时文件
      try {
        if (fs.existsSync(inputFile)) {
          fs.unlinkSync(inputFile);
        }
      } catch (e) {
        // ignore cleanup errors
      }
      reject(new Error(`Failed to start cosyvoice worker: ${err.message}`));
    });
  });
};

const parseWorkerJson = (text) => {
  const trimmed = String(text ?? '').trim();

  if (!trimmed) {
    return null;
  }

  try {
    return JSON.parse(trimmed);
  } catch {
    const lines = trimmed
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .reverse();

    for (const line of lines) {
      try {
        return JSON.parse(line);
      } catch {
        // continue searching the last JSON line in mixed stdout/stderr output
      }
    }

    return null;
  }
};

export const checkQwenLocalEnvironment = ({pythonCommand = process.env.QWEN_PYTHON ?? 'python3'} = {}) => {
  const result = runQwenWorker({pythonCommand, args: ['--check']});
  const parsed = parseWorkerJson(result.stdout) ?? parseWorkerJson(result.stderr);

  return {
    ok: result.status === 0 && Boolean(parsed?.ok),
    pythonCommand,
    details: parsed,
    stdout: result.stdout,
    stderr: result.stderr,
  };
};

// ========== 异步语音生成 ==========

const generateSpeechWithQwenAsync = async ({slides, ttsConfig}) => {
  if (ttsConfig.mode === 'base') {
    throw new Error('当前 `qwen-local` provider 暂不支持 Base/VoiceClone 模式，请先使用 VoiceDesign 或 CustomVoice 模型。');
  }

  const items = slides
    .filter((slide) => slide.narration)
    .map((slide) => ({
      text: slide.narration,
      outputPath: slide.audioOutputPath,
      language: ttsConfig.language,
      speaker: ttsConfig.voice,
      instruct: ttsConfig.instruction,
    }));

  if (items.length === 0) {
    return;
  }

  console.log(`[qwen-local] 使用模型: ${ttsConfig.model}`);
  console.log(`[qwen-local] 待合成: ${items.length} 个音频`);

  const result = await runQwenWorkerAsync({
    pythonCommand: ttsConfig.pythonCommand,
    payload: {
      model: ttsConfig.model,
      mode: ttsConfig.mode,
      device: ttsConfig.device,
      dtype: ttsConfig.dtype,
      attnImplementation: ttsConfig.attnImplementation,
      items,
    },
  });

  if (!result.success) {
    const message = result.error ?? 'Qwen3-TTS worker 执行失败';
    throw new Error(`${message}\n\n可先执行: \`npm run qwen:doctor\` 检查本地 Python / qwen-tts 环境。`);
  }
};

const generateSpeechWithCosyvoiceAsync = async ({slides, ttsConfig}) => {
  if (!ttsConfig.referenceAudio) {
    throw new Error('CosyVoice 需要参考音频。请设置环境变量 COSYVOICE_REFERENCE_AUDIO 或在 frontmatter 中添加 ttsReferenceAudio 字段。');
  }

  // 规范化文本 + 缓存检查
  const allItems = slides
    .filter((slide) => slide.narration)
    .map((slide) => {
      const normalizedText = normalizeForTTS(slide.narration);
      const hash = ttsHash(normalizedText, [ttsConfig.model, ttsConfig.referenceAudio, ttsConfig.speed]);
      const cached = checkTtsCache(hash, slide.audioOutputPath);
      return {
        text: normalizedText,
        outputPath: slide.audioOutputPath,
        language: ttsConfig.language,
        hash,
        cached,
      };
    });

  const uncachedItems = allItems.filter((item) => !item.cached);
  const cachedCount = allItems.length - uncachedItems.length;

  if (cachedCount > 0) {
    console.log(`[cosyvoice] ${cachedCount}/${allItems.length} slides hit TTS cache, skipping`);
  }

  if (uncachedItems.length === 0) {
    console.log('[cosyvoice] all slides cached, no TTS generation needed');
    return;
  }

  console.log(`[cosyvoice] 使用模型: ${ttsConfig.model}`);
  console.log(`[cosyvoice] 参考音频: ${ttsConfig.referenceAudio}`);
  console.log(`[cosyvoice] prompt_text: ${ttsConfig.promptText ? ttsConfig.promptText.substring(0, 50) + '...' : '(未设置，使用默认)'}`);
  console.log(`[cosyvoice] 待合成: ${uncachedItems.length}/${allItems.length} 个音频`);

  const payload = {
    model: ttsConfig.model,
    reference_audio: ttsConfig.referenceAudio,
    speed: ttsConfig.speed,
    items: uncachedItems.map(({text, outputPath, language}) => ({text, outputPath, language})),
  };

  if (ttsConfig.promptText) {
    payload.prompt_text = ttsConfig.promptText;
    console.log(`[cosyvoice] 已添加 prompt_text 到 payload`);
  } else {
    console.log(`[cosyvoice] 未设置 prompt_text，将使用 worker 默认值`);
  }

  const result = await runCosyvoiceWorkerAsync({
    pythonCommand: ttsConfig.pythonCommand,
    payload,
  });

  if (!result.success) {
    const message = result.error ?? 'CosyVoice worker 执行失败';
    throw new Error(`${message}\n\n可先执行: \`python scripts/cosyvoice_tts_worker.py --check\` 检查环境。`);
  }

  // 存入缓存
  for (const item of uncachedItems) {
    saveTtsCache(item.hash, item.outputPath);
  }
};

// ========== 同步版本（保留用于兼容）==========

const generateSpeechWithQwen = ({slides, ttsConfig}) => {
  if (ttsConfig.mode === 'base') {
    throw new Error('当前 `qwen-local` provider 暂不支持 Base/VoiceClone 模式，请先使用 VoiceDesign 或 CustomVoice 模型。');
  }

  const items = slides
    .filter((slide) => slide.narration)
    .map((slide) => ({
      text: slide.narration,
      outputPath: slide.audioOutputPath,
      language: ttsConfig.language,
      speaker: ttsConfig.voice,
      instruct: ttsConfig.instruction,
    }));

  if (items.length === 0) {
    return;
  }

  console.log(`[qwen-local] using model: ${ttsConfig.model}`);

  const result = runQwenWorker({
    pythonCommand: ttsConfig.pythonCommand,
    payload: {
      model: ttsConfig.model,
      mode: ttsConfig.mode,
      device: ttsConfig.device,
      dtype: ttsConfig.dtype,
      attnImplementation: ttsConfig.attnImplementation,
      items,
    },
  });

  if (result.status !== 0) {
    const parsed = parseWorkerJson(result.stdout) ?? parseWorkerJson(result.stderr);
    const message = parsed?.error ?? result.stderr ?? result.stdout ?? 'Qwen3-TTS worker 执行失败';
    throw new Error(`${message}\n\n可先执行: \`npm run qwen:doctor\` 检查本地 Python / qwen-tts 环境。`);
  }
};

const generateSpeechWithCosyvoice = ({slides, ttsConfig}) => {
  if (!ttsConfig.referenceAudio) {
    throw new Error('CosyVoice 需要参考音频。请设置环境变量 COSYVOICE_REFERENCE_AUDIO 或在 frontmatter 中添加 ttsReferenceAudio 字段。');
  }

  const allItems = slides
    .filter((slide) => slide.narration)
    .map((slide) => {
      const normalizedText = normalizeForTTS(slide.narration);
      const hash = ttsHash(normalizedText, [ttsConfig.model, ttsConfig.referenceAudio, ttsConfig.speed]);
      const cached = checkTtsCache(hash, slide.audioOutputPath);
      return {text: normalizedText, outputPath: slide.audioOutputPath, language: ttsConfig.language, hash, cached};
    });

  const uncachedItems = allItems.filter((item) => !item.cached);
  const cachedCount = allItems.length - uncachedItems.length;
  if (cachedCount > 0) console.log(`[cosyvoice] ${cachedCount}/${allItems.length} slides hit cache`);
  if (uncachedItems.length === 0) { console.log('[cosyvoice] all cached'); return; }

  const payload = {
    model: ttsConfig.model,
    reference_audio: ttsConfig.referenceAudio,
    speed: ttsConfig.speed,
    items: uncachedItems.map(({text, outputPath, language}) => ({text, outputPath, language})),
  };

  if (ttsConfig.promptText) {
    payload.prompt_text = ttsConfig.promptText;
  }

  console.log(`[cosyvoice] using model: ${ttsConfig.model}, reference: ${ttsConfig.referenceAudio}${ttsConfig.promptText ? ', with prompt_text' : ''}`);

  const result = runCosyvoiceWorker({
    pythonCommand: ttsConfig.pythonCommand,
    payload,
  });

  if (result.status !== 0) {
    const parsed = parseWorkerJson(result.stdout) ?? parseWorkerJson(result.stderr);
    const message = parsed?.error ?? result.stderr ?? result.stdout ?? 'CosyVoice worker 执行失败';
    throw new Error(`${message}\n\n可先执行: \`python scripts/cosyvoice_tts_worker.py --check\` 检查环境。`);
  }

  for (const item of uncachedItems) saveTtsCache(item.hash, item.outputPath);
};

// ========== MiniMax TTS ==========

const generateSpeechWithMinimax = async ({slides, ttsConfig}) => {
  if (!ttsConfig.voiceId) {
    throw new Error('MiniMax 需要 voice_id。请先运行音色克隆，或设置环境变量 MINIMAX_VOICE_ID。\n音色克隆方法: python scripts/minimax_tts_worker.py --clone /path/to/audio.wav');
  }

  const allItems = slides
    .filter((slide) => slide.narration)
    .map((slide) => {
      const normalizedText = normalizeForTTS(slide.narration);
      const hash = ttsHash(normalizedText, [ttsConfig.voiceId, ttsConfig.speed]);
      const cached = checkTtsCache(hash, slide.audioOutputPath);
      return {text: normalizedText, outputPath: slide.audioOutputPath, hash, cached};
    });

  const uncachedItems = allItems.filter((item) => !item.cached);
  const cachedCount = allItems.length - uncachedItems.length;
  if (cachedCount > 0) console.log(`[minimax] ${cachedCount}/${allItems.length} slides hit cache`);
  if (uncachedItems.length === 0) { console.log('[minimax] all cached'); return; }

  const payload = {
    voice_id: ttsConfig.voiceId,
    speed: ttsConfig.speed ?? 1.0,
    items: uncachedItems.map(({text, outputPath}) => ({text, outputPath})),
  };

  console.log(`[minimax] voice_id: ${ttsConfig.voiceId}, speed: ${payload.speed}, 待合成: ${uncachedItems.length}/${allItems.length} 个`);

  return new Promise((resolve, reject) => {
    const startTime = Date.now();
    const child = spawn(
      'python3',
      ['-u', MINIMAX_WORKER_PATH, '--voice-id', ttsConfig.voiceId, '--speed', String(payload.speed)],
      {stdio: ['pipe', 'pipe', 'pipe']},
    );

    const stdoutLines = [];
    const stderrLines = [];

    child.stdout.on('data', (chunk) => stdoutLines.push(chunk.toString()));
    child.stderr.on('data', (chunk) => {
      const line = chunk.toString();
      if (line.includes('[minimax]')) process.stdout.write(line + '\n');
      else stderrLines.push(line);
    });

    child.on('close', (code) => {
      const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
      console.log(`[minimax] Worker 完成，耗时 ${elapsed}s，退出码: ${code}`);
      if (code !== 0) {
        reject(new Error(stderrLines.join('\n') || 'MiniMax worker 执行失败'));
        return;
      }
      // 存入缓存
      for (const item of uncachedItems) saveTtsCache(item.hash, item.outputPath);
      resolve({ok: true});
    });

    child.on('error', (err) => reject(new Error(`MiniMax worker 启动失败: ${err.message}`)));

    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();
  });
};

// ── Whisper 对齐（可选，WHISPER_ALIGN=1 启用）─────────────

const WHISPER_ENABLED = process.env.WHISPER_ALIGN === '1' || process.env.WHISPER_ALIGN === 'true';
const WHISPER_MODEL = process.env.WHISPER_MODEL ?? 'base';

const resolveWhisperPython = () => {
  if (process.env.WHISPER_PYTHON) return process.env.WHISPER_PYTHON;
  // 复用 CosyVoice venv
  if (process.env.COSYVOICE_PYTHON) return process.env.COSYVOICE_PYTHON;
  const localVenvPython = join(process.cwd(), '.venv-cosyvoice', 'bin', 'python');
  return existsSync(localVenvPython) ? localVenvPython : 'python3';
};

const runWhisperAlignment = async (items) => {
  const pythonCommand = resolveWhisperPython();
  const payload = {model: WHISPER_MODEL, items};

  return new Promise((resolve, reject) => {
    const child = spawn(pythonCommand, ['-u', WHISPER_WORKER_PATH], {
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    const stdoutLines = [];
    const stderrRl = createInterface({input: child.stderr});
    stderrRl.on('line', (line) => {
      if (line.includes('[whisper]')) console.log(line);
    });

    const stdoutRl = createInterface({input: child.stdout});
    stdoutRl.on('line', (line) => stdoutLines.push(line));

    child.stdin.write(JSON.stringify(payload));
    child.stdin.end();

    child.on('close', (code) => {
      if (code !== 0) {
        console.warn('[whisper] alignment failed, falling back to weight-based captions');
        resolve(null);
        return;
      }
      const last = [...stdoutLines].reverse().find((l) => { try { JSON.parse(l); return true; } catch { return false; } });
      if (last) {
        try { resolve(JSON.parse(last)); } catch { resolve(null); }
      } else {
        resolve(null);
      }
    });

    child.on('error', () => {
      console.warn('[whisper] worker not available, falling back to weight-based captions');
      resolve(null);
    });
  });
};

/**
 * 用 Whisper 时间戳构建 caption cues（替代字符权重版）
 */
const buildCaptionCuesFromAlignment = (segments, fps) => {
  if (!segments || segments.length === 0) return null;

  return segments.map((seg, i) => ({
    id: `cue-${i + 1}`,
    text: seg.text,
    startFrame: Math.round(seg.start * fps),
    endFrame: Math.round(seg.end * fps),
  }));
};

/**
 * 检查 Whisper 对齐缓存
 */
const checkAlignCache = (hash) => {
  const cachePath = join(TTS_CACHE_DIR, `${hash}.align.json`);
  if (existsSync(cachePath)) {
    try {
      return JSON.parse(readFileSync(cachePath, 'utf8'));
    } catch { return null; }
  }
  return null;
};

const saveAlignCache = (hash, segments) => {
  mkdirSync(TTS_CACHE_DIR, {recursive: true});
  const cachePath = join(TTS_CACHE_DIR, `${hash}.align.json`);
  writeFileSync(cachePath, JSON.stringify(segments), 'utf8');
};

export const getAudioDurationInSeconds = (audioPath) => {
  const ffprobeResult = spawnSync(
    'ffprobe',
    ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', audioPath],
    {encoding: 'utf8'},
  );

  if (ffprobeResult.status === 0) {
    const duration = Number(ffprobeResult.stdout.trim());
    if (Number.isFinite(duration)) {
      return duration;
    }
  }

  const afinfoResult = spawnSync('afinfo', [audioPath], {encoding: 'utf8'});
  const match = afinfoResult.stdout.match(/estimated duration:\s*([\d.]+)/i);

  if (match) {
    return Number(match[1]);
  }

  throw new Error(`无法识别音频时长: ${audioPath}`);
};

// ========== 异步版本的主函数 ==========

export const createPresentationAssetsAsync = async ({markdownText, fps, assetDir, assetPrefix, availableVoices, skipTts = false}) => {
  const {body, meta} = parseFrontmatter(markdownText);
  const rawSlides = body.split(/\n-{3,}\n/g).filter((slide) => slide.trim().length > 0);
  const slidesSource = rawSlides.length > 0 ? rawSlides : [body];
  const ttsConfig = resolveTtsConfig({meta, markdownText, availableVoices});

  mkdirSync(assetDir, {recursive: true});

  const slideDrafts = slidesSource.map((slideSource, index) => {
    const cleanedMarkdown = stripControlComments(slideSource);
    const {voiceoverText} = extractVoiceover(slideSource);
    const narration = voiceoverText || markdownToPlainText(cleanedMarkdown);
    const wordCount = getWordCount(cleanedMarkdown);
    const explicitDurationInFrames = extractDurationInFrames(slideSource, fps);
    const estimatedSeconds = 2.5 + getWordCount(narration || cleanedMarkdown) * 0.2;
    const estimatedDurationInFrames = Math.round(clamp(estimatedSeconds, MIN_SLIDE_SECONDS, MAX_SLIDE_SECONDS) * fps);
    const fileName = `slide-${String(index + 1).padStart(2, '0')}.wav`;
    const audioOutputPath = join(assetDir, fileName);
    const relativeAudioPath = `${assetPrefix}/${fileName}`;

    return {
      id: `slide-${index + 1}`,
      heading: getHeading(cleanedMarkdown, index),
      markdown: cleanedMarkdown,
      narration,
      wordCount,
      explicitDurationInFrames,
      estimatedDurationInFrames,
      audioOutputPath,
      relativeAudioPath,
    };
  });

  // 使用异步版本生成语音（如果未设置跳过 TTS）
  if (!skipTts) {
    if (ttsConfig.provider === 'qwen-local') {
      await generateSpeechWithQwenAsync({slides: slideDrafts, ttsConfig});
    } else if (ttsConfig.provider === 'cosyvoice-local') {
      await generateSpeechWithCosyvoiceAsync({slides: slideDrafts, ttsConfig});
    } else if (ttsConfig.provider === 'minimax-local') {
      await generateSpeechWithMinimax({slides: slideDrafts, ttsConfig});
    } else {
      slideDrafts.forEach((slide) => {
        if (!slide.narration) {
          return;
        }

        generateSpeech({
          text: slide.narration,
          voice: ttsConfig.voice,
          rate: ttsConfig.rate,
          outputPath: slide.audioOutputPath,
        });
      });
    }
  } else {
    console.log('[pipeline] 跳过语音生成 (skipTts=true)');
  }

  // ── Whisper 对齐（可选）──
  let whisperResults = new Map();
  if (WHISPER_ENABLED && !skipTts) {
    const alignItems = slideDrafts
      .filter((s) => s.narration && existsSync(s.audioOutputPath))
      .map((s) => {
        const hash = ttsHash(normalizeForTTS(s.narration), ['whisper', WHISPER_MODEL]);
        const cached = checkAlignCache(hash);
        return {audioPath: s.audioOutputPath, text: s.narration, id: s.id, hash, cached};
      });

    const uncached = alignItems.filter((it) => !it.cached);
    // 先填入缓存命中的
    for (const it of alignItems) {
      if (it.cached) whisperResults.set(it.id, it.cached);
    }

    if (uncached.length > 0) {
      console.log(`[whisper] aligning ${uncached.length} slides (${alignItems.length - uncached.length} cached)`);
      const result = await runWhisperAlignment(
        uncached.map((it) => ({audio_path: it.audioPath, text: it.text}))
      );
      if (result?.results) {
        uncached.forEach((it, i) => {
          const segments = result.results[i]?.segments;
          if (segments?.length > 0) {
            whisperResults.set(it.id, segments);
            saveAlignCache(it.hash, segments);
          }
        });
      }
    }
  }

  const slides = slideDrafts.map((slide) => {
    const audioDurationInFrames = (!skipTts && slide.narration)
      ? Math.max(1, Math.round(getAudioDurationInSeconds(slide.audioOutputPath) * fps))
      : undefined;
    const durationInFrames = Math.max(
      slide.explicitDurationInFrames ?? 0,
      slide.estimatedDurationInFrames,
      audioDurationInFrames ? audioDurationInFrames + Math.round(AUDIO_TAIL_SECONDS * fps) : 0,
    );
    const cueDurationInFrames = audioDurationInFrames ?? durationInFrames;

    // Whisper 对齐优先，fallback 到字符权重
    const whisperSegments = whisperResults.get(slide.id);
    const captionCues = (whisperSegments && buildCaptionCuesFromAlignment(whisperSegments, fps))
      || buildCaptionCues(slide.narration, cueDurationInFrames, fps);

    return {
      id: slide.id,
      heading: slide.heading,
      markdown: slide.markdown,
      narration: slide.narration,
      wordCount: slide.wordCount,
      durationInFrames,
      captionCues,
      audioSrc: (!skipTts && slide.narration) ? slide.relativeAudioPath : undefined,
      audioDurationInFrames,
    };
  });

  const totalFrames = slides.reduce((sum, slide) => sum + slide.durationInFrames, 0);

  return {
    meta: {
      ...meta,
      ttsProvider: ttsConfig.provider,
      ttsVoice: ttsConfig.voice,
      ttsRate: ttsConfig.rate,
      ttsModel: ttsConfig.model,
      ttsLanguage: ttsConfig.language,
      ttsInstruction: ttsConfig.instruction,
      ttsReferenceAudio: ttsConfig.referenceAudio,
    },
    slides,
    totalFrames,
  };
};

// ========== 同步版本（保留用于兼容）==========

export const createPresentationAssets = ({markdownText, fps, assetDir, assetPrefix, availableVoices}) => {
  const {body, meta} = parseFrontmatter(markdownText);
  const rawSlides = body.split(/\n-{3,}\n/g).filter((slide) => slide.trim().length > 0);
  const slidesSource = rawSlides.length > 0 ? rawSlides : [body];
  const ttsConfig = resolveTtsConfig({meta, markdownText, availableVoices});

  mkdirSync(assetDir, {recursive: true});

  const slideDrafts = slidesSource.map((slideSource, index) => {
    const cleanedMarkdown = stripControlComments(slideSource);
    const {voiceoverText} = extractVoiceover(slideSource);
    const narration = voiceoverText || markdownToPlainText(cleanedMarkdown);
    const wordCount = getWordCount(cleanedMarkdown);
    const explicitDurationInFrames = extractDurationInFrames(slideSource, fps);
    const estimatedSeconds = 2.5 + getWordCount(narration || cleanedMarkdown) * 0.2;
    const estimatedDurationInFrames = Math.round(clamp(estimatedSeconds, MIN_SLIDE_SECONDS, MAX_SLIDE_SECONDS) * fps);
    const fileName = `slide-${String(index + 1).padStart(2, '0')}.wav`;
    const audioOutputPath = join(assetDir, fileName);
    const relativeAudioPath = `${assetPrefix}/${fileName}`;

    return {
      id: `slide-${index + 1}`,
      heading: getHeading(cleanedMarkdown, index),
      markdown: cleanedMarkdown,
      narration,
      wordCount,
      explicitDurationInFrames,
      estimatedDurationInFrames,
      audioOutputPath,
      relativeAudioPath,
    };
  });

  if (ttsConfig.provider === 'qwen-local') {
    generateSpeechWithQwen({slides: slideDrafts, ttsConfig});
  } else if (ttsConfig.provider === 'cosyvoice-local') {
    generateSpeechWithCosyvoice({slides: slideDrafts, ttsConfig});
  } else {
    slideDrafts.forEach((slide) => {
      if (!slide.narration) {
        return;
      }

      generateSpeech({
        text: slide.narration,
        voice: ttsConfig.voice,
        rate: ttsConfig.rate,
        outputPath: slide.audioOutputPath,
      });
    });
  }

  const slides = slideDrafts.map((slide) => {
    const audioDurationInFrames = slide.narration
      ? Math.max(1, Math.round(getAudioDurationInSeconds(slide.audioOutputPath) * fps))
      : undefined;
    const durationInFrames = Math.max(
      slide.explicitDurationInFrames ?? 0,
      slide.estimatedDurationInFrames,
      audioDurationInFrames ? audioDurationInFrames + Math.round(AUDIO_TAIL_SECONDS * fps) : 0,
    );
    const cueDurationInFrames = audioDurationInFrames ?? durationInFrames;

    return {
      id: slide.id,
      heading: slide.heading,
      markdown: slide.markdown,
      narration: slide.narration,
      wordCount: slide.wordCount,
      durationInFrames,
      captionCues: buildCaptionCues(slide.narration, cueDurationInFrames, fps),
      audioSrc: slide.narration ? slide.relativeAudioPath : undefined,
      audioDurationInFrames,
    };
  });

  const totalFrames = slides.reduce((sum, slide) => sum + slide.durationInFrames, 0);

  return {
    meta: {
      ...meta,
      ttsProvider: ttsConfig.provider,
      ttsVoice: ttsConfig.voice,
      ttsRate: ttsConfig.rate,
      ttsModel: ttsConfig.model,
      ttsLanguage: ttsConfig.language,
      ttsInstruction: ttsConfig.instruction,
      ttsReferenceAudio: ttsConfig.referenceAudio,
    },
    slides,
    totalFrames,
  };
};

export const formatSrtTime = (totalSeconds) => {
  const milliseconds = Math.max(0, Math.round(totalSeconds * 1000));
  const hours = Math.floor(milliseconds / 3600000);
  const minutes = Math.floor((milliseconds % 3600000) / 60000);
  const seconds = Math.floor((milliseconds % 60000) / 1000);
  const remainder = milliseconds % 1000;

  return [hours, minutes, seconds]
    .map((value) => String(value).padStart(2, '0'))
    .join(':') + `,${String(remainder).padStart(3, '0')}`;
};

export const buildSrt = (presentation, fps) => {
  const entries = [];
  let slideOffset = 0;
  let index = 1;

  presentation.slides.forEach((slide) => {
    slide.captionCues.forEach((cue) => {
      const startFrame = slideOffset + cue.startFrame;
      const endFrame = slideOffset + cue.endFrame;
      entries.push(`${index}\n${formatSrtTime(startFrame / fps)} --> ${formatSrtTime(endFrame / fps)}\n${cue.text}\n`);
      index += 1;
    });

    slideOffset += slide.durationInFrames;
  });

  return entries.join('\n');
};

export const writeTextFile = (filePath, content) => {
  writeFileSync(filePath, content, 'utf8');
};

export const writePreviewModule = ({targetPath, markdownText, presentation}) => {
  const moduleContent = `import type {MarkdownPresentation} from '../markdown';\n\nexport const previewMarkdown = ${JSON.stringify(markdownText)};\n\nexport const previewPresentation: MarkdownPresentation = ${JSON.stringify(presentation, null, 2)};\n`;
  writeFileSync(targetPath, moduleContent, 'utf8');
};
