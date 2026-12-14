# 欢迎使用 InkMark

> [!TIP]
> **InkMark** 是一款受 Typora、Obsidian 与 Bear 启发的**纯离线桌面级 Markdown & LaTeX 学术阅读器**。  
> 无需联网、无需配置公式插件，开箱即用。

---

## 1. 完整离线 LaTeX 数学渲染

支持行内公式，例如欧拉恒等式 $e^{i\pi} + 1 = 0$、光速 $c \approx 3.0 \times 10^8\text{ m/s}$、正态分布方差 $\sigma^2$；也支持带编号的块级公式（点击块级公式可一键复制 LaTeX 源码）：

$$\hat{f}(\xi) = \int_{-\infty}^{+\infty} f(x)\,e^{-2\pi i x \xi}\,\mathrm{d}x, \qquad \int_{-\infty}^{+\infty} e^{-x^2}\,\mathrm{d}x = \sqrt{\pi} \tag{1}$$

$$\nabla \times \mathbf{E} = -\frac{\partial \mathbf{B}}{\partial t}, \qquad \nabla \times \mathbf{H} = \mathbf{J} + \frac{\partial \mathbf{D}}{\partial t} \tag{2}$$

---

## 2. 学术表格与代码块高亮

| 功能模块 | 支持特性 | 快捷键 |
|---|---|---|
| 打开文档 / 目录 | 原生文件选择器、拖拽 `.md` 直接打开 | `Ctrl+O` / `Ctrl+Shift+O` |
| 侧边栏切换 | 大纲自动定位（Scroll-Spy）+ 本地文件树 | `Ctrl+\` |
| 文内查找 | 实时高亮所有匹配项与计数跳转 | `Ctrl+F` |
| 导出 PDF | 自动隐藏侧边栏与工具栏的学术打印排版 | `Ctrl+P` |
| 专注模式 | 隐藏全部外围控件，沉浸阅读 | 顶部专注按钮 / `Esc` 退出 |

```python
import math

def gaussian_pdf(x: float, mu: float = 0.0, sigma: float = 1.0) -> float:
    coef = 1.0 / (sigma * math.sqrt(2.0 * math.pi))
    return coef * math.exp(-0.5 * ((x - mu) / sigma) ** 2)
```

---

## 3. Mermaid 流程图渲染

```mermaid
flowchart LR
    A["打开本地 .md 文件"] --> B["数学公式预处理保护"]
    B --> C["GFM Markdown 解析"]
    C --> D["离线 KaTeX / 代码高亮 / Mermaid"]
    D --> E["实时热刷新 + PDF 导出"]
```

---

## 4. 快速开始

- 点击右上角 **「打开」**，或直接将任意 `.md` 文件**拖入窗口**即可阅读；
- 右上角支持一键切换 **雅白 / 纸质 / 暗夜** 三套阅读主题、字号调节与版心宽度切换；
- 在外部编辑器修改并保存文档后，InkMark 会自动无感刷新并保持当前阅读位置。
