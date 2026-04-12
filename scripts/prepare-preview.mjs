#!/usr/bin/env node

import {mkdirSync} from 'node:fs';
import {basename, extname, resolve} from 'node:path';

import {
  buildSrt,
  createPresentationAssetsAsync,
  DEFAULT_FPS,
  readMarkdownFile,
  sanitizeFileSegment,
  writePreviewModule,
  writeTextFile,
} from './lib/markdown-video-pipeline.mjs';

const cwd = process.cwd();

// 解析命令行参数
const args = process.argv.slice(2);
const skipTts = args.includes('--skip-tts') || args.includes('--no-tts') || process.env.SKIP_TTS === 'true';

// 过滤掉参数选项，获取文件路径
const positionalArgs = args.filter(arg => !arg.startsWith('--'));
const previewSource = positionalArgs[0] ?? process.env.PREVIEW_MARKDOWN ?? 'examples/demo.md';
const inputPath = resolve(cwd, previewSource);

console.log('='.repeat(60));
console.log('Markdown to Video - 预览素材生成器');
console.log('='.repeat(60));
console.log(`输入文件: ${inputPath}`);
if (skipTts) {
  console.log('语音生成: 已跳过 (仅生成页面效果)');
}

const startTime = Date.now();

try {
  const markdownText = readMarkdownFile(inputPath);
  const assetKey = sanitizeFileSegment(basename(inputPath, extname(inputPath))) || 'preview';
  const assetDir = resolve(cwd, 'public', 'generated', assetKey);
  const assetPrefix = `generated/${assetKey}`;
  const generatedSrcDir = resolve(cwd, 'src', 'generated');
  const previewModulePath = resolve(generatedSrcDir, 'preview-presentation.ts');
  const previewSrtPath = resolve(cwd, 'dist', `${assetKey}.preview.srt`);

  mkdirSync(generatedSrcDir, {recursive: true});
  mkdirSync(resolve(cwd, 'dist'), {recursive: true});

  console.log(`资源目录: ${assetDir}`);
  console.log(`输出模块: ${previewModulePath}`);
  console.log('-'.repeat(60));

  const presentation = await createPresentationAssetsAsync({
    markdownText,
    fps: DEFAULT_FPS,
    assetDir,
    assetPrefix,
    skipTts,
  });

  writePreviewModule({
    targetPath: previewModulePath,
    markdownText,
    presentation,
  });
  writeTextFile(previewSrtPath, buildSrt(presentation, DEFAULT_FPS));

  const elapsed = ((Date.now() - startTime) / 1000).toFixed(1);
  
  console.log('-'.repeat(60));
  console.log('✓ 预览素材准备完成!');
  console.log(`  模块: ${previewModulePath}`);
  console.log(`  字幕: ${previewSrtPath}`);
  console.log(`  幻灯片: ${presentation.slides.length} 页`);
  console.log(`  总帧数: ${presentation.totalFrames} 帧 (${(presentation.totalFrames / DEFAULT_FPS).toFixed(1)} 秒)`);
  console.log(`  耗时: ${elapsed}s`);
  console.log('='.repeat(60));
  
  // 输出摘要信息
  console.log('\n幻灯片摘要:');
  presentation.slides.forEach((slide, i) => {
    const duration = (slide.durationInFrames / DEFAULT_FPS).toFixed(1);
    const audioInfo = slide.audioDurationInFrames 
      ? `音频 ${(slide.audioDurationInFrames / DEFAULT_FPS).toFixed(1)}s` 
      : '无音频';
    console.log(`  ${i + 1}. ${slide.heading.substring(0, 30)}${slide.heading.length > 30 ? '...' : ''} (${duration}s, ${audioInfo})`);
  });
  
} catch (error) {
  console.error('\n✗ 错误:', error.message);
  if (error.stack) {
    console.error('\n堆栈:', error.stack);
  }
  process.exit(1);
}
