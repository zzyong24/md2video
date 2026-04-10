# Markdown to Video

把按页编写的 Markdown 文稿直接生成带 **配音、字幕、预览与导出视频** 的工具，核心技术栈是 `Remotion + React + Node.js`，默认使用 **`Qwen3-TTS` 本地模型** 配音。

---

## 快速使用（两步走）

### 第一步：启动预览

```bash
cd /Users/zyongzhu/Workbase/markdown-to-video
PREVIEW_MARKDOWN=examples/demo.md QWEN_PYTHON=$(pwd)/.venv-qwen/bin/python npm run prepare:preview && npx remotion studio --port 3789 &
```

启动成功后，访问：**http://localhost:3789**

### 第二步：渲染视频

```bash
QWEN_PYTHON=$(pwd)/.venv-qwen/bin/python npm run render:md -- examples/demo.md dist/output.mp4
```

视频会输出到 `dist/output.mp4`

---

## 完整安装（首次使用）

如果你是第一次使用，需要先完成环境配置：

### 1. 安装 Node.js 依赖

```bash
npm install
```

### 2. 创建 Python 虚拟环境

```bash
python3 -m venv .venv-qwen
source .venv-qwen/bin/activate  # macOS/Linux
# .venv-qwen\Scripts\activate    # Windows

pip install -r requirements-qwen.txt
```

### 3. 检查环境是否正常

```bash
QWEN_PYTHON=$(pwd)/.venv-qwen/bin/python npm run qwen:doctor
```

看到 `Qwen3-TTS 本地环境检查通过` 即表示成功。

---

## 你的 Markdown 文章如何生成视频

### 方法一：使用你自己的文章

1. **复制你的文章**到 `examples/` 目录（不要直接修改原文件）
2. **添加视频格式配置**（在文件顶部添加 frontmatter）：

```markdown
---
title: 你的文章标题
subtitle: 副标题（可选）
themeColor: #6366f1
ttsProvider: qwen-local
ttsModel: Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice
ttsVoice: Vivian
ttsLanguage: Chinese
---

# 第一页标题

这里是页面内容...

<!-- voiceover
这里是配音旁白文本，系统会根据这段文字生成语音。
-->

---

# 第二页标题

页面内容...

<!-- voiceover
第二页的配音旁白...
-->
```

3. **用 `---` 分页**，每一页会成为视频的一帧
4. **用 `<!-- voiceover -->` 指定旁白**，没有这标签的页面会跳过配音

### 方法二：快速启动预览

```bash
# 指定你的 Markdown 文件
PREVIEW_MARKDOWN=examples/你的文章.md QWEN_PYTHON=$(pwd)/.venv-qwen/bin/python npm run prepare:preview && npx remotion studio --port 3789 &
```

### 方法三：直接渲染视频

```bash
QWEN_PYTHON=$(pwd)/.venv-qwen/bin/python npm run render:md -- examples/你的文章.md dist/你的视频.mp4
```

---

## 常用命令

| 命令 | 说明 |
|------|------|
| `npm run prepare:preview` | 生成预览素材（音频 + 字幕） |
| `npm run dev` | 启动预览（默认 demo） |
| `npm run render:md -- <input.md> [output.mp4]` | 渲染指定 Markdown 为视频 |
| `npm run qwen:doctor` | 检查 Qwen 环境 |

### 预览 vs 渲染的区别

- **预览（Studio）**：在浏览器中实时查看效果，可调整、调试
- **渲染（render）**：输出最终的 MP4 视频文件

---

## 支持的控制字段

### Frontmatter 字段（文件顶部 `---` 之间）

| 字段 | 说明 | 示例 |
|------|------|------|
| `title` | 视频标题 | `title: 我的视频` |
| `subtitle` | 副标题 | `subtitle: 副标题文字` |
| `themeColor` | 主题色（十六进制） | `themeColor: #6366f1` |
| `ttsProvider` | 语音提供商 | `qwen-local` |
| `ttsModel` | Qwen 模型名 | `Qwen/Qwen3-TTS-12Hz-0.6B-CustomVoice` |
| `ttsVoice` | 音色名 | `Vivian` |
| `ttsLanguage` | 语言 | `Chinese` |

### 页面级控制

| 语法 | 说明 |
|------|------|
| `---` | 分页符，每两个 `---` 之间为一页 |
| `<!-- voiceover 文字 -->` | 指定该页的配音旁白 |
| `<!-- duration: 6 -->` | 指定该页最低时长（秒） |

---

## 目录结构

```
markdown-to-video/
├── src/                    # Remotion 组件和入口
├── scripts/                # 解析、TTS、渲染脚本
├── examples/               # 示例 Markdown 文件
│   ├── demo.md             # 默认示例
│   └── ai-infrastructure.md # 长文示例
├── public/generated/       # 生成的音频文件
├── dist/                   # 输出的视频和字幕
├── .venv-qwen/             # Python 虚拟环境
└── log/                    # 运行日志
```

---

## 输出产物

渲染完成后，会生成：

- `dist/*.mp4` — 最终视频文件
- `dist/*.srt` — 字幕文件（可用 VLC 等播放器加载）
- `dist/*.preview.srt` — 预览用字幕
- `public/generated/<name>/slide-*.wav` — 每页的配音音频

---

## 示例文件说明

- `examples/demo.md` — 默认示例，3 页简短演示
- `examples/ai-infrastructure.md` — 完整长文示例（9 章节），适合参考格式

---

## 常见问题

### Q: 浏览器打不开 localhost:3789？

检查是否端口被占用，或尝试更换端口：

```bash
npx remotion studio --port 3788
```

### Q: 渲染很慢？

首次渲染需要下载 Qwen 模型，后续会缓存。确保网络畅通。

### Q: 语音不理想？

调整 frontmatter 中的 `ttsVoice` 或添加 `ttsInstruction` 描述音色。

---

## 适合的场景

- 技术教程视频
- 产品介绍视频
- 口播稿快速成片
- 知识分享演讲

---

## 后续可扩展

- 封面/结尾/转场模板
- 逐词高亮字幕
- 批量渲染
- 更多音色支持
- Web 管理界面
