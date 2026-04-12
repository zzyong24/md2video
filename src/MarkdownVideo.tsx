import React, {useEffect, useRef, useState} from 'react';
import ReactMarkdown, {type Components} from 'react-markdown';
import remarkGfm from 'remark-gfm';

// DEBUG: Mark that the module is loaded
console.log('[MarkdownVideo] Module loaded');
import {
  AbsoluteFill,
  Easing,
  Html5Audio,
  Sequence,
  interpolate,
  spring,
  staticFile,
  useCurrentFrame,
  useVideoConfig,
} from 'remotion';

import {analyzeMarkdownPresentation, type CaptionCue, type MarkdownPresentation, type MarkdownSlide} from './markdown';

// 辅助函数：判断是否应该在当前页显示 subtitle（只在第一页和最后一页显示）
const shouldShowSubtitle = (slideIndex: number, totalSlides: number): boolean => {
  return slideIndex === 0 || slideIndex === totalSlides - 1;
};

// Mermaid 图表组件
const MermaidChart: React.FC<{code: string}> = ({code}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [svg, setSvg] = useState<string>('');
  const [error, setError] = useState<string>('');
  const frame = useCurrentFrame();

  useEffect(() => {
    let cancelled = false;

    const renderMermaid = async () => {
      try {
        const mermaid = await import('mermaid');
        const {default: mermaidLib} = mermaid;

        mermaidLib.initialize({
          startOnLoad: false,
          theme: 'dark',
          themeVariables: {
            primaryColor: '#3b82f6',
            primaryTextColor: '#f8fafc',
            primaryBorderColor: '#60a5fa',
            lineColor: '#94a3b8',
            secondaryColor: '#1e293b',
            tertiaryColor: '#0f172a',
            background: 'transparent',
            mainBkg: '#1e293b',
            secondBkg: '#0f172a',
            nodeBorder: '#60a5fa',
            clusterBkg: '#1e293b',
            clusterBorder: '#3b82f6',
            titleColor: '#f8fafc',
            edgeLabelBackground: '#0f172a',
            nodeTextColor: '#f8fafc',
          },
          flowchart: {
            useMaxWidth: true,
            htmlLabels: true,
            curve: 'basis',
          },
          sequence: {
            useMaxWidth: true,
          },
          gantt: {
            useMaxWidth: true,
          },
        });

        const {svg: renderedSvg} = await mermaidLib.render(
          `mermaid-${Math.random().toString(36).slice(2)}`,
          code
        );

        if (!cancelled) {
          setSvg(renderedSvg);
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : '渲染失败');
        }
      }
    };

    renderMermaid();

    return () => {
      cancelled = true;
    };
  }, [code]);

  // ── Mermaid 逐步显示：节点先出现，边后出现 ──
  useEffect(() => {
    if (!containerRef.current || !svg) return;

    const nodes = containerRef.current.querySelectorAll('.node');
    const edges = containerRef.current.querySelectorAll('.edgePath, .edgeLabel');

    const totalElements = nodes.length + edges.length;
    if (totalElements === 0) return;

    const framesPerElement = Math.max(3, Math.floor(60 / Math.max(totalElements, 1)));
    const startDelay = 10;

    nodes.forEach((node, i) => {
      const el = node as HTMLElement;
      const elementFrame = startDelay + i * framesPerElement;
      const progress = Math.min(1, Math.max(0, (frame - elementFrame) / 6));
      el.style.opacity = String(progress);
      el.style.transform = `scale(${0.85 + progress * 0.15})`;
      el.style.transformOrigin = 'center center';
    });

    const edgeStart = startDelay + nodes.length * framesPerElement;
    edges.forEach((edge, i) => {
      const el = edge as HTMLElement;
      const elementFrame = edgeStart + i * Math.max(2, Math.floor(framesPerElement / 2));
      const progress = Math.min(1, Math.max(0, (frame - elementFrame) / 4));
      el.style.opacity = String(progress);
    });
  }, [frame, svg]);

  if (error) {
    return (
      <div style={styles.mermaidError}>
        <div style={styles.mermaidErrorTitle}>⚠️ Mermaid 渲染错误</div>
        <pre style={styles.mermaidErrorCode}>{error}</pre>
        <pre style={styles.mermaidSource}>{code}</pre>
      </div>
    );
  }

  if (!svg) {
    return (
      <div style={styles.mermaidLoading}>
        <div style={styles.mermaidLoadingSpinner} />
        <span>渲染图表中...</span>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      style={styles.mermaidContainer}
      dangerouslySetInnerHTML={{__html: svg}}
    />
  );
};

export type MarkdownVideoProps = {
  markdown: string;
  themeColor?: string;
  presentation?: MarkdownPresentation;
};

type SlideVariant = 'hero' | 'split-list' | 'timeline' | 'grid' | 'spotlight' | 'code' | 'panel';

type SlideStructure = {
  bulletItems: string[];
  orderedItems: string[];
  paragraphs: string[];
  codeBlock?: string;
  codeLanguage?: string;
  strongPhrases: string[];
};

const markdownComponents: Components = {
  h1: ({children}) => <h1 style={styles.h1}>{children}</h1>,
  h2: ({children}) => <h2 style={styles.h2}>{children}</h2>,
  h3: ({children}) => <h3 style={styles.h3}>{children}</h3>,
  p: ({children}) => <p style={styles.paragraph}>{children}</p>,
  ul: ({children}) => <ul style={styles.list}>{children}</ul>,
  ol: ({children}) => <ol style={styles.list}>{children}</ol>,
  li: ({children}) => <li style={styles.listItem}>{children}</li>,
  blockquote: ({children}) => <blockquote style={styles.blockquote}>{children}</blockquote>,
  code: ({children, className, node}) => {
    const isInline = !className;

    console.log('[MarkdownVideo] code component called, className:', className, 'isInline:', isInline);

    // 行内代码
    if (isInline) {
      return <code style={styles.inlineCode}>{children}</code>;
    }

    // 代码块 - 检查是否是 mermaid
    const language = className?.replace(/^language-/, '') ?? '';
    const code = String(children).replace(/\n$/, '');

    console.log('[MarkdownVideo] code block language:', language);

    if (language === 'mermaid') {
      return <MermaidChart code={code} />;
    }

    // 其他代码块
    return <code style={styles.codeBlock} className={className}>{children}</code>;
  },
  pre: ({children, node}) => {
    // 调试: 打印 node 信息
    console.log('[MarkdownVideo] pre component called, node:', node);
    console.log('[MarkdownVideo] children:', children);

    // 从 children 中提取 code 元素的信息
    const childrenArray = React.Children.toArray(children);
    console.log('[MarkdownVideo] childrenArray:', childrenArray);

    const codeElement = childrenArray.find(
      (child): child is React.ReactElement =>
        React.isValidElement(child)
    );

    console.log('[MarkdownVideo] codeElement:', codeElement);

    if (codeElement && React.isValidElement(codeElement)) {
      const props = codeElement.props as {className?: string; children?: React.ReactNode};
      const className = props.className || '';
      const language = className.replace(/^language-/, '');
      const code = String(props.children || '').replace(/\n$/, '');

      console.log('[MarkdownVideo] detected language:', language, 'className:', className);

      // 检测 mermaid 代码块
      if (language === 'mermaid') {
        return <MermaidChart code={code} />;
      }
    }

    return <pre style={styles.preformatted}>{children}</pre>;
  },
  strong: ({children}) => <strong style={styles.strong}>{children}</strong>,
};

const getSlideOffsets = (presentation: MarkdownPresentation) => {
  let current = 0;
  return presentation.slides.map((slide) => {
    const start = current;
    current += slide.durationInFrames;
    return start;
  });
};

const getActiveCaption = (cues: CaptionCue[], frame: number) => {
  return cues.find((cue) => frame >= cue.startFrame && frame < cue.endFrame) ?? null;
};

const stripMarkdownSyntax = (value: string) => {
  return value
    .replace(/^#{1,6}\s+/, '')
    .replace(/^[-*+]\s+/, '')
    .replace(/^\d+\.\s+/, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[>*_~]/g, '')
    .trim();
};

type IconName = 'spark' | 'layers' | 'switch' | 'alert' | 'focus' | 'clock' | 'check' | 'code' | 'trend' | 'quote' | 'list';

const AppIcon: React.FC<{
  color?: string;
  name: IconName;
  size?: number;
}> = ({color = 'currentColor', name, size = 20}) => {
  const commonProps = {
    fill: 'none',
    stroke: color,
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    strokeWidth: 2.35,
  };

  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      {name === 'spark' ? (
        <>
          <path {...commonProps} d="M12 3.5 13.8 8.2 18.5 10 13.8 11.8 12 16.5 10.2 11.8 5.5 10 10.2 8.2 12 3.5Z" />
          <path {...commonProps} d="M18 4.5v3" />
          <path {...commonProps} d="M19.5 6h-3" />
        </>
      ) : null}
      {name === 'layers' ? (
        <>
          <path {...commonProps} d="m12 4.5 7.5 4.2L12 13 4.5 8.7 12 4.5Z" />
          <path {...commonProps} d="m5.7 11.6 6.3 3.5 6.3-3.5" />
          <path {...commonProps} d="m5.7 15.3 6.3 3.7 6.3-3.7" />
        </>
      ) : null}
      {name === 'switch' ? (
        <>
          <path {...commonProps} d="M7 7h10" />
          <path {...commonProps} d="m13.8 3.8 3.2 3.2-3.2 3.2" />
          <path {...commonProps} d="M17 17H7" />
          <path {...commonProps} d="m10.2 20.2-3.2-3.2 3.2-3.2" />
        </>
      ) : null}
      {name === 'alert' ? (
        <>
          <path {...commonProps} d="M12 4.5 20 18.5H4L12 4.5Z" />
          <path {...commonProps} d="M12 9.5v4.2" />
          <path {...commonProps} d="M12 16.8h.01" />
        </>
      ) : null}
      {name === 'focus' ? (
        <>
          <circle {...commonProps} cx="12" cy="12" r="6.2" />
          <circle {...commonProps} cx="12" cy="12" r="2.2" />
          <path {...commonProps} d="M12 2.8v2.4" />
          <path {...commonProps} d="M12 18.8v2.4" />
          <path {...commonProps} d="M2.8 12h2.4" />
          <path {...commonProps} d="M18.8 12h2.4" />
        </>
      ) : null}
      {name === 'clock' ? (
        <>
          <circle {...commonProps} cx="12" cy="12" r="8.2" />
          <path {...commonProps} d="M12 7.8v4.7l3.3 2" />
        </>
      ) : null}
      {name === 'check' ? (
        <>
          <circle {...commonProps} cx="12" cy="12" r="8.2" />
          <path {...commonProps} d="m8.4 12.2 2.4 2.5 4.9-5" />
        </>
      ) : null}
      {name === 'code' ? (
        <>
          <path {...commonProps} d="m9.2 8.2-4 3.8 4 3.8" />
          <path {...commonProps} d="m14.8 8.2 4 3.8-4 3.8" />
          <path {...commonProps} d="m13.1 5.6-2.2 12.8" />
        </>
      ) : null}
      {name === 'trend' ? (
        <>
          <path {...commonProps} d="M5 17.5h14" />
          <path {...commonProps} d="m6.2 14.8 3.8-4 3.2 2.7 4.6-5.3" />
          <path {...commonProps} d="M15.2 8.2h2.6v2.6" />
        </>
      ) : null}
      {name === 'quote' ? (
        <>
          <path {...commonProps} d="M9.8 8.5H7.6A2.6 2.6 0 0 0 5 11.1V13a2.5 2.5 0 0 0 2.5 2.5H10V13H8.2" />
          <path {...commonProps} d="M18.8 8.5h-2.2a2.6 2.6 0 0 0-2.6 2.6V13a2.5 2.5 0 0 0 2.5 2.5H19V13h-1.8" />
        </>
      ) : null}
      {name === 'list' ? (
        <>
          <path {...commonProps} d="M9 7h10" />
          <path {...commonProps} d="M9 12h10" />
          <path {...commonProps} d="M9 17h10" />
          <circle {...commonProps} cx="5.5" cy="7" r="1" />
          <circle {...commonProps} cx="5.5" cy="12" r="1" />
          <circle {...commonProps} cx="5.5" cy="17" r="1" />
        </>
      ) : null}
    </svg>
  );
};

const IconBadge: React.FC<{
  color: string;
  name: IconName;
  size?: number;
  tone?: 'soft' | 'solid';
}> = ({color, name, size = 52, tone = 'soft'}) => {
  return (
    <div
      style={{
        ...styles.iconBadgeBase,
        width: size,
        height: size,
        color: '#eff6ff',
        background:
          tone === 'solid'
            ? `linear-gradient(135deg, ${color}, ${color}bb)`
            : `linear-gradient(135deg, ${color}70, ${color}20)`,
        borderColor: tone === 'solid' ? `${color}88` : `${color}55`,
        boxShadow:
          tone === 'solid'
            ? `0 16px 40px ${color}35, inset 0 1px 0 rgba(255,255,255,0.18)`
            : `0 12px 30px ${color}20, inset 0 1px 0 rgba(255,255,255,0.12)`,
      }}
    >
      <AppIcon name={name} size={Math.max(20, Math.round(size * 0.54))} color="currentColor" />
    </div>
  );
};

const matchKeywordIcon = (text: string): IconName | null => {
  const normalized = stripMarkdownSyntax(text).toLowerCase();

  if (!normalized) {
    return null;
  }

  if (/切换|上下文|切回|切来切去|并行|agent|switch|context/.test(normalized)) {
    return 'switch';
  }

  if (/负荷|焦虑|风险|错误|疲惫|透支|压力|brain fry|warning|warn|告警/.test(normalized)) {
    return 'alert';
  }

  if (/评估|判断|决策|注意力|聚焦|认知|focus|evaluate/.test(normalized)) {
    return 'focus';
  }

  if (/时间|小时|分钟|秒|恢复|时长|持续|duration|time/.test(normalized)) {
    return 'clock';
  }

  if (/数据|研究|统计|错误率|生产力|效率|提升|下降|study|metric|rate|data/.test(normalized)) {
    return 'trend';
  }

  if (/结论|总结|应对|建议|方案|takeaway|最后|行动/.test(normalized)) {
    return 'check';
  }

  if (/代码|脚本|函数|实现|render|preview|code/.test(normalized)) {
    return 'code';
  }

  if (/三种|三层|层|结构|框架|模型|上限|stack|layer/.test(normalized)) {
    return 'layers';
  }

  if (/观点|原话|引用|“|”|quote|结语/.test(normalized)) {
    return 'quote';
  }

  if (/步骤|清单|列表|环节|事项|流程|list|todo/.test(normalized)) {
    return 'list';
  }

  if (/ai|大脑|脑力|主题|核心|智能|brain|idea/.test(normalized)) {
    return 'spark';
  }

  return null;
};

const getVariantIcon = (variant: SlideVariant): IconName => {
  const mapping: Record<SlideVariant, IconName> = {
    hero: 'spark',
    'split-list': 'layers',
    timeline: 'clock',
    grid: 'trend',
    spotlight: 'quote',
    code: 'code',
    panel: 'list',
  };

  return mapping[variant];
};

const getSlideIcon = (slide: MarkdownSlide, variant: SlideVariant, structure: SlideStructure): IconName => {
  const icon = matchKeywordIcon([
    slide.heading,
    structure.paragraphs[0] ?? '',
    structure.bulletItems[0] ?? '',
    structure.orderedItems[0] ?? '',
  ].join(' '));

  return icon ?? getVariantIcon(variant);
};

const getItemIcon = (item: string, index: number, variant: SlideVariant): IconName => {
  const icon = matchKeywordIcon(item);

  if (icon) {
    return icon;
  }

  if (variant === 'grid') {
    return index % 2 === 0 ? 'layers' : 'focus';
  }

  if (variant === 'timeline') {
    if (index === 0) {
      return 'spark';
    }

    if (index === 1) {
      return 'switch';
    }

    if (index === 2) {
      return 'focus';
    }

    return 'check';
  }

  if (variant === 'spotlight') {
    return index === 0 ? 'check' : 'list';
  }

  if (variant === 'split-list') {
    return index === 0 ? 'spark' : 'list';
  }

  return getVariantIcon(variant);
};

const getIconLabel = (icon: IconName) => {
  const mapping: Record<IconName, string> = {
    spark: '核心主题',
    layers: '结构层级',
    switch: '上下文切换',
    alert: '风险提醒',
    focus: '评估判断',
    clock: '时间成本',
    check: '行动建议',
    code: '代码片段',
    trend: '数据信号',
    quote: '核心观点',
    list: '信息清单',
  };

  return mapping[icon];
};

const matchKeywordColor = (text: string): string | null => {
  const normalized = stripMarkdownSyntax(text).toLowerCase();

  if (!normalized) {
    return null;
  }

  if (/切换|上下文|并行|agent|context|switch/.test(normalized)) {
    return '#60a5fa';
  }

  if (/评估|判断|决策|认知|注意力|上限|focus|evaluate/.test(normalized)) {
    return '#a78bfa';
  }

  if (/焦虑|风险|错误|疲惫|透支|压力|warn|alert|brain fry/.test(normalized)) {
    return '#fb923c';
  }

  if (/执行|应对|建议|行动|稳定|边界|check|todo/.test(normalized)) {
    return '#34d399';
  }

  if (/数据|研究|统计|效率|生产力|下降|study|metric|rate|data/.test(normalized)) {
    return '#f472b6';
  }

  if (/代码|脚本|函数|实现|render|preview|code/.test(normalized)) {
    return '#22d3ee';
  }

  if (/结论|最后|takeaway|总结|quote/.test(normalized)) {
    return '#f87171';
  }

  return null;
};

const slideAccentPalettes: Record<SlideVariant, string[]> = {
  hero: ['#8b5cf6', '#22d3ee', '#60a5fa', '#a78bfa'],
  'split-list': ['#60a5fa', '#a78bfa', '#fb923c', '#34d399'],
  timeline: ['#22d3ee', '#60a5fa', '#34d399', '#fbbf24'],
  grid: ['#a78bfa', '#60a5fa', '#f472b6', '#22d3ee'],
  spotlight: ['#fb923c', '#f87171', '#a78bfa', '#60a5fa'],
  code: ['#22d3ee', '#60a5fa', '#34d399', '#a78bfa'],
  panel: ['#60a5fa', '#34d399', '#f59e0b', '#a78bfa'],
};

const itemTonePalettes: Record<SlideVariant, string[]> = {
  hero: ['#60a5fa', '#a78bfa', '#34d399', '#fb923c', '#f472b6', '#22d3ee'],
  'split-list': ['#60a5fa', '#a78bfa', '#fb923c', '#34d399', '#f472b6', '#22d3ee', '#f87171'],
  timeline: ['#22d3ee', '#60a5fa', '#34d399', '#fbbf24', '#a78bfa', '#fb923c', '#f472b6'],
  grid: ['#60a5fa', '#a78bfa', '#fb923c', '#34d399', '#f472b6', '#22d3ee', '#f87171', '#fbbf24'],
  spotlight: ['#fb923c', '#a78bfa', '#60a5fa', '#34d399', '#f472b6', '#f87171'],
  code: ['#22d3ee', '#60a5fa', '#34d399', '#a78bfa', '#f472b6', '#fb923c'],
  panel: ['#60a5fa', '#34d399', '#a78bfa', '#fb923c', '#f472b6', '#22d3ee'],
};

const getSlideAccentColor = ({
  baseAccentColor,
  slide,
  slideIndex,
  structure,
  variant,
}: {
  baseAccentColor: string;
  slide: MarkdownSlide;
  slideIndex: number;
  structure: SlideStructure;
  variant: SlideVariant;
}) => {
  const keywordColor = matchKeywordColor([
    slide.heading,
    structure.paragraphs[0] ?? '',
    structure.bulletItems[0] ?? '',
    structure.orderedItems[0] ?? '',
  ].join(' '));

  if (keywordColor) {
    return keywordColor;
  }

  const palette = slideAccentPalettes[variant];
  return palette[slideIndex % palette.length] ?? baseAccentColor;
};

const getDistinctItemToneColors = ({
  accentColor,
  items,
  variant,
}: {
  accentColor: string;
  items: string[];
  variant: SlideVariant;
}) => {
  const palette = itemTonePalettes[variant];
  const used = new Set([accentColor.toLowerCase()]);
  const fallbackPool = [...palette, '#38bdf8', '#c084fc', '#fb7185', '#2dd4bf', '#facc15'];

  return items.map((item, index) => {
    const keywordColor = matchKeywordColor(item);

    if (keywordColor && !used.has(keywordColor.toLowerCase())) {
      used.add(keywordColor.toLowerCase());
      return keywordColor;
    }

    const nextAvailable = fallbackPool.find((color) => !used.has(color.toLowerCase()));
    const resolvedColor = nextAvailable ?? palette[index % palette.length] ?? accentColor;
    used.add(resolvedColor.toLowerCase());
    return resolvedColor;
  });
};

const getNarrationSentences = (text: string) => {
  return (text.match(/[^。！？!?；;]+[。！？!?；;]?/g) ?? [])
    .map((part) => part.trim())
    .filter(Boolean);
};

const parseSlideStructure = (markdown: string): SlideStructure => {
  const lines = markdown.split('\n');
  const bulletItems: string[] = [];
  const orderedItems: string[] = [];
  const paragraphs: string[] = [];
  const strongPhrases = Array.from(markdown.matchAll(/\*\*([^*]+)\*\*/g), (match) => stripMarkdownSyntax(match[1]));

  let inCodeBlock = false;
  let codeLanguage = '';
  const codeLines: string[] = [];

  lines.forEach((rawLine) => {
    const line = rawLine.trim();

    if (line.startsWith('```')) {
      if (!inCodeBlock) {
        inCodeBlock = true;
        codeLanguage = line.replace(/```/, '').trim();
        return;
      }

      inCodeBlock = false;
      return;
    }

    if (inCodeBlock) {
      codeLines.push(rawLine);
      return;
    }

    if (!line || line.startsWith('<!--')) {
      return;
    }

    if (/^#{1,6}\s+/.test(line)) {
      return;
    }

    if (/^[-*+]\s+/.test(line)) {
      bulletItems.push(stripMarkdownSyntax(line));
      return;
    }

    if (/^\d+\.\s+/.test(line)) {
      orderedItems.push(stripMarkdownSyntax(line));
      return;
    }

    paragraphs.push(stripMarkdownSyntax(line));
  });

  return {
    bulletItems,
    orderedItems,
    paragraphs,
    codeBlock: codeLines.join('\n').trim() || undefined,
    codeLanguage: codeLanguage || undefined,
    strongPhrases,
  };
};

const getSlideVariant = ({
  slide,
  slideIndex,
  totalSlides,
  structure,
}: {
  slide: MarkdownSlide;
  slideIndex: number;
  totalSlides: number;
  structure: SlideStructure;
}): SlideVariant => {
  if (structure.codeBlock) {
    return 'code';
  }

  if (slideIndex === 0) {
    return 'hero';
  }

  if (slideIndex === totalSlides - 1) {
    return 'spotlight';
  }

  if (structure.orderedItems.length >= 3 || structure.bulletItems.length >= 4) {
    return 'grid';
  }

  if (structure.bulletItems.length >= 2) {
    return 'split-list';
  }

  if (structure.strongPhrases.length > 0 || getNarrationSentences(slide.narration).length <= 2) {
    return 'spotlight';
  }

  return 'panel';
};

const getVariantLabel = (variant: SlideVariant) => {
  const mapping: Record<SlideVariant, string> = {
    hero: 'Hero',
    'split-list': 'Split',
    timeline: 'Timeline',
    grid: 'Grid',
    spotlight: 'Spotlight',
    code: 'Code',
    panel: 'Panel',
  };

  return mapping[variant];
};

const getLayoutTheme = (accentColor: string, variant: SlideVariant) => {
  const backgroundByVariant: Record<SlideVariant, string> = {
    hero: 'linear-gradient(145deg, #020617 0%, #0f172a 45%, #111827 100%)',
    'split-list': 'linear-gradient(145deg, #020617 0%, #0b1220 40%, #111827 100%)',
    timeline: 'linear-gradient(155deg, #02131f 0%, #0a1629 42%, #111827 100%)',
    grid: 'linear-gradient(145deg, #03111f 0%, #0f172a 48%, #111827 100%)',
    spotlight: 'radial-gradient(circle at top, rgba(15, 23, 42, 0.98), #020617 72%)',
    code: 'linear-gradient(145deg, #020617 0%, #111827 52%, #0f172a 100%)',
    panel: 'linear-gradient(145deg, #020617 0%, #111827 45%, #0f172a 100%)',
  };

  const orbScaleByVariant: Record<SlideVariant, number> = {
    hero: 1.18,
    'split-list': 1,
    timeline: 1.04,
    grid: 0.92,
    spotlight: 1.26,
    code: 0.88,
    panel: 1,
  };

  return {
    background: backgroundByVariant[variant],
    orbScale: orbScaleByVariant[variant],
    accentSoft: `${accentColor}22`,
    accentMid: `${accentColor}55`,
  };
};

const SceneChrome: React.FC<{
  accentColor: string;
  presentation: MarkdownPresentation;
  slide: MarkdownSlide;
  slideIndex: number;
  variant: SlideVariant;
  sceneIcon: IconName;
  children?: React.ReactNode;
}> = ({accentColor, presentation, slide, slideIndex, variant, sceneIcon, children}) => {
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const activeCaption = getActiveCaption(slide.captionCues, frame);

  const entrance = spring({
    fps,
    frame,
    config: {
      damping: 18,
      stiffness: 120,
      mass: 0.9,
    },
    durationInFrames: 24,
  });

  const y = interpolate(entrance, [0, 1], [52, 0]);
  const contentOpacity = interpolate(frame, [0, 12], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });
  const captionOpacity = interpolate(frame, [2, 12], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const glow = interpolate(frame, [0, slide.durationInFrames], [0.32, 0.88], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });

  // ── 退场动画：最后 8 帧 fade-out + 轻微缩小 ──
  const exitStart = Math.max(0, slide.durationInFrames - 8);
  const exitProgress = interpolate(frame, [exitStart, slide.durationInFrames], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
  });
  const exitOpacity = 1 - exitProgress * 0.6;
  const exitScale = 1 - exitProgress * 0.02;

  const durationSeconds = Math.max(1, Math.round(slide.durationInFrames / fps));
  const layoutTheme = getLayoutTheme(accentColor, variant);

  return (
    <AbsoluteFill style={{...styles.scene, background: layoutTheme.background}}>
      {slide.audioSrc ? <Html5Audio src={staticFile(slide.audioSrc)} /> : null}

      <div
        style={{
          ...styles.backgroundOrb,
          width: 620 * layoutTheme.orbScale,
          height: 620 * layoutTheme.orbScale,
          background: `radial-gradient(circle, ${accentColor} 0%, rgba(124, 58, 237, 0) 72%)`,
          left: -180,
          top: -170,
          opacity: glow,
        }}
      />
      <div
        style={{
          ...styles.backgroundOrb,
          width: 520 * layoutTheme.orbScale,
          height: 520 * layoutTheme.orbScale,
          background: `radial-gradient(circle, ${layoutTheme.accentMid} 0%, rgba(56, 189, 248, 0) 72%)`,
          right: -140,
          bottom: -180,
          opacity: glow * 0.78,
        }}
      />
      <div style={{...styles.gridOverlay, opacity: 0.16 + glow * 0.06}} />

      <div style={styles.topBar}>
        <div style={{...styles.badge, borderColor: `${accentColor}88`, color: accentColor}}>
          <IconBadge name={sceneIcon} color={accentColor} size={42} tone="soft" />
          <span style={styles.badgeText}>Moonlitclear</span>
        </div>
        <div style={styles.metaGroup}>
          <div style={styles.metaText}>
            {presentation.meta.title ?? 'Untitled deck'} · {slideIndex + 1}/{presentation.slides.length}
          </div>
          <div style={{...styles.layoutPill, borderColor: `${accentColor}55`, color: accentColor}}>
            <AppIcon name={getVariantIcon(variant)} size={22} color="currentColor" />
            <span style={styles.layoutPillText}>{getVariantLabel(variant)} Layout</span>
          </div>
        </div>
      </div>

      <div
        style={{
          ...styles.contentStage,
          opacity: contentOpacity * exitOpacity,
          transform: `translateY(${y}px) scale(${(0.965 + entrance * 0.035) * exitScale})`,
        }}
      >
        {children}
      </div>

      <div style={styles.footer}>
        <div style={styles.footerMetaRow}>
          <div style={styles.footerMeta}>
            <AppIcon name="list" size={16} color="#93c5fd" />
            <span>Scene {slideIndex + 1}</span>
          </div>
          {/* <div style={styles.footerMeta}>
            <AppIcon name="clock" size={16} color="#93c5fd" />
            <span>{durationSeconds}s</span>
          </div>
          {slide.audioSrc ? (
            <div style={styles.footerTts}>
              <AppIcon name="spark" size={16} color="#0f172a" />
              <span>Qwen TTS</span>
            </div>
          ) : null} */}
        </div>
        <div style={styles.progressTrack}>
          <div
            style={{
              ...styles.progressFill,
              width: `${((slideIndex + 1) / presentation.slides.length) * 100}%`,
              background: `linear-gradient(90deg, ${accentColor}, #38bdf8)`,
            }}
          />
        </div>
      </div>

      {activeCaption ? (
        <div style={{...styles.captionShell, opacity: captionOpacity}}>
          {/* <div style={styles.captionEyebrow}>字幕 / Caption</div> */}
          <div style={styles.captionText}>{activeCaption.text}</div>
        </div>
      ) : null}
    </AbsoluteFill>
  );
};

// ── Stagger 动画工具 ─────────────────────────────────────────
const useItemStagger = (frame: number, index: number): React.CSSProperties => {
  const delay = 8 + index * 5;
  const progress = interpolate(frame, [delay, delay + 10], [0, 1], {
    extrapolateLeft: 'clamp',
    extrapolateRight: 'clamp',
    easing: Easing.out(Easing.cubic),
  });
  return {
    opacity: progress,
    transform: `translateY(${interpolate(progress, [0, 1], [20, 0])}px)`,
  };
};

const useIconPop = (frame: number, fps: number, delay = 4): React.CSSProperties => {
  const pop = spring({
    frame: Math.max(0, frame - delay),
    fps,
    config: {damping: 12, stiffness: 180, mass: 0.6},
    durationInFrames: 14,
  });
  return {
    transform: `scale(${0.7 + pop * 0.3})`,
    opacity: pop,
  };
};

// ── 数字计数动画 ─────────────────────────────────────────
const AnimatedNumber: React.FC<{text: string; frame: number}> = ({text, frame}) => {
  const parts = text.split(/(\d+(?:\.\d+)?)/g);
  const countStart = 8;
  const countDuration = 18;

  return (
    <>
      {parts.map((part, i) => {
        const num = parseFloat(part);
        if (!isNaN(num) && String(num) === part) {
          const progress = interpolate(frame, [countStart, countStart + countDuration], [0, 1], {
            extrapolateLeft: 'clamp',
            extrapolateRight: 'clamp',
            easing: Easing.out(Easing.cubic),
          });
          const current = num % 1 === 0
            ? Math.round(num * progress)
            : (num * progress).toFixed(1);
          return <span key={i}>{current}</span>;
        }
        return <span key={i}>{part}</span>;
      })}
    </>
  );
};

const hasDigit = (text: string) => /\d/.test(text);

const HeroSlideLayout: React.FC<{
  accentColor: string;
  presentation: MarkdownPresentation;
  slide: MarkdownSlide;
  slideIndex: number;
  structure: SlideStructure;
}> = ({accentColor, presentation, slide, slideIndex, structure}) => {
  const highlightItems = structure.bulletItems.slice(0, 3);
  const lead = structure.paragraphs[0] ?? getNarrationSentences(slide.narration)[0] ?? '';
  const supportText = structure.paragraphs[1] ?? (shouldShowSubtitle(slideIndex, presentation.slides.length) ? presentation.meta.subtitle : '') ?? '';
  const heroIcon = getSlideIcon(slide, 'hero', structure);
  const itemColors = getDistinctItemToneColors({accentColor, items: highlightItems, variant: 'hero'});
  const frame = useCurrentFrame();
  const {fps} = useVideoConfig();
  const iconPopStyle = useIconPop(frame, fps);

  return (
    <SceneChrome
      accentColor={accentColor}
      presentation={presentation}
      slide={slide}
      slideIndex={slideIndex}
      variant="hero"
      sceneIcon={heroIcon}
    >
      <div style={styles.heroShell}>
        <div style={styles.labelRow}>
          <div style={iconPopStyle}>
            <IconBadge name={heroIcon} color={accentColor} size={56} tone="solid" />
          </div>
          <div style={{...styles.heroKicker, color: accentColor, marginBottom: 0}}>Featured Topic</div>
        </div>
        <div style={styles.heroHeading}>
          {hasDigit(slide.heading) ? <AnimatedNumber text={slide.heading} frame={frame} /> : slide.heading}
        </div>
        {lead ? <div style={styles.heroLead}>{lead}</div> : null}
        {supportText ? <div style={styles.heroSupport}>{supportText}</div> : null}
        {highlightItems.length > 0 ? (
          <div style={styles.heroChipRow}>
            {highlightItems.map((item, index) => {
              const toneColor = itemColors[index] ?? accentColor;
              const itemIcon = getItemIcon(item, index, 'hero');
              const stagger = useItemStagger(frame, index);

              return (
                <div
                  key={item}
                  style={{
                    ...styles.heroChip,
                    borderColor: `${toneColor}4d`,
                    background: `linear-gradient(135deg, ${toneColor}18, rgba(15, 23, 42, 0.82))`,
                    boxShadow: `0 18px 40px ${toneColor}14`,
                    ...stagger,
                  }}
                >
                  <IconBadge name={itemIcon} color={toneColor} size={38} tone="soft" />
                  <span style={styles.heroChipText}>{item}</span>
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
    </SceneChrome>
  );
};

const SplitListSlideLayout: React.FC<{
  accentColor: string;
  presentation: MarkdownPresentation;
  slide: MarkdownSlide;
  slideIndex: number;
  structure: SlideStructure;
}> = ({accentColor, presentation, slide, slideIndex, structure}) => {
  const frame = useCurrentFrame();
  const items = (structure.bulletItems.length > 0 ? structure.bulletItems : structure.orderedItems).slice(0, 5);
  const lead = structure.paragraphs[0] ?? getNarrationSentences(slide.narration)[0] ?? '';
  const detail = structure.paragraphs[1] ?? (shouldShowSubtitle(slideIndex, presentation.slides.length) ? presentation.meta.subtitle : '') ?? '';
  const slideIcon = getSlideIcon(slide, 'split-list', structure);
  const itemColors = getDistinctItemToneColors({accentColor, items, variant: 'split-list'});
  const isReversed = slideIndex % 2 === 1;

  const infoCard = (
    <div
      style={{
        ...styles.infoCard,
        boxShadow: `0 24px 80px ${accentColor}1a`,
        borderColor: `${accentColor}40`,
        background: `linear-gradient(180deg, ${accentColor}16, rgba(15, 23, 42, 0.76))`,
      }}
    >
      <div style={styles.labelRow}>
        <IconBadge name={slideIcon} color={accentColor} size={54} tone="solid" />
        <div style={{...styles.kicker, color: accentColor, marginBottom: 0}}>Core Idea</div>
      </div>
      <div style={styles.primaryTitle}>{slide.heading}</div>
      {lead ? <div style={styles.largeBody}>{lead}</div> : null}
      {detail ? <div style={styles.secondaryBody}>{detail}</div> : null}
    </div>
  );

  const featureList = (
    <div style={styles.cardStackColumn}>
      {items.map((item, index) => {
        const toneColor = itemColors[index] ?? accentColor;
        const itemIcon = getItemIcon(item, index, 'split-list');
        const stagger = useItemStagger(frame, index);

        return (
          <div
            key={`${item}-${index}`}
            style={{
              ...styles.listFeatureCard,
              borderColor: `${toneColor}52`,
              background: `linear-gradient(135deg, ${toneColor}${index === 0 ? '1f' : '14'}, rgba(15, 23, 42, 0.9))`,
              boxShadow: `0 18px 48px ${toneColor}18`,
              ...stagger,
            }}
          >
            <div style={styles.featureMetaColumn}>
              <IconBadge name={itemIcon} color={toneColor} size={46} tone={index === 0 ? 'solid' : 'soft'} />
              <div
                style={{
                  ...styles.featureIndexPill,
                  color: toneColor,
                  borderColor: `${toneColor}33`,
                  background: `${toneColor}16`,
                }}
              >
                {String(index + 1).padStart(2, '0')}
              </div>
            </div>
            <div style={styles.featureContent}>
              <div style={styles.featureText}>{item}</div>
              <div style={styles.cardTagRow}>
                <div
                  style={{
                    ...styles.cardTag,
                    color: toneColor,
                    borderColor: `${toneColor}33`,
                    background: `${toneColor}14`,
                  }}
                >
                  {/* {getIconLabel(itemIcon)} */}
                </div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );

  return (
    <SceneChrome
      accentColor={accentColor}
      presentation={presentation}
      slide={slide}
      slideIndex={slideIndex}
      variant="split-list"
      sceneIcon={slideIcon}
    >
      <div style={styles.splitShell}>
        {isReversed ? featureList : infoCard}
        {isReversed ? infoCard : featureList}
      </div>
    </SceneChrome>
  );
};

const GridSlideLayout: React.FC<{
  accentColor: string;
  presentation: MarkdownPresentation;
  slide: MarkdownSlide;
  slideIndex: number;
  structure: SlideStructure;
}> = ({accentColor, presentation, slide, slideIndex, structure}) => {
  const frame = useCurrentFrame();
  const items = [...structure.orderedItems, ...structure.bulletItems].slice(0, 6);
  const intro = structure.paragraphs[0] ?? getNarrationSentences(slide.narration)[0] ?? '';
  const slideIcon = getSlideIcon(slide, 'grid', structure);
  const itemColors = getDistinctItemToneColors({accentColor, items, variant: 'grid'});
  const isDenseGrid = items.length >= 5;

  return (
    <SceneChrome
      accentColor={accentColor}
      presentation={presentation}
      slide={slide}
      slideIndex={slideIndex}
      variant="grid"
      sceneIcon={slideIcon}
    >
      <div style={styles.gridShell}>
        <div
          style={{
            ...styles.gridHeaderCard,
            borderColor: `${accentColor}3f`,
            background: `linear-gradient(180deg, ${accentColor}14, rgba(15, 23, 42, 0.78))`,
            boxShadow: `0 20px 56px ${accentColor}16`,
          }}
        >
          <div style={styles.labelRow}>
            <IconBadge name={slideIcon} color={accentColor} size={52} tone="solid" />
            <div style={{...styles.kicker, color: accentColor, marginBottom: 0}}>Key Points</div>
          </div>
          <div style={styles.primaryTitle}>{slide.heading}</div>
          {intro ? <div style={styles.secondaryBody}>{intro}</div> : null}
        </div>

        <div
          style={{
            ...styles.metricsGrid,
            gridTemplateColumns: isDenseGrid ? 'repeat(3, minmax(0, 1fr))' : 'repeat(2, minmax(0, 1fr))',
          }}
        >
          {items.map((item, index) => {
            const toneColor = itemColors[index] ?? accentColor;
            const itemIcon = getItemIcon(item, index, 'grid');
            const stagger = useItemStagger(frame, index);

            return (
              <div
                key={`${item}-${index}`}
                style={{
                  ...styles.metricCard,
                  minHeight: isDenseGrid ? 156 : styles.metricCard.minHeight,
                  boxShadow: `0 18px 48px ${toneColor}14`,
                  borderColor: `${toneColor}4a`,
                  background: `linear-gradient(180deg, ${toneColor}18, rgba(15, 23, 42, 0.76))`,
                  ...stagger,
                }}
              >
                <div style={styles.metricTopRow}>
                  <IconBadge name={itemIcon} color={toneColor} size={44} tone={index === 0 ? 'solid' : 'soft'} />
                  <div
                    style={{
                      ...styles.metricIndex,
                      color: toneColor,
                      borderColor: `${toneColor}33`,
                      background: `${toneColor}16`,
                    }}
                  >
                    {String(index + 1).padStart(2, '0')}
                  </div>
                </div>
                <div style={{...styles.metricText, fontSize: isDenseGrid ? 26 : styles.metricText.fontSize}}>{item}</div>
                <div style={styles.cardTagRow}>
                  <div
                    style={{
                      ...styles.cardTag,
                      color: toneColor,
                      borderColor: `${toneColor}33`,
                      background: `${toneColor}14`,
                    }}
                  >
                    {/* {getIconLabel(itemIcon)} */}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </SceneChrome>
  );
};

const TimelineSlideLayout: React.FC<{
  accentColor: string;
  presentation: MarkdownPresentation;
  slide: MarkdownSlide;
  slideIndex: number;
  structure: SlideStructure;
}> = ({accentColor, presentation, slide, slideIndex, structure}) => {
  const frame = useCurrentFrame();
  const items = [...structure.orderedItems, ...structure.bulletItems].slice(0, 5);
  const intro = structure.paragraphs[0] ?? getNarrationSentences(slide.narration)[0] ?? '';
  const support = structure.paragraphs[1] ?? (shouldShowSubtitle(slideIndex, presentation.slides.length) ? presentation.meta.subtitle : '') ?? '';
  const slideIcon = getSlideIcon(slide, 'timeline', structure);
  const itemColors = getDistinctItemToneColors({accentColor, items, variant: 'timeline'});

  return (
    <SceneChrome
      accentColor={accentColor}
      presentation={presentation}
      slide={slide}
      slideIndex={slideIndex}
      variant="timeline"
      sceneIcon={slideIcon}
    >
      <div style={styles.timelineShell}>
        <div
          style={{
            ...styles.timelineHeroCard,
            borderColor: `${accentColor}40`,
            background: `linear-gradient(180deg, ${accentColor}14, rgba(15, 23, 42, 0.78))`,
            boxShadow: `0 20px 56px ${accentColor}16`,
          }}
        >
          <div style={styles.labelRow}>
            <IconBadge name={slideIcon} color={accentColor} size={52} tone="solid" />
            <div style={{...styles.kicker, color: accentColor, marginBottom: 0}}>Flow View</div>
          </div>
          <div style={styles.primaryTitle}>{slide.heading}</div>
          {intro ? <div style={styles.largeBody}>{intro}</div> : null}
          {support ? <div style={styles.secondaryBody}>{support}</div> : null}
        </div>

        <div style={styles.timelineTrack}>
          {items.map((item, index) => {
            const toneColor = itemColors[index] ?? accentColor;
            const itemIcon = getItemIcon(item, index, 'timeline');
            const stagger = useItemStagger(frame, index);

            return (
              <div key={`${item}-${index}`} style={{...styles.timelineStep, ...stagger}}>
                {index < items.length - 1 ? (
                  <div
                    style={{
                      ...styles.timelineConnector,
                      background: `linear-gradient(90deg, ${toneColor}, ${accentColor}55)`,
                    }}
                  />
                ) : null}

                <div style={styles.timelineMarkerRow}>
                  <div
                    style={{
                      ...styles.timelineDot,
                      background: `radial-gradient(circle, ${toneColor} 0%, ${toneColor}aa 55%, rgba(15, 23, 42, 0) 72%)`,
                      boxShadow: `0 0 0 8px ${toneColor}1f, 0 0 36px ${toneColor}22`,
                    }}
                  />
                  <div
                    style={{
                      ...styles.timelineStepNumber,
                      color: toneColor,
                      borderColor: `${toneColor}33`,
                      background: `${toneColor}14`,
                    }}
                  >
                    {String(index + 1).padStart(2, '0')}
                  </div>
                </div>

                <div
                  style={{
                    ...styles.timelineCard,
                    borderColor: `${toneColor}4a`,
                    background: `linear-gradient(180deg, ${toneColor}18, rgba(15, 23, 42, 0.82))`,
                    boxShadow: `0 18px 42px ${toneColor}16`,
                  }}
                >
                  <div style={styles.timelineCardTop}>
                    <IconBadge name={itemIcon} color={toneColor} size={42} tone={index === 0 ? 'solid' : 'soft'} />
                    <div
                      style={{
                        ...styles.cardTag,
                        color: toneColor,
                        borderColor: `${toneColor}33`,
                        background: `${toneColor}14`,
                      }}
                    >
                      {/* {getIconLabel(itemIcon)} */}
                    </div>
                  </div>
                  <div style={styles.timelineText}>{item}</div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </SceneChrome>
  );
};

const SpotlightSlideLayout: React.FC<{
  accentColor: string;
  presentation: MarkdownPresentation;
  slide: MarkdownSlide;
  slideIndex: number;
  structure: SlideStructure;
}> = ({accentColor, presentation, slide, slideIndex, structure}) => {
  const frame = useCurrentFrame();
  const sentences = getNarrationSentences(slide.narration);
  const spotlight = structure.strongPhrases[0] ?? sentences.at(-1) ?? slide.heading;
  const support = structure.paragraphs[0] ?? sentences[0] ?? (shouldShowSubtitle(slideIndex, presentation.slides.length) ? presentation.meta.subtitle : '') ?? '';
  const railItems = [...structure.bulletItems, ...structure.orderedItems].slice(0, 3);
  const slideIcon = getSlideIcon(slide, 'spotlight', structure);
  const itemColors = getDistinctItemToneColors({accentColor, items: railItems, variant: 'spotlight'});

  return (
    <SceneChrome
      accentColor={accentColor}
      presentation={presentation}
      slide={slide}
      slideIndex={slideIndex}
      variant="spotlight"
      sceneIcon={slideIcon}
    >
      <div style={styles.spotlightShell}>
        <div
          style={{
            ...styles.spotlightMainCard,
            borderColor: `${accentColor}3f`,
            background: `linear-gradient(180deg, ${accentColor}15, rgba(2, 6, 23, 0.82))`,
            boxShadow: `0 24px 72px ${accentColor}18`,
          }}
        >
          <div style={styles.labelRow}>
            <IconBadge name={slideIcon} color={accentColor} size={54} tone="solid" />
            <div style={{...styles.kicker, color: accentColor, marginBottom: 0}}>Takeaway</div>
          </div>
          <div style={styles.spotlightHeading}>
            {hasDigit(slide.heading) ? <AnimatedNumber text={slide.heading} frame={frame} /> : slide.heading}
          </div>
          <div style={styles.spotlightQuote}>
            “{hasDigit(spotlight) ? <AnimatedNumber text={spotlight} frame={frame} /> : spotlight}”
          </div>
          {support ? <div style={styles.spotlightSupport}>{support}</div> : null}
        </div>

        {railItems.length > 0 ? (
          <div style={styles.sideRail}>
            {railItems.map((item, index) => {
              const toneColor = itemColors[index] ?? accentColor;
              const itemIcon = getItemIcon(item, index, 'spotlight');
              const stagger = useItemStagger(frame, index);

              return (
                <div
                  key={item}
                  style={{
                    ...styles.sideRailItem,
                    borderColor: `${toneColor}3a`,
                    background: `linear-gradient(135deg, ${toneColor}16, rgba(15, 23, 42, 0.78))`,
                    boxShadow: `0 16px 36px ${toneColor}14`,
                    ...stagger,
                  }}
                >
                  <div style={styles.sideRailItemInner}>
                    <IconBadge name={itemIcon} color={toneColor} size={36} tone="soft" />
                    <div style={styles.sideRailTextGroup}>
                      <div style={styles.sideRailText}>{item}</div>
                      <div
                        style={{
                          ...styles.cardTag,
                          color: toneColor,
                          borderColor: `${toneColor}33`,
                          background: `${toneColor}14`,
                        }}
                      >
                        {/* {getIconLabel(itemIcon)} */}
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : null}
      </div>
    </SceneChrome>
  );
};

const CodeSlideLayout: React.FC<{
  accentColor: string;
  presentation: MarkdownPresentation;
  slide: MarkdownSlide;
  slideIndex: number;
  structure: SlideStructure;
}> = ({accentColor, presentation, slide, slideIndex, structure}) => {
  const frame = useCurrentFrame();
  const lead = structure.paragraphs[0] ?? getNarrationSentences(slide.narration)[0] ?? '';
  const codeLines = (structure.codeBlock ?? '').split('\n');
  const slideIcon = getSlideIcon(slide, 'code', structure);
  const isMermaid = structure.codeLanguage === 'mermaid';

  // 打字机参数：行多时加速
  const typewriterDelay = 8; // 前 8 帧留给整体入场
  const framesPerLine = codeLines.length > 15 ? 2 : 3;

  return (
    <SceneChrome
      accentColor={accentColor}
      presentation={presentation}
      slide={slide}
      slideIndex={slideIndex}
      variant="code"
      sceneIcon={slideIcon}
    >
      <div style={styles.codeShell}>
        <div
          style={{
            ...styles.codeInfoCard,
            borderColor: `${accentColor}3f`,
            background: `linear-gradient(180deg, ${accentColor}14, rgba(15, 23, 42, 0.76))`,
            boxShadow: `0 22px 56px ${accentColor}16`,
          }}
        >
          <div style={styles.labelRow}>
            <IconBadge name={slideIcon} color={accentColor} size={54} tone="solid" />
            <div style={{...styles.kicker, color: accentColor, marginBottom: 0}}>Code Walkthrough</div>
          </div>
          <div style={styles.primaryTitle}>{slide.heading}</div>
          {lead ? <div style={styles.largeBody}>{lead}</div> : null}
          {shouldShowSubtitle(slideIndex, presentation.slides.length) && presentation.meta.subtitle ? <div style={styles.secondaryBody}>{presentation.meta.subtitle}</div> : null}
        </div>

        <div style={{...styles.codeCard, borderColor: `${accentColor}2a`, boxShadow: `0 32px 80px ${accentColor}14`}}>
          <div style={styles.codeCardTopBar}>
            <div style={styles.codeDots}>
              <span style={{...styles.codeDot, background: '#fb7185'}} />
              <span style={{...styles.codeDot, background: '#fbbf24'}} />
              <span style={{...styles.codeDot, background: '#34d399'}} />
            </div>
            <div style={styles.codeLanguage}>
              <AppIcon name="code" size={20} color="#93c5fd" />
              <span style={styles.codeLanguageText}>{structure.codeLanguage ?? 'code'}</span>
            </div>
          </div>

          {isMermaid ? (
            <div style={styles.mermaidSlideContainer}>
              <MermaidChart code={structure.codeBlock ?? ''} />
            </div>
          ) : (
            <div style={styles.codeBody}>
              {codeLines.map((line, index) => {
                const lineStart = typewriterDelay + index * framesPerLine;
                const lineProgress = interpolate(frame, [lineStart, lineStart + 4], [0, 1], {
                  extrapolateLeft: 'clamp',
                  extrapolateRight: 'clamp',
                  easing: Easing.out(Easing.cubic),
                });
                const isCurrentLine = frame >= lineStart && frame < lineStart + framesPerLine + 4;
                const cursorVisible = isCurrentLine && lineProgress > 0.3 && Math.sin(frame * 0.35) > 0;

                return (
                  <div
                    key={`${line}-${index}`}
                    style={{
                      ...styles.codeRow,
                      opacity: lineProgress,
                      background: isCurrentLine ? `${accentColor}0d` : 'transparent',
                      borderLeft: isCurrentLine ? `2px solid ${accentColor}66` : '2px solid transparent',
                      transition: 'background 0.1s',
                    }}
                  >
                    <div style={styles.codeLineNumber}>{index + 1}</div>
                    <div style={styles.codeLineText}>
                      {line || ' '}
                      {cursorVisible ? (
                        <span style={{color: accentColor, fontWeight: 700, marginLeft: 1}}>▎</span>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </SceneChrome>
  );
};

const PanelSlideLayout: React.FC<{
  accentColor: string;
  presentation: MarkdownPresentation;
  slide: MarkdownSlide;
  slideIndex: number;
}> = ({accentColor, presentation, slide, slideIndex}) => {
  const structure = parseSlideStructure(slide.markdown);
  const slideIcon = getSlideIcon(slide, 'panel', structure);

  return (
    <SceneChrome
      accentColor={accentColor}
      presentation={presentation}
      slide={slide}
      slideIndex={slideIndex}
      variant="panel"
      sceneIcon={slideIcon}
    >
      <div
        style={{
          ...styles.card,
          borderTop: `8px solid ${accentColor}`,
          borderColor: `${accentColor}3a`,
          background: `linear-gradient(180deg, ${accentColor}12, rgba(15, 23, 42, 0.76))`,
          boxShadow: `0 30px 80px ${accentColor}22`,
        }}
      >
        <div style={styles.cardHeader}>
          <div style={styles.panelTitleGroup}>
            <IconBadge name={slideIcon} color={accentColor} size={54} tone="solid" />
            <div>
              <div style={{...styles.kicker, color: accentColor}}>Slide {slideIndex + 1}</div>
              <div style={styles.heading}>{slide.heading}</div>
            </div>
          </div>
        </div>

        {shouldShowSubtitle(slideIndex, presentation.slides.length) && presentation.meta.subtitle ? <div style={styles.subtitle}>{presentation.meta.subtitle}</div> : null}

        <div style={styles.markdownBody}>
          <ReactMarkdown remarkPlugins={[remarkGfm]} components={markdownComponents}>
            {slide.markdown}
          </ReactMarkdown>
        </div>
      </div>
    </SceneChrome>
  );
};

const SlideCard: React.FC<{
  accentColor: string;
  presentation: MarkdownPresentation;
  slide: MarkdownSlide;
  slideIndex: number;
}> = ({accentColor, presentation, slide, slideIndex}) => {
  const structure = parseSlideStructure(slide.markdown);
  const variant = getSlideVariant({
    slide,
    slideIndex,
    totalSlides: presentation.slides.length,
    structure,
  });
  const resolvedAccentColor = getSlideAccentColor({
    baseAccentColor: accentColor,
    slide,
    slideIndex,
    structure,
    variant,
  });

  if (variant === 'hero') {
    return (
      <HeroSlideLayout
        accentColor={resolvedAccentColor}
        presentation={presentation}
        slide={slide}
        slideIndex={slideIndex}
        structure={structure}
      />
    );
  }

  if (variant === 'split-list') {
    return (
      <SplitListSlideLayout
        accentColor={resolvedAccentColor}
        presentation={presentation}
        slide={slide}
        slideIndex={slideIndex}
        structure={structure}
      />
    );
  }

  if (variant === 'grid') {
    return (
      <GridSlideLayout
        accentColor={resolvedAccentColor}
        presentation={presentation}
        slide={slide}
        slideIndex={slideIndex}
        structure={structure}
      />
    );
  }

  if (variant === 'timeline') {
    return (
      <TimelineSlideLayout
        accentColor={resolvedAccentColor}
        presentation={presentation}
        slide={slide}
        slideIndex={slideIndex}
        structure={structure}
      />
    );
  }

  if (variant === 'spotlight') {
    return (
      <SpotlightSlideLayout
        accentColor={resolvedAccentColor}
        presentation={presentation}
        slide={slide}
        slideIndex={slideIndex}
        structure={structure}
      />
    );
  }

  if (variant === 'code') {
    return (
      <CodeSlideLayout
        accentColor={resolvedAccentColor}
        presentation={presentation}
        slide={slide}
        slideIndex={slideIndex}
        structure={structure}
      />
    );
  }

  return <PanelSlideLayout accentColor={resolvedAccentColor} presentation={presentation} slide={slide} slideIndex={slideIndex} />;
};

export const MarkdownVideo: React.FC<MarkdownVideoProps> = ({
  markdown,
  themeColor,
  presentation,
}) => {
  const {fps} = useVideoConfig();
  const resolvedPresentation = presentation ?? analyzeMarkdownPresentation(markdown, fps);
  const accentColor = themeColor ?? resolvedPresentation.meta.themeColor ?? '#7c3aed';
  const offsets = getSlideOffsets(resolvedPresentation);

  return (
    <AbsoluteFill style={styles.container}>
      {resolvedPresentation.slides.map((slide, index) => (
        <Sequence
          key={slide.id}
          from={offsets[index]}
          durationInFrames={slide.durationInFrames}
        >
          <SlideCard
            accentColor={accentColor}
            presentation={resolvedPresentation}
            slide={slide}
            slideIndex={index}
          />
        </Sequence>
      ))}
    </AbsoluteFill>
  );
};

const spinKeyframes = `
@keyframes spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
`;

const styles: Record<string, React.CSSProperties> = {
  container: {
    color: '#e2e8f0',
    fontFamily: 'Inter, ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, sans-serif',
    backgroundColor: '#020617',
  },
  scene: {
    padding: 64,
    overflow: 'hidden',
  },
  gridOverlay: {
    position: 'absolute',
    inset: 0,
    backgroundImage:
      'linear-gradient(rgba(148,163,184,0.08) 1px, transparent 1px), linear-gradient(90deg, rgba(148,163,184,0.08) 1px, transparent 1px)',
    backgroundSize: '72px 72px',
    maskImage: 'radial-gradient(circle at center, black 35%, transparent 95%)',
  },
  topBar: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    position: 'relative',
    zIndex: 10,
  },
  iconBadgeBase: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    border: '1px solid rgba(148, 163, 184, 0.22)',
    backdropFilter: 'blur(14px)',
    flexShrink: 0,
  },
  badge: {
    border: '1px solid rgba(255,255,255,0.18)',
    borderRadius: 999,
    padding: '10px 18px 10px 10px',
    fontSize: 24,
    fontWeight: 700,
    letterSpacing: 0.5,
    backdropFilter: 'blur(12px)',
    backgroundColor: 'rgba(15, 23, 42, 0.55)',
    display: 'flex',
    alignItems: 'center',
    gap: 12,
  },
  badgeText: {
    lineHeight: 1,
  },
  metaGroup: {
    display: 'flex',
    alignItems: 'center',
    gap: 16,
  },
  metaText: {
    fontSize: 24,
    color: '#cbd5e1',
  },
  layoutPill: {
    border: '1px solid rgba(148,163,184,0.22)',
    borderRadius: 999,
    padding: '10px 16px',
    fontSize: 18,
    fontWeight: 700,
    backgroundColor: 'rgba(15, 23, 42, 0.62)',
    display: 'flex',
    alignItems: 'center',
    gap: 10,
  },
  layoutPillText: {
    lineHeight: 1,
  },
  labelRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 14,
    marginBottom: 18,
  },
  contentStage: {
    position: 'absolute',
    left: 64,
    right: 64,
    top: 136,
    bottom: 168,
    zIndex: 5,
  },
  heroShell: {
    height: '100%',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
    maxWidth: 1240,
  },
  heroKicker: {
    fontSize: 28,
    fontWeight: 800,
    letterSpacing: 2.4,
    textTransform: 'uppercase',
    marginBottom: 18,
  },
  heroHeading: {
    fontSize: 104,
    lineHeight: 1,
    fontWeight: 900,
    color: '#f8fafc',
    maxWidth: 1260,
  },
  heroLead: {
    marginTop: 28,
    fontSize: 36,
    lineHeight: 1.5,
    color: '#dbeafe',
    maxWidth: 1000,
  },
  heroSupport: {
    marginTop: 18,
    fontSize: 28,
    lineHeight: 1.5,
    color: '#94a3b8',
    maxWidth: 920,
  },
  heroChipRow: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 16,
    marginTop: 34,
    maxWidth: 1080,
  },
  heroChip: {
    padding: '14px 18px',
    borderRadius: 22,
    fontSize: 24,
    fontWeight: 700,
    color: '#f8fafc',
    background: 'rgba(15, 23, 42, 0.68)',
    border: '1px solid rgba(148,163,184,0.18)',
    backdropFilter: 'blur(12px)',
    display: 'flex',
    alignItems: 'center',
    gap: 12,
  },
  heroChipText: {
    lineHeight: 1.35,
  },
  splitShell: {
    height: '100%',
    display: 'grid',
    gridTemplateColumns: '1.05fr 0.95fr',
    gap: 28,
  },
  infoCard: {
    height: '100%',
    borderRadius: 40,
    padding: '46px 46px 42px',
    background: 'linear-gradient(180deg, rgba(15, 23, 42, 0.92), rgba(15, 23, 42, 0.72))',
    border: '1px solid rgba(148, 163, 184, 0.16)',
    backdropFilter: 'blur(18px)',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
  },
  primaryTitle: {
    fontSize: 66,
    lineHeight: 1.05,
    fontWeight: 850,
    color: '#f8fafc',
    maxWidth: 920,
  },
  largeBody: {
    marginTop: 24,
    fontSize: 34,
    lineHeight: 1.55,
    color: '#e2e8f0',
    maxWidth: 820,
  },
  secondaryBody: {
    marginTop: 18,
    fontSize: 26,
    lineHeight: 1.55,
    color: '#94a3b8',
    maxWidth: 760,
  },
  cardStackColumn: {
    display: 'flex',
    flexDirection: 'column',
    gap: 18,
  },
  listFeatureCard: {
    flex: 1,
    borderRadius: 32,
    padding: '24px 26px',
    background: 'rgba(15, 23, 42, 0.78)',
    border: '1px solid rgba(148, 163, 184, 0.18)',
    display: 'flex',
    gap: 18,
    alignItems: 'flex-start',
    backdropFilter: 'blur(14px)',
  },
  featureIndex: {
    minWidth: 56,
    fontSize: 24,
    lineHeight: '42px',
    fontWeight: 900,
    textAlign: 'center',
    borderRadius: 18,
    background: 'rgba(2, 6, 23, 0.78)',
  },
  featureMetaColumn: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 10,
    minWidth: 52,
  },
  featureIndexPill: {
    minWidth: 42,
    padding: '4px 10px',
    borderRadius: 999,
    fontSize: 16,
    lineHeight: 1.1,
    fontWeight: 900,
    textAlign: 'center',
    background: 'rgba(2, 6, 23, 0.82)',
    border: '1px solid rgba(148, 163, 184, 0.18)',
  },
  featureContent: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'space-between',
    gap: 14,
  },
  featureText: {
    flex: 1,
    fontSize: 30,
    lineHeight: 1.45,
    color: '#f8fafc',
    fontWeight: 700,
  },
  cardTagRow: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 10,
    marginTop: 4,
  },
  cardTag: {
    alignSelf: 'flex-start',
    padding: '8px 14px',
    borderRadius: 999,
    fontSize: 16,
    lineHeight: 1,
    fontWeight: 800,
    border: '1px solid rgba(148, 163, 184, 0.18)',
    background: 'rgba(15, 23, 42, 0.68)',
  },
  gridShell: {
    height: '100%',
    display: 'flex',
    flexDirection: 'column',
    gap: 24,
  },
  gridHeaderCard: {
    borderRadius: 34,
    padding: '34px 40px',
    background: 'rgba(15, 23, 42, 0.78)',
    border: '1px solid rgba(148,163,184,0.16)',
    backdropFilter: 'blur(16px)',
  },
  metricsGrid: {
    flex: 1,
    display: 'grid',
    gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
    gap: 20,
  },
  metricCard: {
    borderRadius: 30,
    padding: '26px 28px',
    background: 'linear-gradient(180deg, rgba(15, 23, 42, 0.88), rgba(15, 23, 42, 0.7))',
    border: '1px solid rgba(148,163,184,0.16)',
    backdropFilter: 'blur(16px)',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'space-between',
    minHeight: 180,
  },
  metricBadge: {
    alignSelf: 'flex-start',
    padding: '10px 14px',
    borderRadius: 18,
    fontSize: 18,
    fontWeight: 900,
    marginBottom: 20,
  },
  metricTopRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    marginBottom: 20,
  },
  metricIndex: {
    padding: '6px 12px',
    borderRadius: 999,
    background: 'rgba(15, 23, 42, 0.86)',
    border: '1px solid rgba(148,163,184,0.18)',
    fontSize: 16,
    fontWeight: 900,
    lineHeight: 1,
  },
  metricText: {
    fontSize: 30,
    lineHeight: 1.42,
    fontWeight: 700,
    color: '#f8fafc',
  },
  timelineShell: {
    height: '100%',
    display: 'flex',
    flexDirection: 'column',
    gap: 28,
  },
  timelineHeroCard: {
    borderRadius: 34,
    padding: '34px 40px',
    background: 'rgba(15, 23, 42, 0.78)',
    border: '1px solid rgba(148,163,184,0.16)',
    backdropFilter: 'blur(16px)',
  },
  timelineTrack: {
    flex: 1,
    display: 'flex',
    gap: 18,
    alignItems: 'stretch',
  },
  timelineStep: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    gap: 18,
    position: 'relative',
  },
  timelineConnector: {
    position: 'absolute',
    left: '54%',
    right: -14,
    top: 19,
    height: 4,
    borderRadius: 999,
    opacity: 0.9,
  },
  timelineMarkerRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    minHeight: 40,
  },
  timelineDot: {
    width: 38,
    height: 38,
    borderRadius: 999,
    flexShrink: 0,
  },
  timelineStepNumber: {
    padding: '6px 12px',
    borderRadius: 999,
    fontSize: 16,
    lineHeight: 1,
    fontWeight: 900,
    border: '1px solid rgba(148,163,184,0.18)',
    background: 'rgba(15, 23, 42, 0.82)',
  },
  timelineCard: {
    flex: 1,
    borderRadius: 30,
    padding: '24px 24px 22px',
    background: 'linear-gradient(180deg, rgba(15, 23, 42, 0.88), rgba(15, 23, 42, 0.74))',
    border: '1px solid rgba(148,163,184,0.16)',
    backdropFilter: 'blur(16px)',
    display: 'flex',
    flexDirection: 'column',
    gap: 18,
  },
  timelineCardTop: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  timelineText: {
    flex: 1,
    fontSize: 28,
    lineHeight: 1.48,
    fontWeight: 700,
    color: '#f8fafc',
  },
  spotlightShell: {
    height: '100%',
    display: 'grid',
    gridTemplateColumns: '1.2fr 0.6fr',
    gap: 24,
    alignItems: 'stretch',
  },
  spotlightMainCard: {
    borderRadius: 42,
    padding: '46px 48px',
    background: 'linear-gradient(180deg, rgba(15, 23, 42, 0.88), rgba(2, 6, 23, 0.8))',
    border: '1px solid rgba(148, 163, 184, 0.16)',
    backdropFilter: 'blur(18px)',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
  },
  spotlightHeading: {
    fontSize: 58,
    lineHeight: 1.08,
    fontWeight: 850,
    color: '#e2e8f0',
  },
  spotlightQuote: {
    marginTop: 26,
    fontSize: 74,
    lineHeight: 1.12,
    fontWeight: 900,
    color: '#f8fafc',
    maxWidth: 920,
  },
  spotlightSupport: {
    marginTop: 24,
    fontSize: 30,
    lineHeight: 1.55,
    color: '#cbd5e1',
    maxWidth: 840,
  },
  sideRail: {
    display: 'flex',
    flexDirection: 'column',
    gap: 16,
    justifyContent: 'center',
  },
  sideRailItem: {
    padding: '18px 20px',
    borderRadius: 24,
    background: 'rgba(15, 23, 42, 0.72)',
    border: '1px solid rgba(148, 163, 184, 0.16)',
    fontSize: 24,
    lineHeight: 1.45,
    color: '#f8fafc',
    fontWeight: 700,
  },
  sideRailItemInner: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: 12,
  },
  sideRailTextGroup: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    gap: 12,
  },
  sideRailText: {
    flex: 1,
    lineHeight: 1.45,
  },
  codeShell: {
    height: '100%',
    display: 'grid',
    gridTemplateColumns: '0.86fr 1.14fr',
    gap: 24,
  },
  codeInfoCard: {
    borderRadius: 38,
    padding: '42px 42px 38px',
    background: 'linear-gradient(180deg, rgba(15, 23, 42, 0.9), rgba(15, 23, 42, 0.74))',
    border: '1px solid rgba(148,163,184,0.16)',
    backdropFilter: 'blur(16px)',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'center',
  },
  codeCard: {
    borderRadius: 34,
    background: '#020617',
    border: '1px solid rgba(71, 85, 105, 0.45)',
    overflow: 'hidden',
    display: 'flex',
    flexDirection: 'column',
    boxShadow: '0 32px 80px rgba(2, 6, 23, 0.45)',
  },
  codeCardTopBar: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: '18px 22px',
    borderBottom: '1px solid rgba(71, 85, 105, 0.45)',
    background: 'rgba(15, 23, 42, 0.96)',
  },
  codeDots: {
    display: 'flex',
    gap: 8,
  },
  codeDot: {
    width: 12,
    height: 12,
    borderRadius: 999,
    display: 'inline-block',
  },
  codeLanguage: {
    fontSize: 18,
    fontWeight: 700,
    color: '#94a3b8',
    textTransform: 'uppercase',
    letterSpacing: 1.2,
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  codeLanguageText: {
    lineHeight: 1,
  },
  codeBody: {
    flex: 1,
    padding: '20px 24px 24px',
    overflow: 'hidden',
  },
  mermaidSlideContainer: {
    flex: 1,
    padding: '20px 24px 24px',
    overflow: 'hidden',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  codeRow: {
    display: 'grid',
    gridTemplateColumns: '56px 1fr',
    gap: 18,
    alignItems: 'start',
    padding: '4px 0',
  },
  codeLineNumber: {
    fontFamily: 'SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    fontSize: 20,
    lineHeight: 1.6,
    color: '#475569',
    textAlign: 'right',
    userSelect: 'none',
  },
  codeLineText: {
    fontFamily: 'SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    fontSize: 24,
    lineHeight: 1.6,
    color: '#cbd5e1',
    whiteSpace: 'pre-wrap',
  },
  card: {
    height: '100%',
    borderRadius: 40,
    padding: '52px 56px',
    background: 'linear-gradient(180deg, rgba(15, 23, 42, 0.88), rgba(15, 23, 42, 0.74))',
    border: '1px solid rgba(148, 163, 184, 0.18)',
    backdropFilter: 'blur(18px)',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'space-between',
    minHeight: 0,
    zIndex: 5,
  },
  cardHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 24,
  },
  panelTitleGroup: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: 16,
    maxWidth: 1180,
  },
  kicker: {
    fontSize: 24,
    fontWeight: 800,
    textTransform: 'uppercase',
    letterSpacing: 1.8,
    marginBottom: 12,
  },
  heading: {
    fontSize: 64,
    lineHeight: 1.06,
    fontWeight: 800,
    color: '#f8fafc',
    maxWidth: 1180,
  },
  subtitle: {
    marginTop: 20,
    fontSize: 30,
    lineHeight: 1.5,
    color: '#94a3b8',
    maxWidth: 1080,
  },
  markdownBody: {
    marginTop: 28,
    fontSize: 30,
    lineHeight: 1.6,
    overflow: 'hidden',
  },
  h1: {
    fontSize: 48,
    fontWeight: 800,
    lineHeight: 1.15,
    margin: '0 0 20px',
    color: '#f8fafc',
  },
  h2: {
    fontSize: 40,
    fontWeight: 800,
    lineHeight: 1.2,
    margin: '0 0 18px',
    color: '#f8fafc',
  },
  h3: {
    fontSize: 34,
    fontWeight: 700,
    lineHeight: 1.2,
    margin: '0 0 14px',
    color: '#f8fafc',
  },
  paragraph: {
    margin: '0 0 18px',
    color: '#e2e8f0',
  },
  list: {
    margin: '0 0 22px 20px',
    padding: 0,
  },
  listItem: {
    marginBottom: 12,
    paddingLeft: 8,
  },
  blockquote: {
    margin: '18px 0',
    padding: '16px 20px',
    borderLeft: '6px solid rgba(56, 189, 248, 0.9)',
    borderRadius: 16,
    backgroundColor: 'rgba(15, 23, 42, 0.45)',
    color: '#bfdbfe',
  },
  strong: {
    color: '#f8fafc',
  },
  inlineCode: {
    fontFamily: 'SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    backgroundColor: 'rgba(15, 23, 42, 0.82)',
    border: '1px solid rgba(148, 163, 184, 0.18)',
    borderRadius: 12,
    padding: '4px 8px',
    fontSize: '0.85em',
  },
  preformatted: {
    margin: '18px 0 24px',
    padding: '22px 24px',
    borderRadius: 24,
    backgroundColor: '#020617',
    border: '1px solid rgba(71, 85, 105, 0.45)',
    color: '#cbd5e1',
    fontFamily: 'SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    fontSize: 22,
    lineHeight: 1.55,
    overflow: 'hidden',
  },
  codeBlock: {
    fontFamily: 'SFMono-Regular, Menlo, Monaco, Consolas, monospace',
    fontSize: 22,
    lineHeight: 1.55,
  },
  footer: {
    position: 'absolute',
    left: 64,
    right: 64,
    bottom: 120,
    zIndex: 10,
  },
  footerMetaRow: {
    display: 'flex',
    gap: 14,
    alignItems: 'center',
    marginBottom: 14,
  },
  footerMeta: {
    padding: '8px 14px',
    borderRadius: 999,
    backgroundColor: 'rgba(15, 23, 42, 0.64)',
    border: '1px solid rgba(148,163,184,0.16)',
    fontSize: 18,
    color: '#94a3b8',
    fontWeight: 700,
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  footerTts: {
    padding: '8px 14px',
    borderRadius: 999,
    background: 'linear-gradient(135deg, #f8fafc, #93c5fd)',
    fontSize: 18,
    color: '#0f172a',
    fontWeight: 900,
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  progressTrack: {
    width: '100%',
    height: 10,
    borderRadius: 999,
    backgroundColor: 'rgba(148, 163, 184, 0.16)',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 999,
  },
  backgroundOrb: {
    position: 'absolute',
    borderRadius: 9999,
    filter: 'blur(28px)',
    zIndex: 1,
  },
  captionShell: {
    position: 'absolute',
    left: 96,
    right: 96,
    bottom: 18,
    padding: '24px 28px 20px',
    borderRadius: 24,
    background: 'linear-gradient(180deg, rgba(2, 6, 23, 0) 0%, rgba(2, 6, 23, 0.12) 30%, rgba(2, 6, 23, 0.42) 100%)',
    zIndex: 12,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 6,
  },
  captionEyebrow: {
    fontSize: 14,
    letterSpacing: 1.8,
    textTransform: 'uppercase',
    color: 'rgba(191, 219, 254, 0.72)',
    fontWeight: 600,
    marginBottom: 0,
    textShadow: '0 2px 12px rgba(2, 6, 23, 0.65)',
  },
  captionText: {
    maxWidth: 1080,
    fontSize: 34,
    lineHeight: 1.45,
    fontWeight: 800,
    color: '#f8fafc',
    textAlign: 'center',
    textShadow: '0 3px 18px rgba(2, 6, 23, 0.88), 0 1px 2px rgba(2, 6, 23, 0.92)',
  },
  mermaidContainer: {
    width: '100%',
    display: 'flex',
    justifyContent: 'center',
    alignItems: 'center',
    padding: '20px 0',
    background: 'rgba(15, 23, 42, 0.5)',
    borderRadius: 16,
    border: '1px solid rgba(96, 165, 250, 0.2)',
  },
  mermaidLoading: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    padding: '40px',
    color: '#94a3b8',
    fontSize: 24,
  },
  mermaidLoadingSpinner: {
    width: 24,
    height: 24,
    border: '3px solid rgba(96, 165, 250, 0.3)',
    borderTop: '3px solid #60a5fa',
    borderRadius: '50%',
    animation: 'spin 1s linear infinite',
  },
  mermaidError: {
    padding: '24px',
    background: 'rgba(248, 113, 113, 0.1)',
    border: '1px solid rgba(248, 113, 113, 0.3)',
    borderRadius: 16,
    color: '#f87171',
  },
  mermaidErrorTitle: {
    fontSize: 24,
    fontWeight: 700,
    marginBottom: 12,
  },
  mermaidErrorCode: {
    fontSize: 16,
    padding: '12px',
    background: 'rgba(0, 0, 0, 0.3)',
    borderRadius: 8,
    marginBottom: 12,
    overflow: 'auto',
  },
  mermaidSource: {
    fontSize: 14,
    padding: '12px',
    background: 'rgba(0, 0, 0, 0.3)',
    borderRadius: 8,
    color: '#94a3b8',
    overflow: 'auto',
  },
};
