# InkMark

**一款纯离线、高颜值、专为学术与技术文档打造的 Windows 桌面级 Markdown & LaTeX 阅读器**（设计风格受 Typora、Obsidian 与 Bear 启发）。

---

## 核心特性

- **开箱即用的离线 LaTeX 数学公式渲染**：内置完整 KaTeX 与全套数学字体，独立预处理保护 `$...$`、`$$...$$`、`\(...\)`、`\[...\]`、`\text{}`、`\mathrm{}`、`\underbrace`、`\tag{}`，彻底告别公式不渲染或下划线冲突；点击块级公式可一键复制 LaTeX 源码。
- **中文排版深度优化**：修复标准 CommonMark 在中文标点紧邻 `**粗体**` 时无法加粗的痛点；优化中英文与公式混排字距与行高。
- **三套精选阅读主题与自由版宽**：内置 **雅白（Light）**、**护眼纸质（Paper）**、**暗夜（Dark）** 三套主题，支持字号缩放（`A-`/`A+`）、**正文区域左右边缘自由拖动调宽**（双击边缘切换全宽/默认，自动记忆宽度）、四档预设版宽、阅读进度条与专注模式（Zen Mode）。
- **双栏侧边栏（大纲 + 文件树）**：
  - **大纲（Outline）**：自动生成 H1–H4 目录树并随滚动实时高亮当前章节（Scroll-Spy）；
  - **文件（Files）**：本地目录 Markdown 文件树浏览、实时文件名筛选与最近打开历史；支持拖动调整侧边栏宽度及 `Ctrl+\` 一键折叠。
- **工程与科研全能增强**：
  - **保存即热刷新**：自动监听文件修改时间，外部编辑器保存后无感刷新并保持当前滚动位置；
  - **原生拖拽 & 关联打开**：支持拖入 `.md` 文件、命令行传参（`InkMark.exe doc.md`）或设为 Windows 默认打开方式；
  - **全栈语法支持**：GFM 表格、任务列表、GitHub Alerts（`[!NOTE]`/`[!TIP]`/`[!WARNING]` 等）、Highlight.js 代码高亮与一键复制、Mermaid 流程图渲染、图片点击灯箱放大；
  - **学术级 PDF 导出（`Ctrl+P`）**：自带 `@media print` 排版样式，导出时自动隐藏侧边栏与工具栏。

---

## 下载与使用

### 方式一：直接运行 Windows 单文件版（推荐）
前往本仓库 **Releases** 页面下载 `InkMark.exe`，双击即可运行（无需安装 Python 或任何插件；基于 Windows 10/11 内置 Edge WebView2）。

- 直接双击打开默认展示内置示例文档；
- 将任意 `.md` 文件拖入窗口，或拖到 `InkMark.exe` 图标上即可打开；
- 可将 `.md` 文件的 Windows 默认打开程序设为 `InkMark.exe`。

### 方式二：从源码运行 / 自行打包 EXE

```bash
pip install -r requirements.txt
python inkmark.py                       # 启动桌面窗口
python inkmark.py path/to/your.md       # 直接打开指定文档
python inkmark.py --web                 # 使用系统默认浏览器模式
```

打包独立单文件 `dist/InkMark.exe`：

```bash
pip install pyinstaller pillow
python build_exe.py
```

---

## 常用快捷键

| 快捷键 | 功能 |
|---|---|
| `Ctrl + O` | 打开 Markdown 文件 |
| `Ctrl + Shift + O` | 切换左侧工作目录 |
| `Ctrl + \` | 显示 / 隐藏侧边栏 |
| `Ctrl + F` | 文内查找与跳转 |
| `Ctrl + P` | 导出 PDF / 打印 |
| `Esc` | 关闭查找栏 / 图片灯箱 / 退出专注模式 |

---

## 开源协议与第三方声明

本项目源码基于 [MIT License](LICENSE) 开源；内置的离线渲染引擎（KaTeX、marked、highlight.js、Mermaid、pywebview 等）版权与协议详情见 [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md)。
