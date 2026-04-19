---
title: Mermaid 图表演示
subtitle: 支持流程图、时序图等
themeColor: #3b82f6
---

# Mermaid 图表支持

现在你可以在视频中使用 Mermaid 图表了！

```mermaid
flowchart TD
    A[开始] --> B{判断}
    B -->|条件1| C[处理1]
    B -->|条件2| D[处理2]
    C --> E[结束]
    D --> E
```

<!-- voiceover
今天我们来演示一下新的 Mermaid 图表功能。你可以在 Markdown 中直接插入流程图，系统会自动渲染成漂亮的可视化图表。
-->

---

## 时序图示例

```mermaid
sequenceDiagram
    participant 用户
    participant 系统
    participant 数据库

    用户->>系统: 发送请求
    系统->>数据库: 查询数据
    数据库-->>系统: 返回结果
    系统-->>用户: 展示数据
```

<!-- voiceover
除了流程图，还支持时序图。比如这个例子展示了用户、系统和数据库之间的交互过程。
-->

---

## 甘特图示例

```mermaid
gantt
    title 项目进度
    dateFormat  YYYY-MM-DD
    section 阶段一
    需求分析      :done, a1, 2024-01-01, 7d
    设计          :active, a2, after a1, 5d
    section 阶段二
    开发          :a3, after a2, 14d
    测试          :a4, after a3, 7d
```

<!-- voiceover
甘特图也很适合展示项目进度。你可以清楚地看到各个阶段的安排和依赖关系。
-->

---

## 总结

- 支持流程图、时序图、甘特图
- 自动适配深色主题
- 与视频风格统一

<!-- voiceover
总结一下，新的 Mermaid 图表功能让你的视频内容更加丰富和专业。试试看吧！
-->
