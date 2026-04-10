#!/usr/bin/env node
/**
 * md-to-remotion.ts
 *
 * 将普通 Markdown 转换为 Remotion 格式的基础解析器。
 * 主要功能：
 *   1. 解析 frontmatter
 *   2. 按 --- 分页
 *   3. 提取每页的标题和内容
 *   4. 估算每页时长
 *
 * 旁白生成由 LLM 在 Skill 调用时完成。
 */

import * as fs from 'fs';
import * as path from 'path';
import { parseFrontmatter, type PresentationMeta } from '../src/markdown';

const DEFAULT_THEME = '#7c3aed';

interface SlideSource {
  heading: string;
  markdown: string;
  content: string;
  wordCount: number;
}

interface ConversionResult {
  meta: PresentationMeta;
  slides: SlideSource[];
  totalWordCount: number;
}

/**
 * 估算文字的字数（中文按字符，英文按单词）
 */
function getWordCount(text: string): number {
  const latinWords = text.match(/[A-Za-z0-9_]+/g)?.length ?? 0;
  const chineseCharacters = text.match(/[\u4E00-\u9FFF]/g)?.length ?? 0;
  return latinWords + Math.ceil(chineseCharacters / 2);
}

/**
 * 提取页面标题（H1 或 H2）
 */
function extractHeading(markdown: string): string {
  const match = markdown.match(/^#{1,2}\s+(.+)$/m);
  return match?.[1]?.trim() ?? '无标题';
}

/**
 * 去除 markdown 语法，只保留纯文本内容
 */
function stripMarkdown(text: string): string {
  return text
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
}

/**
 * 主转换函数
 */
export function convertToRemotionMarkdown(markdown: string): ConversionResult {
  const { body, meta } = parseFrontmatter(markdown);

  // 按 --- 分页
  const rawSlides = body.split(/\n-{3,}\n/g).filter((slide: string) => slide.trim().length > 0);

  const slides: SlideSource[] = rawSlides.map((slideSource: string) => {
    const cleaned = slideSource.trim();
    const heading = extractHeading(cleaned);
    const content = stripMarkdown(cleaned);
    const wordCount = getWordCount(content);

    return {
      heading,
      markdown: cleaned,
      content,
      wordCount,
    };
  });

  const totalWordCount = slides.reduce((sum, slide) => sum + slide.wordCount, 0);

  return {
    meta: {
      ...meta,
      themeColor: meta.themeColor ?? DEFAULT_THEME,
    },
    slides,
    totalWordCount,
  };
}

/**
 * 生成 Remotion 格式的 Markdown（不含旁白）
 */
export function generateRemotionMarkdown(
  originalMarkdown: string,
  options: {
    slidesPerPage?: number;
  } = {}
): string {
  const result = convertToRemotionMarkdown(originalMarkdown);
  const { meta, slides } = result;

  // 构建 frontmatter
  const frontmatter = [
    '---',
    `title: ${meta.title ?? 'Untitled'}`,
    meta.subtitle ? `subtitle: ${meta.subtitle}` : null,
    `themeColor: ${meta.themeColor ?? DEFAULT_THEME}`,
    'ttsVoice: Vivian',
    'ttsLanguage: Chinese',
    '---',
    '',
  ]
    .filter(Boolean)
    .join('\n') + '\n';

  // 构建每页内容
  const slidesContent = slides
    .map((slide, index) => {
      const duration = Math.max(3, Math.min(9, Math.round(slide.wordCount * 0.05)));
      return [
        `${slide.markdown}`,
        '',
        `<!-- voiceover`,
        `第 ${index + 1} 页旁白（待生成）...`,
        `-->`,
        '',
        `<!-- duration: ${duration} -->`,
        '',
        '---',
        '',
      ].join('\n');
    })
    .join('\n');

  return frontmatter + slidesContent;
}

// CLI 入口
if (require.main === module) {
  const inputPath = process.argv[2];

  if (!inputPath) {
    console.error('用法: npx ts-node scripts/md-to-remotion.ts <markdown-file>');
    process.exit(1);
  }

  const absolutePath = path.resolve(process.cwd(), inputPath);

  if (!fs.existsSync(absolutePath)) {
    console.error(`文件不存在: ${absolutePath}`);
    process.exit(1);
  }

  const markdown = fs.readFileSync(absolutePath, 'utf-8');
  const result = convertToRemotionMarkdown(markdown);

  console.log('\n📊 转换结果:\n');
  console.log(`标题: ${result.meta.title ?? '未设置'}`);
  console.log(`主题色: ${result.meta.themeColor}`);
  console.log(`总页数: ${result.slides.length}`);
  console.log(`总字数: ${result.totalWordCount}\n`);

  console.log('📄 每页概览:\n');
  result.slides.forEach((slide, index) => {
    console.log(`  第 ${index + 1} 页: ${slide.heading}`);
    console.log(`    字数: ${slide.wordCount}, 预估时长: ${Math.max(3, Math.min(9, Math.round(slide.wordCount * 0.05)))}s`);
  });

  const outputPath = absolutePath.replace(/\.md$/, '_remotion.md');
  const remotionMarkdown = generateRemotionMarkdown(markdown);
  fs.writeFileSync(outputPath, remotionMarkdown, 'utf-8');

  console.log(`\n✅ 已生成 Remotion 格式: ${outputPath}`);
  console.log('\n💡 下一步: 用 LLM 为每页的 <!-- voiceover --> 部分生成旁白文字。');
}
