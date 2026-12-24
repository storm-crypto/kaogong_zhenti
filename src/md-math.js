/* Shared Markdown + LaTeX (KaTeX) Renderer — offline-first, Gemini/Obsidian friendly */
(function (root) {
  'use strict';

  const MATH_ENVS = new Set([
    'align', 'align*', 'aligned',
    'equation', 'equation*',
    'gather', 'gather*', 'gathered',
    'multline', 'multline*',
    'cases', 'dcases', 'rcases',
    'matrix', 'pmatrix', 'bmatrix', 'Bmatrix', 'vmatrix', 'Vmatrix',
    'array', 'split', 'eqnarray', 'eqnarray*',
  ]);

  const CALLOUT_LABELS = {
    note: { label: '笔记 / 说明', cls: 'note' },
    tip: { label: '解题技巧', cls: 'tip' },
    hint: { label: '提示', cls: 'tip' },
    important: { label: '核心要点', cls: 'important' },
    warning: { label: '易错提醒', cls: 'warning' },
    caution: { label: '避坑警示', cls: 'caution' },
    summary: { label: '总结', cls: 'note' },
    example: { label: '示例', cls: 'note' },
  };

  function escHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function escAttr(s) {
    return escHtml(s).replace(/'/g, '&#39;');
  }

  function safeUrl(url) {
    const u = String(url || '').trim();
    if (/^(https?:\/\/|\/|#|\.\.?\/)/i.test(u)) return u;
    return '';
  }

  function safeImgUrl(url, imagesMap) {
    const u = String(url || '').trim();
    if (imagesMap && Object.prototype.hasOwnProperty.call(imagesMap, u)) return imagesMap[u];
    if (/^(https?:\/\/|data:image\/(png|jpeg|jpg|gif|webp|svg\+xml);base64,|\/|\.\.?\/|assets\/)/i.test(u)) return u;
    return '';
  }

  function normalizeTex(tex, display) {
    let s = String(tex || '').trim();
    s = s.replace(/\\begin\{eqnarray\*?\}/g, '\\begin{aligned}')
         .replace(/\\end\{eqnarray\*?\}/g, '\\end{aligned}');
    let isDisplay = !!display;
    if (!isDisplay && /\\begin\{(align\*?|gather\*?|equation\*?|multline\*?)\}/.test(s)) {
      isDisplay = true;
    }
    return { tex: s, display: isDisplay };
  }

  function renderTexToHtml(tex, display) {
    const norm = normalizeTex(tex, display);
    if (!norm.tex) return '';
    const k = typeof root !== 'undefined' && root.katex;
    if (k && typeof k.renderToString === 'function') {
      try {
        const html = k.renderToString(norm.tex, {
          displayMode: norm.display,
          throwOnError: false,
          strict: false,
          trust: false,
        });
        return norm.display ? `<div class="md-math-block">${html}</div>` : html;
      } catch {}
    }
    const tag = norm.display ? 'div' : 'span';
    const cls = norm.display ? 'md-math-block math-pending' : 'math-pending';
    return `<${tag} class="${cls}" data-display="${norm.display ? '1' : '0'}" data-tex="${escAttr(norm.tex)}">${escHtml(norm.tex)}</${tag}>`;
  }

  function hydratePendingMath(container) {
    const k = typeof root !== 'undefined' && root.katex;
    if (!container || !k || typeof k.renderToString !== 'function') return;
    const nodes = container.querySelectorAll('.math-pending[data-tex]');
    for (let i = 0; i < nodes.length; i++) {
      const el = nodes[i];
      const tex = el.getAttribute('data-tex') || '';
      const display = el.getAttribute('data-display') === '1';
      try {
        el.innerHTML = k.renderToString(tex, {
          displayMode: display,
          throwOnError: false,
          strict: false,
          trust: false,
        });
        el.classList.remove('math-pending');
        el.removeAttribute('data-tex');
      } catch {}
    }
  }

  function stripQuotePrefix(text, depth) {
    if (!depth) return text;
    return text.split('\n').map(line => {
      let rest = line;
      for (let d = 0; d < depth; d++) {
        const m = rest.match(/^\s*>\s?(.*)$/);
        if (m) rest = m[1];
        else break;
      }
      return rest;
    }).join('\n');
  }

  function countQuotePrefix(linePrefix) {
    const m = linePrefix.match(/^[\s>]*$/);
    if (!m) return 0;
    let c = 0;
    for (let i = 0; i < linePrefix.length; i++) if (linePrefix[i] === '>') c++;
    return c;
  }

  function isEscaped(str, pos) {
    let bs = 0;
    for (let k = pos - 1; k >= 0 && str[k] === '\\'; k--) bs++;
    return (bs % 2) === 1;
  }

  // Pass 1: Linear-time scanner that extracts code blocks, inline code, and all LaTeX expressions
  // into private-use tokens immune to Markdown/HTML mangling.
  function extractProtected(raw) {
    const src = String(raw || '').replace(/\r\n?/g, '\n');
    const codeBlocks = [];
    const inlineCodes = [];
    const displayMaths = [];
    const inlineMaths = [];

    let out = '';
    let i = 0;
    const n = src.length;

    while (i < n) {
      const lineStart = src.lastIndexOf('\n', i - 1) + 1;
      const beforeOnLine = src.slice(lineStart, i);
      const quoteDepth = countQuotePrefix(beforeOnLine);
      const onlyIndentOrQuote = /^[\s>]*$/.test(beforeOnLine);

      // 1. Fenced code block (``` or ~~~)
      if (onlyIndentOrQuote && (src[i] === '`' || src[i] === '~')) {
        const ch = src[i];
        let fLen = 0;
        while (i + fLen < n && src[i + fLen] === ch) fLen++;
        if (fLen >= 3) {
          const eol = src.indexOf('\n', i + fLen);
          const infoStr = (eol === -1 ? src.slice(i + fLen) : src.slice(i + fLen, eol)).trim();
          // Backtick fence info string cannot contain backticks
          if (ch !== '`' || !infoStr.includes('`')) {
            const lang = infoStr.split(/\s+/)[0] || '';
            let pos = eol === -1 ? n : eol + 1;
            const bodyLines = [];
            while (pos < n) {
              const nextNl = src.indexOf('\n', pos);
              const line = nextNl === -1 ? src.slice(pos) : src.slice(pos, nextNl);
              const stripped = stripQuotePrefix(line, quoteDepth);
              const closeRe = new RegExp(`^\\s*${ch === '~' ? '~' : '`'}{${fLen},}\\s*$`);
              pos = nextNl === -1 ? n : nextNl + 1;
              if (closeRe.test(stripped)) break;
              bodyLines.push(stripped);
            }
            const idx = codeBlocks.length;
            codeBlocks.push({ lang, code: bodyLines.join('\n') });
            out += `\uE000CODEB${idx}\uE001\n`;
            i = pos;
            continue;
          }
        }
      }

      // 2. Inline code span (`...`)
      if (src[i] === '`' && !isEscaped(src, i)) {
        let ticks = 0;
        while (i + ticks < n && src[i + ticks] === '`') ticks++;
        const closer = '`'.repeat(ticks);
        let searchPos = i + ticks;
        let found = -1;
        while (searchPos < n) {
          const hit = src.indexOf(closer, searchPos);
          if (hit === -1) break;
          // Ensure exact tick run length
          const after = hit + ticks;
          if ((hit === 0 || src[hit - 1] !== '`') && (after >= n || src[after] !== '`')) {
            // Do not cross blank lines
            if (!src.slice(i + ticks, hit).includes('\n\n')) found = hit;
            break;
          }
          searchPos = after;
        }
        if (found !== -1) {
          let code = src.slice(i + ticks, found).replace(/\n/g, ' ');
          if (code.length >= 2 && code[0] === ' ' && code[code.length - 1] === ' ' && code.trim().length > 0) {
            code = code.slice(1, -1);
          }
          const idx = inlineCodes.length;
          inlineCodes.push(code);
          out += `\uE000CODEI${idx}\uE001`;
          i = found + ticks;
          continue;
        }
      }

      // 3. Display math $$ ... $$
      if (src[i] === '$' && src[i + 1] === '$' && !isEscaped(src, i)) {
        let j = i + 2;
        let found = -1;
        while (j < n - 1) {
          if (src[j] === '\\') { j += 2; continue; }
          if (src[j] === '$' && src[j + 1] === '$') { found = j; break; }
          j++;
        }
        if (found !== -1) {
          let inner = src.slice(i + 2, found);
          if (quoteDepth > 0) inner = stripQuotePrefix(inner, quoteDepth);
          const idx = displayMaths.length;
          displayMaths.push(inner);
          out += `\uE000MATHD${idx}\uE001`;
          i = found + 2;
          continue;
        }
      }

      // 4. Display math \[ ... \]
      if (src[i] === '\\' && src[i + 1] === '[' && !isEscaped(src, i)) {
        let j = i + 2;
        let found = -1;
        while (j < n - 1) {
          if (src[j] === '\\' && src[j + 1] === ']') { found = j; break; }
          if (src[j] === '\\') { j += 2; continue; }
          j++;
        }
        if (found !== -1) {
          let inner = src.slice(i + 2, found);
          if (quoteDepth > 0) inner = stripQuotePrefix(inner, quoteDepth);
          const idx = displayMaths.length;
          displayMaths.push(inner);
          out += `\uE000MATHD${idx}\uE001`;
          i = found + 2;
          continue;
        }
      }

      // 5. Inline math \( ... \)
      if (src[i] === '\\' && src[i + 1] === '(' && !isEscaped(src, i)) {
        let j = i + 2;
        let found = -1;
        while (j < n - 1) {
          if (src[j] === '\n' && src[j + 1] === '\n') break;
          if (src[j] === '\\' && src[j + 1] === ')') { found = j; break; }
          if (src[j] === '\\') { j += 2; continue; }
          j++;
        }
        if (found !== -1) {
          const inner = src.slice(i + 2, found);
          const idx = inlineMaths.length;
          inlineMaths.push(inner);
          out += `\uE000MATHI${idx}\uE001`;
          i = found + 2;
          continue;
        }
      }

      // 6. Bare LaTeX math environment \begin{env}...\end{env}
      if (src[i] === '\\' && src.startsWith('\\begin{', i) && !isEscaped(src, i)) {
        const endBrace = src.indexOf('}', i + 7);
        if (endBrace !== -1 && endBrace - (i + 7) <= 20) {
          const env = src.slice(i + 7, endBrace);
          if (MATH_ENVS.has(env)) {
            const openTag = `\\begin{${env}}`;
            const closeTag = `\\end{${env}}`;
            let depth = 1;
            let pos = endBrace + 1;
            let foundEnd = -1;
            while (pos < n) {
              const nextOpen = src.indexOf(openTag, pos);
              const nextClose = src.indexOf(closeTag, pos);
              if (nextClose === -1) break;
              if (nextOpen !== -1 && nextOpen < nextClose) {
                depth++;
                pos = nextOpen + openTag.length;
              } else {
                depth--;
                pos = nextClose + closeTag.length;
                if (depth === 0) { foundEnd = pos; break; }
              }
            }
            if (foundEnd !== -1) {
              let inner = src.slice(i, foundEnd);
              if (quoteDepth > 0) inner = stripQuotePrefix(inner, quoteDepth);
              const idx = displayMaths.length;
              displayMaths.push(inner);
              out += `\uE000MATHD${idx}\uE001`;
              i = foundEnd;
              continue;
            }
          }
        }
      }

      // 7. Escaped dollar \$ in prose -> literal $
      if (src[i] === '\\' && src[i + 1] === '$' && !isEscaped(src, i)) {
        out += '\uE000DOLLAR\uE001';
        i += 2;
        continue;
      }

      // 8. Inline math $ ... $ (single line)
      if (src[i] === '$' && src[i + 1] !== '$' && !isEscaped(src, i)) {
        let j = i + 1;
        let found = -1;
        while (j < n) {
          if (src[j] === '\n') break;
          if (src[j] === '\\') { j += 2; continue; }
          if (src[j] === '$') { found = j; break; }
          j++;
        }
        if (found !== -1) {
          const inner = src.slice(i + 1, found);
          if (inner.trim().length > 0) {
            const idx = inlineMaths.length;
            inlineMaths.push(inner);
            out += `\uE000MATHI${idx}\uE001`;
            i = found + 1;
            continue;
          }
        }
      }

      out += src[i];
      i++;
    }

    return { text: out, codeBlocks, inlineCodes, displayMaths, inlineMaths };
  }

  function renderMathMarkdown(md, opts) {
    if (!md) return '';
    const options = opts || {};
    const imagesMap = options.imagesMap || null;
    const breaks = Boolean(options.breaks);

    const { text, codeBlocks, inlineCodes, displayMaths, inlineMaths } = extractProtected(md);

    function renderCodeBlock(idx) {
      const b = codeBlocks[idx];
      if (!b) return '';
      const langBadge = b.lang ? `<span class="md-code-lang">${escHtml(b.lang)}</span>` : '';
      return `<div class="md-code-wrap">${langBadge}<pre class="md-pre"><code>${escHtml(b.code)}</code></pre></div>`;
    }

    function restoreTokens(html) {
      return html
        .replace(/\uE000CODEB(\d+)\uE001/g, (_, idx) => renderCodeBlock(Number(idx)))
        .replace(/\uE000CODEI(\d+)\uE001/g, (_, idx) => `<code>${escHtml(inlineCodes[Number(idx)] || '')}</code>`)
        .replace(/\uE000MATHD(\d+)\uE001/g, (_, idx) => renderTexToHtml(displayMaths[Number(idx)], true))
        .replace(/\uE000MATHI(\d+)\uE001/g, (_, idx) => renderTexToHtml(inlineMaths[Number(idx)], false))
        .replace(/\uE000DOLLAR\uE001/g, '$');
    }

    function inlineFmt(str) {
      let s = escHtml(str);

      // Restore non-breaking space entity (XSS-safe) before matching fill-in-the-blank tags
      s = s.replace(/&amp;nbsp;/gi, '&nbsp;');

      // Escaped markdown punctuation (\* \_ \~ \` \# \[ \])
      const escChars = [];
      s = s.replace(/\\([\\*_~`#[\]()+\-.!>|])/g, (_, ch) => {
        const k = escChars.length;
        escChars.push(ch);
        return `\uE002E${k}\uE003`;
      });

      // Fill-in-the-blank underlines: <ins>&nbsp;...</ins> or <ins>_____</ins>
      const blanks = [];
      s = s.replace(/&lt;(ins|u)&gt;((?:&nbsp;|\s|_)+)&lt;\/\1&gt;/gi, (_, _tag, inner) => {
        const normalized = inner.replace(/_/g, '&nbsp;');
        const k = blanks.length;
        blanks.push(`<ins class="md-blank">${normalized}</ins>`);
        return `\uE002B${k}\uE003`;
      });

      // Safe inline HTML allowlist (<br>, <ins>, <u>, <sup>, <sub>, <mark>)
      s = s.replace(/&lt;br\s*\/?&gt;/gi, '<br>');
      s = s.replace(/&lt;(ins|u|sup|sub|mark)&gt;([\s\S]*?)&lt;\/\1&gt;/gi, (_, tag, inner) => {
        const t = tag.toLowerCase();
        return `<${t}>${inner}</${t}>`;
      });

      // Restore pre-escaped &lt; / &gt; entities (after tag restoration so literal &lt;ins&gt; stays escaped)
      s = s.replace(/&amp;(lt|gt);/gi, '&$1;');

      // Images ![alt](src)
      s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (_, alt, rawSrc) => {
        const uri = safeImgUrl(rawSrc.replace(/&amp;/g, '&'), imagesMap);
        if (!uri) return escHtml(alt);
        return `<div class="q-img-wrap" data-lightbox="${escAttr(uri)}"><img src="${escAttr(uri)}" alt="${escAttr(alt)}"></div>`;
      });

      // Links [label](url) — supports balanced parentheses in URLs
      s = s.replace(/\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)/g, (_, label, rawUrl) => {
        const href = safeUrl(rawUrl.replace(/&amp;/g, '&'));
        if (!href) return label;
        const ext = /^https?:\/\//i.test(href) ? ' target="_blank" rel="noopener noreferrer"' : '';
        return `<a href="${escAttr(href)}"${ext}>${label}</a>`;
      });

      // Bold + Italic ***...***
      s = s.replace(/\*\*\*([^\n]+?)\*\*\*/g, '<strong><em>$1</em></strong>');
      // Bold **...** and __...__
      s = s.replace(/\*\*([^\n]+?)\*\*/g, '<strong>$1</strong>');
      s = s.replace(/(^|[\s(\[（【，。；：、>])__([^\s_\n][^\n]*?[^\s_\n]|[^\s_\n])__(?=$|[\s.,;:!?)\]）】，。；：、<])/g, '$1<strong>$2</strong>');
      // Italic *...* (avoid matching stray * surrounded by spaces)
      s = s.replace(/(?<!\*)\*(?!\s)([^\n*]+?)(?<!\s)\*(?!\*)/g, '<em>$1</em>');
      // Italic _..._ (word-boundary safe)
      s = s.replace(/(^|[\s(\[（【，。；：、>])_(?!\s)([^\n_]+?)(?<!\s)_(?=$|[\s.,;:!?)\]）】，。；：、<])/g, '$1<em>$2</em>');
      // Strikethrough ~~...~~
      s = s.replace(/~~([^\n]+?)~~/g, '<del>$1</del>');

      // Restore blank underlines & escaped punctuation
      s = s.replace(/\uE002B(\d+)\uE003/g, (_, k) => blanks[Number(k)]);
      s = s.replace(/\uE002E(\d+)\uE003/g, (_, k) => escChars[Number(k)]);
      return restoreTokens(s);
    }

    function isTableSep(line) {
      const t = line.trim();
      if (!t.includes('-') || !t.includes('|')) return false;
      const inner = t.replace(/^\|/, '').replace(/\|$/, '');
      const cols = inner.split('|');
      return cols.length >= 1 && cols.every(c => /^\s*:?-{1,}:?\s*$/.test(c));
    }

    function splitTableRow(line) {
      let t = line.trim();
      if (t.startsWith('|')) t = t.slice(1);
      if (t.endsWith('|')) t = t.slice(0, -1);
      // Support escaped \|
      return t.replace(/\\\|/g, '\uE004PIPE\uE005').split('|').map(c => c.replace(/\uE004PIPE\uE005/g, '|').trim());
    }

    function parseListMarker(line) {
      const m = line.match(/^(\s*)(?:([-*+•])|(\d+)[.)])\s+(.*)$/);
      if (!m) return null;
      return {
        indent: m[1].replace(/\t/g, '  ').length,
        ordered: Boolean(m[3]),
        start: m[3] ? parseInt(m[3], 10) : 1,
        content: m[4],
      };
    }

    function isHr(trim) {
      return /^([-*_])(\s*\1){2,}$/.test(trim);
    }

    function isStandaloneBlockToken(trim) {
      return /^\uE000(?:MATHD|CODEB)\d+\uE001$/.test(trim);
    }

    function isBlockStarter(line, nextLine) {
      const t = line.trim();
      if (!t) return true;
      if (isStandaloneBlockToken(t)) return true;
      if (/^#{1,6}\s+/.test(t)) return true;
      if (isHr(t)) return true;
      if (t.startsWith('>')) return true;
      if (parseListMarker(line)) return true;
      if (t.includes('|') && nextLine && isTableSep(nextLine)) return true;
      return false;
    }

    function parseBlocks(lines) {
      const out = [];
      let i = 0;

      while (i < lines.length) {
        const line = lines[i];
        const trim = line.trim();
        if (!trim) { i++; continue; }

        // Standalone display math or fenced code block
        if (isStandaloneBlockToken(trim)) {
          out.push(restoreTokens(trim));
          i++;
          continue;
        }

        // Heading (# to ######)
        const mh = trim.match(/^(#{1,6})\s+(.+?)\s*#*$/);
        if (mh) {
          const lv = mh[1].length;
          out.push(`<h${lv}>${inlineFmt(mh[2])}</h${lv}>`);
          i++;
          continue;
        }

        // Horizontal rule
        if (isHr(trim)) {
          out.push('<hr>');
          i++;
          continue;
        }

        // Table
        if (trim.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
          const headers = splitTableRow(lines[i]);
          const aligns = splitTableRow(lines[i + 1]).map(cell => {
            const left = cell.startsWith(':'), right = cell.endsWith(':');
            if (left && right) return 'center';
            if (right) return 'right';
            return 'left';
          });
          i += 2;
          const rows = [];
          while (i < lines.length) {
            const rt = lines[i].trim();
            if (!rt || !rt.includes('|') || /^#{1,6}\s+/.test(rt) || rt.startsWith('>')) break;
            rows.push(splitTableRow(lines[i]));
            i++;
          }
          let tbl = '<div class="md-table-wrap"><table><thead><tr>';
          headers.forEach((h, cIdx) => {
            const al = aligns[cIdx] && aligns[cIdx] !== 'left' ? ` style="text-align:${aligns[cIdx]}"` : '';
            tbl += `<th${al}>${inlineFmt(h)}</th>`;
          });
          tbl += '</tr></thead><tbody>';
          for (const r of rows) {
            tbl += '<tr>';
            const cols = Math.max(headers.length, r.length);
            for (let cIdx = 0; cIdx < cols; cIdx++) {
              const al = aligns[cIdx] && aligns[cIdx] !== 'left' ? ` style="text-align:${aligns[cIdx]}"` : '';
              tbl += `<td${al}>${inlineFmt(r[cIdx] || '')}</td>`;
            }
            tbl += '</tr>';
          }
          tbl += '</tbody></table></div>';
          out.push(tbl);
          continue;
        }

        // Blockquote (supports nested blocks & Obsidian/GitHub [!TIP] callouts)
        if (trim.startsWith('>')) {
          const bqLines = [];
          while (i < lines.length && lines[i].trim().startsWith('>')) {
            bqLines.push(lines[i].replace(/^\s*>\s?/, ''));
            i++;
          }
          const calloutMatch = bqLines[0] && bqLines[0].trim().match(/^\[!([a-zA-Z]+)\]\s*(.*)$/);
          if (calloutMatch) {
            const key = calloutMatch[1].toLowerCase();
            const meta = CALLOUT_LABELS[key] || { label: calloutMatch[1].toUpperCase(), cls: 'note' };
            const title = calloutMatch[2] ? inlineFmt(calloutMatch[2]) : escHtml(meta.label);
            const bodyHtml = parseBlocks(bqLines.slice(1));
            out.push(`<div class="md-callout md-callout-${meta.cls}"><div class="md-callout-title">${title}</div><div class="md-callout-body">${bodyHtml}</div></div>`);
          } else {
            out.push(`<blockquote>${parseBlocks(bqLines)}</blockquote>`);
          }
          continue;
        }

        // List (ordered or unordered, supports nesting, loose items, indented display math & task items)
        const lm = parseListMarker(line);
        if (lm) {
          const ordered = lm.ordered;
          const startNum = lm.start;
          const baseIndent = lm.indent;
          const items = [];

          while (i < lines.length) {
            const cur = parseListMarker(lines[i]);
            if (!cur || cur.ordered !== ordered || cur.indent > baseIndent + 1) break;

            const itemLines = [cur.content];
            i++;

            while (i < lines.length) {
              const next = lines[i];
              const nextTrim = next.trim();

              if (!nextTrim) {
                // Look ahead past blank lines
                let peek = i + 1;
                while (peek < lines.length && !lines[peek].trim()) peek++;
                if (peek >= lines.length) { i = peek; break; }
                const pLine = lines[peek];
                const pIndent = pLine.match(/^\s*/)[0].replace(/\t/g, '  ').length;
                const pMarker = parseListMarker(pLine);
                if (pIndent > baseIndent + 1 || (pMarker && pMarker.indent > baseIndent + 1)) {
                  itemLines.push('');
                  i++;
                  continue;
                }
                if (pMarker && pMarker.ordered === ordered && pMarker.indent <= baseIndent + 1) {
                  // Loose list: next item of same list follows blank lines
                  i = peek;
                  break;
                }
                // Blank line followed by non-list block at base indent -> ends list
                break;
              }

              const nextIndent = next.match(/^\s*/)[0].replace(/\t/g, '  ').length;
              const nextMarker = parseListMarker(next);

              if (nextMarker && nextMarker.indent <= baseIndent + 1) {
                // Either next item of same list or switch to different list type
                break;
              }
              if (nextIndent > baseIndent) {
                itemLines.push(next);
                i++;
                continue;
              }
              if (isBlockStarter(next, lines[i + 1])) break;
              // Lazy continuation line
              itemLines.push(nextTrim);
              i++;
            }

            // Dedent continuation lines (index >= 1)
            let minContIndent = Infinity;
            for (let k = 1; k < itemLines.length; k++) {
              if (!itemLines[k].trim()) continue;
              const ind = itemLines[k].match(/^\s*/)[0].replace(/\t/g, '  ').length;
              if (ind < minContIndent) minContIndent = ind;
            }
            const stripN = Number.isFinite(minContIndent) ? minContIndent : 0;
            const normalizedItemLines = itemLines.map((l, idx) => {
              if (idx === 0 || !l.trim() || !stripN) return l;
              const expanded = l.replace(/\t/g, '  ');
              return expanded.slice(Math.min(stripN, expanded.match(/^\s*/)[0].length));
            });

            // Task checkbox support
            let taskHtml = '';
            const tm = normalizedItemLines[0].match(/^\[( |x|X)\]\s+(.*)$/);
            if (tm) {
              const checked = tm[1].toLowerCase() === 'x';
              taskHtml = `<input type="checkbox" class="md-task-box" disabled ${checked ? 'checked' : ''}>`;
              normalizedItemLines[0] = tm[2];
            }

            let inner = parseBlocks(normalizedItemLines);
            // Unwrap a single <p>...</p> for compact list items
            const singleP = inner.match(/^<p>([\s\S]*)<\/p>$/);
            if (singleP && !singleP[1].includes('<p>')) inner = singleP[1];
            items.push(`<li${taskHtml ? ' class="md-task-item"' : ''}>${taskHtml}${inner}</li>`);
          }

          const tag = ordered ? 'ol' : 'ul';
          const startAttr = ordered && startNum !== 1 ? ` start="${startNum}"` : '';
          out.push(`<${tag}${startAttr}>${items.join('')}</${tag}>`);
          continue;
        }

        // Paragraph (merge consecutive plain lines)
        const pLines = [trim];
        i++;
        while (i < lines.length && !isBlockStarter(lines[i], lines[i + 1])) {
          pLines.push(lines[i].trim());
          i++;
        }
        if (breaks) {
          out.push(`<p>${pLines.map(inlineFmt).join('<br>')}</p>`);
        } else {
          // Preserve explicit Markdown hard breaks (2 trailing spaces) or display tokens
          out.push(`<p>${inlineFmt(pLines.join(' '))}</p>`);
        }
      }

      return out.join('');
    }

    return parseBlocks(text.split('\n'));
  }

  root.renderMathMarkdown = renderMathMarkdown;
  root.hydratePendingMath = hydratePendingMath;
})(typeof window !== 'undefined' ? window : globalThis);
