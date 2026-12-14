/* ==========================================================================
   InkMark — Frontend Controller, Math-Safe Markdown Engine & UI Interactions
   ========================================================================== */

(function () {
  "use strict";

  const state = {
    currentPath: null,
    currentDir: null,
    currentMtime: 0,
    rootDir: null,
    treeData: [],
    recentFiles: [],
    history: [],
    historyIdx: -1,
    isDesktop: false,
    fontSize: Number(localStorage.getItem("inkmark.fontSize")) || 16.5,
    theme: localStorage.getItem("inkmark.theme") || "light",
    docWidth: localStorage.getItem("inkmark.docWidth") || "880px",
    sidebarCollapsed: localStorage.getItem("inkmark.sidebarCollapsed") === "1",
    findHits: [],
    findIdx: -1,
    mathCount: 0,
    pollTimer: null,
    mermaidSeq: 0,
  };

  // DOM Shortcuts
  const $ = (id) => document.getElementById(id);
  const appEl = $("app");
  const scrollArea = $("scrollArea");
  const docContent = $("docContent");
  const tocList = $("tocList");
  const fileTree = $("fileTree");
  const recentList = $("recentList");
  const folderTitle = $("folderTitle");
  const fileFilter = $("fileFilter");
  const bcFolder = $("bcFolder");
  const bcFile = $("bcFile");
  const liveDot = $("liveDot");
  const stPath = $("stPath");
  const stMath = $("stMath");
  const stWords = $("stWords");
  const stReadTime = $("stReadTime");
  const progressBar = $("progressBar");
  const findBar = $("findBar");
  const findInput = $("findInput");
  const findCount = $("findCount");
  const toastEl = $("toast");

  let toastTimer = null;
  function showToast(msg, ms = 2100) {
    toastEl.textContent = msg;
    toastEl.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.add("hidden"), ms);
  }

  // =========================================================================
  // 1. Math-Safe Markdown Preprocessor (Protects LaTeX before marked parses)
  // =========================================================================
  function preprocessAndRenderMarkdown(rawMd) {
    const mathBlocks = [];
    const codeTokens = [];

    function holdCode(str) {
      const idx = codeTokens.length;
      codeTokens.push(str);
      return `\u0000CODE_${idx}\u0000`;
    }

    function holdMath(tex, displayMode) {
      const idx = mathBlocks.length;
      mathBlocks.push({ tex: tex.trim(), displayMode });
      return displayMode
        ? `\n\n<div class="math-placeholder" data-mid="${idx}"></div>\n\n`
        : `<span class="math-placeholder" data-mid="${idx}"></span>`;
    }

    // Step 1: Temporarily mask fenced code blocks (``` or ~~~) and inline code (`...`)
    let s = rawMd.replace(/\r\n/g, "\n");
    s = s.replace(/(^|\n)([ \t]*)(```+|~~~+)[^\n]*\n[\s\S]*?\n[ \t]*\3[ \t]*(?=\n|$)/g, (m) => holdCode(m));
    s = s.replace(/(`+)([^`\n]|[^`][\s\S]*?[^`])\1/g, (m) => holdCode(m));

    // Step 2: Protect escaped \$ so it won't open math
    s = s.replace(/\\\$/g, "\u0000ESC_DOLLAR\u0000");

    // Step 3: Extract display math: $$ ... $$ and \[ ... \]
    s = s.replace(/\$\$([\s\S]+?)\$\$/g, (_, tex) => holdMath(tex, true));
    s = s.replace(/\\\[([\s\S]+?)\\\]/g, (_, tex) => holdMath(tex, true));

    // Step 4: Extract inline math: \( ... \) and $ ... $
    s = s.replace(/\\\((.+?)\\\)/g, (_, tex) => holdMath(tex, false));
    // Inline $...$: single-line, non-empty, not pure currency space like "$ 50"
    s = s.replace(/\$(?!\s)([^$\n]+?)(?<!\s)\$/g, (full, tex) => {
      // Avoid accidental pure number currency pairs only if clearly digits+text? Actually keep standard academic LaTeX:
      // Allow $7\text{ cm}$, $K=95\%$, $R^2$, $1$, etc.
      return holdMath(tex, false);
    });

    // Step 5: Restore escaped \$ and fix CommonMark CJK punctuation bold edge case
    // e.g. 实证**引理 1（波形缩放不变性）**成立 -> CommonMark rejects ** after ） before CJK
    s = s.replace(/\*\*([^\n*]+?[）”」』》】！？。，、：；])\*\*(?=[\u4e00-\u9fa5])/g, "<strong>$1</strong>");
    s = s.replace(/([\u4e00-\u9fa5])\*\*([（“「『《【][^\n*]+?)\*\*/g, "$1<strong>$2</strong>");
    s = s.replace(/\u0000ESC_DOLLAR\u0000/g, "$");
    s = s.replace(/\u0000CODE_(\d+)\u0000/g, (_, i) => codeTokens[Number(i)]);

    // Step 6: Parse Markdown with marked (GFM enabled)
    marked.setOptions({
      gfm: true,
      breaks: false,
      headerIds: false,
      mangle: false,
    });
    const html = marked.parse(s);
    return { html, mathBlocks };
  }

  function renderMathInContainer(container, mathBlocks) {
    let renderedCount = 0;
    const nodes = container.querySelectorAll(".math-placeholder");
    nodes.forEach((el) => {
      const id = Number(el.getAttribute("data-mid"));
      const item = mathBlocks[id];
      if (!item) return;
      renderedCount++;

      const wrap = document.createElement(item.displayMode ? "div" : "span");
      wrap.className = item.displayMode ? "math-block" : "math-inline";
      wrap.setAttribute("data-tex", item.tex);
      if (item.displayMode) {
        wrap.title = "点击复制 LaTeX 源码";
        wrap.addEventListener("click", () => {
          copyText(item.tex);
          showToast("已复制 LaTeX 公式源码");
        });
      }

      try {
        katex.render(item.tex, wrap, {
          displayMode: item.displayMode,
          throwOnError: false,
          strict: false,
          trust: true,
          macros: {
            "\\R": "\\mathbb{R}",
            "\\N": "\\mathbb{N}",
          },
        });
      } catch (err) {
        wrap.textContent = item.tex;
        wrap.style.color = "#dc2626";
      }
      el.replaceWith(wrap);
    });
    return renderedCount;
  }

  // =========================================================================
  // 2. Post-Processing: Alerts, Code Blocks, Tables, Links, Images, Mermaid
  // =========================================================================
  function enhanceRenderedDOM(container) {
    // (a) GitHub-style Alerts: > [!NOTE], [!TIP], [!IMPORTANT], [!WARNING], [!CAUTION]
    const alertMap = {
      NOTE: { cls: "alert-note", label: "说明 NOTE" },
      TIP: { cls: "alert-tip", label: "提示 TIP" },
      IMPORTANT: { cls: "alert-important", label: "重点 IMPORTANT" },
      WARNING: { cls: "alert-warning", label: "注意 WARNING" },
      CAUTION: { cls: "alert-caution", label: "警示 CAUTION" },
    };
    container.querySelectorAll("blockquote").forEach((bq) => {
      const firstP = bq.querySelector("p");
      if (!firstP) return;
      const m = firstP.innerHTML.match(/^\s*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(?:<br\s*\/?>|\n)?([\s\S]*)/i);
      if (m) {
        const key = m[1].toUpperCase();
        const cfg = alertMap[key];
        bq.classList.add("alert", cfg.cls);
        const titleDiv = document.createElement("div");
        titleDiv.className = "alert-title";
        titleDiv.textContent = cfg.label;
        if (m[2].trim()) {
          firstP.innerHTML = m[2].trim();
          bq.insertBefore(titleDiv, firstP);
        } else {
          firstP.replaceWith(titleDiv);
        }
      }
    });

    // (b) Wrap tables for responsive horizontal scrolling
    container.querySelectorAll("table").forEach((tbl) => {
      if (tbl.parentElement && tbl.parentElement.classList.contains("table-wrap")) return;
      const wrap = document.createElement("div");
      wrap.className = "table-wrap";
      tbl.parentNode.insertBefore(wrap, tbl);
      wrap.appendChild(tbl);
    });

    // (c) Enhance code blocks & extract Mermaid blocks
    const mermaidJobs = [];
    container.querySelectorAll("pre > code").forEach((codeEl) => {
      const pre = codeEl.parentElement;
      const cls = codeEl.className || "";
      const langMatch = cls.match(/language-([\w-]+)/);
      const lang = langMatch ? langMatch[1].toLowerCase() : "";

      if (lang === "mermaid" && window.mermaid) {
        const rawGraph = codeEl.textContent || "";
        const mWrap = document.createElement("div");
        mWrap.className = "mermaid-wrap";
        mWrap.textContent = "正在渲染图表...";
        pre.replaceWith(mWrap);
        mermaidJobs.push({ el: mWrap, code: rawGraph });
        return;
      }

      const rawCode = codeEl.textContent || "";
      if (window.hljs) {
        try {
          if (lang && hljs.getLanguage(lang)) {
            codeEl.innerHTML = hljs.highlight(rawCode, { language: lang }).value;
          } else {
            codeEl.innerHTML = hljs.highlightAuto(rawCode).value;
          }
        } catch (_) {}
      }

      const wrapper = document.createElement("div");
      wrapper.className = "code-wrapper";
      const header = document.createElement("div");
      header.className = "code-header";

      const langSpan = document.createElement("span");
      langSpan.className = "code-lang";
      langSpan.textContent = lang || "CODE";

      const copyBtn = document.createElement("button");
      copyBtn.className = "copy-btn";
      copyBtn.textContent = "复制";
      copyBtn.addEventListener("click", () => {
        copyText(rawCode);
        copyBtn.textContent = "已复制 ✓";
        setTimeout(() => (copyBtn.textContent = "复制"), 1400);
      });

      header.appendChild(langSpan);
      header.appendChild(copyBtn);
      pre.parentNode.insertBefore(wrapper, pre);
      wrapper.appendChild(header);
      wrapper.appendChild(pre);
    });

    // Render Mermaid asynchronously (supports both Mermaid v9 and v10+)
    if (mermaidJobs.length && window.mermaid) {
      mermaid.initialize({
        startOnLoad: false,
        theme: state.theme === "dark" ? "dark" : "default",
        securityLevel: "loose",
      });
      mermaidJobs.forEach(async (job) => {
        try {
          const uid = `mmd_${++state.mermaidSeq}`;
          const res = mermaid.render(uid, job.code);
          if (res && typeof res.then === "function") {
            const out = await res;
            job.el.innerHTML = out.svg || out;
          } else if (typeof res === "string") {
            job.el.innerHTML = res;
          } else {
            mermaid.render(uid, job.code, (svgCode) => {
              job.el.innerHTML = svgCode;
            });
          }
        } catch (err) {
          job.el.innerHTML = `<pre style="text-align:left;color:#dc2626">${escapeHtml(String(err))}</pre>`;
        }
      });
    }

    // (d) Local Images + Lightbox
    container.querySelectorAll("img").forEach((img) => {
      const src = img.getAttribute("src") || "";
      if (src && !/^(https?:|data:|blob:|\/api\/)/i.test(src)) {
        const cleanSrc = decodeFileUri(src);
        const q = new URLSearchParams({ path: cleanSrc, base: state.currentDir || "" });
        img.src = `/api/local?${q.toString()}`;
      }
      img.addEventListener("click", () => {
        $("lightboxImg").src = img.src;
        $("lightboxCaption").textContent = img.alt || "";
        $("lightbox").classList.remove("hidden");
      });
    });

    // (e) Links (in-page anchors, local .md links, local non-.md files, web URLs)
    container.querySelectorAll("a[href]").forEach((a) => {
      const href = a.getAttribute("href") || "";
      a.addEventListener("click", (e) => {
        if (href.startsWith("#")) {
          e.preventDefault();
          const targetId = decodeURIComponent(href.slice(1));
          const targetEl = document.getElementById(targetId);
          if (targetEl) targetEl.scrollIntoView({ behavior: "smooth", block: "start" });
          return;
        }
        e.preventDefault();
        if (/^https?:\/\//i.test(href) || href.startsWith("mailto:")) {
          openExternal(href);
          return;
        }
        const resolved = resolveLocalLink(href, state.currentDir);
        if (/\.(md|markdown|mdown|mkd|mdx)$/i.test(resolved)) {
          openFile(resolved, true);
        } else {
          openExternal(resolved);
        }
      });
    });
  }

  function decodeFileUri(raw) {
    let s = raw.split("#")[0].split("?")[0];
    if (/^file:\/\//i.test(s)) {
      s = decodeURIComponent(s.replace(/^file:\/\/\//i, ""));
      // Windows drive path e.g. C:/...
      if (/^[a-zA-Z]:/.test(s)) return s.replace(/\//g, "\\");
      return "/" + s;
    }
    return decodeURIComponent(s);
  }

  function resolveLocalLink(href, baseDir) {
    const clean = decodeFileUri(href);
    if (/^[a-zA-Z]:[\\/]/.test(clean) || clean.startsWith("\\\\")) return clean;
    if (!baseDir) return clean;
    const sep = baseDir.includes("\\") ? "\\" : "/";
    return baseDir.replace(/[\\/]+$/, "") + sep + clean.replace(/^[.][\\/]/, "").replace(/\//g, sep);
  }

  // =========================================================================
  // 3. Outline TOC Generation & Scroll-Spy
  // =========================================================================
  let headingEls = [];

  function buildOutline() {
    tocList.innerHTML = "";
    headingEls = Array.from(docContent.querySelectorAll("h1, h2, h3, h4"));
    if (!headingEls.length) {
      tocList.innerHTML = '<div class="empty-hint">当前文档无标题大纲</div>';
      return;
    }
    const usedIds = new Set();
    headingEls.forEach((h, idx) => {
      const level = Number(h.tagName.slice(1));
      const text = (h.textContent || "").trim();
      let slug = text.toLowerCase().replace(/[^\w\u4e00-\u9fa5-]+/g, "-").replace(/^-+|-+$/g, "") || `sec-${idx}`;
      while (usedIds.has(slug)) slug += `-${idx}`;
      usedIds.add(slug);
      h.id = slug;

      const btn = document.createElement("button");
      btn.className = `toc-item level-${level}`;
      btn.textContent = text;
      btn.title = text;
      btn.dataset.target = slug;
      btn.addEventListener("click", () => {
        h.scrollIntoView({ behavior: "smooth", block: "start" });
        setActiveToc(slug);
      });
      tocList.appendChild(btn);
    });
    updateScrollSpy();
  }

  function setActiveToc(slug) {
    tocList.querySelectorAll(".toc-item").forEach((el) => {
      const isAct = el.dataset.target === slug;
      el.classList.toggle("active", isAct);
      if (isAct) el.scrollIntoView({ block: "nearest" });
    });
  }

  function updateScrollSpy() {
    // Reading progress
    const maxScroll = scrollArea.scrollHeight - scrollArea.clientHeight;
    const pct = maxScroll > 0 ? Math.min(100, Math.max(0, (scrollArea.scrollTop / maxScroll) * 100)) : 0;
    progressBar.style.width = `${pct.toFixed(2)}%`;

    if (!headingEls.length) return;
    const containerTop = scrollArea.getBoundingClientRect().top;
    let current = headingEls[0].id;
    for (const h of headingEls) {
      if (h.getBoundingClientRect().top - containerTop <= 72) current = h.id;
      else break;
    }
    setActiveToc(current);
  }

  scrollArea.addEventListener("scroll", () => {
    window.requestAnimationFrame(updateScrollSpy);
  });

  // =========================================================================
  // 4. File Loading, History & Live Auto-Reload
  // =========================================================================
  async function openFile(filePath, pushHistory = true, preserveScroll = false) {
    if (!filePath) return;
    try {
      const resp = await fetch(`/api/file?path=${encodeURIComponent(filePath)}`);
      const data = await resp.json();
      if (!resp.ok || data.error) {
        showToast(`无法打开文件: ${data.error || resp.status}`, 3000);
        return;
      }

      const prevScroll = scrollArea.scrollTop;
      state.currentPath = data.path;
      state.currentDir = data.dir;
      state.currentMtime = data.mtime;
      state.recentFiles = data.recent || state.recentFiles;

      if (pushHistory) {
        if (state.history[state.historyIdx] !== data.path) {
          state.history = state.history.slice(0, state.historyIdx + 1);
          state.history.push(data.path);
          state.historyIdx = state.history.length - 1;
        }
      }
      updateHistoryButtons();

      // Breadcrumb & Status
      const dirParts = data.dir.split(/[\\/]/).filter(Boolean);
      bcFolder.textContent = dirParts[dirParts.length - 1] || data.dir;
      bcFolder.title = data.dir;
      bcFile.textContent = data.name;
      liveDot.classList.add("active");
      stPath.textContent = data.path;
      stPath.title = data.path;
      document.title = `${data.name} — InkMark`;

      // Render Markdown + KaTeX
      const { html, mathBlocks } = preprocessAndRenderMarkdown(data.content);
      docContent.innerHTML = html;
      state.mathCount = renderMathInContainer(docContent, mathBlocks);
      enhanceRenderedDOM(docContent);
      buildOutline();
      updateWordStats(data.content, state.mathCount);
      renderRecentList();
      highlightActiveInTree();

      if (preserveScroll) {
        scrollArea.scrollTop = prevScroll;
      } else {
        scrollArea.scrollTop = 0;
      }
      updateScrollSpy();
      startLiveWatcher();
    } catch (err) {
      showToast(`读取失败: ${err}`, 3000);
    }
  }

  function renderRawContent(name, content) {
    state.currentPath = null;
    state.currentMtime = 0;
    bcFolder.textContent = "拖入预览";
    bcFile.textContent = name;
    liveDot.classList.remove("active");
    stPath.textContent = name;
    const { html, mathBlocks } = preprocessAndRenderMarkdown(content);
    docContent.innerHTML = html;
    state.mathCount = renderMathInContainer(docContent, mathBlocks);
    enhanceRenderedDOM(docContent);
    buildOutline();
    updateWordStats(content, state.mathCount);
    scrollArea.scrollTop = 0;
  }

  function updateWordStats(rawText, mathCount) {
    const clean = rawText.replace(/```[\s\S]*?```/g, " ").replace(/[#>*`_\[\]()\-]/g, " ");
    const cjk = (clean.match(/[\u4e00-\u9fa5]/g) || []).length;
    const latin = (clean.match(/[a-zA-Z0-9]+/g) || []).length;
    const total = cjk + latin;
    const mins = Math.max(1, Math.round(total / 320));
    stMath.textContent = `${mathCount} 个公式`;
    stWords.textContent = `${total.toLocaleString()} 字`;
    stReadTime.textContent = `约 ${mins} 分钟`;
  }

  function startLiveWatcher() {
    clearInterval(state.pollTimer);
    if (!state.currentPath) return;
    state.pollTimer = setInterval(async () => {
      if (!state.currentPath) return;
      try {
        const resp = await fetch(`/api/stat?path=${encodeURIComponent(state.currentPath)}`);
        const st = await resp.json();
        if (st.exists && st.mtime && Math.abs(st.mtime - state.currentMtime) > 1e-4) {
          liveDot.classList.add("pulse");
          setTimeout(() => liveDot.classList.remove("pulse"), 600);
          await openFile(state.currentPath, false, true);
          showToast("检测到文档更新，已自动刷新", 1500);
        }
      } catch (_) {}
    }, 900);
  }

  function updateHistoryButtons() {
    $("btnBack").disabled = state.historyIdx <= 0;
    $("btnForward").disabled = state.historyIdx >= state.history.length - 1;
  }

  // =========================================================================
  // 5. Folder Tree & Recent Files
  // =========================================================================
  async function loadTree(dirPath) {
    try {
      const resp = await fetch(`/api/tree?dir=${encodeURIComponent(dirPath)}`);
      const data = await resp.json();
      if (!resp.ok || data.error) return;
      state.rootDir = data.rootDir;
      state.treeData = data.tree || [];
      folderTitle.textContent = data.rootName;
      folderTitle.title = data.rootDir;
      renderFileTree(fileFilter.value.trim().toLowerCase());
    } catch (_) {}
  }

  function renderFileTree(filterText = "") {
    fileTree.innerHTML = "";
    const frag = document.createDocumentFragment();

    function buildNodes(nodes, container) {
      let matchedAny = false;
      for (const n of nodes) {
        if (n.type === "dir") {
          const childWrap = document.createElement("div");
          childWrap.className = "tree-children";
          const childHasMatch = buildNodes(n.children || [], childWrap);
          if (filterText && !childHasMatch) continue;
          matchedAny = true;

          const row = document.createElement("div");
          row.className = "tree-dir-row";
          const caret = document.createElement("span");
          caret.className = "tree-caret";
          caret.textContent = "▾";
          const label = document.createElement("span");
          label.textContent = n.name;
          row.appendChild(caret);
          row.appendChild(label);
          row.addEventListener("click", () => {
            const collapsed = childWrap.classList.toggle("collapsed");
            caret.textContent = collapsed ? "▸" : "▾";
          });
          container.appendChild(row);
          container.appendChild(childWrap);
        } else {
          if (filterText && !n.name.toLowerCase().includes(filterText)) continue;
          matchedAny = true;
          const row = document.createElement("div");
          row.className = "tree-file-row";
          row.dataset.path = n.path;
          row.title = n.path;
          if (state.currentPath && n.path.toLowerCase() === state.currentPath.toLowerCase()) {
            row.classList.add("active");
          }
          row.innerHTML = `<svg class="tree-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>`;
          const sp = document.createElement("span");
          sp.textContent = n.name;
          row.appendChild(sp);
          row.addEventListener("click", () => openFile(n.path, true));
          container.appendChild(row);
        }
      }
      return matchedAny;
    }

    const any = buildNodes(state.treeData, frag);
    if (!any) {
      fileTree.innerHTML = '<div class="empty-hint">该目录下未找到匹配的 Markdown 文件</div>';
    } else {
      fileTree.appendChild(frag);
    }
  }

  function highlightActiveInTree() {
    fileTree.querySelectorAll(".tree-file-row").forEach((el) => {
      const same = state.currentPath && el.dataset.path.toLowerCase() === state.currentPath.toLowerCase();
      el.classList.toggle("active", Boolean(same));
    });
  }

  function renderRecentList() {
    recentList.innerHTML = "";
    if (!state.recentFiles.length) {
      recentList.innerHTML = '<div class="empty-hint" style="padding:10px">暂无记录</div>';
      return;
    }
    state.recentFiles.slice(0, 8).forEach((p) => {
      const name = p.split(/[\\/]/).pop() || p;
      const row = document.createElement("div");
      row.className = "tree-file-row";
      if (state.currentPath && p.toLowerCase() === state.currentPath.toLowerCase()) row.classList.add("active");
      row.title = p;
      row.textContent = name;
      row.addEventListener("click", () => openFile(p, true));
      recentList.appendChild(row);
    });
  }

  // =========================================================================
  // 6. In-Document Find (Ctrl+F)
  // =========================================================================
  function clearFindHighlights() {
    docContent.querySelectorAll("mark.find-hit").forEach((m) => {
      const parent = m.parentNode;
      parent.replaceChild(document.createTextNode(m.textContent), m);
      parent.normalize();
    });
    state.findHits = [];
    state.findIdx = -1;
    findCount.textContent = "0/0";
  }

  function runFind(query) {
    clearFindHighlights();
    if (!query) return;
    const lowerQ = query.toLowerCase();
    const walker = document.createTreeWalker(docContent, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        if (node.parentElement && node.parentElement.closest(".katex, script, style, .code-header")) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      },
    });

    const textNodes = [];
    let cur;
    while ((cur = walker.nextNode())) textNodes.push(cur);

    for (const tn of textNodes) {
      const text = tn.nodeValue;
      const lower = text.toLowerCase();
      let idx = lower.indexOf(lowerQ);
      if (idx === -1) continue;

      const frag = document.createDocumentFragment();
      let last = 0;
      while (idx !== -1) {
        if (idx > last) frag.appendChild(document.createTextNode(text.slice(last, idx)));
        const mark = document.createElement("mark");
        mark.className = "find-hit";
        mark.textContent = text.slice(idx, idx + query.length);
        frag.appendChild(mark);
        state.findHits.push(mark);
        last = idx + query.length;
        idx = lower.indexOf(lowerQ, last);
      }
      if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
      tn.parentNode.replaceChild(frag, tn);
    }

    if (state.findHits.length) {
      jumpFind(0);
    } else {
      findCount.textContent = "0/0";
    }
  }

  function jumpFind(idx) {
    if (!state.findHits.length) return;
    const n = state.findHits.length;
    state.findIdx = ((idx % n) + n) % n;
    state.findHits.forEach((m, i) => m.classList.toggle("current", i === state.findIdx));
    state.findHits[state.findIdx].scrollIntoView({ behavior: "smooth", block: "center" });
    findCount.textContent = `${state.findIdx + 1}/${n}`;
  }

  function openFindBar() {
    findBar.classList.remove("hidden");
    findInput.focus();
    findInput.select();
  }

  function closeFindBar() {
    findBar.classList.add("hidden");
    clearFindHighlights();
  }

  // =========================================================================
  // 7. Theme, Typography, Width, Zen, Sidebar Resizing & External APIs
  // =========================================================================
  function applyPreferences() {
    document.documentElement.setAttribute("data-theme", state.theme);
    document.documentElement.style.setProperty("--doc-width", state.docWidth);
    document.documentElement.style.setProperty("--doc-font-size", `${state.fontSize}px`);
    appEl.classList.toggle("sidebar-collapsed", state.sidebarCollapsed);

    document.querySelectorAll(".theme-chip").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.theme === state.theme);
    });
  }

  async function pickFileDialog() {
    const resp = await fetch("/api/pick-file", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dir: state.currentDir || state.rootDir || "" }),
    });
    const data = await resp.json();
    if (data.path) {
      await openFile(data.path, true);
      const folder = data.path.replace(/[\\/][^\\/]+$/, "");
      if (folder) loadTree(folder);
    }
  }

  async function pickFolderDialog() {
    const resp = await fetch("/api/pick-folder", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ dir: state.rootDir || state.currentDir || "" }),
    });
    const data = await resp.json();
    if (data.path) {
      await loadTree(data.path);
      switchSidebarTab("files");
      showToast("已切换工作目录");
    }
  }

  async function openExternal(target) {
    try {
      const resp = await fetch("/api/open-external", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target }),
      });
      const data = await resp.json();
      if (!data.ok && data.error) showToast(data.error, 2500);
    } catch (_) {}
  }

  async function exportPdf() {
    const baseName = (bcFile.textContent || "document").replace(/\.[^.]+$/, "") + ".pdf";
    const resp = await fetch("/api/export-pdf", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: baseName, dir: state.currentDir || state.rootDir || "" }),
    });
    const data = await resp.json();
    if (data.fallback_print) {
      window.print();
    } else if (data.ok) {
      showToast(`已导出 PDF: ${data.path}`, 2800);
    }
  }

  function switchSidebarTab(tab) {
    document.querySelectorAll(".tab-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
    $("paneOutline").classList.toggle("active", tab === "outline");
    $("paneFiles").classList.toggle("active", tab === "files");
  }

  function toggleZen(force) {
    const on = typeof force === "boolean" ? force : !appEl.classList.contains("zen-mode");
    appEl.classList.toggle("zen-mode", on);
    $("btnExitZen").classList.toggle("hidden", !on);
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
    } else {
      fallbackCopy(text);
    }
  }

  function fallbackCopy(text) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); } catch (_) {}
    ta.remove();
  }

  function escapeHtml(s) {
    return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }

  // =========================================================================
  // 8. Wire Up UI Events, Resizer, Drag-Drop & Shortcuts
  // =========================================================================
  document.querySelectorAll(".tab-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchSidebarTab(btn.dataset.tab));
  });

  document.querySelectorAll(".theme-chip").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.theme = btn.dataset.theme;
      localStorage.setItem("inkmark.theme", state.theme);
      applyPreferences();
      // Re-render mermaid if any on theme change
      if (state.currentPath && docContent.querySelector(".mermaid-wrap")) {
        openFile(state.currentPath, false, true);
      }
    });
  });

  $("btnSidebar").addEventListener("click", () => {
    state.sidebarCollapsed = !state.sidebarCollapsed;
    localStorage.setItem("inkmark.sidebarCollapsed", state.sidebarCollapsed ? "1" : "0");
    applyPreferences();
  });

  $("btnBack").addEventListener("click", () => {
    if (state.historyIdx > 0) {
      state.historyIdx--;
      openFile(state.history[state.historyIdx], false);
    }
  });

  $("btnForward").addEventListener("click", () => {
    if (state.historyIdx < state.history.length - 1) {
      state.historyIdx++;
      openFile(state.history[state.historyIdx], false);
    }
  });

  $("btnOpenFile").addEventListener("click", pickFileDialog);
  $("btnPickFolder").addEventListener("click", pickFolderDialog);
  $("btnFind").addEventListener("click", openFindBar);
  $("btnPdf").addEventListener("click", exportPdf);
  $("btnZen").addEventListener("click", () => toggleZen(true));
  $("btnExitZen").addEventListener("click", () => toggleZen(false));

  $("btnFontDec").addEventListener("click", () => {
    state.fontSize = Math.max(13, +(state.fontSize - 1).toFixed(1));
    localStorage.setItem("inkmark.fontSize", String(state.fontSize));
    applyPreferences();
    showToast(`字号 ${state.fontSize}px`, 1000);
  });

  $("btnFontInc").addEventListener("click", () => {
    state.fontSize = Math.min(24, +(state.fontSize + 1).toFixed(1));
    localStorage.setItem("inkmark.fontSize", String(state.fontSize));
    applyPreferences();
    showToast(`字号 ${state.fontSize}px`, 1000);
  });

  $("btnWidth").addEventListener("click", () => {
    const presets = [
      { val: "720px", label: "窄版心 (720px)" },
      { val: "880px", label: "标准版心 (880px)" },
      { val: "1140px", label: "宽版心 (1140px)" },
      { val: "100%", label: "全宽铺满 (100%)" },
    ];
    const curIdx = presets.findIndex((p) => p.val === state.docWidth);
    const next = presets[(curIdx + 1) % presets.length];
    state.docWidth = next.val;
    localStorage.setItem("inkmark.docWidth", state.docWidth);
    applyPreferences();
    showToast(next.label, 1200);
  });

  // Document reading area symmetric drag-resize (left & right edge handles)
  const docStage = $("docStage");
  let docResizing = false;
  let docResizeSide = "right";
  let docStartX = 0;
  let docStartW = 880;
  let activeEdgeEl = null;

  document.querySelectorAll(".doc-edge").forEach((edgeEl) => {
    edgeEl.addEventListener("mousedown", (e) => {
      e.preventDefault();
      docResizing = true;
      docResizeSide = edgeEl.dataset.side || "right";
      docStartX = e.clientX;
      docStartW = docStage.getBoundingClientRect().width;
      activeEdgeEl = edgeEl;
      docStage.classList.add("dragging");
      edgeEl.classList.add("active");
      document.body.style.cursor = "ew-resize";
    });

    edgeEl.addEventListener("dblclick", () => {
      state.docWidth = state.docWidth === "880px" ? "100%" : "880px";
      localStorage.setItem("inkmark.docWidth", state.docWidth);
      applyPreferences();
      showToast(state.docWidth === "100%" ? "已切换全宽 (100%)" : "已恢复默认宽度 (880px)", 1200);
    });
  });

  window.addEventListener("mousemove", (e) => {
    if (!docResizing) return;
    const dx = docResizeSide === "right" ? (e.clientX - docStartX) : (docStartX - e.clientX);
    const maxAvail = Math.max(560, scrollArea.clientWidth - 64);
    const rawW = Math.round(docStartW + dx * 2);
    if (rawW >= maxAvail - 18) {
      state.docWidth = "100%";
      document.documentElement.style.setProperty("--doc-width", "100%");
      showToast("显示宽度：全宽 (100%)", 600);
    } else {
      const clamped = Math.max(540, Math.min(maxAvail, rawW));
      state.docWidth = `${clamped}px`;
      document.documentElement.style.setProperty("--doc-width", state.docWidth);
      showToast(`显示宽度：${clamped} px`, 600);
    }
  });

  window.addEventListener("mouseup", () => {
    if (!docResizing) return;
    docResizing = false;
    docStage.classList.remove("dragging");
    if (activeEdgeEl) {
      activeEdgeEl.classList.remove("active");
      activeEdgeEl = null;
    }
    document.body.style.cursor = "";
    localStorage.setItem("inkmark.docWidth", state.docWidth);
  });

  fileFilter.addEventListener("input", () => renderFileTree(fileFilter.value.trim().toLowerCase()));

  findInput.addEventListener("input", () => runFind(findInput.value));
  findInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      jumpFind(state.findIdx + (e.shiftKey ? -1 : 1));
    } else if (e.key === "Escape") {
      closeFindBar();
    }
  });
  $("findPrev").addEventListener("click", () => jumpFind(state.findIdx - 1));
  $("findNext").addEventListener("click", () => jumpFind(state.findIdx + 1));
  $("findClose").addEventListener("click", closeFindBar);

  $("lightbox").addEventListener("click", () => $("lightbox").classList.add("hidden"));

  // Sidebar drag resize
  const resizer = $("resizer");
  let resizing = false;
  resizer.addEventListener("mousedown", () => {
    resizing = true;
    resizer.classList.add("dragging");
    document.body.style.cursor = "col-resize";
  });
  window.addEventListener("mousemove", (e) => {
    if (!resizing) return;
    const w = Math.min(460, Math.max(190, e.clientX));
    document.documentElement.style.setProperty("--sidebar-width", `${w}px`);
  });
  window.addEventListener("mouseup", () => {
    if (!resizing) return;
    resizing = false;
    resizer.classList.remove("dragging");
    document.body.style.cursor = "";
  });

  // HTML5 Drag & Drop (for web mode; PyQt5 desktop mode handles native drops via window.inkmarkOpenPath)
  let dragDepth = 0;
  window.addEventListener("dragenter", (e) => {
    e.preventDefault();
    dragDepth++;
    $("dropOverlay").classList.remove("hidden");
  });
  window.addEventListener("dragover", (e) => e.preventDefault());
  window.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) $("dropOverlay").classList.add("hidden");
  });
  window.addEventListener("drop", (e) => {
    e.preventDefault();
    dragDepth = 0;
    $("dropOverlay").classList.add("hidden");
    const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => renderRawContent(file.name, String(reader.result || ""));
    reader.readAsText(file, "utf-8");
  });

  // Global Keyboard Shortcuts
  window.addEventListener("keydown", (e) => {
    if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === "o") {
      e.preventDefault();
      pickFileDialog();
    } else if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === "o") {
      e.preventDefault();
      pickFolderDialog();
    } else if (e.ctrlKey && e.key.toLowerCase() === "f") {
      e.preventDefault();
      openFindBar();
    } else if (e.ctrlKey && e.key.toLowerCase() === "p") {
      e.preventDefault();
      exportPdf();
    } else if (e.ctrlKey && e.key === "\\") {
      e.preventDefault();
      $("btnSidebar").click();
    } else if (e.key === "Escape") {
      if (!$("lightbox").classList.contains("hidden")) {
        $("lightbox").classList.add("hidden");
      } else if (!findBar.classList.contains("hidden")) {
        closeFindBar();
      } else if (appEl.classList.contains("zen-mode")) {
        toggleZen(false);
      }
    }
  });

  // Hooks exposed for PyQt5 Desktop Window
  window.inkmarkOpenPath = (fp) => {
    openFile(fp, true);
    const folder = fp.replace(/[\\/][^\\/]+$/, "");
    if (folder) loadTree(folder);
  };
  window.inkmarkReload = () => {
    if (state.currentPath) {
      openFile(state.currentPath, false, true);
      showToast("已刷新当前文档", 1200);
    }
  };

  // =========================================================================
  // 9. Bootstrap
  // =========================================================================
  async function init() {
    applyPreferences();
    try {
      const resp = await fetch("/api/init");
      const info = await resp.json();
      state.isDesktop = Boolean(info.isDesktop);
      state.recentFiles = info.recent || [];
      renderRecentList();
      if (info.rootDir) await loadTree(info.rootDir);
      if (info.initialFile) await openFile(info.initialFile, true);
    } catch (err) {
      showToast(`初始化失败: ${err}`, 3000);
    }
  }

  init();
})();
