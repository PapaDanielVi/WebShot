document.addEventListener('DOMContentLoaded', async () => {
  const BACKGROUNDS = [
    { id: 'midnight', label: 'Midnight Ocean', colors: ['#2563eb', '#4f46e5', '#7c3aed'] },
    { id: 'sunset', label: 'Sunset Glow', colors: ['#f97316', '#ec4899', '#8b5cf6'] },
    { id: 'emerald', label: 'Emerald Mint', colors: ['#059669', '#0d9488', '#0284c7'] },
    { id: 'violet', label: 'Purple Haze', colors: ['#6366f1', '#a855f7', '#ec4899'] },
    { id: 'sky', label: 'Arctic Sky', colors: ['#0ea5e9', '#38bdf8', '#818cf8'] },
    { id: 'carbon', label: 'Carbon Slate', colors: ['#1e293b', '#334155', '#0f172a'] },
    { id: 'cloud', label: 'Clean Light', colors: ['#e2e8f0', '#f1f5f9', '#cbd5e1'] },
    { id: 'transparent', label: 'Transparent', colors: null }
  ];

  const THEMES = {
    onedark: {
      cardBg: '#161b22',
      cardBorder: 'rgba(255, 255, 255, 0.12)',
      headerBorder: 'rgba(255, 255, 255, 0.06)',
      titleColor: '#94a3b8',
      footerColor: '#64748b',
      lineNumColor: '#475569',
      quoteAccent: '#3b82f6',
      textColor: '#e2e8f0',
      tokens: {
        plain: '#e2e8f0',
        keyword: '#c678dd',
        string: '#98c379',
        comment: '#6b7280',
        number: '#d19a66',
        type: '#e5c07b',
        function: '#61afef',
        tag: '#e06c75',
        attr: '#d19a66',
        operator: '#56b6c2'
      }
    },
    dracula: {
      cardBg: '#282a36',
      cardBorder: 'rgba(255, 255, 255, 0.12)',
      headerBorder: 'rgba(255, 255, 255, 0.07)',
      titleColor: '#bd93f9',
      footerColor: '#6272a4',
      lineNumColor: '#6272a4',
      quoteAccent: '#bd93f9',
      textColor: '#f8f8f2',
      tokens: {
        plain: '#f8f8f2',
        keyword: '#ff79c6',
        string: '#f1fa8c',
        comment: '#6272a4',
        number: '#bd93f9',
        type: '#8be9fd',
        function: '#50fa7b',
        tag: '#ff79c6',
        attr: '#50fa7b',
        operator: '#ff79c6'
      }
    },
    nord: {
      cardBg: '#2e3440',
      cardBorder: 'rgba(216, 222, 233, 0.14)',
      headerBorder: 'rgba(216, 222, 233, 0.08)',
      titleColor: '#88c0d0',
      footerColor: '#7b88a1',
      lineNumColor: '#616e88',
      quoteAccent: '#88c0d0',
      textColor: '#eceff4',
      tokens: {
        plain: '#d8dee9',
        keyword: '#81a1c1',
        string: '#a3be8c',
        comment: '#616e88',
        number: '#b48ead',
        type: '#8fbcbb',
        function: '#88c0d0',
        tag: '#81a1c1',
        attr: '#8fbcbb',
        operator: '#81a1c1'
      }
    },
    light: {
      cardBg: '#ffffff',
      cardBorder: 'rgba(15, 23, 42, 0.12)',
      headerBorder: 'rgba(15, 23, 42, 0.07)',
      titleColor: '#64748b',
      footerColor: '#94a3b8',
      lineNumColor: '#94a3b8',
      quoteAccent: '#2563eb',
      textColor: '#0f172a',
      tokens: {
        plain: '#1e293b',
        keyword: '#cf222e',
        string: '#0a3069',
        comment: '#6e7781',
        number: '#0550ae',
        type: '#953800',
        function: '#8250df',
        tag: '#116329',
        attr: '#0550ae',
        operator: '#cf222e'
      }
    }
  };

  const KEYWORDS_BY_LANG = {
    javascript: new Set([
      'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger',
      'default', 'delete', 'do', 'else', 'export', 'extends', 'finally', 'for', 'from',
      'function', 'if', 'import', 'in', 'instanceof', 'let', 'new', 'of', 'return', 'static',
      'super', 'switch', 'this', 'throw', 'try', 'typeof', 'var', 'void', 'while', 'yield'
    ]),
    typescript: new Set([
      'abstract', 'as', 'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue',
      'declare', 'default', 'delete', 'do', 'else', 'enum', 'export', 'extends', 'finally', 'for',
      'from', 'function', 'if', 'implements', 'import', 'in', 'instanceof', 'interface', 'keyof',
      'let', 'namespace', 'new', 'of', 'private', 'protected', 'public', 'readonly', 'return',
      'static', 'super', 'switch', 'this', 'throw', 'try', 'type', 'typeof', 'var', 'void', 'while'
    ]),
    go: new Set([
      'break', 'case', 'chan', 'const', 'continue', 'default', 'defer', 'else', 'fallthrough',
      'for', 'func', 'go', 'goto', 'if', 'import', 'interface', 'map', 'package', 'range',
      'return', 'select', 'struct', 'switch', 'type', 'var'
    ]),
    python: new Set([
      'and', 'as', 'assert', 'async', 'await', 'break', 'class', 'continue', 'def', 'del',
      'elif', 'else', 'except', 'finally', 'for', 'from', 'global', 'if', 'import', 'in', 'is',
      'lambda', 'nonlocal', 'not', 'or', 'pass', 'raise', 'return', 'try', 'while', 'with', 'yield'
    ]),
    rust: new Set([
      'as', 'async', 'await', 'break', 'const', 'continue', 'crate', 'dyn', 'else', 'enum',
      'extern', 'fn', 'for', 'if', 'impl', 'in', 'let', 'loop', 'match', 'mod', 'move', 'mut',
      'pub', 'ref', 'return', 'self', 'Self', 'static', 'struct', 'super', 'trait', 'type',
      'unsafe', 'use', 'where', 'while'
    ]),
    java: new Set([
      'abstract', 'break', 'case', 'catch', 'class', 'continue', 'default', 'do', 'else', 'enum',
      'extends', 'final', 'finally', 'for', 'fun', 'if', 'implements', 'import', 'interface',
      'new', 'package', 'private', 'protected', 'public', 'return', 'static', 'super', 'switch',
      'this', 'throw', 'throws', 'try', 'val', 'var', 'void', 'when', 'while'
    ]),
    c: new Set([
      'auto', 'break', 'case', 'catch', 'class', 'const', 'continue', 'default', 'delete', 'do',
      'else', 'enum', 'extern', 'for', 'goto', 'if', 'inline', 'namespace', 'new', 'private',
      'protected', 'public', 'return', 'sizeof', 'static', 'struct', 'switch', 'template', 'this',
      'throw', 'try', 'typedef', 'typename', 'union', 'using', 'virtual', 'void', 'volatile', 'while'
    ]),
    sql: new Set([
      'select', 'from', 'where', 'insert', 'into', 'values', 'update', 'set', 'delete', 'create',
      'table', 'alter', 'drop', 'join', 'inner', 'left', 'right', 'outer', 'on', 'group', 'by',
      'order', 'asc', 'desc', 'limit', 'offset', 'as', 'and', 'or', 'not', 'null', 'is', 'in',
      'having', 'distinct', 'union', 'all', 'case', 'when', 'then', 'else', 'end', 'primary', 'key'
    ]),
    bash: new Set([
      'if', 'then', 'else', 'elif', 'fi', 'for', 'in', 'do', 'done', 'while', 'case', 'esac',
      'function', 'return', 'local', 'export', 'echo', 'cd', 'sudo', 'git', 'curl', 'npm', 'npx',
      'make', 'docker', 'kubectl', 'grep', 'sed', 'awk', 'cat', 'ls', 'rm', 'cp', 'mv'
    ]),
    css: new Set([
      'import', 'media', 'keyframes', 'supports', 'from', 'to', 'important', 'and', 'not', 'only'
    ])
  };

  const ALL_KEYWORDS = new Set();
  Object.values(KEYWORDS_BY_LANG).forEach((set) => set.forEach((kw) => ALL_KEYWORDS.add(kw)));

  const TYPE_WORDS = new Set([
    'true', 'false', 'null', 'undefined', 'nil', 'None', 'True', 'False', 'NaN', 'Infinity',
    'string', 'number', 'boolean', 'any', 'unknown', 'never', 'int', 'int32', 'int64', 'uint',
    'float', 'float32', 'float64', 'double', 'bool', 'byte', 'rune', 'error', 'char', 'long',
    'String', 'Number', 'Boolean', 'Object', 'Array', 'Promise', 'Map', 'Set', 'Error', 'Date',
    'Option', 'Result', 'Vec', 'Box', 'Context', 'ctx'
  ]);

  // DOM References
  const metaSource = document.getElementById('meta-source');
  const metaDimensions = document.getElementById('meta-dimensions');
  const btnCopy = document.getElementById('btn-copy');
  const copyBtnText = document.getElementById('copy-btn-text');
  const btnDownloadPng = document.getElementById('btn-download-png');
  const btnDownloadJpg = document.getElementById('btn-download-jpg');

  const modeSegmented = document.getElementById('mode-segmented');
  const languageGroup = document.getElementById('language-group');
  const selectLanguage = document.getElementById('select-language');
  const bgSwatches = document.getElementById('bg-swatches');
  const selectTheme = document.getElementById('select-theme');
  const inputTitle = document.getElementById('input-title');
  const paddingSegmented = document.getElementById('padding-segmented');
  const scaleSegmented = document.getElementById('scale-segmented');
  const rangeFontSize = document.getElementById('range-font-size');
  const fontSizeValue = document.getElementById('font-size-value');
  const rangeWidth = document.getElementById('range-width');
  const widthValue = document.getElementById('width-value');
  const chkWindowControls = document.getElementById('chk-window-controls');
  const chkLineNumbers = document.getElementById('chk-line-numbers');
  const lineNumbersRow = document.getElementById('line-numbers-row');
  const chkSourceFooter = document.getElementById('chk-source-footer');
  const chkShadow = document.getElementById('chk-shadow');
  const inputContent = document.getElementById('input-content');

  const canvasStage = document.getElementById('canvas-stage');
  const snapCanvas = document.getElementById('snap-canvas');

  // Studio State
  const state = {
    text: '',
    mode: 'code',
    language: 'auto',
    background: 'midnight',
    theme: 'onedark',
    title: '',
    sourceHost: '',
    sourceTitle: '',
    padding: 52,
    scale: 2,
    fontSize: 15,
    cardWidth: 0, // 0 = Auto
    showWindowControls: true,
    showLineNumbers: true,
    showSourceFooter: true,
    showShadow: true
  };

  // Load saved user style preferences
  try {
    const storedPrefs = await chrome.storage.local.get(['codeSnapPrefs']);
    if (storedPrefs?.codeSnapPrefs) {
      const p = storedPrefs.codeSnapPrefs;
      if (p.background) state.background = p.background;
      if (p.theme && THEMES[p.theme]) state.theme = p.theme;
      if (typeof p.padding === 'number') state.padding = p.padding;
      if (typeof p.scale === 'number') state.scale = p.scale;
      if (typeof p.fontSize === 'number') state.fontSize = p.fontSize;
      if (typeof p.showWindowControls === 'boolean') state.showWindowControls = p.showWindowControls;
      if (typeof p.showShadow === 'boolean') state.showShadow = p.showShadow;
    }
  } catch (_) {}

  function savePreferences() {
    chrome.storage.local.set({
      codeSnapPrefs: {
        background: state.background,
        theme: state.theme,
        padding: state.padding,
        scale: state.scale,
        fontSize: state.fontSize,
        showWindowControls: state.showWindowControls,
        showShadow: state.showShadow
      }
    }).catch(() => {});
  }

  // Load snap payload from URL id
  const urlParams = new URLSearchParams(window.location.search);
  const snapId = urlParams.get('id');

  let snapData = null;
  try {
    snapData = await chrome.runtime.sendMessage({
      action: 'get_text_snap_data',
      id: snapId
    });
  } catch (_) {}

  if (!snapData && snapId) {
    const stored = await chrome.storage.local.get(snapId);
    snapData = stored[snapId];
  }

  if (!snapData) {
    const latest = await chrome.storage.local.get(['latestTextSnapId']);
    if (latest.latestTextSnapId) {
      const stored = await chrome.storage.local.get(latest.latestTextSnapId);
      snapData = stored[latest.latestTextSnapId];
    }
  }

  if (snapData && snapData.text) {
    state.text = snapData.text;
    state.mode = snapData.isCode ? 'code' : 'text';
    state.language = snapData.language || 'auto';
    state.sourceHost = snapData.sourceHost || '';
    state.sourceTitle = snapData.sourceTitle || '';
    state.showLineNumbers = state.mode === 'code';
    state.title = state.mode === 'code'
      ? (state.language !== 'auto' ? state.language : state.sourceHost)
      : '';
  } else {
    state.text = '// Select any code or text on a webpage\n// and click "Snap Code" or right-click to create a card.\n\nfunction greet(name) {\n  return `Hello, ${name}!`;\n}';
    state.mode = 'code';
    state.language = 'javascript';
    state.title = 'example.js';
    state.sourceHost = 'WebShot CodeSnap';
  }

  // Populate Background Swatches
  BACKGROUNDS.forEach((bg) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `swatch-btn${bg.id === 'transparent' ? ' transparent-swatch' : ''}`;
    btn.dataset.bg = bg.id;
    btn.title = bg.label;
    if (bg.colors) {
      btn.style.background = `linear-gradient(135deg, ${bg.colors.join(', ')})`;
    }
    btn.addEventListener('click', () => {
      state.background = bg.id;
      syncUI();
      savePreferences();
      render();
    });
    bgSwatches.appendChild(btn);
  });

  // Sync UI Controls from state
  function syncUI() {
    metaSource.textContent = state.sourceHost || state.sourceTitle || 'CodeSnap Studio';

    modeSegmented.querySelectorAll('.seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.mode === state.mode);
    });

    languageGroup.classList.toggle('hidden', state.mode !== 'code');
    lineNumbersRow.classList.toggle('hidden', state.mode !== 'code');
    selectLanguage.value = state.language;
    selectTheme.value = state.theme;
    inputTitle.value = state.title;

    bgSwatches.querySelectorAll('.swatch-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.bg === state.background);
    });

    paddingSegmented.querySelectorAll('.seg-btn').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.padding) === state.padding);
    });

    scaleSegmented.querySelectorAll('.seg-btn').forEach((b) => {
      b.classList.toggle('active', Number(b.dataset.scale) === state.scale);
    });

    rangeFontSize.value = String(state.fontSize);
    fontSizeValue.textContent = `${state.fontSize}px`;

    rangeWidth.value = String(state.cardWidth === 0 ? 420 : state.cardWidth);
    widthValue.textContent = state.cardWidth === 0 ? 'Auto' : `${state.cardWidth}px`;

    chkWindowControls.checked = state.showWindowControls;
    chkLineNumbers.checked = state.showLineNumbers;
    chkSourceFooter.checked = state.showSourceFooter;
    chkShadow.checked = state.showShadow;

    if (inputContent.value !== state.text) {
      inputContent.value = state.text;
    }

    canvasStage.classList.toggle('transparent-bg', state.background === 'transparent');
  }

  // Event Listeners
  modeSegmented.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    state.mode = btn.dataset.mode;
    state.showLineNumbers = state.mode === 'code';
    syncUI();
    render();
  });

  selectLanguage.addEventListener('change', () => {
    state.language = selectLanguage.value;
    render();
  });

  selectTheme.addEventListener('change', () => {
    state.theme = selectTheme.value;
    savePreferences();
    render();
  });

  inputTitle.addEventListener('input', () => {
    state.title = inputTitle.value;
    render();
  });

  paddingSegmented.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    state.padding = Number(btn.dataset.padding);
    syncUI();
    savePreferences();
    render();
  });

  scaleSegmented.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    state.scale = Number(btn.dataset.scale);
    syncUI();
    savePreferences();
    render();
  });

  rangeFontSize.addEventListener('input', () => {
    state.fontSize = Number(rangeFontSize.value);
    fontSizeValue.textContent = `${state.fontSize}px`;
    savePreferences();
    render();
  });

  rangeWidth.addEventListener('input', () => {
    const val = Number(rangeWidth.value);
    state.cardWidth = val <= 420 ? 0 : val;
    widthValue.textContent = state.cardWidth === 0 ? 'Auto' : `${state.cardWidth}px`;
    render();
  });

  chkWindowControls.addEventListener('change', () => {
    state.showWindowControls = chkWindowControls.checked;
    savePreferences();
    render();
  });

  chkLineNumbers.addEventListener('change', () => {
    state.showLineNumbers = chkLineNumbers.checked;
    render();
  });

  chkSourceFooter.addEventListener('change', () => {
    state.showSourceFooter = chkSourceFooter.checked;
    render();
  });

  chkShadow.addEventListener('change', () => {
    state.showShadow = chkShadow.checked;
    savePreferences();
    render();
  });

  inputContent.addEventListener('input', () => {
    state.text = inputContent.value;
    render();
  });

  // ---------------------------------------------------------------------------
  // Lightweight Syntax Highlighter (Zero Dependencies)
  // ---------------------------------------------------------------------------

  function tokenizeCodeLines(rawText, language) {
    const expanded = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n').replace(/\t/g, '  ');
    const lines = expanded.split('\n');

    if (language === 'plain') {
      return lines.map((line) => (line ? [{ text: line, type: 'plain' }] : []));
    }

    const keywords = KEYWORDS_BY_LANG[language] || ALL_KEYWORDS;
    const isSql = language === 'sql';
    const isHashComment = language === 'python' || language === 'bash' || language === 'yaml' || language === 'auto';
    const isHtml = language === 'html';
    const isJson = language === 'json';

    let inBlockComment = false;
    const result = [];

    for (const line of lines) {
      const tokens = [];
      let i = 0;
      const len = line.length;

      const pushToken = (text, type) => {
        if (!text) return;
        if (tokens.length > 0 && tokens[tokens.length - 1].type === type) {
          tokens[tokens.length - 1].text += text;
        } else {
          tokens.push({ text, type });
        }
      };

      while (i < len) {
        // Ongoing multi-line /* ... */ comment
        if (inBlockComment) {
          const endIdx = line.indexOf('*/', i);
          if (endIdx === -1) {
            pushToken(line.slice(i), 'comment');
            i = len;
          } else {
            pushToken(line.slice(i, endIdx + 2), 'comment');
            i = endIdx + 2;
            inBlockComment = false;
          }
          continue;
        }

        const ch = line[i];
        const next = i + 1 < len ? line[i + 1] : '';

        // Block comment start
        if (ch === '/' && next === '*') {
          const endIdx = line.indexOf('*/', i + 2);
          if (endIdx === -1) {
            pushToken(line.slice(i), 'comment');
            inBlockComment = true;
            i = len;
          } else {
            pushToken(line.slice(i, endIdx + 2), 'comment');
            i = endIdx + 2;
          }
          continue;
        }

        // Single-line // comment
        if (ch === '/' && next === '/') {
          pushToken(line.slice(i), 'comment');
          break;
        }

        // SQL -- comment
        if (isSql && ch === '-' && next === '-') {
          pushToken(line.slice(i), 'comment');
          break;
        }

        // Hash # comment (ignore CSS hex colors like #ff00aa when preceded by :)
        if (isHashComment && ch === '#' && (i === 0 || /\s/.test(line[i - 1]))) {
          pushToken(line.slice(i), 'comment');
          break;
        }

        // Strings: ", ', `
        if (ch === '"' || ch === "'" || ch === '`') {
          let j = i + 1;
          while (j < len) {
            if (line[j] === '\\') {
              j += 2;
              continue;
            }
            if (line[j] === ch) {
              j++;
              break;
            }
            j++;
          }
          const strVal = line.slice(i, j);
          // JSON key check: "..." followed by optional spaces and ':'
          const rest = line.slice(j);
          if ((isJson || language === 'auto') && ch === '"' && /^\s*:/.test(rest)) {
            pushToken(strVal, 'attr');
          } else {
            pushToken(strVal, 'string');
          }
          i = j;
          continue;
        }

        // HTML tags
        if (isHtml && ch === '<') {
          const tagMatch = line.slice(i).match(/^<\/?[a-zA-Z][\w:-]*/);
          if (tagMatch) {
            pushToken(tagMatch[0], 'tag');
            i += tagMatch[0].length;
            continue;
          }
        }

        // Numbers
        if (/[0-9]/.test(ch) && (i === 0 || !/[a-zA-Z_$]/.test(line[i - 1]))) {
          const numMatch = line.slice(i).match(/^(?:0x[0-9a-fA-F_]+|[0-9][0-9_]*(?:\.[0-9_]+)?(?:[eE][+-]?[0-9]+)?)/);
          if (numMatch) {
            pushToken(numMatch[0], 'number');
            i += numMatch[0].length;
            continue;
          }
        }

        // Identifiers / keywords / types / functions
        if (/[a-zA-Z_$]/.test(ch)) {
          let j = i + 1;
          while (j < len && /[a-zA-Z0-9_$-]/.test(line[j])) {
            if (line[j] === '-' && language !== 'css' && !isHtml) break;
            j++;
          }
          const word = line.slice(i, j);
          const lookup = isSql ? word.toLowerCase() : word;

          if (keywords.has(lookup)) {
            pushToken(word, 'keyword');
          } else if (TYPE_WORDS.has(word)) {
            pushToken(word, 'type');
          } else if (/^\s*\(/.test(line.slice(j))) {
            pushToken(word, 'function');
          } else if (isHtml && /^\s*=/.test(line.slice(j))) {
            pushToken(word, 'attr');
          } else if (/^[A-Z][a-zA-Z0-9_]*$/.test(word) && word.length > 1) {
            pushToken(word, 'type');
          } else {
            pushToken(word, 'plain');
          }
          i = j;
          continue;
        }

        // Operators
        if (/[=<>!+\-*/%&|^~?:]/.test(ch)) {
          pushToken(ch, 'operator');
          i++;
          continue;
        }

        pushToken(ch, 'plain');
        i++;
      }

      result.push(tokens);
    }

    return result;
  }

  // ---------------------------------------------------------------------------
  // Canvas 2D Layout & Renderer
  // ---------------------------------------------------------------------------

  function drawRoundedRect(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.lineTo(x + w - radius, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
    ctx.lineTo(x + w, y + h - radius);
    ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
    ctx.lineTo(x + radius, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
    ctx.lineTo(x, y + radius);
    ctx.quadraticCurveTo(x, y, x + radius, y);
    ctx.closePath();
  }

  function wrapTokenLine(ctx, tokens, maxWidth) {
    if (tokens.length === 0) {
      return [[]];
    }

    const wrapped = [];
    let currentLine = [];
    let currentWidth = 0;

    for (const tok of tokens) {
      const tokWidth = ctx.measureText(tok.text).width;
      if (currentWidth + tokWidth <= maxWidth) {
        currentLine.push(tok);
        currentWidth += tokWidth;
        continue;
      }

      // Split token piece by piece so long lines never clip
      let remaining = tok.text;
      while (remaining.length > 0) {
        const remainingW = ctx.measureText(remaining).width;
        if (currentWidth + remainingW <= maxWidth) {
          currentLine.push({ text: remaining, type: tok.type });
          currentWidth += remainingW;
          break;
        }

        // Find longest prefix that fits
        let fitLen = 0;
        let low = 1;
        let high = remaining.length;
        while (low <= high) {
          const mid = (low + high) >> 1;
          const w = ctx.measureText(remaining.slice(0, mid)).width;
          if (currentWidth + w <= maxWidth) {
            fitLen = mid;
            low = mid + 1;
          } else {
            high = mid - 1;
          }
        }

        if (fitLen === 0) {
          if (currentLine.length > 0) {
            wrapped.push(currentLine);
            currentLine = [];
            currentWidth = 0;
            continue;
          }
          fitLen = 1;
        }

        const chunk = remaining.slice(0, fitLen);
        currentLine.push({ text: chunk, type: tok.type });
        wrapped.push(currentLine);
        currentLine = [];
        currentWidth = 0;
        remaining = remaining.slice(fitLen);
      }
    }

    if (currentLine.length > 0) {
      wrapped.push(currentLine);
    }

    return wrapped;
  }

  function wrapProseParagraphs(ctx, rawText, maxWidth) {
    const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const paragraphs = normalized.split('\n');
    const lines = [];

    for (let p = 0; p < paragraphs.length; p++) {
      const para = paragraphs[p];
      if (para.trim() === '') {
        lines.push({ text: '', isSpacer: true });
        continue;
      }

      const words = para.split(/(\s+)/);
      let current = '';

      for (const word of words) {
        if (!word) continue;
        const candidate = current + word;
        if (ctx.measureText(candidate).width <= maxWidth) {
          current = candidate;
        } else if (current.trim() !== '') {
          lines.push({ text: current.trimEnd(), isSpacer: false });
          current = word.trimStart();
          // Break single oversized token (e.g. long URL)
          while (current.length > 0 && ctx.measureText(current).width > maxWidth) {
            let cut = 1;
            while (cut < current.length && ctx.measureText(current.slice(0, cut + 1)).width <= maxWidth) {
              cut++;
            }
            lines.push({ text: current.slice(0, cut), isSpacer: false });
            current = current.slice(cut);
          }
        } else {
          let chunk = word.trimStart();
          while (chunk.length > 0 && ctx.measureText(chunk).width > maxWidth) {
            let cut = 1;
            while (cut < chunk.length && ctx.measureText(chunk.slice(0, cut + 1)).width <= maxWidth) {
              cut++;
            }
            lines.push({ text: chunk.slice(0, cut), isSpacer: false });
            chunk = chunk.slice(cut);
          }
          current = chunk;
        }
      }

      if (current.trimEnd() !== '') {
        lines.push({ text: current.trimEnd(), isSpacer: false });
      }
    }

    return lines.length > 0 ? lines : [{ text: '', isSpacer: false }];
  }

  function render() {
    const theme = THEMES[state.theme] || THEMES.onedark;
    const bgPreset = BACKGROUNDS.find((b) => b.id === state.background) || BACKGROUNDS[0];
    const pad = state.padding;
    const scale = state.scale;
    const fontSize = state.fontSize;
    const isCode = state.mode === 'code';

    const codeFont = `${fontSize}px ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace`;
    const proseFont = `${fontSize + 1}px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif`;
    const titleFont = '600 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
    const footerFont = '500 11px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

    const lineHeight = isCode ? Math.round(fontSize * 1.62) : Math.round((fontSize + 1) * 1.68);
    const cardPadX = isCode ? 24 : 30;
    const cardPadY = isCode ? 20 : 26;

    const showHeader = state.showWindowControls || Boolean(state.title.trim());
    const headerHeight = showHeader ? 42 : 0;

    const footerText = state.showSourceFooter && (state.sourceHost || state.sourceTitle)
      ? (state.sourceHost || state.sourceTitle)
      : '';
    const footerHeight = footerText ? 34 : 0;

    const ctx = snapCanvas.getContext('2d');
    ctx.font = isCode ? codeFont : proseFont;

    let visualLines = [];
    let gutterWidth = 0;
    let cardWidth = 640;

    if (isCode) {
      const tokenizedLines = tokenizeCodeLines(state.text || ' ', state.language);
      const digitCount = Math.max(2, String(tokenizedLines.length).length);
      gutterWidth = state.showLineNumbers
        ? Math.ceil(ctx.measureText('9'.repeat(digitCount)).width) + 20
        : 0;

      if (state.cardWidth > 0) {
        cardWidth = state.cardWidth;
      } else {
        let maxLineW = 0;
        for (const toks of tokenizedLines) {
          const rawStr = toks.map((t) => t.text).join('');
          const w = ctx.measureText(rawStr).width;
          if (w > maxLineW) maxLineW = w;
        }
        const naturalCardW = Math.ceil(maxLineW + gutterWidth + cardPadX * 2 + 12);
        cardWidth = Math.max(460, Math.min(naturalCardW, 920));
      }

      const contentMaxW = Math.max(180, cardWidth - cardPadX * 2 - gutterWidth);
      for (let i = 0; i < tokenizedLines.length; i++) {
        const wrapped = wrapTokenLine(ctx, tokenizedLines[i], contentMaxW);
        for (let wIdx = 0; wIdx < wrapped.length; wIdx++) {
          visualLines.push({
            lineNumber: wIdx === 0 ? i + 1 : null,
            tokens: wrapped[wIdx]
          });
        }
      }
    } else {
      const quoteBarOffset = 18;
      cardWidth = state.cardWidth > 0 ? state.cardWidth : 640;
      const contentMaxW = Math.max(200, cardWidth - cardPadX * 2 - quoteBarOffset);
      visualLines = wrapProseParagraphs(ctx, state.text || ' ', contentMaxW);
    }

    // Compute total card height
    let bodyHeight = 0;
    if (isCode) {
      bodyHeight = Math.max(1, visualLines.length) * lineHeight;
    } else {
      for (const l of visualLines) {
        bodyHeight += l.isSpacer ? Math.round(lineHeight * 0.55) : lineHeight;
      }
    }

    const cardHeight = headerHeight + cardPadY * 2 + bodyHeight + footerHeight;
    const logicalWidth = cardWidth + pad * 2;
    const logicalHeight = cardHeight + pad * 2;

    // Guard against exceeding safe browser canvas dimensions
    const maxDim = 16384;
    const effectiveScale = Math.min(
      scale,
      maxDim / logicalWidth,
      maxDim / logicalHeight
    );

    const pixelWidth = Math.max(1, Math.round(logicalWidth * effectiveScale));
    const pixelHeight = Math.max(1, Math.round(logicalHeight * effectiveScale));

    snapCanvas.width = pixelWidth;
    snapCanvas.height = pixelHeight;

    // Display size at 1x CSS width so Retina 2x/3x looks crisp on screen
    snapCanvas.style.width = `${logicalWidth}px`;

    metaDimensions.textContent = `${pixelWidth} × ${pixelHeight} px`;

    ctx.save();
    ctx.scale(effectiveScale, effectiveScale);
    ctx.clearRect(0, 0, logicalWidth, logicalHeight);

    // 1. Draw Background
    if (bgPreset.colors) {
      const grad = ctx.createLinearGradient(0, 0, logicalWidth, logicalHeight);
      const stops = bgPreset.colors.length - 1;
      bgPreset.colors.forEach((c, idx) => {
        grad.addColorStop(stops > 0 ? idx / stops : 0, c);
      });
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, logicalWidth, logicalHeight);
    }

    const cardX = pad;
    const cardY = pad;
    const cardRadius = 14;

    // 2. Draw Card Container + Shadow
    ctx.save();
    if (state.showShadow) {
      ctx.shadowColor = 'rgba(0, 0, 0, 0.45)';
      ctx.shadowBlur = 36;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 18;
    }
    drawRoundedRect(ctx, cardX, cardY, cardWidth, cardHeight, cardRadius);
    ctx.fillStyle = theme.cardBg;
    ctx.fill();
    ctx.restore();

    // Subtle crisp card border
    drawRoundedRect(ctx, cardX + 0.5, cardY + 0.5, cardWidth - 1, cardHeight - 1, cardRadius);
    ctx.strokeStyle = theme.cardBorder;
    ctx.lineWidth = 1;
    ctx.stroke();

    // 3. Window Header (macOS dots + title)
    if (showHeader) {
      if (state.showWindowControls) {
        const dotY = cardY + headerHeight / 2;
        const dotStartX = cardX + 20;
        const dotColors = ['#ff5f56', '#ffbd2e', '#27c93f'];
        dotColors.forEach((color, idx) => {
          ctx.beginPath();
          ctx.arc(dotStartX + idx * 20, dotY, 6, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();
        });
      }

      if (state.title.trim()) {
        ctx.font = titleFont;
        ctx.fillStyle = theme.titleColor;
        ctx.textBaseline = 'middle';
        ctx.textAlign = 'center';
        const maxTitleW = cardWidth - (state.showWindowControls ? 150 : 48);
        let titleStr = state.title.trim();
        while (titleStr.length > 3 && ctx.measureText(titleStr).width > maxTitleW) {
          titleStr = `${titleStr.slice(0, -2)}…`;
        }
        ctx.fillText(titleStr, cardX + cardWidth / 2, cardY + headerHeight / 2);
      }

      // Header separator
      ctx.beginPath();
      ctx.moveTo(cardX, cardY + headerHeight);
      ctx.lineTo(cardX + cardWidth, cardY + headerHeight);
      ctx.strokeStyle = theme.headerBorder;
      ctx.lineWidth = 1;
      ctx.stroke();
    }

    // 4. Card Content
    const contentTop = cardY + headerHeight + cardPadY;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';

    if (isCode) {
      ctx.font = codeFont;
      const textStartX = cardX + cardPadX + gutterWidth;

      for (let i = 0; i < visualLines.length; i++) {
        const row = visualLines[i];
        const y = contentTop + i * lineHeight;

        if (state.showLineNumbers && row.lineNumber !== null) {
          ctx.fillStyle = theme.lineNumColor;
          ctx.textAlign = 'right';
          ctx.fillText(String(row.lineNumber), cardX + cardPadX + gutterWidth - 16, y);
          ctx.textAlign = 'left';
        }

        let x = textStartX;
        for (const tok of row.tokens) {
          ctx.fillStyle = theme.tokens[tok.type] || theme.tokens.plain;
          ctx.fillText(tok.text, x, y);
          x += ctx.measureText(tok.text).width;
        }
      }
    } else {
      ctx.font = proseFont;
      const accentX = cardX + cardPadX;
      const textStartX = accentX + 18;

      // Subtle editorial quote accent bar on the left
      drawRoundedRect(ctx, accentX, contentTop + 3, 3.5, Math.max(16, bodyHeight - 8), 2);
      ctx.fillStyle = theme.quoteAccent;
      ctx.fill();

      ctx.fillStyle = theme.textColor;
      let curY = contentTop;
      for (const l of visualLines) {
        if (l.isSpacer) {
          curY += Math.round(lineHeight * 0.55);
          continue;
        }
        ctx.fillText(l.text, textStartX, curY);
        curY += lineHeight;
      }
    }

    // 5. Optional Source Footer
    if (footerText) {
      const footerY = cardY + cardHeight - footerHeight;
      ctx.beginPath();
      ctx.moveTo(cardX + cardPadX, footerY);
      ctx.lineTo(cardX + cardWidth - cardPadX, footerY);
      ctx.strokeStyle = theme.headerBorder;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.font = footerFont;
      ctx.fillStyle = theme.footerColor;
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'right';
      ctx.fillText(footerText, cardX + cardWidth - cardPadX, footerY + footerHeight / 2);
    }

    ctx.restore();
  }

  // ---------------------------------------------------------------------------
  // Export Actions (Copy, PNG, JPEG)
  // ---------------------------------------------------------------------------

  function buildFilename(ext) {
    const prefix = state.mode === 'code' ? 'codesnap' : 'textsnap';
    const host = (state.sourceHost || 'webshot').replace(/[^a-zA-Z0-9.-]/g, '_');
    return `${prefix}-${host}-${Date.now()}.${ext}`;
  }

  function triggerDownload(url, filename) {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  btnCopy.addEventListener('click', async () => {
    try {
      copyBtnText.textContent = 'Copying...';
      const blob = await new Promise((resolve) => snapCanvas.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('Failed to render PNG.');

      await navigator.clipboard.write([
        new ClipboardItem({ 'image/png': blob })
      ]);

      copyBtnText.textContent = 'Copied!';
      btnCopy.style.borderColor = '#10b981';
      btnCopy.style.color = '#34d399';

      setTimeout(() => {
        copyBtnText.textContent = 'Copy';
        btnCopy.style.borderColor = '';
        btnCopy.style.color = '';
      }, 2000);
    } catch (_) {
      copyBtnText.textContent = 'Failed';
      setTimeout(() => {
        copyBtnText.textContent = 'Copy';
      }, 2000);
    }
  });

  btnDownloadPng.addEventListener('click', () => {
    const dataUrl = snapCanvas.toDataURL('image/png');
    triggerDownload(dataUrl, buildFilename('png'));
  });

  btnDownloadJpg.addEventListener('click', () => {
    const temp = document.createElement('canvas');
    temp.width = snapCanvas.width;
    temp.height = snapCanvas.height;
    const tCtx = temp.getContext('2d');
    tCtx.fillStyle = '#0f172a';
    tCtx.fillRect(0, 0, temp.width, temp.height);
    tCtx.drawImage(snapCanvas, 0, 0);

    const jpgUrl = temp.toDataURL('image/jpeg', 0.94);
    triggerDownload(jpgUrl, buildFilename('jpg'));
  });

  // Keyboard Shortcuts (only when not typing in an input or textarea)
  window.addEventListener('keydown', (e) => {
    const active = document.activeElement;
    const isTyping = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.tagName === 'SELECT');

    if ((e.metaKey || e.ctrlKey) && e.key === 's') {
      e.preventDefault();
      btnDownloadPng.click();
      return;
    }

    if ((e.metaKey || e.ctrlKey) && e.key === 'c' && !isTyping) {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) {
        e.preventDefault();
        btnCopy.click();
      }
    }
  });

  // Initial Render
  syncUI();
  render();
});
