(function () {
  'use strict';

  const STORAGE_KEY = 'gwy_wall_v1_state';
  const THEME_KEY = 'gwy_wall_theme';

  let XC = null;
  let SL = null;
  let MOD_MAP = {};
  let PAPER_MAP = {};
  let MAT_MAP = {};
  let Q_MAP = new Map();
  let TOPIC_MAP = {};
  let GROUP_MAP = {};
  let SL_PAPER_MAP = {};
  let SL_Q_MAP = new Map();

  function defaultStore() {
    return {
      marks: {},      // qid -> 'ok' | 'half' | 'bad'
      logs: {},       // qid -> [{ ts, res, opt?, sec? }]
      favs: {},       // qid -> 1
      notes: {},      // qid -> markdown string (行测 & 申论通用)
      noteTimes: {},  // qid -> ISO string
      answers: {},    // qid -> 'A'|'B'|'C'|'D'
      slDrafts: {},   // slQid -> string
      slDraftTimes: {}, // slQid -> ISO string
      sessions: [],   // [{ id, ts, title, mode, total, done, right, wrong, blank, rate, sec, avgSec, qIds, wrongIds }]
      prefs: {
        cellH: 23,
        quizMode: 'instant',
        quizShuffle: false,
        dedup: true,
        scoreMode: 'weighted', // 'weighted' (官方加权估分) | 'equal' (等权折算)
      },
    };
  }

  let store = defaultStore();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      store = {
        ...defaultStore(),
        ...parsed,
        logs: parsed.logs && typeof parsed.logs === 'object' ? parsed.logs : {},
        slDrafts: parsed.slDrafts && typeof parsed.slDrafts === 'object' ? parsed.slDrafts : {},
        slDraftTimes: parsed.slDraftTimes && typeof parsed.slDraftTimes === 'object' ? parsed.slDraftTimes : {},
        sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
        prefs: { ...defaultStore().prefs, ...(parsed.prefs || {}) },
      };
    }
  } catch {}

  function saveStore() {
    store._updatedAt = Date.now();
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(store)); } catch {}
    updateBadges();
  }

  const state = {
    view: 'topics',
    region: 'all',
    yearStart: 2008,
    yearEnd: 2026,
    ptype: 'all',
    dedup: store.prefs.dedup !== false,
    mod: 'all',
    status: 'all',
    group: '',
    topic: '',
    search: '',
    collapsedMods: new Set(),
    // Topics view sub-state
    topicsMod: 'all',
    topicsViewMode: 'cards', // 'cards' | 'heatmap'
    topicsHmLevel: 'group',  // 'group' | 'topic'
    topicsSort: 'count',     // 'count' | 'r5' | 'weak'
    topicsSearch: '',
    // List view sub-state
    listSort: 'year-desc',
    listLimit: 50,
    // Drawer state
    drawerId: null,
    drawerContextIds: [],
    drawerRevealed: false,
    drawerOpenedAt: 0,
    // Note UI state
    noteUi: {
      drawer: { open: false, mode: 'preview' },
      quiz: { open: false, mode: 'preview' },
      shenlun: {}, // slQid -> { open, mode }
    },
    // Quiz lobby selections
    lobbyMod: 'all',
    lobbyGroup: '',
    lobbyTopic: '',
    lobbyFilter: 'all', // 'all' | 'todo' | 'wrong'
    lobbyLimit: '0',
    lobbyLimitMin: 'auto', // 'auto' | '0' | '120' | '90' | '60' | '30' | '25' | '20' | '15' | '10'
    lobbyMode: store.prefs.quizMode || 'instant',
    lobbyShuffle: !!store.prefs.quizShuffle,
    // Active quiz session
    quiz: null, // { title, ids, idx, mode, picked, revealed, qSecs, submitted, sec, qStartSec, limitSec, timerDisplay, timerPaused, hideTimer, timerHandle, showSheet, modOrder, modTargetSecs, warned10, warnedOver }
    // Time hub state
    timeRange: 'all',       // 'all' | 'today' | '7d' | '30d'
    timeBlueprint: 'gk_fs', // 'gk_fs' | 'gk_ds' | 'gd' | 'sz' | 'lk' | 'sl_gk' | 'sl_gd'
    examClock: {
      label: '国考行测模考',
      totalSec: 7200,
      remainSec: 7200,
      elapsedSec: 0,
      mode: 'down', // 'down' | 'up'
      running: false,
      sound: true,
      warned: false,
      handle: null,
    },
    // Shenlun timer
    slTimer: {
      paperId: '',
      totalSec: 10800,
      remainSec: 10800,
      running: false,
      warned: false,
      handle: null,
    },
    // Shenlun state
    slPaperId: '',
    slSearch: '',
    slHighlightMat: 0,
    slRevealed: {},
    // History state
    histTab: 'timeline', // 'timeline' | 'sessions' | 'repeat'
    histRange: 'all',    // 'all' | 'today' | '7d' | '30d'
    histDate: '',        // 'YYYY-MM-DD' when clicked on heatmap
    histRes: 'all',      // 'all' | 'wrong' | 'bad' | 'half' | 'ok'
    histHmSpan: 'half',  // 'half' (26w) | 'year' (52w)
    histLimit: 80,
    // Analysis tab
    analysisTab: 'my', // 'my' | 'papers'
    scoreMode: store.prefs.scoreMode === 'equal' ? 'equal' : 'weighted',
    scoreBlueprint: 'auto', // 'auto' | 'gk_fs' | 'gk_ds' | 'gd' | 'sz' | 'gz'
    repIncludeBlank: true,
  };

  /* ================= HELPERS ================= */
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function renderMd(md, breaks = true) {
    if (!md) return '';
    if (typeof window.renderMathMarkdown === 'function') {
      return window.renderMathMarkdown(md, { breaks });
    }
    return `<p>${esc(md).replace(/\n/g, '<br>')}</p>`;
  }

  function hydrateMath(el) {
    if (typeof window.hydratePendingMath === 'function' && el) {
      window.hydratePendingMath(el);
    }
  }

  function cleanCopyMd(md) {
    return String(md || '')
      .replace(/<(ins|u)>((?:&nbsp;|\s|_)+)<\/\1>/gi, '____')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>');
  }

  function plainSnippet(md, maxLen = 130) {
    const s = String(md || '')
      .replace(/!\[[^\]]*\]\([^)]+\)/g, '[配图]')
      .replace(/<(ins|u)>((?:&nbsp;|\s|_)+)<\/\1>/gi, '\uE000BLANK\uE001')
      .replace(/<\/?(?:ins|u|sup|sub|mark|br\s*\/?)>/gi, '')
      .replace(/&nbsp;/gi, ' ')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/[#>*`_|]/g, ' ')
      .replace(/\uE000BLANK\uE001/g, '____')
      .replace(/\s+/g, ' ')
      .trim();
    return s.length > maxLen ? s.slice(0, maxLen) + '…' : s;
  }

  let toastTimer = null;
  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
  }

  async function copyText(text, msg) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(msg || '已复制到剪贴板');
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showToast(msg || '已复制到剪贴板');
    }
  }

  function fmtSec(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    const pad = n => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
  }

  function fmtMinSec(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    if (s < 60) return `${s}秒`;
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h > 0) return r > 0 ? `${h}时${m}分${r}秒` : `${h}时${m}分`;
    return r > 0 ? `${m}分${r}秒` : `${m}分钟`;
  }

  /* ================= EXAM TIME STANDARDS & PACING ENGINE ================= */
  const MODULE_TARGET_SEC = {
    zz: 25, // 政治理论：25秒/题（国考20题≈8分，广东10题≈4分）
    cs: 30, // 常识判断：30秒/题（会就秒选，不纠缠）
    yy: 55, // 言语理解：55秒/题（国考30题≈28分，广东15题≈14分）
    pd: 55, // 判断推理：55秒/题（图推30秒卡壳即跳）
    kx: 60, // 科学推理（广东专属）：60秒/题
    zl: 75, // 资料分析：75秒/题（4篇20题≈25分，性价比最高）
    sl: 75, // 数量关系：75秒/题（挑简单题稳拿，超90秒果断放）
  };

  const EXAM_STANDARDS = [
    {
      id: 'gk_fs',
      title: '国考 · 副省级',
      tag: '国家公务员',
      featured: true,
      xcMin: 120,
      xcCount: '135 题',
      xcSlot: '上午 09:00–11:00',
      xcPace: '均 53s/题（扣涂卡 49s）',
      slMin: 180,
      slSlot: '下午 14:00–17:00',
      note: '比地市级多 5 道数量关系，含篇章阅读，时间压迫感最强',
    },
    {
      id: 'gk_ds',
      title: '国考 · 地市 / 行政执法',
      tag: '国家公务员',
      featured: true,
      xcMin: 120,
      xcCount: '130 题',
      xcSlot: '上午 09:00–11:00',
      xcPace: '均 55s/题（扣涂卡 51s）',
      slMin: 180,
      slSlot: '下午 14:00–17:00',
      note: '数量 10 题，逻辑含“一拖五”材料题，务必预留 8–10 分钟涂卡',
    },
    {
      id: 'gd',
      title: '广东省考（含广深统一）',
      tag: '独立命题 · 短平快',
      featured: true,
      xcMin: 90,
      xcCount: '90 题',
      xcSlot: '下午 14:00–15:30',
      xcPace: '均 60s/题（扣涂卡 57s）',
      slMin: 150,
      slSlot: '下午 16:15–18:45',
      note: '2024起合卷 90 题/90 分钟，含 5 题科学推理与数字推理，广深均参加省考统考',
    },
    {
      id: 'sz',
      title: '深圳市考（历史独立卷）',
      tag: '2008–2025 卷库',
      featured: false,
      xcMin: 90,
      xcCount: '100 题',
      xcSlot: '90 分钟 100 题',
      xcPace: '均 54s/题（扣涂卡 51s）',
      slMin: 150,
      slSlot: '150 分钟',
      note: '单题节奏快于省考 90 题卷；2026 起并入广东省考统一笔试',
    },
    {
      id: 'gz',
      title: '广州市考（历史独立卷）',
      tag: '2012–2018 卷库',
      featured: false,
      xcMin: 90,
      xcCount: '100 题',
      xcSlot: '90 分钟 100 题',
      xcPace: '均 54s/题',
      slMin: 120,
      slSlot: '120 分钟（早期标准）',
      note: '历史单列卷题量 100 题/90 分钟，现已统一并入广东省考',
    },
    {
      id: 'lk',
      title: '全国多数省考联考',
      tag: '全国省考通用参考',
      featured: false,
      xcMin: 120,
      xcCount: '120–125 题',
      xcSlot: '上午 09:00–11:00',
      xcPace: '均 58–60s/题',
      slMin: 150,
      slSlot: '下午 14:00–16:30',
      note: '全国联考及江苏/浙江等多数省份行测 120 分钟，申论多为 150 分钟（少数省 180 分钟）',
    },
  ];

  const PACE_BLUEPRINTS = {
    gk_fs: {
      name: '国考副省级 · 行测 120 分钟（135 题）',
      totalMin: 120,
      region: '国考',
      ptype: '副省级',
      kind: 'xc',
      orderTip: '推荐顺序：政治/常识（热身）→ 言语 → 资料分析 → 判断推理 → 数量关系（挑简单题），每做完1–2个板块顺手涂卡',
      items: [
        { mod: 'zz', name: '政治理论', count: '20 题', min: 8, perSec: 24, tip: '靠日常积累秒选，会就会，绝不纠结' },
        { mod: 'cs', name: '常识判断', count: '15 题', min: 7, perSec: 28, tip: '快速扫过，把时间留给高分值计算推理模块' },
        { mod: 'yy', name: '言语理解', count: '30 题', min: 28, perSec: 56, tip: '抓主旨看逻辑，纠结选项先标第一印象，切忌反复回读' },
        { mod: 'pd', name: '判断推理', count: '35 题', min: 32, perSec: 55, tip: '图形推理 30 秒无思路果断跳过，稳拿定义、类比与逻辑' },
        { mod: 'zl', name: '资料分析', count: '20 题', min: 25, perSec: 75, tip: '4 篇每篇控在 6 分钟内，行测性价比最高，务必拿 85%+ 正确率' },
        { mod: 'sl', name: '数量关系', count: '15 题', min: 12, perSec: 48, tip: '挑工程/利润/容斥等 5–7 道基础题稳拿，其余统一蒙高频项' },
        { mod: 'card', name: '涂卡与复核', count: '135 格', min: 8, perSec: 0, tip: '分模块随手涂卡防串行，最后 3 分钟检查漏涂与标记题' },
      ],
    },
    gk_ds: {
      name: '国考地市/行政执法 · 行测 120 分钟（130 题）',
      totalMin: 120,
      region: '国考',
      ptype: '地市级',
      kind: 'xc',
      orderTip: '地市/执法卷数量仅 10 题，逻辑含“一拖五”，整体时间比副省宽裕约 3–5 分钟',
      items: [
        { mod: 'zz', name: '政治理论', count: '20 题', min: 8, perSec: 24, tip: '开局热身，控在 8 分钟以内完成' },
        { mod: 'cs', name: '常识判断', count: '15 题', min: 7, perSec: 28, tip: '快速作答，不恋战' },
        { mod: 'yy', name: '言语理解', count: '30 题', min: 28, perSec: 56, tip: '逻辑填空 + 片段阅读保持均速 55 秒/题' },
        { mod: 'pd', name: '判断推理', count: '35 题', min: 32, perSec: 55, tip: '“一拖五”优先画表格/连线，5 题总计控在 6–7 分钟' },
        { mod: 'zl', name: '资料分析', count: '20 题', min: 25, perSec: 75, tip: '核心提分仓，先看问题再找数，速算截位直除' },
        { mod: 'sl', name: '数量关系', count: '10 题', min: 10, perSec: 60, tip: '保底稳做 4–6 道简单题，难题不硬磕' },
        { mod: 'card', name: '涂卡与复核', count: '130 格', min: 10, perSec: 0, tip: '留足涂卡时间，确保已做题目颗粒归仓' },
      ],
    },
    gd: {
      name: '广东省考统考 · 行测 90 分钟（90 题，含广深）',
      totalMin: 90,
      region: '广东',
      ptype: '统考',
      kind: 'xc',
      orderTip: '广东卷仅 90 分钟！资料 20 题 + 数量 15 题（含数推）占比极高，切忌在政治/常识耗时',
      items: [
        { mod: 'zz', name: '政治理论', count: '10 题', min: 4, perSec: 24, tip: '秒选热身，严格控制在 4 分钟内' },
        { mod: 'cs', name: '常识应用', count: '5 题', min: 3, perSec: 36, tip: '题量少，速战速决' },
        { mod: 'yy', name: '言语理解', count: '15 题', min: 14, perSec: 56, tip: '保持 55 秒/题节奏，快速过关' },
        { mod: 'sl', name: '数量关系', count: '15 题', min: 15, perSec: 60, tip: '5 道数字推理 4 分钟拿下，10 道数学运算挑会做的做' },
        { mod: 'pd', name: '判断推理', count: '20 题', min: 19, perSec: 57, tip: '广东不考类比，集中精力攻图推与逻辑判断' },
        { mod: 'kx', name: '科学推理', count: '5 题', min: 5, perSec: 60, tip: '广东特色（物理/化学/生物），画受力图/光路图稳拿分' },
        { mod: 'zl', name: '资料分析', count: '20 题', min: 25, perSec: 75, tip: '占总分比重极高！务必完整做完 4 篇材料' },
        { mod: 'card', name: '涂卡预留', count: '90 格', min: 5, perSec: 0, tip: '每完成一大板块即涂卡，避免 90 分钟到点来不及涂' },
      ],
    },
    sz: {
      name: '深圳市考历史卷 · 行测 90 分钟（100 题）',
      totalMin: 90,
      region: '深圳',
      ptype: '统考',
      kind: 'xc',
      orderTip: '90 分钟 100 题节奏紧凑（均 54s/题），言语与常识题量相对更大，需压缩文字阅读时间',
      items: [
        { mod: 'zz', name: '政治理论', count: '15 题', min: 6, perSec: 24, tip: '24 秒/题速过' },
        { mod: 'cs', name: '常识判断', count: '15 题', min: 6, perSec: 24, tip: '结合深圳特区政策积累秒选' },
        { mod: 'yy', name: '言语理解', count: '25 题', min: 22, perSec: 53, tip: '快速抓关联词与文段结构' },
        { mod: 'pd', name: '判断推理', count: '20 题', min: 18, perSec: 54, tip: '图形与事件排序要果断' },
        { mod: 'zl', name: '资料分析', count: '15 题', min: 20, perSec: 80, tip: '3 篇材料每篇约 6.5 分钟，力争全对' },
        { mod: 'sl', name: '数量关系', count: '10 题', min: 12, perSec: 72, tip: '含数字推理，优先秒掉数推和基础应用题' },
        { mod: 'card', name: '涂卡预留', count: '100 格', min: 6, perSec: 0, tip: '分块涂卡，最后留 2 分钟兜底' },
      ],
    },
    lk: {
      name: '全国多数省考联考 · 行测 120 分钟（120 题参考）',
      totalMin: 120,
      region: 'all',
      ptype: 'all',
      kind: 'xc',
      orderTip: '适用于多省联考及江苏/浙江等 120 分钟考区，节奏略宽于国考',
      items: [
        { mod: 'cs', name: '政治 + 常识', count: '20 题', min: 10, perSec: 30, tip: '10 分钟内结束战斗，绝不恋战' },
        { mod: 'yy', name: '言语理解', count: '35 题', min: 30, perSec: 51, tip: '主旨与选词保持高专注度，不回头纠结' },
        { mod: 'pd', name: '判断推理', count: '35 题', min: 32, perSec: 55, tip: '定义+类比提速，给逻辑判断留出空间' },
        { mod: 'zl', name: '资料分析', count: '20 题', min: 25, perSec: 75, tip: '必拿高分模块，切忌放到最后赶时间' },
        { mod: 'sl', name: '数量关系', count: '10 题', min: 13, perSec: 78, tip: '挑 5–7 题稳做，提升行测上限' },
        { mod: 'card', name: '涂卡与复核', count: '120 格', min: 10, perSec: 0, tip: '边做边涂更稳妥' },
      ],
    },
    sl_gk: {
      name: '国考申论 · 180 分钟（3 小时标准配速）',
      totalMin: 180,
      region: '国考',
      kind: 'sl',
      orderTip: '先看题目再读材料！每道小题严格按字数格控制时间，务必给大作文留足 60–65 分钟',
      items: [
        { mod: 'cs', name: '审题与精读材料', count: '通读勾画', min: 35, perSec: 0, tip: '先看全部题干划关键词，再带问题精读材料、标注要点序号' },
        { mod: 'yy', name: '小题 1–2（概括/分析）', count: '2 道小题', min: 35, perSec: 0, tip: '每题 15–18 分钟，直接提炼材料高频词，前置总括句' },
        { mod: 'pd', name: '小题 3–4（对策/公文）', count: '2 道小题', min: 45, perSec: 0, tip: '公文注意格式与称谓，按“背景-主体-结尾”分条踩点' },
        { mod: 'zl', name: '大作文审题立意提纲', count: '总分论点', min: 15, perSec: 0, tip: '精准找准总论点与 3 个分论点，打好开头/结尾/案例提纲' },
        { mod: 'sl', name: '大作文正文撰写', count: '1000–1200字', min: 45, perSec: 0, tip: '每分钟写 25–30 字，保持卷面工整、段落清晰、紧扣材料' },
        { mod: 'card', name: '全卷复核检查', count: '错字/格式', min: 5, perSec: 0, tip: '检查标题、标点、字数底线及漏写格式' },
      ],
    },
    sl_gd: {
      name: '广东省考 / 多数省考申论 · 150 分钟（2.5 小时配速）',
      totalMin: 150,
      region: '广东',
      kind: 'sl',
      orderTip: '比国考少 30 分钟，压缩阅读与小题耗时是关键，防止大作文写不完！',
      items: [
        { mod: 'cs', name: '审题与定位材料', count: '快速勾画', min: 25, perSec: 0, tip: '紧盯题干限定材料范围，边读边用铅笔归类要点' },
        { mod: 'yy', name: '前期小题作答', count: '2–3 道小题', min: 60, perSec: 0, tip: '严格每 100 字控在 4–5 分钟内，概括精准不啰嗦' },
        { mod: 'zl', name: '大作文提纲构思', count: '总分论点', min: 12, perSec: 0, tip: '紧扣广东政策语境与给定材料主旨，迅速定稿提纲' },
        { mod: 'sl', name: '大作文正文写作', count: '800–1000字', min: 48, perSec: 0, tip: '保证字数达标、字迹清晰、每段首句亮明分论点' },
        { mod: 'card', name: '检查收尾', count: '复核', min: 5, perSec: 0, tip: '检查错别字、标题与卷面整洁度' },
      ],
    },
  };

  function getPaperTimeLimitMin(paper) {
    if (!paper) return 120;
    if (paper.region === '国考') return 120;
    if (paper.region === '广东' || paper.region === '深圳' || paper.region === '广州') return 90;
    return 120;
  }

  function getShenlunTimeLimitMin(paper) {
    if (!paper) return 150;
    if (paper.region === '国考') return 180;
    if (paper.region === '广州') return 120;
    return 150; // 广东、深圳及全国多数省考
  }

  function getRegionAvgTargetSec(region) {
    if (region === '广东') return 60;
    if (region === '深圳' || region === '广州') return 54;
    return 53; // 国考标准
  }

  function computeRecommendedLimitSec(ids) {
    if (!ids || !ids.length) return 0;
    let sum = 0;
    for (const id of ids) {
      const q = Q_MAP.get(id);
      sum += (q && MODULE_TARGET_SEC[q.mod]) ? MODULE_TARGET_SEC[q.mod] : 55;
    }
    return Math.max(60, Math.ceil(sum / 60) * 60);
  }

  function playTimerBeep() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      const now = ctx.currentTime;
      [880, 1174.66].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + i * 0.18);
        gain.gain.setValueAtTime(0.08, now + i * 0.18);
        gain.gain.exponentialRampToValueAtTime(0.001, now + i * 0.18 + 0.28);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + i * 0.18);
        osc.stop(now + i * 0.18 + 0.3);
      });
    } catch {}
  }

  /* ================= SCORING ENGINE (行测多考区加权判分与智能估分) ================= */
  // 官方不公布固定单题分值；以下为公考主流权威参考相对权重，每套试卷按实际题量自动归一化至满分 100.0 分
  const REGION_SCORE_WEIGHTS = {
    '国考': { zz: 0.52, cs: 0.50, yy: 0.80, sl: 0.85, pd: 0.76, kx: 0.80, zl: 1.00 },
    '广东': { zz: 0.85, cs: 0.75, yy: 0.95, sl: 1.15, pd: 1.15, kx: 1.20, zl: 1.30 },
    '深圳': { zz: 0.80, cs: 0.75, yy: 0.95, sl: 1.10, pd: 1.10, kx: 1.10, zl: 1.25 },
    '广州': { zz: 0.80, cs: 0.75, yy: 1.00, sl: 1.10, pd: 1.10, kx: 1.10, zl: 1.25 },
  };

  const SCORE_BLUEPRINTS = [
    {
      id: 'gk_fs',
      label: '国考 · 副省级 (135题)',
      region: '国考',
      qCount: 135,
      modCounts: { zz: 20, cs: 15, yy: 30, sl: 15, pd: 35, zl: 20 },
      note: '2025/2026 国考副省级 6 大模块结构（含 20 题政治理论、15 题数量关系），资料分析单题权重最高（约 1.0 分/题）',
    },
    {
      id: 'gk_ds',
      label: '国考 · 地市/执法 (130题)',
      region: '国考',
      qCount: 130,
      modCounts: { zz: 20, cs: 15, yy: 30, sl: 10, pd: 35, zl: 20 },
      note: '2025/2026 国考地市级/行政执法 6 大模块结构（数量 10 题），言语+判断+资料三大核心板块合计占总分超 72%',
    },
    {
      id: 'gd',
      label: '广东省考 · 统考 (90题)',
      region: '广东',
      qCount: 90,
      modCounts: { zz: 10, cs: 5, yy: 15, sl: 15, pd: 20, kx: 5, zl: 20 },
      note: '2025/2026 广东省考 90 题统考结构（90 分钟），资料分析、科学推理、数量关系与判断推理为高权重拉分核心',
    },
    {
      id: 'sz',
      label: '深圳市考 · 统考 (100题)',
      region: '深圳',
      qCount: 100,
      modCounts: { zz: 15, cs: 15, yy: 25, sl: 10, pd: 20, zl: 15 },
      note: '2025 深圳市考 100 题统考结构，新增 15 题政治理论，资料分析与判断/数量单题分值领先',
    },
    {
      id: 'gz',
      label: '广州市考 (100题)',
      region: '广州',
      qCount: 100,
      modCounts: { cs: 15, yy: 25, sl: 15, pd: 30, zl: 15 },
      note: '广州市考经典 100 题结构，判断推理、言语理解与资料分析构成核心得分盘',
    },
  ];

  const PAPER_POINT_CACHE = new Map();

  function fmtScore(val) {
    if (val === null || val === undefined || !Number.isFinite(val)) return '—';
    return (Math.round(val * 10) / 10).toFixed(1);
  }

  function fmtPt(val) {
    if (val === null || val === undefined || !Number.isFinite(val)) return '—';
    return (Math.round(val * 100) / 100).toFixed(2);
  }

  function getScoreMode() {
    return state.scoreMode === 'equal' ? 'equal' : 'weighted';
  }

  function setScoreMode(mode) {
    state.scoreMode = mode === 'equal' ? 'equal' : 'weighted';
    store.prefs.scoreMode = state.scoreMode;
    saveStore();
  }

  function computeModPointMap(region, modCounts, qCount, mode) {
    const mMode = mode || getScoreMode();
    const entries = Object.entries(modCounts || {}).filter(([, c]) => c > 0);
    const totalQ = qCount || entries.reduce((s, [, c]) => s + c, 0) || 100;
    const out = {};
    if (mMode === 'equal') {
      const eq = 100 / totalQ;
      for (const [mid] of entries) out[mid] = eq;
      return out;
    }
    const wMap = REGION_SCORE_WEIGHTS[region] || REGION_SCORE_WEIGHTS['国考'];
    let rawSum = 0;
    for (const [mid, cnt] of entries) rawSum += cnt * (wMap[mid] || 0.8);
    if (rawSum <= 0) rawSum = totalQ;
    for (const [mid] of entries) out[mid] = ((wMap[mid] || 0.8) / rawSum) * 100;
    return out;
  }

  function getPaperModPointMap(paper, mode) {
    if (!paper) return {};
    const mMode = mode || getScoreMode();
    const key = `${paper.id}::${mMode}`;
    if (PAPER_POINT_CACHE.has(key)) return PAPER_POINT_CACHE.get(key);
    const map = computeModPointMap(paper.region, paper.modCounts, paper.qCount, mMode);
    PAPER_POINT_CACHE.set(key, map);
    return map;
  }

  function getQuestionPoint(q, mode) {
    if (!q) return 1;
    const mMode = mode || getScoreMode();
    const paper = PAPER_MAP[q.paperId];
    if (paper) {
      const pMap = getPaperModPointMap(paper, mMode);
      if (pMap[q.mod] > 0) return pMap[q.mod];
    }
    if (mMode === 'equal') return 1;
    const wMap = REGION_SCORE_WEIGHTS[q.region] || REGION_SCORE_WEIGHTS['国考'];
    return wMap[q.mod] || 0.8;
  }

  function getScoreTier(score100) {
    if (score100 === null || score100 === undefined || !Number.isFinite(score100)) {
      return { label: '待评估', cls: '', color: 'var(--muted)', tip: '开始做题后自动生成分段评级' };
    }
    if (score100 >= 75) return { label: '🏆 进面稳妥', cls: 'ok', color: 'var(--ok)', tip: '75 分以上属于高分第一梯队，具备强进面竞争力' };
    if (score100 >= 68) return { label: '🔥 竞争强势', cls: 'ok', color: 'var(--ok)', tip: '68–74.9 分处于大多数岗位进面区间，冲刺高分近在咫尺' };
    if (score100 >= 60) return { label: '📈 接近进面', cls: 'half', color: 'var(--half)', tip: '60–67.9 分基础已成型，主攻资料/判断提速提准即可破 70' };
    return { label: '💪 夯实提分', cls: 'bad', color: 'var(--bad)', tip: '60 分以下建议优先稳拿资料分析与判断推理基础分' };
  }

  function computeScoreFromMarks(ids, mode) {
    const mMode = mode || getScoreMode();
    let earned = 0, donePossible = 0, fullPossible = 0;
    let done = 0, ok = 0, half = 0, bad = 0;
    const byMod = {};
    for (const id of ids) {
      const q = Q_MAP.get(id);
      if (!q) continue;
      const pt = getQuestionPoint(q, mMode);
      fullPossible += pt;
      if (!byMod[q.mod]) byMod[q.mod] = { total: 0, done: 0, ok: 0, earned: 0, donePossible: 0, fullPossible: 0, pt };
      byMod[q.mod].total++;
      byMod[q.mod].fullPossible += pt;
      const mk = store.marks[id];
      if (!mk) continue;
      done++;
      donePossible += pt;
      byMod[q.mod].done++;
      byMod[q.mod].donePossible += pt;
      if (mk === 'ok') {
        ok++;
        earned += pt;
        byMod[q.mod].ok++;
        byMod[q.mod].earned += pt;
      } else if (mk === 'half') half++;
      else if (mk === 'bad') bad++;
    }
    const doneScore100 = donePossible > 0 ? (earned / donePossible) * 100 : null;
    const fullScore100 = fullPossible > 0 ? (earned / fullPossible) * 100 : null;
    const equalDone100 = done > 0 ? (ok / done) * 100 : null;
    return {
      total: ids.length,
      done,
      ok,
      half,
      bad,
      earned,
      donePossible,
      fullPossible,
      doneScore100,
      fullScore100,
      equalDone100,
      byMod,
    };
  }

  function detectFullPaper(ids, hintPaperId) {
    if (hintPaperId && PAPER_MAP[hintPaperId]) {
      const p = PAPER_MAP[hintPaperId];
      if (ids.length === p.qCount) return p;
    }
    if (!ids || !ids.length) return null;
    const first = Q_MAP.get(ids[0]);
    if (!first || !first.paperId) return null;
    const p = PAPER_MAP[first.paperId];
    if (!p || ids.length !== p.qCount) return null;
    for (let i = 1; i < ids.length; i++) {
      const q = Q_MAP.get(ids[i]);
      if (!q || q.paperId !== p.id) return null;
    }
    return p;
  }

  function computeQuizScore(qz, mode) {
    const mMode = mode || getScoreMode();
    const paper = detectFullPaper(qz.ids, qz.paperId);
    let earned = 0, donePossible = 0, fullPossible = 0;
    let right = 0, wrong = 0, blank = 0;
    const byMod = {};
    for (const id of qz.ids) {
      const q = Q_MAP.get(id);
      if (!q) continue;
      const pt = getQuestionPoint(q, mMode);
      fullPossible += pt;
      if (!byMod[q.mod]) byMod[q.mod] = { total: 0, done: 0, ok: 0, sec: 0, earned: 0, fullPossible: 0, ptSum: 0 };
      byMod[q.mod].total++;
      byMod[q.mod].fullPossible += pt;
      byMod[q.mod].ptSum += pt;
      byMod[q.mod].sec += (qz.qSecs[id] || 0);
      const p = qz.picked[id];
      if (!p) {
        blank++;
      } else if (p === q.ans) {
        right++;
        earned += pt;
        donePossible += pt;
        byMod[q.mod].done++;
        byMod[q.mod].ok++;
        byMod[q.mod].earned += pt;
      } else {
        wrong++;
        donePossible += pt;
        byMod[q.mod].done++;
      }
    }
    for (const b of Object.values(byMod)) b.avgPt = b.total ? b.ptSum / b.total : 0;
    const score100 = fullPossible > 0 ? (earned / fullPossible) * 100 : 0;
    const doneScore100 = donePossible > 0 ? (earned / donePossible) * 100 : null;
    const equal100 = qz.ids.length ? (right / qz.ids.length) * 100 : 0;
    return {
      mode: mMode,
      isFullPaper: !!paper,
      paper,
      earned,
      donePossible,
      fullPossible,
      score100,
      doneScore100,
      equal100,
      right,
      wrong,
      blank,
      done: right + wrong,
      total: qz.ids.length,
      byMod,
    };
  }

  function computeSessionScore(s, mode) {
    const mMode = mode || getScoreMode();
    if (mMode === 'weighted' && s.scoreWeighted && Number.isFinite(s.scoreWeighted.score100)) return s.scoreWeighted;
    if (mMode === 'equal' && s.scoreEqual && Number.isFinite(s.scoreEqual.score100)) return s.scoreEqual;
    // Fallback for historical sessions without saved score fields
    const msObj = s.modStats || {};
    const mods = Object.entries(msObj).filter(([, b]) => b && b.total > 0);
    if (mods.length) {
      let region = '国考';
      if (s.title && s.title.includes('广东')) region = '广东';
      else if (s.title && s.title.includes('深圳')) region = '深圳';
      else if (s.title && s.title.includes('广州')) region = '广州';
      const counts = {};
      for (const [mid, b] of mods) counts[mid] = b.total;
      const ptMap = computeModPointMap(region, counts, s.total || 0, mMode);
      let earned = 0, full = 0;
      for (const [mid, b] of mods) {
        const pt = ptMap[mid] || 0;
        earned += (b.ok || 0) * pt;
        full += (b.total || 0) * pt;
      }
      const score100 = full > 0 ? (earned / full) * 100 : 0;
      return { earned, full, score100, isFullPaper: (s.total || 0) >= 90 };
    }
    const sc = s.total ? ((s.right || 0) / s.total) * 100 : 0;
    return { earned: sc, full: 100, score100: sc, isFullPaper: false };
  }

  function resolveScoreBlueprintId() {
    if (state.scoreBlueprint && state.scoreBlueprint !== 'auto') return state.scoreBlueprint;
    if (state.region === '广东') return 'gd';
    if (state.region === '深圳') return 'sz';
    if (state.region === '广州') return 'gz';
    return 'gk_fs';
  }

  function computeProjectedBlueprintScore(bpId, uniqueQs, mode) {
    const mMode = mode || getScoreMode();
    const bp = SCORE_BLUEPRINTS.find(x => x.id === bpId) || SCORE_BLUEPRINTS[0];
    const ptMap = computeModPointMap(bp.region, bp.modCounts, bp.qCount, mMode);
    const rows = [];
    let coveredMax = 0, coveredEarned = 0, coveredMods = 0, totalMods = 0;
    for (const [mid, cnt] of Object.entries(bp.modCounts)) {
      if (!cnt) continue;
      totalMods++;
      const pt = ptMap[mid] || 0;
      const modMax = cnt * pt;
      const qs = uniqueQs.filter(q => q.mod === mid);
      const acc = computeAccuracy(qs.map(q => q.id));
      let estEarned = null, gap = null;
      if (acc.done > 0) {
        coveredMods++;
        coveredMax += modMax;
        estEarned = modMax * (acc.ok / acc.done);
        coveredEarned += estEarned;
        gap = Math.max(0, modMax - estEarned);
      }
      rows.push({
        mod: mid,
        name: MOD_MAP[mid]?.name || mid,
        short: MOD_MAP[mid]?.short || mid,
        count: cnt,
        pt,
        modMax,
        done: acc.done,
        ok: acc.ok,
        rate: acc.rate,
        estEarned,
        gap,
      });
    }
    const projected100 = coveredMax > 0 ? (coveredEarned / coveredMax) * 100 : null;
    const topRoi = rows.filter(r => r.gap !== null && r.gap > 0).sort((a, b) => b.gap - a.gap)[0] || null;
    return { bp, rows, coveredMods, totalMods, coveredMax, coveredEarned, projected100, topRoi, mode: mMode };
  }

  function renderScoreRuleExplainerHtml(region, modCounts, qCount) {
    const mode = getScoreMode();
    const ptMap = computeModPointMap(region, modCounts, qCount, mode);
    const rows = XC.modules.filter(m => (modCounts || {})[m.id] > 0).map(m => {
      const cnt = modCounts[m.id];
      const pt = ptMap[m.id] || 0;
      return `<span class="score-rule-chip" data-mod="${m.id}"><b>${esc(m.short)}</b> ${cnt}题 × ${fmtPt(pt)}分 = ${fmtScore(cnt * pt)}分</span>`;
    }).join('');
    return `<details class="score-rule-box">
      <summary>ℹ️ 判分规则与分值权重说明（当前：${mode === 'weighted' ? '官方加权估分 · 满分 100 分' : '等权折算 · 每题等分'}）</summary>
      <div class="score-rule-body">
        <p>1. <b>客观题判分标准</b>：行测全卷为单选题，答对得该题对应分值，答错、未答或标记为「半会/不会」均计 <b>0 分</b>（不倒扣分）。</p>
        <p>2. <b>加权赋分原理</b>：国家及省市公务员局官方不公布固定单题分值，实际阅卷会依据模块区分度赋予不同权重（资料分析、数量关系、判断推理/科学推理权重较高，政治/常识权重较低）。本系统按「${esc(regionLabel(region))}」主流估分权重，自动将整卷总分归一化至精确 <b>100.0 分</b>；你也可随时一键切换为「等权折算」对比参考。</p>
        ${rows ? `<div class="score-rule-chips">${rows}</div>` : ''}
      </div>
    </details>`;
  }

  function getQuizLiveModElapsed(qz) {
    const out = {};
    if (!qz) return out;
    const curId = qz.ids[qz.idx];
    const curDelta = Math.max(0, qz.sec - qz.qStartSec);
    for (const id of qz.ids) {
      const q = Q_MAP.get(id);
      if (!q) continue;
      if (!out[q.mod]) out[q.mod] = { total: 0, done: 0, sec: 0, targetSec: 0 };
      out[q.mod].total++;
      out[q.mod].targetSec += (MODULE_TARGET_SEC[q.mod] || 55);
      if (qz.picked[id]) out[q.mod].done++;
      out[q.mod].sec += (qz.qSecs[id] || 0) + (id === curId ? curDelta : 0);
    }
    return out;
  }

  function getStreak(qid) {
    const logs = store.logs[qid] || [];
    let c = 0;
    for (let i = logs.length - 1; i >= 0; i--) {
      if (logs[i].res === 'ok') c++;
      else break;
    }
    return c;
  }

  // SOP §4.3: 3-Green SRS Engine (bad=1d, half=3d, ok1=7d, ok2=15d, ok>=3=solid)
  const SRS_INTERVAL_DAYS = { bad: 1, half: 3, ok1: 7, ok2: 15 };

  function computeMastery(qid) {
    const logs = store.logs[qid] || [];
    const count = logs.length;
    if (!count) return { count: 0, streak: 0, solid: false, lastTs: null, lastRes: '', nextDueDate: '', isDue: false, daysUntilDue: null };
    const streak = getStreak(qid);
    const solid = streak >= 3;
    const last = logs[count - 1];
    const lastRes = last.res || store.marks[qid] || '';
    const lastDate = new Date(last.ts);
    let nextDueDate = '';
    let isDue = false;
    let daysUntilDue = null;
    if (!solid && !isNaN(lastDate.getTime())) {
      const iv = lastRes === 'bad' ? SRS_INTERVAL_DAYS.bad
        : lastRes === 'half' ? SRS_INTERVAL_DAYS.half
        : streak === 1 ? SRS_INTERVAL_DAYS.ok1 : SRS_INTERVAL_DAYS.ok2;
      const due = new Date(lastDate.getFullYear(), lastDate.getMonth(), lastDate.getDate() + iv);
      const now = new Date();
      const todayMid = new Date(now.getFullYear(), now.getMonth(), now.getDate());
      const diffDays = Math.round((due.getTime() - todayMid.getTime()) / 86400000);
      nextDueDate = localDateStr(due);
      daysUntilDue = diffDays;
      isDue = diffDays <= 0;
    }
    return { count, streak, solid, lastTs: last.ts, lastRes, nextDueDate, isDue, daysUntilDue };
  }

  function getDueQuestionIds() {
    const due = [];
    for (const q of XC.questions) {
      if (state.region !== 'all' && q.region !== state.region) continue;
      if (state.dedup && q.isDup) continue;
      const m = computeMastery(q.id);
      if (m.isDue) due.push({ id: q.id, days: m.daysUntilDue, res: m.lastRes });
    }
    due.sort((a, b) => (a.days - b.days) || (a.res === 'bad' ? -1 : 1));
    return due.map(x => x.id);
  }

  function cellStreakBarHtml(qid) {
    const logs = store.logs[qid] || [];
    const last3 = logs.slice(-3);
    const m = computeMastery(qid);
    let segs = '';
    for (let i = 0; i < 3; i++) {
      const item = last3[i];
      const c = item ? (item.res === 'ok' ? 'ok' : item.res === 'half' ? 'half' : 'bad') : '';
      segs += `<span class="ky-cell-seg ${c}"></span>`;
    }
    return `<span class="ky-cell-bar">${segs}</span>${m.solid ? '<span class="ky-cell-chk">✓</span>' : ''}`;
  }

  function formatRelativeDay(iso) {
    if (!iso) return '未刷';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    const now = new Date();
    const d0 = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const n0 = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const diff = Math.round((n0 - d0) / 86400000);
    if (diff <= 0) return '今天';
    if (diff === 1) return '昨天';
    return `${diff} 天前`;
  }

  function formatIntervalTag(prevIso, curIso) {
    if (!prevIso) return '首次刷题';
    const a = new Date(prevIso), b = new Date(curIso);
    if (isNaN(a.getTime()) || isNaN(b.getTime())) return '复刷';
    const diffMs = Math.max(0, b.getTime() - a.getTime());
    const dayDiff = Math.round((new Date(b.getFullYear(), b.getMonth(), b.getDate()) - new Date(a.getFullYear(), a.getMonth(), a.getDate())) / 86400000);
    if (dayDiff >= 1) return `间隔 ${dayDiff} 天`;
    const mins = Math.round(diffMs / 60000);
    if (mins >= 60) return `同日间隔 ${Math.round(mins / 60)} 小时`;
    if (mins >= 1) return `同日间隔 ${mins} 分钟`;
    return '同日刚刚';
  }

  function recordResult(qid, res, opt, sec, note, deferSave) {
    store.marks[qid] = res;
    if (opt) store.answers[qid] = opt;
    if (!store.logs[qid]) store.logs[qid] = [];
    const entry = { ts: new Date().toISOString(), res };
    if (opt) entry.opt = opt;
    if (sec) entry.sec = sec;
    if (note && note.trim()) entry.note = note.trim();
    store.logs[qid].push(entry);
    if (!deferSave) saveStore();
  }

  function deleteLogEntry(qid, idx) {
    const arr = store.logs[qid];
    if (!arr || idx < 0 || idx >= arr.length) return;
    arr.splice(idx, 1);
    if (arr.length === 0) {
      delete store.logs[qid];
      delete store.marks[qid];
    } else {
      store.marks[qid] = arr[arr.length - 1].res;
    }
    saveStore();
  }

  // SOP §4.2: 408-Spec Single Question History & 3-Green Streak Card
  function render408HistoryCardHtml(qid) {
    const logs = store.logs[qid] || [];
    const m = computeMastery(qid);
    const slots = [0, 1, 2].map(i => `<span class="ky-streak-slot ${i < m.streak ? 'on' : ''}"></span>`).join('');
    let statusBadge = '';
    if (m.solid) {
      statusBadge = `<span class="ky-hist-pill ok">🏆 已稳固通关（连续 ${m.streak} 次绿色）</span>`;
    } else if (m.count === 0) {
      statusBadge = `<span class="ky-hist-pill">尚未刷题 · 目标连续 3 次绿色</span>`;
    } else if (m.lastRes === 'ok') {
      statusBadge = `<span class="ky-hist-pill ok">当前连绿 ${m.streak} / 3 · 再绿 ${3 - m.streak} 次稳固</span>`;
    } else if (m.lastRes === 'half') {
      statusBadge = `<span class="ky-hist-pill half">🟡 半会 · 待隔日复刷转绿</span>`;
    } else {
      statusBadge = `<span class="ky-hist-pill bad">🔴 不会 · 建议次日重刷</span>`;
    }
    const dueBadge = m.solid ? '' : (m.isDue
      ? `<span class="ky-hist-pill due">⏰ 今日到期复刷</span>`
      : (m.daysUntilDue !== null ? `<span class="ky-hist-pill">下次复刷：${m.daysUntilDue} 天后 (${m.nextDueDate})</span>` : ''));

    const trail = logs.length
      ? logs.map(l => l.res === 'ok' ? '🟢' : l.res === 'half' ? '🟡' : '🔴').join(' → ')
      : '暂无记录';

    const rowsHtml = logs.length ? [...logs].reverse().map((l, revIdx) => {
      const origIdx = logs.length - 1 - revIdx;
      const prevTs = origIdx > 0 ? logs[origIdx - 1].ts : null;
      const ivTag = formatIntervalTag(prevTs, l.ts);
      const badge = l.res === 'ok' ? '<span class="ky-hist-pill ok">🟢 会</span>'
        : l.res === 'half' ? '<span class="ky-hist-pill half">🟡 半会</span>'
        : '<span class="ky-hist-pill bad">🔴 不会</span>';
      return `<div class="ky-hist-row">
        <div class="ky-hist-row-l">
          <b style="font-family:var(--mono);color:var(--muted)">#${origIdx + 1}</b>
          ${badge}
          <span style="font-family:var(--mono);font-size:11.5px">${localDateStr(l.ts)} ${localTimeStr(l.ts)}</span>
          <span class="ky-interval-tag">${ivTag}</span>
          ${l.opt ? `<span class="ky-interval-tag">选 ${esc(l.opt)}</span>` : ''}
          ${l.sec ? `<span class="ky-interval-tag">${l.sec}s</span>` : ''}
          ${l.note ? `<span style="color:var(--ink)">${esc(l.note)}</span>` : ''}
        </div>
        <button type="button" class="ky-hist-del" data-hcard-del="${origIdx}" title="删除这条记录并重算状态">删除</button>
      </div>`;
    }).join('') : `<div style="font-size:12px;color:var(--muted);padding:6px 4px">点上方「+ 🟢/🟡/🔴」或直接选择选项，每次作答都会追加一条带时间间隔的复习轨迹。</div>`;

    return `<div class="ky-hist-card" data-hcard-qid="${esc(qid)}">
      <div class="ky-hist-head">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <b style="font-size:12.5px">📈 做题轨迹与连绿进度</b>
          <span class="ky-streak-pills" title="连续绿色进度 ${Math.min(3, m.streak)}/3">${slots}</span>
          ${statusBadge}
          ${dueBadge}
        </div>
        <span style="font-size:11.5px;color:var(--muted)">共刷 <b>${m.count}</b> 次 · 上次 ${formatRelativeDay(m.lastTs)}</span>
      </div>
      <div class="ky-hist-summary">
        <span class="ky-hist-trail">轨迹：${trail}</span>
        ${m.lastTs ? `<span style="font-size:11.5px;color:var(--muted);font-family:var(--mono)">最近：${localDateStr(m.lastTs)} ${localTimeStr(m.lastTs)}</span>` : ''}
      </div>
      <div class="ky-hist-add">
        <input type="text" class="ky-hist-in" data-hcard-note placeholder="可选备注：写下本题错因、陷阱或速算口诀...">
        <button type="button" class="ky-hist-btn ok" data-hcard-add="ok">+ 🟢 记一次会</button>
        <button type="button" class="ky-hist-btn half" data-hcard-add="half">+ 🟡 半会</button>
        <button type="button" class="ky-hist-btn bad" data-hcard-add="bad">+ 🔴 不会</button>
      </div>
      <div class="ky-hist-timeline">${rowsHtml}</div>
    </div>`;
  }

  function bind408HistoryCard(container, rerenderFn) {
    if (!container) return;
    container.querySelectorAll('.ky-hist-card[data-hcard-qid]').forEach(card => {
      if (card.__gwyHistBound) return;
      card.__gwyHistBound = true;
      const qid = card.getAttribute('data-hcard-qid');
      const noteInp = card.querySelector('[data-hcard-note]');
      card.querySelectorAll('[data-hcard-add]').forEach(btn => {
        btn.addEventListener('click', () => {
          const res = btn.getAttribute('data-hcard-add');
          const note = noteInp ? noteInp.value.trim() : '';
          recordResult(qid, res, store.answers[qid], 0, note);
          showToast(res === 'ok' ? '已追加记录：🟢 会（连绿 +1）' : res === 'half' ? '已追加记录：🟡 半会（3天后复刷）' : '已追加记录：🔴 不会（次日复刷）');
          rerenderFn();
        });
      });
      card.querySelectorAll('[data-hcard-del]').forEach(btn => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.getAttribute('data-hcard-del'));
          deleteLogEntry(qid, idx);
          showToast('已删除该条刷题记录并重算状态');
          rerenderFn();
        });
      });
    });
  }

  function buildWrongCardTemplate(q, picked) {
    const modName = MOD_MAP[q.mod]?.name || q.mod;
    const optsTxt = q.options.map(o => `${o.k}. ${cleanCopyMd(o.md)}`).join('\n');
    return `/wrong 公考行测\n考区：${regionLabel(q.region)}\n来源：${q.year}年${regionLabel(q.region)}《行测》（${q.ptype}）第${q.qnum}题\n模块：${modName}\n考点：${q.rawTopics.join('、')}\n标准答案：${q.ans}${picked ? `\n我的作答：${picked}` : ''}\n\n题干：\n${cleanCopyMd(q.stemMd)}\n\n选项：\n${optsTxt}`;
  }

  function buildPlainQuestionCopy(q) {
    const mat = q.matId && MAT_MAP[q.matId] ? `【给定材料】\n${cleanCopyMd(MAT_MAP[q.matId].md)}\n\n` : '';
    const optsTxt = q.options.map(o => `${o.k}. ${cleanCopyMd(o.md)}`).join('\n');
    return `【${q.year}年${regionLabel(q.region)}《行测》（${q.ptype}）第${q.qnum}题】\n${mat}${cleanCopyMd(q.stemMd)}\n\n${optsTxt}`;
  }

  function sanitizeExportFilename(name) {
    return String(name || '公考错题本')
      .replace(/[\\/:*?"<>|\r\n]+/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 90) || '公考错题本';
  }

  function formatMdForExport(md, forObsidian) {
    let s = cleanCopyMd(md);
    if (forObsidian) {
      s = s.replace(/!\[[^\]]*\]\(\.?\/?assets\/img\/([^)\s]+)\)/g, '![[历年真题_MD/assets/$1]]');
    }
    return s;
  }

  function buildWrongBookMarkdown(opts) {
    const {
      title = '公考行测错题本',
      qIds = [],
      pickedMap = null,
      secMap = null,
      scoreLine = '',
      forObsidian = false,
    } = opts || {};
    const list = qIds.map(id => Q_MAP.get(id)).filter(Boolean);
    const today = localDateStr(new Date());
    const scMode = getScoreMode();
    const lines = [];

    if (forObsidian) {
      lines.push('---', `title: ${title} 错题本`, `date: ${today}`, 'tags: [公考/错题本, 行测]', '---', '');
    }
    lines.push(`# ${title} · 错题本`, '');
    lines.push(`> 导出日期：${today} ｜ 错题/待补共 **${list.length}** 题${scoreLine ? ` ｜ ${scoreLine}` : ''}`);
    lines.push('');

    // Per-module lost-points summary
    const modAgg = {};
    let totalLost = 0;
    for (const q of list) {
      const pt = getQuestionPoint(q, scMode);
      totalLost += pt;
      if (!modAgg[q.mod]) modAgg[q.mod] = { cnt: 0, lost: 0 };
      modAgg[q.mod].cnt++;
      modAgg[q.mod].lost += pt;
    }
    const modRows = XC.modules.filter(m => modAgg[m.id]);
    if (modRows.length) {
      lines.push('## 📊 分模块错题与失分统计', '', '| 模块 | 错题数 | 预估失分 |', '| :--- | ---: | ---: |');
      for (const m of modRows) {
        lines.push(`| ${m.name} | ${modAgg[m.id].cnt} 题 | -${fmtScore(modAgg[m.id].lost)} 分 |`);
      }
      lines.push(`| **合计** | **${list.length} 题** | **-${fmtScore(totalLost)} 分** |`, '');
    }

    lines.push('---', '');
    const seenMats = new Set();
    list.forEach((q, idx) => {
      if (q.matId && MAT_MAP[q.matId] && !seenMats.has(q.matId)) {
        seenMats.add(q.matId);
        const mat = MAT_MAP[q.matId];
        lines.push(`> [!NOTE] 📄 给定材料 ${mat.num}（${q.year} ${regionLabel(q.region)} ${q.ptype}）`);
        for (const ml of formatMdForExport(mat.md, forObsidian).split('\n')) {
          lines.push(`> ${ml}`);
        }
        lines.push('');
      }
      const picked = pickedMap ? (pickedMap[q.id] || '') : (store.answers[q.id] || '');
      const mk = store.marks[q.id] || '';
      const sec = secMap && secMap[q.id] ? secMap[q.id] : 0;
      const pt = getQuestionPoint(q, scMode);
      const statusTxt = picked
        ? (picked === q.ans ? `🟡 半会/复盘（选 ${picked}，正解 **${q.ans}**）` : `❌ 答错（我的作答：**${picked}** → 正确答案：**${q.ans}**）`)
        : (mk === 'half' ? `🟡 半会（正解 **${q.ans}**）` : `⚪ 未答/不会（正确答案：**${q.ans}**）`);

      lines.push(`## ${idx + 1}. [${q.region} ${q.year} ${q.ptype} 第${q.qnum}题] ${MOD_MAP[q.mod]?.short || ''} · ${q.rawTopics.slice(0, 3).join(' / ')}`);
      lines.push(`- ${statusTxt} ｜ 参考分值：约 ${fmtPt(pt)} 分${sec ? ` ｜ 用时：${sec}秒` : ''}`);
      lines.push('', formatMdForExport(q.stemMd, forObsidian), '');
      for (const o of q.options) {
        lines.push(`${o.k}. ${formatMdForExport(o.md, forObsidian)}`);
      }
      lines.push('');
      if (q.expMd) {
        lines.push('### 官方解析', '', formatMdForExport(q.expMd, forObsidian), '');
      }
      if (store.notes[q.id] && store.notes[q.id].trim()) {
        lines.push('### 我的 AI 笔记', '', store.notes[q.id].trim(), '');
      }
      lines.push('---', '');
    });

    return lines.join('\n');
  }

  function buildWrongBatchAiPrompt(opts) {
    const { title = '公考行测错题', qIds = [], pickedMap = null, scoreLine = '' } = opts || {};
    const list = qIds.map(id => Q_MAP.get(id)).filter(Boolean);
    const slice = list.slice(0, 40);
    const modCnt = {};
    for (const q of list) {
      const nm = MOD_MAP[q.mod]?.short || q.mod;
      modCnt[nm] = (modCnt[nm] || 0) + 1;
    }
    const modSummary = Object.entries(modCnt).map(([k, v]) => `${k}${v}题`).join('、');
    const items = slice.map((q, idx) => {
      const picked = pickedMap ? (pickedMap[q.id] || '未答') : (store.answers[q.id] || '未答');
      const optsTxt = q.options.map(o => `${o.k}. ${cleanCopyMd(o.md)}`).join(' | ');
      return `【错题 ${idx + 1}】${q.year}${q.region}${q.ptype} #${q.qnum}｜${MOD_MAP[q.mod]?.short}｜考点：${q.rawTopics.join('、')}｜我选：${picked}｜正解：${q.ans}\n题干：${cleanCopyMd(q.stemMd)}\n选项：${optsTxt}`;
    }).join('\n\n');

    return [
      `请作为资深公考行测名师，帮我对以下套卷错题做一次系统复盘诊断：`,
      `【试卷/来源】${title}${scoreLine ? `（${scoreLine}）` : ''}`,
      `【错题概览】共 ${list.length} 题（${modSummary}）${list.length > slice.length ? `，以下附前 ${slice.length} 题` : ''}`,
      ``,
      items,
      ``,
      `请输出：`,
      `1. **共性失分病因 Top 3**（按丢分权重排序，指出我是知识点漏洞、审题陷阱还是速算/时间策略问题）；`,
      `2. **逐题精简秒杀点拨**（每题 1–2 句话点出最关键的突破口与避坑点）；`,
      `3. **下一阶段 3 天提分行动清单**（最值得优先攻克的 2–3 个高频考点）。`,
    ].join('\n');
  }

  async function exportWrongBook(opts) {
    const {
      title = '公考行测错题本',
      qIds = [],
      pickedMap = null,
      secMap = null,
      scoreLine = '',
      format = 'md',
    } = opts || {};
    const validIds = (qIds || []).filter(id => Q_MAP.has(id));
    if (!validIds.length) {
      showToast('当前没有可导出的错题');
      return;
    }
    const today = localDateStr(new Date());
    const baseName = sanitizeExportFilename(`${title}-错题本-${today}`);

    if (format === 'pdf') {
      openPrintWorksheet(`${title} · 错题打印卷 (${validIds.length}题)`, validIds, { pickedMap });
      return;
    }
    if (format === 'ai') {
      const prompt = buildWrongBatchAiPrompt({ title, qIds: validIds, pickedMap, scoreLine });
      await copyText(prompt, `已复制 ${validIds.length} 道错题的 AI 复盘提示词`);
      return;
    }
    if (format === 'obsidian') {
      const md = buildWrongBookMarkdown({ title, qIds: validIds, pickedMap, secMap, scoreLine, forObsidian: true });
      if (window.GWY_DISK && typeof window.GWY_DISK.saveWrongbookToObsidian === 'function' && window.GWY_DISK.online) {
        const res = await window.GWY_DISK.saveWrongbookToObsidian(`${baseName}.md`, md);
        if (res && res.ok) {
          showToast(`💾 已保存到 Obsidian「学习数据/错题本/${res.filename}」`);
          return;
        }
      }
      downloadFile(`${baseName}.md`, md, 'text/markdown');
      showToast(`本地服务未开启直存接口（重启脚本可启用），已自动下载 ${baseName}.md`);
      return;
    }
    const md = buildWrongBookMarkdown({ title, qIds: validIds, pickedMap, secMap, scoreLine, forObsidian: false });
    downloadFile(`${baseName}.md`, md, 'text/markdown');
    showToast(`📥 已导出 ${validIds.length} 道错题到 ${baseName}.md`);
  }

  // SOP §4.7: A4 / iPad PDF Print Worksheet Generator
  function openPrintWorksheet(title, qIds, extraOpts) {
    const pickedMap = extraOpts && extraOpts.pickedMap ? extraOpts.pickedMap : null;
    const list = (qIds || []).map(id => Q_MAP.get(id)).filter(Boolean).slice(0, 150);
    if (!list.length) { showToast('当前没有可打印的题目'); return; }
    const win = window.open('', '_blank');
    if (!win) { showToast('浏览器拦截了弹窗，请允许本页弹出打印窗口'); return; }
    const baseHref = location.href.replace(/[^/]*$/, '');
    const seenMats = new Set();
    const bodyBlocks = list.map((q, idx) => {
      let matHtml = '';
      if (q.matId && MAT_MAP[q.matId] && !seenMats.has(q.matId)) {
        seenMats.add(q.matId);
        matHtml = `<div class="p-mat"><div class="p-mat-hd">📄 给定材料（${q.year} ${esc(q.region)}${esc(q.pshort)}）</div><div class="md-body">${renderMd(MAT_MAP[q.matId].md)}</div></div>`;
      }
      return `${matHtml}<article class="p-q">
        <div class="p-q-hd"><b>第 ${idx + 1} 题</b> <span>[${esc(q.region)} ${q.year}${esc(q.pshort)} #${q.qnum} · ${esc(MOD_MAP[q.mod]?.short)} · ${esc(q.rawTopics.slice(0, 2).join('、'))}]</span></div>
        <div class="md-body">${renderMd(q.stemMd)}</div>
        <div class="p-opts">${q.options.map(o => `<div class="p-opt"><b>${o.k}.</b> <span class="md-body">${renderMd(o.md, false)}</span></div>`).join('')}</div>
        <div class="p-scratch"></div>
      </article>`;
    }).join('');
    const ansBlocks = list.map((q, idx) => {
      const note = (store.notes[q.id] || '').trim();
      const myPick = pickedMap ? (pickedMap[q.id] || '未答') : '';
      return `<div class="p-ans-item">
        <div><b>第 ${idx + 1} 题（${q.year} ${esc(q.region)}${esc(q.pshort)} #${q.qnum}）</b>：${myPick ? `我的作答 <b style="color:#dc2626">${esc(myPick)}</b> → ` : ''}答案 <b style="color:#15803d">${esc(q.ans)}</b> ｜ 考点：${esc(q.rawTopics.join('、'))}</div>
        <div class="md-body" style="margin-top:4px;color:#334155">${renderMd(q.expMd)}</div>
        ${note ? `<div class="p-note"><b>我的 AI 笔记：</b><div class="md-body">${renderMd(note)}</div></div>` : ''}
      </div>`;
    }).join('');

    win.document.open();
    win.document.write(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><base href="${esc(baseHref)}"><title>${esc(title)} · A4 打印卷</title>
      <link rel="stylesheet" href="vendor/katex/katex.min.css">
      <style>
        body{font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;color:#111827;margin:0;padding:18px 26px;line-height:1.6;font-size:13.5px}
        .p-bar{position:sticky;top:0;background:#f8fafc;border:1px solid #cbd5e1;border-radius:10px;padding:10px 14px;margin-bottom:16px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px}
        .p-bar button{background:#1d4ed8;color:#fff;border:0;border-radius:8px;padding:7px 14px;font-weight:700;cursor:pointer}
        .p-bar label{font-size:13px;display:inline-flex;align-items:center;gap:5px;margin-right:10px;cursor:pointer}
        h1{margin:0 0 6px;font-size:20px} .p-sub{color:#64748b;font-size:12px;margin-bottom:14px}
        .p-mat{background:#f8fafc;border:1px solid #cbd5e1;border-radius:8px;padding:10px 12px;margin:12px 0;break-inside:avoid}
        .p-mat-hd{font-weight:700;font-size:12.5px;color:#0369a1;margin-bottom:4px}
        .p-q{border-bottom:1px dashed #cbd5e1;padding:10px 0 12px;break-inside:avoid;page-break-inside:avoid}
        .p-q-hd{font-size:12.5px;color:#475569;margin-bottom:5px} .p-q-hd b{color:#0f172a;font-size:13.5px}
        .p-opts{margin-top:6px;display:grid;grid-template-columns:1fr 1fr;gap:4px 16px}
        .p-opt p{display:inline;margin:0}
        .p-scratch{height:58px;border:1px dashed #e2e8f0;border-radius:6px;margin-top:8px}
        body.no-scratch .p-scratch{display:none}
        .p-ans-sec{margin-top:26px;page-break-before:always;break-before:page}
        body.no-ans .p-ans-sec{display:none}
        .p-ans-item{border-bottom:1px solid #e2e8f0;padding:8px 0;font-size:12.5px;break-inside:avoid}
        .p-note{margin-top:5px;padding:6px 9px;background:#eff6ff;border-left:3px solid #2563eb;border-radius:4px}
        .md-body img{max-width:85%;height:auto;display:block;margin:6px 0}
        .md-body table{border-collapse:collapse;width:100%;font-size:12px;margin:6px 0}
        .md-body th,.md-body td{border:1px solid #94a3b8;padding:4px 6px}
        .md-body ins,.md-body u{text-decoration:underline;text-decoration-thickness:1.5px;text-underline-offset:3px}
        .md-body ins.md-blank{text-decoration:none;border-bottom:1.5px solid currentColor;margin:0 2px;padding:0 1px}
        @media print{.p-bar{display:none!important} body{padding:0;font-size:11pt}}
      </style></head><body>
      <div class="p-bar">
        <div>
          <label><input type="checkbox" checked onchange="document.body.classList.toggle('no-scratch',!this.checked)"> 保留演算留白</label>
          <label><input type="checkbox" checked onchange="document.body.classList.toggle('no-ans',!this.checked)"> 末页附参考答案与 AI 笔记</label>
        </div>
        <button onclick="window.print()">🖨 打印 / 存为 PDF（可导进 iPad / GoodNotes）</button>
      </div>
      <h1>${esc(title)}</h1>
      <div class="p-sub">共 ${list.length} 题 · 生成时间 ${localDateStr(new Date())} ${localTimeStr(new Date())} · 公考真题墙 A4 打印卷</div>
      ${bodyBlocks}
      <section class="p-ans-sec"><h2>参考答案、解析与我的 AI 笔记</h2>${ansBlocks}</section>
    </body></html>`);
    win.document.close();
  }

  function matchesStatus(q) {
    const st = state.status;
    if (st === 'all') return true;
    const m = store.marks[q.id] || '';
    if (st === 'todo') return !m;
    if (st === 'ok') return m === 'ok';
    if (st === 'half') return m === 'half';
    if (st === 'bad') return m === 'bad';
    if (st === 'mastered') return getStreak(q.id) >= 3;
    if (st === 'growing') { const s = getStreak(q.id); return s >= 1 && s <= 2; }
    if (st === 'fav') return !!store.favs[q.id];
    if (st === 'noted') return !!(store.notes[q.id] && store.notes[q.id].trim());
    return true;
  }

  function regionLabel(r) {
    if (!r || r === 'all') return '全部考区';
    return (XC && XC.meta && XC.meta.regionDisplay && XC.meta.regionDisplay[r]) || r;
  }

  function getFilteredQuestions(opts = {}) {
    const useDedup = opts.dedup !== undefined ? opts.dedup : state.dedup;
    const kw = (opts.search !== undefined ? opts.search : state.search).trim().toLowerCase();
    const region = opts.region !== undefined ? opts.region : state.region;
    const mod = opts.mod !== undefined ? opts.mod : state.mod;
    const grp = opts.group !== undefined ? opts.group : state.group;
    const topic = opts.topic !== undefined ? opts.topic : state.topic;
    const ptype = opts.ptype !== undefined ? opts.ptype : state.ptype;
    const y1 = opts.yearStart !== undefined ? opts.yearStart : state.yearStart;
    const y2 = opts.yearEnd !== undefined ? opts.yearEnd : state.yearEnd;
    const ignoreStatus = !!opts.ignoreStatus;

    return XC.questions.filter(q => {
      if (region !== 'all' && q.region !== region) return false;
      if (q.year < y1 || q.year > y2) return false;
      if (ptype !== 'all' && q.ptype !== ptype) return false;
      if (useDedup && q.isDup) return false;
      if (mod !== 'all' && q.mod !== mod) return false;
      if (grp && !(q.groups || []).includes(grp)) return false;
      if (topic && !(q.topicIds || []).includes(topic)) return false;
      if (!ignoreStatus && !matchesStatus(q)) return false;
      if (kw) {
        const hay = `${q.id} ${q.region} ${regionLabel(q.region)} ${q.year} ${q.ptype} ${q.pshort} ${q.qnum} ${q.stemMd} ${(q.rawTopics || []).join(' ')} ${(q.groups || []).join(' ')} ${MOD_MAP[q.mod]?.name || ''}`.toLowerCase();
        const terms = kw.split(/\s+/).filter(Boolean);
        if (!terms.every(t => hay.includes(t))) return false;
      }
      return true;
    });
  }

  function computeAccuracy(ids) {
    let done = 0, ok = 0, bad = 0, half = 0;
    for (const id of ids) {
      const m = store.marks[id];
      if (!m) continue;
      done++;
      if (m === 'ok') ok++;
      else if (m === 'half') half++;
      else if (m === 'bad') bad++;
    }
    return { total: ids.length, done, ok, half, bad, rate: done ? Math.round((ok / done) * 100) : null };
  }

  function formatNoteStatus(qid) {
    const ts = store.noteTimes[qid];
    if (!ts) return '自动离线保存';
    try {
      const d = new Date(ts);
      const pad = n => String(n).padStart(2, '0');
      return `已保存 ${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    } catch { return '已保存'; }
  }

  /* ================= AI PROMPT & NOTE WIDGET ================= */
  function buildXingceAiPrompt(q, picked) {
    const modName = MOD_MAP[q.mod]?.name || q.mod;
    const mat = q.matId && MAT_MAP[q.matId] ? cleanCopyMd(MAT_MAP[q.matId].md) : '';
    const optsTxt = q.options.map(o => `${o.k}. ${cleanCopyMd(o.md)}`).join('\n');
    return [
      `请用公考名师（如花生十三/高照/龙飞）的实战速解思维，帮我深度解析这道国考行测真题：`,
      ``,
      `【题目信息】${q.year}年${regionLabel(q.region)}《行测》（${q.ptype}）第${q.qnum}题 ｜ 模块：${modName} ｜ 官方考点：${q.rawTopics.join('、')}`,
      picked ? `【我的作答】${picked}（标准答案：${q.ans}）` : `【标准答案】${q.ans}`,
      mat ? `\n【给定材料】\n${mat}` : '',
      `\n【题干】\n${cleanCopyMd(q.stemMd)}`,
      `\n【选项】\n${optsTxt}`,
      `\n请按以下结构输出（简洁干脆、适合做考前复盘笔记，数学公式用标准 LaTeX）：`,
      `1. **3秒识别特征**：看到什么关键词/图形特征立刻锁定该考点；`,
      `2. **最快秒杀/速算路径**：最省时的解题步骤（若有速算技巧/假设分配/截位直除/口诀请直接给出）；`,
      `3. **干扰项排雷**：其他错误选项为什么错、常见设坑方式；`,
      `4. **一句话迁移铁律**：以后遇到同类题直接照搬的结论。`,
    ].filter(Boolean).join('\n');
  }

  function buildShenlunAiPrompt(paper, q) {
    const relMats = (q.relatedMats && q.relatedMats.length)
      ? paper.materials.filter(m => q.relatedMats.includes(m.num))
      : paper.materials;
    const matTxt = relMats.map(m => `### ${m.title}\n${m.md}`).join('\n\n');
    const draft = (store.slDrafts[q.id] || '').trim();
    return [
      `请作为资深国考申论阅卷老师，按「采分要点制」对以下国考申论真题进行批改与精讲：`,
      ``,
      `【试卷】${paper.title} 第${q.qnum}题（${q.score ? q.score + '分' : ''} ${q.wordLimit ? '限' + q.wordLimit + '字' : ''} ｜ 题型：${q.topic}）`,
      `\n【题目要求】\n${q.stemMd}`,
      `\n【对应给定材料】\n${matTxt}`,
      draft ? `\n【我的作答（${draft.length}字）】\n${draft}` : `\n【说明】我尚未动笔，请直接拆解材料的采分点位置、分类逻辑与高分示范答案。`,
      `\n请输出：`,
      `1. **逐点对照采分与打分**（若我已作答，按满分 ${q.score || 20} 分逐条给分，标出漏掉的关键采分点在材料哪一句）；`,
      `2. **精准升级修改稿**（严格控制在 ${q.wordLimit || '要求'} 字以内，分条分点、前置总括词）；`,
      `3. **提分改进建议**（审题、归纳高度、语言凝练度 3 个维度）。`,
    ].join('\n');
  }

  function getNoteUi(host, key) {
    if (host === 'shenlun') {
      if (!state.noteUi.shenlun[key]) state.noteUi.shenlun[key] = { open: false, mode: 'preview' };
      return state.noteUi.shenlun[key];
    }
    return state.noteUi[host];
  }

  function renderNoteWidgetHtml(id, host, placeholderText) {
    const noteVal = store.notes[id] || '';
    const hasNote = !!noteVal.trim();
    const ui = getNoteUi(host, id);

    if (!ui.open) {
      return `<div class="note-widget" data-note-widget="${esc(id)}" data-note-host="${esc(host)}">
        <div class="note-bar">
          <div class="note-bar-left">
            <span class="note-bar-title"><svg class="icon"><use href="#i-note"/></svg>我的笔记 / AI 解析</span>
            <span class="note-bar-hint">${hasNote ? `已记录 ${noteVal.length} 字 · ${esc(formatNoteStatus(id))}` : '直接粘贴 Gemini / ChatGPT 解析，自动离线渲染 Markdown 与 LaTeX 公式'}</span>
          </div>
          <div class="note-bar-actions">
            ${hasNote ? `<button type="button" class="note-mini-btn primary" data-note-expand="1"><svg class="icon"><use href="#i-eye"/></svg>展开笔记</button>` : ''}
            <button type="button" class="note-mini-btn ${hasNote ? '' : 'primary'}" data-note-paste="1"><svg class="icon"><use href="#i-paste"/></svg>${hasNote ? '追加粘贴' : '一键粘贴 AI 解析'}</button>
            <button type="button" class="note-mini-btn" data-note-start="1"><svg class="icon"><use href="#i-edit"/></svg>${hasNote ? '编辑' : '手写笔记'}</button>
          </div>
        </div>
      </div>`;
    }

    const ph = placeholderText || '直接粘贴 AI 给出的速解思路或易错复盘...\n\n支持完整 Markdown（标题、表格、加粗、列表、Callout）与 LaTeX 公式：\n• 行内公式：$r = \\frac{B-A}{A}$\n• 块级公式：$$\\Delta = \\frac{A}{1+r}\\cdot r$$';
    let bodyHtml = '';
    if (ui.mode === 'preview') {
      bodyHtml = hasNote
        ? `<div class="note-preview md-body" data-note-preview title="双击编辑">${renderMd(noteVal)}</div>`
        : `<div class="note-preview-empty">暂无笔记 · 点击上方「粘贴」或切换「编辑 / 分屏」开始记录</div>`;
    } else if (ui.mode === 'edit') {
      bodyHtml = `<div class="note-editor-wrap"><textarea class="note-editor" data-note-editor placeholder="${esc(ph)}">${esc(noteVal)}</textarea></div>
        <div class="note-foot"><span>支持 Markdown + LaTeX · ⌘/Ctrl + Enter 完成预览 · 自动保存</span>
        <button type="button" class="note-mini-btn primary" data-note-mode="preview"><svg class="icon"><use href="#i-eye"/></svg>完成并预览</button></div>`;
    } else {
      bodyHtml = `<div class="note-split">
          <div class="note-split-pane"><div class="note-pane-label">Markdown / LaTeX 源码</div><textarea class="note-editor" data-note-editor placeholder="${esc(ph)}">${esc(noteVal)}</textarea></div>
          <div class="note-split-pane"><div class="note-pane-label">实时渲染预览</div><div class="note-preview md-body" data-note-preview>${hasNote ? renderMd(noteVal) : '<div class="note-preview-empty">在左侧输入或粘贴，右侧实时渲染...</div>'}</div></div>
        </div>
        <div class="note-foot"><span>支持 Markdown + LaTeX · ⌘/Ctrl + Enter 全宽预览 · 自动保存</span>
        <button type="button" class="note-mini-btn primary" data-note-mode="preview"><svg class="icon"><use href="#i-eye"/></svg>全宽预览</button></div>`;
    }

    return `<div class="note-widget" data-note-widget="${esc(id)}" data-note-host="${esc(host)}">
      <div class="note-card">
        <div class="note-head">
          <div class="note-head-left">
            <span class="note-head-title"><svg class="icon"><use href="#i-note"/></svg>我的笔记 / AI 解析</span>
            <span class="note-save-status" data-note-status>${esc(formatNoteStatus(id))}</span>
          </div>
          <div class="note-head-right">
            <div class="note-mode-tabs">
              <button type="button" class="${ui.mode === 'preview' ? 'active' : ''}" data-note-mode="preview"><svg class="icon"><use href="#i-eye"/></svg>预览</button>
              <button type="button" class="${ui.mode === 'edit' ? 'active' : ''}" data-note-mode="edit"><svg class="icon"><use href="#i-edit"/></svg>编辑</button>
              <button type="button" class="${ui.mode === 'split' ? 'active' : ''}" data-note-mode="split"><svg class="icon"><use href="#i-split"/></svg>分屏</button>
            </div>
            <button type="button" class="note-icon-btn" data-note-paste="1"><svg class="icon"><use href="#i-paste"/></svg>粘贴</button>
            ${hasNote ? `<button type="button" class="note-icon-btn" data-note-copy="1"><svg class="icon"><use href="#i-copy"/></svg>复制</button>` : ''}
            ${hasNote ? `<button type="button" class="note-icon-btn danger" data-note-clear="1"><svg class="icon"><use href="#i-trash"/></svg></button>` : ''}
            <button type="button" class="note-icon-btn" data-note-collapse="1">收起</button>
          </div>
        </div>
        ${bodyHtml}
      </div>
    </div>`;
  }

  function bindNoteWidgetEvents(container, rerenderFn) {
    if (!container) return;
    container.querySelectorAll('[data-note-widget]').forEach(widget => {
      const id = widget.getAttribute('data-note-widget');
      const host = widget.getAttribute('data-note-host');
      const ui = getNoteUi(host, id);

      widget.querySelector('[data-note-expand]')?.addEventListener('click', () => {
        ui.open = true; ui.mode = 'preview'; rerenderFn();
      });
      widget.querySelector('[data-note-start]')?.addEventListener('click', () => {
        ui.open = true; ui.mode = 'split'; rerenderFn();
      });
      widget.querySelector('[data-note-collapse]')?.addEventListener('click', () => {
        ui.open = false; rerenderFn();
      });
      widget.querySelectorAll('[data-note-mode]').forEach(btn => {
        btn.addEventListener('click', () => {
          ui.open = true; ui.mode = btn.getAttribute('data-note-mode'); rerenderFn();
        });
      });
      widget.querySelector('[data-note-paste]')?.addEventListener('click', async () => {
        try {
          const clip = (await navigator.clipboard.readText()).trim();
          if (!clip) { showToast('剪贴板为空'); return; }
          const cur = (store.notes[id] || '').trim();
          store.notes[id] = cur ? `${cur}\n\n---\n\n${clip}` : clip;
          store.noteTimes[id] = new Date().toISOString();
          saveStore();
          ui.open = true; ui.mode = 'preview';
          showToast(cur ? '已追加粘贴 AI 解析' : '已粘贴并离线渲染 AI 解析');
          rerenderFn();
        } catch {
          ui.open = true; ui.mode = 'split';
          rerenderFn();
          showToast('请直接在编辑框按 ⌘V / Ctrl+V 粘贴');
        }
      });
      widget.querySelector('[data-note-copy]')?.addEventListener('click', () => {
        copyText(store.notes[id] || '', '已复制笔记 Markdown 源码');
      });
      widget.querySelector('[data-note-clear]')?.addEventListener('click', () => {
        if (!confirm('确认清空本题笔记？')) return;
        delete store.notes[id];
        delete store.noteTimes[id];
        saveStore();
        rerenderFn();
      });
      const preview = widget.querySelector('[data-note-preview]');
      if (preview && ui.mode === 'preview') {
        preview.addEventListener('dblclick', () => { ui.mode = 'split'; rerenderFn(); });
      }
      const editor = widget.querySelector('[data-note-editor]');
      if (editor) {
        editor.addEventListener('input', () => {
          store.notes[id] = editor.value;
          store.noteTimes[id] = new Date().toISOString();
          saveStore();
          const st = widget.querySelector('[data-note-status]');
          if (st) st.textContent = formatNoteStatus(id);
          const pv = widget.querySelector('[data-note-preview]');
          if (pv) {
            pv.innerHTML = editor.value.trim() ? renderMd(editor.value) : '<div class="note-preview-empty">实时渲染预览...</div>';
            hydrateMath(pv);
          }
        });
        editor.addEventListener('keydown', e => {
          if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
            e.preventDefault();
            ui.mode = 'preview';
            rerenderFn();
          }
        });
      }
    });
  }

  /* ================= SIDEBAR & TOPBAR ================= */
  function updateDiskSyncPill() {
    const pill = document.getElementById('diskSyncPill');
    if (!pill || !window.GWY_DISK) return;
    if (window.GWY_DISK.online) {
      const kb = (window.GWY_DISK.diskBytes / 1024).toFixed(1);
      if (window.GWY_DISK.syncError) {
        pill.classList.add('offline');
        pill.textContent = `🔴 落盘失败 (${window.GWY_DISK.syncError})`;
        pill.title = `同步异常：${window.GWY_DISK.syncError}（点击检查数据与备份）`;
      } else if (window.GWY_DISK.syncing) {
        pill.classList.remove('offline');
        pill.textContent = `🟡 正在同步落盘...`;
        pill.title = `正在写入 Obsidian：${window.GWY_DISK.storeDir}`;
      } else {
        pill.classList.remove('offline');
        pill.textContent = `🟢 本地落盘已同步 (${kb} KB)`;
        pill.title = `自动原子写入 Obsidian：${window.GWY_DISK.storeDir}`;
      }
    } else {
      pill.classList.add('offline');
      pill.textContent = window.GWY_DISK.isFileProtocol ? '⚠️ 离线模式（未落盘）' : '⚪ 仅浏览器保存';
      pill.title = '推荐双击目录内的「启动公考刷题.command」，自动开启 Obsidian 硬盘落盘与每日快照防丢失';
    }
  }

  function updateBadges() {
    updateDiskSyncPill();
    const dueCnt = getDueQuestionIds().length;
    const wb = document.getElementById('wrongNavBadge');
    if (wb) {
      const wrongCnt = XC.questions.filter(q => (!q.isDup) && (store.marks[q.id] === 'bad' || store.marks[q.id] === 'half')).length;
      const showCnt = dueCnt || wrongCnt;
      wb.hidden = showCnt === 0;
      wb.textContent = String(showCnt);
      wb.title = dueCnt ? `今日到期复刷 ${dueCnt} 题` : `待攻克错题/半会 ${wrongCnt} 题`;
    }
    const tb = document.getElementById('topicNavBadge');
    if (tb) tb.textContent = String(XC.meta.topicCount);
    const sb = document.getElementById('slNavBadge');
    if (sb) sb.textContent = String(SL.meta.paperCount);
    const hb = document.getElementById('histNavBadge');
    if (hb) {
      let totLogs = 0;
      for (const arr of Object.values(store.logs)) totLogs += arr.length;
      hb.hidden = totLogs === 0;
      hb.textContent = dueCnt ? `⏰${dueCnt}` : String(totLogs);
    }
  }

  function renderRangeStats() {
    const list = getFilteredQuestions();
    const ids = list.map(q => q.id);
    const acc = computeAccuracy(ids);
    const sc = computeScoreFromMarks(ids);
    const tier = getScoreTier(sc.doneScore100);
    const el = document.getElementById('rangeStats');
    const modeLabel = getScoreMode() === 'weighted' ? '官方加权估分' : '等权折算';
    el.innerHTML = `<span>当前命中 <b>${list.length}</b> 题${state.dedup ? '（已去重）' : '（含同题）'}</span>
      <span>已刷 <b>${acc.done}</b></span>
      ${acc.rate !== null ? `<span>正确率 <b style="color:var(--ok)">${acc.rate}%</b></span>` : ''}
      ${sc.doneScore100 !== null ? `<span class="score-pill ${tier.cls}" title="${modeLabel}：按已刷 ${acc.done} 题折合百分制（答对得该题权重分，错/半会/未答计0分）">估分 <b>${fmtScore(sc.doneScore100)}分</b></span>` : ''}`;
  }

  function renderSidebar() {
    // Module chips
    const baseQs = getFilteredQuestions({ mod: 'all', group: '', topic: '' });
    const modCounts = {};
    for (const q of baseQs) modCounts[q.mod] = (modCounts[q.mod] || 0) + 1;

    const mc = document.getElementById('moduleChips');
    mc.innerHTML = `<button type="button" class="sub-chip ${state.mod === 'all' ? 'active' : ''}" data-mod-pick="all"><span>全部模块</span><small>${baseQs.length}</small></button>` +
      XC.modules.map(m => `
        <button type="button" class="sub-chip ${state.mod === m.id ? 'active' : ''}" data-mod="${m.id}" data-mod-pick="${m.id}">
          <span>${esc(m.short)}</span><small>${modCounts[m.id] || 0}</small>
        </button>`).join('');

    mc.querySelectorAll('[data-mod-pick]').forEach(btn => {
      btn.addEventListener('click', () => {
        const v = btn.getAttribute('data-mod-pick');
        state.mod = (state.mod === v && v !== 'all') ? 'all' : v;
        state.group = '';
        state.topic = '';
        if (state.view === 'topics') state.topicsMod = state.mod;
        renderAll();
      });
    });

    // Reset button visibility
    const hasFilter = state.region !== 'all' || state.mod !== 'all' || state.status !== 'all' || state.group || state.topic || state.search || state.ptype !== 'all';
    document.getElementById('resetFiltersBtn').hidden = !hasFilter;

    // Topic tree
    const treeEl = document.getElementById('topicTree');
    const kw = state.search.trim().toLowerCase();
    const scopedQs = getFilteredQuestions({ mod: 'all', group: '', topic: '', ignoreStatus: true, search: '' });
    const topicHit = {};
    for (const q of scopedQs) {
      for (const tid of q.topicIds) topicHit[tid] = (topicHit[tid] || 0) + 1;
    }

    let shownTopics = 0;
    const htmlParts = [];
    for (const m of XC.modules) {
      if (state.mod !== 'all' && state.mod !== m.id) continue;
      const groups = XC.groups.filter(g => g.mod === m.id);
      const collapsed = state.collapsedMods.has(m.id);
      let modItemsHtml = '';
      let modTotalTopics = 0;

      for (const g of groups) {
        const ts = g.topicIds.map(tid => TOPIC_MAP[tid]).filter(t => {
          if (!t || t.isFormat) return false;
          const cnt = topicHit[t.id] || 0;
          if (!cnt) return false;
          if (kw && !t.name.toLowerCase().includes(kw) && !g.name.toLowerCase().includes(kw)) return false;
          return true;
        });
        if (!ts.length) continue;
        modTotalTopics += ts.length;
        shownTopics += ts.length;

        const grpCnt = scopedQs.filter(q => q.mod === m.id && q.groups.includes(g.name)).length;
        modItemsHtml += `<div class="tt-grp-label">
          <span>${esc(g.name)} (${grpCnt})</span>
          <button type="button" class="tt-grp-drill" data-drill-group="${esc(m.id)}||${esc(g.name)}" title="直接开刷该专题历年真题">⚡直刷</button>
        </div>`;

        for (const t of ts) {
          const cnt = topicHit[t.id] || 0;
          const act = state.topic === t.id ? 'active' : '';
          modItemsHtml += `<div class="tt-item ${act}" data-mod="${m.id}">
            <button type="button" class="tt-item-name" data-pick-topic="${esc(t.id)}" title="${esc(t.name)}">${esc(t.name)}</button>
            <span class="tt-item-cnt">${cnt}</span>
            <button type="button" class="tt-item-zap" data-drill-topic="${esc(t.id)}" title="立即开刷该考点历年真题">⚡</button>
          </div>`;
        }
      }

      if (!modTotalTopics) continue;
      htmlParts.push(`<div class="tt-mod" data-mod="${m.id}">
        <button type="button" class="tt-mod-head" data-toggle-mod="${m.id}">
          <span>${collapsed ? '▸' : '▾'} ${esc(m.name)}</span>
          <small>${modTotalTopics} 考点</small>
        </button>
        ${collapsed ? '' : `<div class="tt-mod-list">${modItemsHtml}</div>`}
      </div>`);
    }

    document.getElementById('topicCountLabel').textContent = String(shownTopics);
    treeEl.innerHTML = htmlParts.join('') || '<div style="padding:14px;text-align:center;color:var(--muted);font-size:12px">当前筛选下无匹配考点</div>';

    treeEl.querySelectorAll('[data-toggle-mod]').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-toggle-mod');
        if (state.collapsedMods.has(id)) state.collapsedMods.delete(id);
        else state.collapsedMods.add(id);
        renderSidebar();
      });
    });
    treeEl.querySelectorAll('[data-pick-topic]').forEach(btn => {
      btn.addEventListener('click', () => {
        const tid = btn.getAttribute('data-pick-topic');
        state.topic = state.topic === tid ? '' : tid;
        state.group = '';
        if (state.topic && state.view === 'topics') state.view = 'list';
        syncViewNav();
        renderAll();
      });
    });
    treeEl.querySelectorAll('[data-drill-topic]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        startTopicDrill(btn.getAttribute('data-drill-topic'), false);
      });
    });
    treeEl.querySelectorAll('[data-drill-group]').forEach(btn => {
      btn.addEventListener('click', e => {
        e.stopPropagation();
        const [mid, gname] = btn.getAttribute('data-drill-group').split('||');
        startGroupDrill(mid, gname, false);
      });
    });
  }

  /* ================= VIEW 1: 考点分布 & 专项直刷 ================= */
  function startTopicDrill(tid, onlyTodoOrWrong, yearFilter) {
    const t = TOPIC_MAP[tid];
    if (!t) return;
    let qs = getFilteredQuestions({
      mod: t.mod, group: '', topic: tid, ignoreStatus: true, search: '',
      yearStart: yearFilter ? yearFilter : state.yearStart,
      yearEnd: yearFilter ? yearFilter : state.yearEnd,
    });
    if (onlyTodoOrWrong) {
      qs = qs.filter(q => !store.marks[q.id] || store.marks[q.id] === 'bad' || store.marks[q.id] === 'half');
    }
    if (!qs.length) {
      showToast(onlyTodoOrWrong ? '该考点已全部刷对，无需补刷！' : '当前年份/卷型范围内无该考点题目');
      return;
    }
    const label = `${MOD_MAP[t.mod].short} · ${t.name}${yearFilter ? ` (${yearFilter}年)` : ''}${onlyTodoOrWrong ? ' [未做/错题]' : ''}`;
    startQuizSession(label, qs.map(q => q.id), state.lobbyMode, state.lobbyShuffle);
  }

  function startGroupDrill(mid, gname, onlyTodoOrWrong, yearFilter) {
    let qs = getFilteredQuestions({
      mod: mid, group: gname, topic: '', ignoreStatus: true, search: '',
      yearStart: yearFilter ? yearFilter : state.yearStart,
      yearEnd: yearFilter ? yearFilter : state.yearEnd,
    });
    if (onlyTodoOrWrong) {
      qs = qs.filter(q => !store.marks[q.id] || store.marks[q.id] === 'bad' || store.marks[q.id] === 'half');
    }
    if (!qs.length) {
      showToast(onlyTodoOrWrong ? '该专题已全部刷对！' : '当前范围内无题目');
      return;
    }
    const label = `${MOD_MAP[mid].short} · ${gname}${yearFilter ? ` (${yearFilter}年)` : ''}${onlyTodoOrWrong ? ' [未做/错题]' : ''}`;
    startQuizSession(label, qs.map(q => q.id), state.lobbyMode, state.lobbyShuffle);
  }

  function renderTopicsView() {
    const pane = document.getElementById('view-topics');
    const scopedQs = getFilteredQuestions({ mod: 'all', group: '', topic: '', ignoreStatus: true, search: '' });
    const scopedIds = scopedQs.map(q => q.id);
    const scopedAcc = computeAccuracy(scopedIds);
    const scopedSc = computeScoreFromMarks(scopedIds);
    const scopedTier = getScoreTier(scopedSc.doneScore100);
    const years = XC.meta.years.filter(y => y >= state.yearStart && y <= state.yearEnd);

    // Precompute per-topic & per-group scoped IDs
    const topicIdsMap = {};
    const topicYearMap = {};
    const groupIdsMap = {};
    const groupYearMap = {};
    for (const q of scopedQs) {
      for (const tid of q.topicIds) {
        if (!topicIdsMap[tid]) { topicIdsMap[tid] = []; topicYearMap[tid] = {}; }
        topicIdsMap[tid].push(q.id);
        topicYearMap[tid][q.year] = (topicYearMap[tid][q.year] || 0) + 1;
      }
      for (const g of q.groups) {
        const gk = `${q.mod}::${g}`;
        if (!groupIdsMap[gk]) { groupIdsMap[gk] = []; groupYearMap[gk] = {}; }
        groupIdsMap[gk].push(q.id);
        groupYearMap[gk][q.year] = (groupYearMap[gk][q.year] || 0) + 1;
      }
    }

    const activeMod = state.topicsMod;
    const tkw = state.topicsSearch.trim().toLowerCase();

    const rText = regionLabel(state.region);
    let html = `
      <div class="section-head">
        <div>
          <h2>${esc(rText)}行测考点分布全景 & 一键直刷</h2>
          <div class="section-sub">覆盖 ${state.yearStart}–${state.yearEnd} 年（${state.dedup ? '已自动合并跨卷重题' : '显示全卷原始题量'}）· 顶部可随时切换「全部 / 国考 / 广东 / 深圳」考区，点击任意考点或热力图格子即可直刷</div>
        </div>
        <button type="button" class="btn primary" id="drillAllScopedBtn"><svg class="icon"><use href="#i-zap"/></svg>开刷当前筛选全部 (${scopedQs.length}题)</button>
      </div>

      <div class="kpi-grid">
        <div class="kpi-card"><div class="k-label">当前范围行测题量</div><div class="k-val">${scopedQs.length}</div><div class="k-sub">${state.dedup ? `全库原始 ${XC.meta.totalQuestions} 题` : '已关闭同题去重'}</div></div>
        <div class="kpi-card"><div class="k-label">已刷进度</div><div class="k-val">${scopedAcc.done} <span style="font-size:14px;color:var(--muted)">/ ${scopedAcc.total}</span></div><div class="k-sub">${scopedAcc.total ? Math.round((scopedAcc.done / scopedAcc.total) * 100) : 0}% 完成率 · ${XC.meta.topicCount} 细分考点</div></div>
        <div class="kpi-card"><div class="k-label">当前范围正确率</div><div class="k-val" style="color:var(--ok)">${scopedAcc.rate !== null ? scopedAcc.rate + '%' : '—'}</div><div class="k-sub">会 ${scopedAcc.ok} · 半会 ${scopedAcc.half} · 不会 ${scopedAcc.bad}</div></div>
        <div class="kpi-card"><div class="k-label">折合行测估分（${getScoreMode() === 'weighted' ? '加权' : '等权'}）</div><div class="k-val" style="color:${scopedTier.color}">${scopedSc.doneScore100 !== null ? fmtScore(scopedSc.doneScore100) + '<span style="font-size:13px;font-weight:700">分</span>' : '—'}</div><div class="k-sub">${scopedSc.done ? `${scopedTier.label} · 按已刷 ${scopedSc.done} 题折算` : '开始做题后自动判分'}</div></div>
      </div>

      <div class="topics-toolbar">
        <div class="mod-tabs">
          <button type="button" class="mod-tab ${activeMod === 'all' ? 'active' : ''}" data-tmod="all">全部模块</button>
          ${XC.modules.map(m => `<button type="button" class="mod-tab ${activeMod === m.id ? 'active' : ''}" data-mod="${m.id}" data-tmod="${m.id}">${esc(m.short)}</button>`).join('')}
        </div>
        <div class="topics-tools-right">
          <input id="topicsSearchInp" type="search" value="${esc(state.topicsSearch)}" placeholder="筛选专题 / 考点名称..." style="padding:5px 10px;border-radius:8px;border:1px solid var(--line-strong);background:var(--soft);font-size:12px;width:165px">
          <div class="seg-ctrl">
            <button type="button" class="${state.topicsViewMode === 'cards' ? 'active' : ''}" data-tvmode="cards">专题卡片直刷</button>
            <button type="button" class="${state.topicsViewMode === 'heatmap' ? 'active' : ''}" data-tvmode="heatmap">历年考频热力图</button>
          </div>
          ${state.topicsViewMode === 'cards' ? `
            <select id="topicsSortSel" style="padding:4px 8px;border-radius:8px;border:1px solid var(--line-strong);background:var(--soft);font-size:12px;font-weight:600">
              <option value="count" ${state.topicsSort === 'count' ? 'selected' : ''}>按题量排序</option>
              <option value="r5" ${state.topicsSort === 'r5' ? 'selected' : ''}>按近5年高频</option>
              <option value="weak" ${state.topicsSort === 'weak' ? 'selected' : ''}>按薄弱优先</option>
            </select>
          ` : `
            <div class="seg-ctrl">
              <button type="button" class="${state.topicsHmLevel === 'group' ? 'active' : ''}" data-hmlevel="group">按 32 专题</button>
              <button type="button" class="${state.topicsHmLevel === 'topic' ? 'active' : ''}" data-hmlevel="topic">按细分考点</button>
            </div>
          `}
        </div>
      </div>
    `;

    if (state.topicsViewMode === 'cards') {
      const modsToShow = activeMod === 'all' ? XC.modules : XC.modules.filter(m => m.id === activeMod);
      let blocksHtml = '';

      for (const m of modsToShow) {
        const grps = XC.groups.filter(g => g.mod === m.id);
        for (const g of grps) {
          const gIds = groupIdsMap[g.id] || [];
          if (!gIds.length) continue;
          let ts = g.topicIds.map(tid => TOPIC_MAP[tid]).filter(t => t && !t.isFormat && (topicIdsMap[t.id]?.length || 0) > 0);
          if (tkw) {
            const gMatch = g.name.toLowerCase().includes(tkw) || m.name.toLowerCase().includes(tkw);
            if (!gMatch) ts = ts.filter(t => t.name.toLowerCase().includes(tkw));
          }
          if (!ts.length) continue;

          ts.sort((a, b) => {
            const aIds = topicIdsMap[a.id] || [], bIds = topicIdsMap[b.id] || [];
            if (state.topicsSort === 'r5') {
              const ar = years.filter(y => y >= 2022).reduce((s, y) => s + (topicYearMap[a.id]?.[y] || 0), 0);
              const br = years.filter(y => y >= 2022).reduce((s, y) => s + (topicYearMap[b.id]?.[y] || 0), 0);
              return br - ar || bIds.length - aIds.length;
            }
            if (state.topicsSort === 'weak') {
              const aa = computeAccuracy(aIds), ba = computeAccuracy(bIds);
              const as = aa.rate === null ? 999 : aa.rate;
              const bs = ba.rate === null ? 999 : ba.rate;
              return as - bs || bIds.length - aIds.length;
            }
            return bIds.length - aIds.length;
          });

          const gAcc = computeAccuracy(gIds);
          const gR5 = years.filter(y => y >= 2022).reduce((s, y) => s + (groupYearMap[g.id]?.[y] || 0), 0);

          blocksHtml += `<div class="group-block" data-mod="${m.id}">
            <div class="group-head">
              <div class="group-title">
                <span class="tag mod">${esc(m.short)}</span>
                <span>${esc(g.name)}</span>
                <span class="tag">${gIds.length} 题</span>
                <span class="tag">近5年 ${gR5} 题</span>
                ${gAcc.done ? `<span class="tag ${gAcc.rate >= 80 ? 'ok' : gAcc.rate >= 60 ? 'half' : 'bad'}">已刷 ${gAcc.done} · ${gAcc.rate}%</span>` : ''}
              </div>
              <div class="group-actions">
                <button type="button" class="btn xs" data-list-group="${esc(m.id)}||${esc(g.name)}">查看清单</button>
                <button type="button" class="btn xs soft" data-drill-group-todo="${esc(m.id)}||${esc(g.name)}">只刷未做/错题</button>
                <button type="button" class="btn xs primary" data-drill-group="${esc(m.id)}||${esc(g.name)}"><svg class="icon"><use href="#i-zap"/></svg>直刷本专题</button>
              </div>
            </div>
            <div class="topic-cards-grid">
              ${ts.map(t => {
                const ids = topicIdsMap[t.id] || [];
                const ym = topicYearMap[t.id] || {};
                const acc = computeAccuracy(ids);
                const r5 = years.filter(y => y >= 2022).reduce((s, y) => s + (ym[y] || 0), 0);
                const maxY = Math.max(1, ...years.map(y => ym[y] || 0));
                const spark = years.map(y => {
                  const c = ym[y] || 0;
                  const h = c ? Math.max(22, Math.round((c / maxY) * 100)) : 12;
                  return `<span class="spark-bar ${c ? 'nz' : ''} ${y >= 2022 ? 'r5' : ''}" style="height:${h}%" title="${y}年：${c}题"></span>`;
                }).join('');
                const pct = acc.total ? Math.round((acc.done / acc.total) * 100) : 0;
                return `<div class="topic-card" data-mod="${m.id}">
                  <div class="tc-top">
                    <span class="tc-name" data-list-topic="${esc(t.id)}">${esc(t.name)}</span>
                    <span class="tc-badge">${ids.length} 题</span>
                  </div>
                  <div class="tc-meta">
                    <span>近5年 <b>${r5}</b></span>
                    <span>已刷 <b>${acc.done}/${acc.total}</b></span>
                    ${acc.rate !== null ? `<span>正确率 <b style="color:${acc.rate >= 80 ? 'var(--ok)' : acc.rate >= 60 ? 'var(--half)' : 'var(--bad)'}">${acc.rate}%</b></span>` : '<span>未开刷</span>'}
                  </div>
                  <div class="spark-bars">${spark}</div>
                  <div class="tc-prog"><span style="width:${pct}%"></span></div>
                  <div class="tc-foot">
                    <button type="button" class="btn xs primary" data-drill-topic="${esc(t.id)}"><svg class="icon"><use href="#i-zap"/></svg>直刷历年 (${ids.length})</button>
                    <button type="button" class="btn xs" data-drill-topic-todo="${esc(t.id)}">补刷未对</button>
                  </div>
                </div>`;
              }).join('')}
            </div>
          </div>`;
        }
      }
      html += blocksHtml || '<div class="card" style="text-align:center;color:var(--muted);padding:32px">当前筛选下没有匹配的考点</div>';
    } else {
      // Heatmap mode
      const rows = [];
      if (state.topicsHmLevel === 'group') {
        for (const g of XC.groups) {
          if (activeMod !== 'all' && g.mod !== activeMod) continue;
          const ids = groupIdsMap[g.id] || [];
          if (!ids.length) continue;
          if (tkw && !g.name.toLowerCase().includes(tkw) && !MOD_MAP[g.mod].name.toLowerCase().includes(tkw)) continue;
          rows.push({ kind: 'group', id: g.id, mod: g.mod, name: g.name, total: ids.length, ym: groupYearMap[g.id] || {} });
        }
      } else {
        for (const t of XC.topics) {
          if (t.isFormat) continue;
          if (activeMod !== 'all' && t.mod !== activeMod) continue;
          const ids = topicIdsMap[t.id] || [];
          if (!ids.length) continue;
          if (tkw && !t.name.toLowerCase().includes(tkw) && !t.group.toLowerCase().includes(tkw)) continue;
          rows.push({ kind: 'topic', id: t.id, mod: t.mod, name: t.name, group: t.group, total: ids.length, ym: topicYearMap[t.id] || {} });
        }
      }
      const maxCell = Math.max(1, ...rows.flatMap(r => years.map(y => r.ym[y] || 0)));
      html += `<div class="heatmap-wrap">
        <table class="hm-table">
          <thead><tr>
            <th class="hm-sticky">${state.topicsHmLevel === 'group' ? '二级专题' : '精准细分考点'}（共 ${rows.length} 项）</th>
            <th>合计</th>
            ${years.map(y => `<th>${String(y).slice(2)}</th>`).join('')}
            <th>操作</th>
          </tr></thead>
          <tbody>
            ${rows.map(r => `
              <tr data-mod="${r.mod}">
                <td class="hm-sticky"><span class="tag mod" style="margin-right:6px;padding:1px 6px;font-size:10.5px">${esc(MOD_MAP[r.mod].short)}</span><b>${esc(r.name)}</b></td>
                <td style="font-family:var(--mono);font-weight:800">${r.total}</td>
                ${years.map(y => {
                  const c = r.ym[y] || 0;
                  if (!c) return `<td class="hm-cell zero">·</td>`;
                  const alpha = (0.18 + 0.72 * Math.min(1, c / Math.max(3, maxCell * 0.65))).toFixed(2);
                  return `<td class="hm-cell" style="background:color-mix(in srgb, var(--m-c) ${Math.round(alpha * 55)}%, transparent);color:var(--ink)" data-hm-click="${r.kind}||${esc(r.mod)}||${esc(r.id)}||${esc(r.name)}||${y}" title="${r.name} · ${y}年：${c}题（点击直刷）">${c}</td>`;
                }).join('')}
                <td><button type="button" class="btn xs soft" data-hm-drill="${r.kind}||${esc(r.mod)}||${esc(r.id)}||${esc(r.name)}">⚡刷</button></td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>`;
    }

    pane.innerHTML = html;

    pane.querySelector('#drillAllScopedBtn')?.addEventListener('click', () => {
      if (!scopedQs.length) return;
      startQuizSession(`国考行测筛选 (${state.yearStart}–${state.yearEnd})`, scopedQs.map(q => q.id), state.lobbyMode, state.lobbyShuffle);
    });
    pane.querySelectorAll('[data-tmod]').forEach(btn => {
      btn.addEventListener('click', () => { state.topicsMod = btn.getAttribute('data-tmod'); renderTopicsView(); });
    });
    pane.querySelectorAll('[data-tvmode]').forEach(btn => {
      btn.addEventListener('click', () => { state.topicsViewMode = btn.getAttribute('data-tvmode'); renderTopicsView(); });
    });
    pane.querySelectorAll('[data-hmlevel]').forEach(btn => {
      btn.addEventListener('click', () => { state.topicsHmLevel = btn.getAttribute('data-hmlevel'); renderTopicsView(); });
    });
    pane.querySelector('#topicsSortSel')?.addEventListener('change', e => {
      state.topicsSort = e.target.value; renderTopicsView();
    });
    const tsInp = pane.querySelector('#topicsSearchInp');
    if (tsInp) {
      tsInp.addEventListener('input', e => {
        state.topicsSearch = e.target.value;
        const pos = e.target.selectionStart;
        renderTopicsView();
        const nextInp = document.getElementById('topicsSearchInp');
        if (nextInp) { nextInp.focus(); nextInp.setSelectionRange(pos, pos); }
      });
    }

    pane.querySelectorAll('[data-drill-topic]').forEach(b => b.addEventListener('click', () => startTopicDrill(b.getAttribute('data-drill-topic'), false)));
    pane.querySelectorAll('[data-drill-topic-todo]').forEach(b => b.addEventListener('click', () => startTopicDrill(b.getAttribute('data-drill-topic-todo'), true)));
    pane.querySelectorAll('[data-drill-group]').forEach(b => b.addEventListener('click', () => {
      const [mid, gn] = b.getAttribute('data-drill-group').split('||'); startGroupDrill(mid, gn, false);
    }));
    pane.querySelectorAll('[data-drill-group-todo]').forEach(b => b.addEventListener('click', () => {
      const [mid, gn] = b.getAttribute('data-drill-group-todo').split('||'); startGroupDrill(mid, gn, true);
    }));
    pane.querySelectorAll('[data-list-topic]').forEach(b => b.addEventListener('click', () => {
      const tid = b.getAttribute('data-list-topic');
      state.topic = tid; state.group = ''; state.mod = TOPIC_MAP[tid]?.mod || 'all';
      state.view = 'list'; syncViewNav(); renderAll();
    }));
    pane.querySelectorAll('[data-list-group]').forEach(b => b.addEventListener('click', () => {
      const [mid, gn] = b.getAttribute('data-list-group').split('||');
      state.mod = mid; state.group = gn; state.topic = '';
      state.view = 'list'; syncViewNav(); renderAll();
    }));
    pane.querySelectorAll('[data-hm-click]').forEach(td => td.addEventListener('click', () => {
      const [kind, mid, id, name, y] = td.getAttribute('data-hm-click').split('||');
      if (kind === 'group') startGroupDrill(mid, name, false, Number(y));
      else startTopicDrill(id, false, Number(y));
    }));
    pane.querySelectorAll('[data-hm-drill]').forEach(b => b.addEventListener('click', () => {
      const [kind, mid, id, name] = b.getAttribute('data-hm-drill').split('||');
      if (kind === 'group') startGroupDrill(mid, name, false);
      else startTopicDrill(id, false);
    }));
  }

  /* ================= VIEW 2: 试卷墙 ================= */
  function renderWallView() {
    const pane = document.getElementById('view-wall');
    const matchedIds = new Set(getFilteredQuestions({ dedup: false }).map(q => q.id));
    const papers = XC.papers.filter(p =>
      (state.region === 'all' || p.region === state.region) &&
      p.year >= state.yearStart && p.year <= state.yearEnd && (state.ptype === 'all' || p.ptype === state.ptype)
    );

    const qsByPaper = {};
    for (const q of XC.questions) {
      if (!qsByPaper[q.paperId]) qsByPaper[q.paperId] = [];
      qsByPaper[q.paperId].push(q);
    }

    const legend = XC.modules.map(m => `<span class="tag mod" data-mod="${m.id}">${esc(m.short)}</span>`).join('');
    pane.innerHTML = `
      <div class="section-head">
        <div>
          <h2>${esc(regionLabel(state.region))}行测全景试卷墙（${papers.length} 套）</h2>
          <div class="section-sub">每格按 7 大高区分度浅底色划分模块，选中/命中时切换为饱和高亮；底部 3 格色条实时显示「三连绿」掌握进度，满 3 绿右上角亮 ✓</div>
        </div>
        <div class="wall-legend">
          ${legend}
          <label style="font-size:12px;color:var(--muted);margin-left:8px">格高 <input type="range" id="cellHRange" min="22" max="36" value="${Math.max(24, store.prefs.cellH || 28)}" style="width:70px;vertical-align:middle"></label>
        </div>
      </div>
      <div class="wall-container" style="--cell-h:${Math.max(24, store.prefs.cellH || 28)}px">
        ${papers.map(p => {
          const pqs = qsByPaper[p.id] || [];
          const pIds = pqs.map(q => q.id);
          const acc = computeAccuracy(pIds);
          const pWrongIds = pIds.filter(id => store.marks[id] === 'bad' || store.marks[id] === 'half');
          const pSc = acc.done ? computeScoreFromMarks(pIds) : null;
          const isAllDone = pSc && acc.done >= p.qCount;
          const pTier = pSc ? getScoreTier(isAllDone ? pSc.earned : pSc.doneScore100) : null;
          return `<div class="wall-row">
            <div class="wall-paper-meta">
              <div class="wall-paper-title">
                <span class="tag" style="padding:1px 5px;font-size:10.5px">${esc(p.region)}</span>
                <span>${p.year} ${esc(p.ptype)}</span>
              </div>
              <div class="wall-paper-sub">
                <span>${p.qCount}题 · ${getPaperTimeLimitMin(p)}分</span>
                ${acc.done ? `<span style="color:var(--ok)">${acc.done}刷 ${acc.rate}%</span>` : '<span>未刷</span>'}
                <button type="button" class="btn xs soft" data-start-paper="${esc(p.id)}">整卷刷</button>
                ${pWrongIds.length ? `<button type="button" class="btn xs bad" data-wall-exp-wrong="${esc(p.id)}" title="导出本卷 ${pWrongIds.length} 道错题/半会题为 Markdown">📥 错题(${pWrongIds.length})</button>` : ''}
              </div>
              ${pSc ? `<div class="wall-paper-score" title="${isAllDone ? '整卷已完成，按本卷100分加权判分' : `已刷 ${acc.done}/${p.qCount} 题，卷面实得 ${fmtScore(pSc.earned)} 分；若保持当前正确率整卷折合 ${fmtScore(pSc.doneScore100)} 分`}">
                <span class="score-pill sm ${pTier.cls}">${isAllDone ? `得分 ${fmtScore(pSc.earned)}分` : `实得 ${fmtScore(pSc.earned)}分 · 折合 ${fmtScore(pSc.doneScore100)}分`}</span>
              </div>` : ''}
            </div>
            <div class="wall-cells">
              ${pqs.map(q => {
                const hasSpecificFilter = !!(state.topic || state.group || state.search.trim() || state.status !== 'all');
                const isMatch = matchedIds.has(q.id);
                const hideDup = state.dedup && q.isDup;
                const isSelected = state.drawerId === q.id;
                const cls = [
                  'q-cell',
                  !isMatch ? 'dim' : (hasSpecificFilter ? 'hit' : ''),
                  isSelected ? 'selected' : '',
                  hideDup ? 'dup-cell' : '',
                ].filter(Boolean).join(' ');
                return `<button type="button" class="${cls}" data-mod="${q.mod}" data-open-q="${esc(q.id)}">${q.qnum}${store.favs[q.id] ? '<span class="cell-star">★</span>' : ''}${store.notes[q.id]?.trim() && !store.favs[q.id] ? '<span class="cell-dot"></span>' : ''}${cellStreakBarHtml(q.id)}</button>`;
              }).join('')}
            </div>
          </div>`;
        }).join('') || '<div style="padding:32px;text-align:center;color:var(--muted)">当前范围下无试卷</div>'}
      </div>`;

    pane.querySelector('#cellHRange')?.addEventListener('input', e => {
      store.prefs.cellH = Number(e.target.value);
      saveStore();
      pane.querySelector('.wall-container').style.setProperty('--cell-h', `${store.prefs.cellH}px`);
    });
    pane.querySelectorAll('[data-start-paper]').forEach(b => {
      b.addEventListener('click', () => {
        const pid = b.getAttribute('data-start-paper');
        const p = PAPER_MAP[pid];
        const ids = (qsByPaper[pid] || []).map(q => q.id);
        startQuizSession(`${p.year}年${regionLabel(p.region)}行测（${p.ptype} · 整卷${ids.length}题）`, ids, state.lobbyMode, false, { paper: p });
      });
    });
    pane.querySelectorAll('[data-wall-exp-wrong]').forEach(b => {
      b.addEventListener('click', () => {
        const pid = b.getAttribute('data-wall-exp-wrong');
        const p = PAPER_MAP[pid];
        const pIds = (qsByPaper[pid] || []).map(q => q.id);
        const wIds = pIds.filter(id => store.marks[id] === 'bad' || store.marks[id] === 'half');
        const pSc = computeScoreFromMarks(pIds);
        exportWrongBook({
          title: `${p.year}年${regionLabel(p.region)}行测（${p.ptype}）`,
          qIds: wIds,
          scoreLine: `已刷 ${pSc.done}/${p.qCount} 题 · 实得 ${fmtScore(pSc.earned)} 分`,
          format: 'md',
        });
      });
    });

    const allVisibleIds = papers.flatMap(p => (qsByPaper[p.id] || []).filter(q => matchedIds.has(q.id)).map(q => q.id));
    pane.querySelectorAll('[data-open-q]').forEach(cell => {
      const qid = cell.getAttribute('data-open-q');
      cell.addEventListener('click', () => openDrawer(qid, allVisibleIds));
      cell.addEventListener('mouseenter', e => showHoverTip(qid, e));
      cell.addEventListener('mousemove', moveHoverTip);
      cell.addEventListener('mouseleave', hideHoverTip);
    });
  }

  /* ================= VIEW 3: 题目清单 ================= */
  function renderListView() {
    const pane = document.getElementById('view-list');
    let list = getFilteredQuestions();
    if (state.listSort === 'year-asc') list = [...list].sort((a, b) => a.year - b.year || a.qnum - b.qnum);
    else if (state.listSort === 'img-first') list = [...list].sort((a, b) => (b.hasImg ? 1 : 0) - (a.hasImg ? 1 : 0) || b.year - a.year);

    const slice = list.slice(0, state.listLimit);
    const activeDesc = [
      state.mod !== 'all' ? MOD_MAP[state.mod]?.name : '',
      state.group || '',
      state.topic ? TOPIC_MAP[state.topic]?.name : '',
    ].filter(Boolean).join(' · ') || '全部筛选结果';

    pane.innerHTML = `
      <div class="list-toolbar">
        <div>
          <h2 style="margin:0;font-size:18px">题目清单 · ${esc(activeDesc)}</h2>
          <div class="section-sub">共命中 ${list.length} 道真题${state.dedup ? '（已自动去重）' : ''}</div>
        </div>
        <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
          <select id="listSortSel" style="padding:5px 9px;border-radius:8px;border:1px solid var(--line-strong);background:var(--paper);font-size:12.5px">
            <option value="year-desc" ${state.listSort === 'year-desc' ? 'selected' : ''}>年份从新到旧</option>
            <option value="year-asc" ${state.listSort === 'year-asc' ? 'selected' : ''}>年份从旧到新</option>
            <option value="img-first" ${state.listSort === 'img-first' ? 'selected' : ''}>带图题目优先</option>
          </select>
          <button type="button" class="btn primary" id="drillListBtn" ${!list.length ? 'disabled' : ''}><svg class="icon"><use href="#i-zap"/></svg>一键开刷当前 ${list.length} 题</button>
        </div>
      </div>
      <div class="q-list">
        ${slice.map(q => {
          const mk = store.marks[q.id];
          const mkTag = mk === 'ok' ? '<span class="tag ok">✓ 会</span>' : mk === 'half' ? '<span class="tag half">◐ 半会</span>' : mk === 'bad' ? '<span class="tag bad">✕ 不会</span>' : '';
          return `<article class="q-card" data-mod="${q.mod}" data-open-q="${esc(q.id)}">
            <div class="q-card-head">
              <div class="q-card-left">
                <span class="tag mod">${esc(MOD_MAP[q.mod]?.short)}</span>
                <span class="tag">${esc(q.region)}</span>
                <b>${q.year} ${esc(q.ptype)} · 第 ${q.qnum} 题</b>
                ${q.hasImg ? '<span class="tag">🖼 配图</span>' : ''}
                ${q.matId ? '<span class="tag">📄 材料题</span>' : ''}
                ${q.alsoIn && q.alsoIn.length ? `<span class="tag dup" title="同题还出现于：${esc(q.alsoIn.join('、'))}">同考 ${q.alsoIn.length + 1} 卷</span>` : ''}
                ${mkTag}
                ${store.favs[q.id] ? '<span class="tag">★</span>' : ''}
                ${store.notes[q.id]?.trim() ? '<span class="tag">✎ AI笔记</span>' : ''}
              </div>
              <div style="display:flex;gap:4px;flex-wrap:wrap">${q.rawTopics.slice(0, 3).map(t => `<span class="tag">${esc(t)}</span>`).join('')}</div>
            </div>
            <div class="q-card-stem">${esc(plainSnippet(q.stemMd, 190))}</div>
          </article>`;
        }).join('') || '<div class="card" style="text-align:center;color:var(--muted);padding:32px">当前条件下无匹配真题</div>'}
      </div>
      ${list.length > slice.length ? `<div style="text-align:center;margin-top:16px"><button type="button" class="btn" id="loadMoreBtn">加载更多（剩余 ${list.length - slice.length} 题）</button></div>` : ''}
    `;

    pane.querySelector('#listSortSel')?.addEventListener('change', e => { state.listSort = e.target.value; renderListView(); });
    pane.querySelector('#drillListBtn')?.addEventListener('click', () => {
      startQuizSession(`清单专项：${activeDesc}`, list.map(q => q.id), state.lobbyMode, state.lobbyShuffle);
    });
    pane.querySelector('#loadMoreBtn')?.addEventListener('click', () => { state.listLimit += 60; renderListView(); });
    const ctxIds = list.map(q => q.id);
    pane.querySelectorAll('[data-open-q]').forEach(el => {
      el.addEventListener('click', () => openDrawer(el.getAttribute('data-open-q'), ctxIds));
    });
  }

  /* ================= VIEW 4: 刷题模式 ================= */
  function stopQuizTimer() {
    if (state.quiz && state.quiz.timerHandle) {
      clearInterval(state.quiz.timerHandle);
      state.quiz.timerHandle = null;
    }
  }

  function startQuizSession(title, ids, mode, shuffle, opts = {}) {
    if (!ids || !ids.length) { showToast('没有可开刷的题目'); return; }
    stopQuizTimer();
    let list = [...ids];
    if (shuffle) {
      for (let i = list.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [list[i], list[j]] = [list[j], list[i]];
      }
    }
    let limitSec = 0;
    if (typeof opts.limitSec === 'number') {
      limitSec = Math.max(0, opts.limitSec);
    } else if (opts.paper) {
      limitSec = getPaperTimeLimitMin(opts.paper) * 60;
    } else if (state.lobbyLimitMin === '0') {
      limitSec = 0;
    } else if (Number(state.lobbyLimitMin) > 0) {
      limitSec = Number(state.lobbyLimitMin) * 60;
    } else {
      limitSec = computeRecommendedLimitSec(list);
    }

    const modOrder = [];
    const modSet = new Set();
    const modTargetSecs = {};
    for (const id of list) {
      const q = Q_MAP.get(id);
      if (!q) continue;
      if (!modSet.has(q.mod)) { modSet.add(q.mod); modOrder.push(q.mod); }
      modTargetSecs[q.mod] = (modTargetSecs[q.mod] || 0) + (MODULE_TARGET_SEC[q.mod] || 55);
    }

    state.quiz = {
      title,
      paperId: (opts && opts.paper) ? opts.paper.id : '',
      ids: list,
      idx: 0,
      mode: mode || 'instant',
      picked: {},
      revealed: {},
      qSecs: {},
      submitted: false,
      sec: 0,
      qStartSec: 0,
      limitSec,
      timerDisplay: limitSec > 0 ? 'down' : 'up',
      timerPaused: false,
      hideTimer: false,
      showSheet: true,
      modOrder,
      modTargetSecs,
      warned10: false,
      warnedOver: false,
      timerHandle: null,
    };
    state.quiz.timerHandle = setInterval(() => {
      const qz = state.quiz;
      if (!qz || qz.timerPaused || qz.submitted) return;
      qz.sec++;
      const totalEl = document.getElementById('quizTotalTimer');
      const totalLbl = document.getElementById('quizTotalLabel');
      const timerBox = document.getElementById('quizTimerBox');
      const curEl = document.getElementById('quizCurTimer');
      const curId = qz.ids[qz.idx];
      const curQ = Q_MAP.get(curId);
      const curTarget = (curQ && MODULE_TARGET_SEC[curQ.mod]) || 55;
      const elapsed = (qz.qSecs[curId] || 0) + (qz.sec - qz.qStartSec);

      // Countdown warning & overtime alerts
      if (qz.limitSec > 0) {
        const rem = qz.limitSec - qz.sec;
        if (!qz.warned10 && qz.limitSec >= 1800 && rem <= 600 && rem > 0) {
          qz.warned10 = true;
          playTimerBeep();
          showToast('⏰ 距离考试结束还剩 10 分钟，请注意涂卡与收尾！');
        }
        if (!qz.warnedOver && rem <= 0) {
          qz.warnedOver = true;
          playTimerBeep();
          showToast('🔔 规定时间已到！可立即交卷查看各板块耗时报告');
        }
        if (timerBox) {
          timerBox.classList.toggle('over', rem <= 0);
          timerBox.classList.toggle('warn', rem > 0 && rem <= Math.min(600, Math.round(qz.limitSec * 0.15)));
        }
        if (totalEl && !qz.hideTimer) {
          if (qz.timerDisplay === 'down') {
            if (totalLbl) totalLbl.textContent = rem >= 0 ? '剩' : '超时';
            totalEl.textContent = rem >= 0 ? fmtSec(rem) : `+${fmtSec(-rem)}`;
          } else {
            if (totalLbl) totalLbl.textContent = '总';
            totalEl.textContent = fmtSec(qz.sec);
          }
        }
      } else if (totalEl && !qz.hideTimer) {
        if (totalLbl) totalLbl.textContent = '总';
        totalEl.textContent = fmtSec(qz.sec);
      }

      if (curEl && !qz.hideTimer) {
        curEl.textContent = `${elapsed}s`;
        curEl.classList.toggle('over', elapsed > Math.round(curTarget * 1.25));
        curEl.classList.toggle('warn', elapsed > curTarget && elapsed <= Math.round(curTarget * 1.25));
      }

      // Live update per-module elapsed stopwatch pill for current module
      if (curQ && !qz.hideTimer) {
        const liveMods = getQuizLiveModElapsed(qz);
        const ms = liveMods[curQ.mod];
        const mEl = document.getElementById(`modTimerVal-${curQ.mod}`);
        const pillEl = document.getElementById(`modTimerPill-${curQ.mod}`);
        if (mEl && ms) mEl.textContent = fmtSec(ms.sec);
        if (pillEl && ms) pillEl.classList.toggle('over-pace', ms.sec > ms.targetSec);
      }
    }, 1000);
    state.view = 'quiz';
    syncViewNav();
    renderAll();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function commitCurQuestionTime() {
    const qz = state.quiz;
    if (!qz) return;
    const curId = qz.ids[qz.idx];
    const delta = Math.max(0, qz.sec - qz.qStartSec);
    qz.qSecs[curId] = (qz.qSecs[curId] || 0) + delta;
    qz.qStartSec = qz.sec;
  }

  function quizGo(newIdx) {
    const qz = state.quiz;
    if (!qz) return;
    commitCurQuestionTime();
    qz.idx = Math.max(0, Math.min(qz.ids.length - 1, newIdx));
    qz.qStartSec = qz.sec;
    state.noteUi.quiz.open = false;
    renderQuizView();
  }

  function renderQuizView() {
    const pane = document.getElementById('view-quiz');
    if (!state.quiz) {
      renderQuizLobby(pane);
      return;
    }
    if (state.quiz.submitted) {
      renderQuizReport(pane);
      return;
    }
    const qz = state.quiz;
    const qid = qz.ids[qz.idx];
    const q = Q_MAP.get(qid);
    if (!q) { state.quiz = null; renderQuizLobby(pane); return; }

    const picked = qz.picked[qid] || '';
    const isExam = qz.mode === 'exam';
    const revealed = qz.mode === 'study' || !!qz.revealed[qid];
    const mat = q.matId && MAT_MAP[q.matId] ? MAT_MAP[q.matId] : null;
    const curElapsed = (qz.qSecs[qid] || 0) + (qz.sec - qz.qStartSec);
    const curTarget = MODULE_TARGET_SEC[q.mod] || 55;
    const pct = Math.round(((qz.idx + 1) / qz.ids.length) * 100);
    const doneCnt = Object.keys(qz.picked).length;
    const liveScore = (!isExam && doneCnt > 0) ? computeQuizScore(qz) : null;
    const liveMods = getQuizLiveModElapsed(qz);
    const hasLimit = qz.limitSec > 0;
    const remSec = hasLimit ? (qz.limitSec - qz.sec) : 0;
    const timerBoxCls = [
      'quiz-timer-box',
      hasLimit && remSec <= 0 ? 'over' : (hasLimit && remSec <= Math.min(600, Math.round(qz.limitSec * 0.15)) ? 'warn' : ''),
    ].filter(Boolean).join(' ');
    const curSecCls = [
      'q-cur-sec',
      curElapsed > Math.round(curTarget * 1.25) ? 'over' : (curElapsed > curTarget ? 'warn' : ''),
    ].filter(Boolean).join(' ');
    const totalLblText = (hasLimit && qz.timerDisplay === 'down') ? (remSec >= 0 ? '剩' : '超时') : '总';
    const totalValText = qz.hideTimer
      ? '••:••'
      : ((hasLimit && qz.timerDisplay === 'down')
        ? (remSec >= 0 ? fmtSec(remSec) : `+${fmtSec(-remSec)}`)
        : fmtSec(qz.sec));

    const stageCls = mat ? 'quiz-stage has-material' : (qz.showSheet ? 'quiz-stage' : 'quiz-stage no-sheet');

    // Live per-module elapsed stopwatch strip
    const modStripHtml = qz.modOrder && qz.modOrder.length ? `
      <div class="mod-timer-strip" title="实时追踪你在每个板块的累计做题用时（点击板块可直跳该板块未答题）">
        <span class="mod-timer-strip-lbl">⏱ 分板块用时：</span>
        ${qz.modOrder.map(mid => {
          const m = MOD_MAP[mid];
          const ms = liveMods[mid] || { total: 0, done: 0, sec: 0, targetSec: 60 };
          const isCur = q.mod === mid;
          const isOver = ms.sec > ms.targetSec;
          return `<button type="button" id="modTimerPill-${mid}" class="mod-timer-pill ${isCur ? 'cur' : ''} ${isOver ? 'over-pace' : ''}" data-mod="${mid}" data-qz-jump-mod="${mid}" title="${esc(m?.name || mid)}：已答 ${ms.done}/${ms.total} 题 · 建议总用时约 ${Math.ceil(ms.targetSec / 60)} 分钟">
            <span>${esc(m?.short || mid)}</span>
            <span class="mt-time" id="modTimerVal-${mid}">${qz.hideTimer ? '••:••' : fmtSec(ms.sec)}</span>
            <span class="mt-sub">${ms.done}/${ms.total}</span>
          </button>`;
        }).join('')}
        ${hasLimit ? `<span style="margin-left:auto;font-size:11px;color:var(--muted);font-family:var(--mono)">限时 ${Math.round(qz.limitSec / 60)} 分</span>` : ''}
      </div>` : '';

    // Sibling questions sharing the same material inside this session
    let matSibHtml = '';
    if (mat) {
      const sibs = qz.ids.map((id, i) => ({ id, i, q: Q_MAP.get(id) })).filter(x => x.q && x.q.matId === mat.id);
      if (sibs.length > 1) {
        matSibHtml = `<div style="display:flex;gap:5px;flex-wrap:wrap;margin-bottom:10px;padding-bottom:8px;border-bottom:1px solid var(--line)">
          <span style="font-size:12px;color:var(--muted);align-self:center">本组共 ${sibs.length} 题：</span>
          ${sibs.map(s => `<button type="button" class="btn xs ${s.i === qz.idx ? 'primary' : ''}" data-qz-jump="${s.i}">第${s.q.qnum}题${qz.picked[s.id] ? ' ✓' : ''}</button>`).join('')}
        </div>`;
      }
    }

    pane.innerHTML = `
      <div class="quiz-topbar">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <button type="button" class="btn sm" id="qzExitBtn">← 返回大厅</button>
          <b style="font-size:14px">${esc(qz.title)}</b>
          <span class="tag">${qz.idx + 1} / ${qz.ids.length}</span>
          <span class="tag">已答 ${doneCnt}</span>
          ${liveScore ? `<span class="score-pill ${getScoreTier(liveScore.doneScore100).cls}" title="当前已答 ${liveScore.done} 题实时累计得分（满分 ${fmtScore(liveScore.fullPossible)} 分，已答折合百分制 ${fmtScore(liveScore.doneScore100)} 分）">得分 <b>${fmtScore(liveScore.earned)}</b>/${fmtScore(liveScore.donePossible)}分</span>` : ''}
        </div>
        <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
          <div class="seg-ctrl">
            <button type="button" class="${qz.mode === 'instant' ? 'active' : ''}" data-qz-mode="instant">即选即判</button>
            <button type="button" class="${qz.mode === 'exam' ? 'active' : ''}" data-qz-mode="exam">模考交卷</button>
            <button type="button" class="${qz.mode === 'study' ? 'active' : ''}" data-qz-mode="study">背题</button>
          </div>
          <div class="${timerBoxCls}" id="quizTimerBox">
            <span><span id="quizTotalLabel">${totalLblText}</span> <b id="quizTotalTimer">${totalValText}</b></span>
            <span>· 本题 <b id="quizCurTimer" class="${curSecCls}">${qz.hideTimer ? '••' : curElapsed + 's'}</b><small style="opacity:.68;font-weight:600">/${curTarget}s</small></span>
            ${hasLimit ? `<button type="button" class="link-btn" id="qzTimerModeBtn" title="切换倒计时 / 正计时显示">${qz.timerDisplay === 'down' ? '倒' : '正'}</button>` : ''}
            <button type="button" class="link-btn" id="qzPauseBtn">${qz.timerPaused ? '继续' : '暂停'}</button>
            <button type="button" class="link-btn" id="qzHideTimerBtn">${qz.hideTimer ? '显' : '隐'}</button>
          </div>
          <button type="button" class="btn sm primary" id="qzSubmitBtn">交卷看成绩单</button>
        </div>
      </div>

      <div class="quiz-progress-bar"><span style="width:${pct}%"></span></div>
      ${modStripHtml}

      <div class="${stageCls}">
        ${mat ? `<div class="quiz-material-pane" data-mod="${q.mod}">
          <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:8px">
            <span class="tag mod">${esc(MOD_MAP[q.mod]?.name)} · 给定材料 ${mat.num}</span>
            <span style="font-size:11.5px;color:var(--muted)">点击图表可放大</span>
          </div>
          ${matSibHtml}
          <div class="md-body">${renderMd(mat.md)}</div>
        </div>` : ''}

        <div class="q-stage-card" data-mod="${q.mod}">
          ${renderQuestionBodyHtml(q, 'quiz', { picked, revealed, isExam })}
          <div style="display:flex;align-items:center;justify-content:space-between;margin-top:16px;padding-top:12px;border-top:1px solid var(--line)">
            <button type="button" class="btn" id="qzPrevBtn" ${qz.idx === 0 ? 'disabled' : ''}>← 上一题</button>
            <span style="font-size:11.5px;color:var(--muted)">快捷键：A–D 作答 · ←/→ 切题 · S 展开解析 · F 收藏</span>
            <button type="button" class="btn primary" id="qzNextBtn">${qz.idx === qz.ids.length - 1 ? '交卷结算' : '下一题 →'}</button>
          </div>
        </div>

        ${!mat && qz.showSheet ? renderQuizSheetHtml(qz) : ''}
      </div>
      ${mat ? `<div style="margin-top:14px">${renderQuizSheetHtml(qz)}</div>` : ''}
    `;

    hydrateMath(pane);
    bindQuestionBodyEvents(pane, q, 'quiz', {
      onPick: opt => {
        commitCurQuestionTime();
        qz.picked[qid] = opt;
        if (!isExam) {
          qz.revealed[qid] = true;
          const isOk = opt === q.ans;
          recordResult(qid, isOk ? 'ok' : 'bad', opt, qz.qSecs[qid] || 1);
        }
        renderQuizView();
      },
      onToggleReveal: () => { qz.revealed[qid] = !qz.revealed[qid]; renderQuizView(); },
      onMark: res => { recordResult(qid, res, qz.picked[qid], qz.qSecs[qid]); renderQuizView(); },
      onRerender: () => renderQuizView(),
    });

    pane.querySelector('#qzExitBtn')?.addEventListener('click', () => {
      if (doneCnt > 0 && !confirm('退出当前刷题并返回大厅？本次作答进度将自动记入「做题记录」。')) return;
      if (doneCnt > 0) {
        commitCurQuestionTime();
        saveQuizSession(qz);
      }
      stopQuizTimer();
      state.quiz = null;
      renderQuizView();
    });
    pane.querySelectorAll('[data-qz-mode]').forEach(b => b.addEventListener('click', () => {
      qz.mode = b.getAttribute('data-qz-mode');
      store.prefs.quizMode = qz.mode;
      saveStore();
      renderQuizView();
    }));
    pane.querySelector('#qzTimerModeBtn')?.addEventListener('click', () => {
      qz.timerDisplay = qz.timerDisplay === 'down' ? 'up' : 'down';
      renderQuizView();
    });
    pane.querySelector('#qzPauseBtn')?.addEventListener('click', () => { qz.timerPaused = !qz.timerPaused; renderQuizView(); });
    pane.querySelector('#qzHideTimerBtn')?.addEventListener('click', () => { qz.hideTimer = !qz.hideTimer; renderQuizView(); });
    pane.querySelector('#qzSubmitBtn')?.addEventListener('click', () => finishQuiz());
    pane.querySelector('#qzPrevBtn')?.addEventListener('click', () => quizGo(qz.idx - 1));
    pane.querySelector('#qzNextBtn')?.addEventListener('click', () => {
      if (qz.idx === qz.ids.length - 1) finishQuiz();
      else quizGo(qz.idx + 1);
    });
    pane.querySelectorAll('[data-qz-jump]').forEach(b => b.addEventListener('click', () => quizGo(Number(b.getAttribute('data-qz-jump')))));
    pane.querySelectorAll('[data-qz-jump-mod]').forEach(b => b.addEventListener('click', () => {
      const mid = b.getAttribute('data-qz-jump-mod');
      let targetIdx = qz.ids.findIndex(id => Q_MAP.get(id)?.mod === mid && !qz.picked[id]);
      if (targetIdx < 0) targetIdx = qz.ids.findIndex(id => Q_MAP.get(id)?.mod === mid);
      if (targetIdx >= 0) quizGo(targetIdx);
    }));
  }

  function renderQuizSheetHtml(qz) {
    return `<div class="quiz-sheet-pane">
      <div style="display:flex;align-items:center;justify-content:space-between;font-size:12.5px;font-weight:750">
        <span>答题卡（${Object.keys(qz.picked).length}/${qz.ids.length}）</span>
      </div>
      <div class="sheet-grid">
        ${qz.ids.map((id, i) => {
          const q = Q_MAP.get(id);
          const p = qz.picked[id];
          let cls = 'sheet-dot';
          if (i === qz.idx) cls += ' cur';
          if (p) {
            if (qz.mode === 'exam' && !qz.submitted) cls += ' picked';
            else cls += (p === q.ans ? ' right' : ' wrong');
          }
          return `<button type="button" class="${cls}" data-mod="${q.mod}" data-qz-jump="${i}" title="${q.region} ${q.year}${q.pshort} 第${q.qnum}题">${i + 1}</button>`;
        }).join('')}
      </div>
    </div>`;
  }

  function saveQuizSession(qz) {
    if (!qz || qz.savedSessionId) return;
    let right = 0, wrong = 0, blank = 0;
    const wrongIds = [];
    const modStats = {};
    for (const id of qz.ids) {
      const q = Q_MAP.get(id);
      if (q) {
        if (!modStats[q.mod]) modStats[q.mod] = { total: 0, done: 0, ok: 0, sec: 0, targetSec: 0 };
        modStats[q.mod].total++;
        modStats[q.mod].sec += (qz.qSecs[id] || 0);
        modStats[q.mod].targetSec += (MODULE_TARGET_SEC[q.mod] || 55);
      }
      const p = qz.picked[id];
      if (!p) { blank++; wrongIds.push(id); }
      else if (q && p === q.ans) {
        right++;
        if (q) { modStats[q.mod].done++; modStats[q.mod].ok++; }
      } else {
        wrong++;
        wrongIds.push(id);
        if (q) { modStats[q.mod].done++; }
      }
    }
    const done = right + wrong;
    if (!done) return;
    const sid = `S-${Date.now()}`;
    qz.savedSessionId = sid;
    const scW = computeQuizScore(qz, 'weighted');
    const scE = computeQuizScore(qz, 'equal');
    store.sessions.unshift({
      id: sid,
      ts: new Date().toISOString(),
      title: qz.title,
      paperId: qz.paperId || (scW.paper ? scW.paper.id : ''),
      mode: qz.mode,
      total: qz.ids.length,
      done,
      right,
      wrong,
      blank,
      rate: Math.round((right / done) * 100),
      sec: qz.sec || 0,
      limitSec: qz.limitSec || 0,
      avgSec: done ? Math.round((qz.sec || 0) / done) : 0,
      scoreWeighted: {
        earned: Math.round(scW.earned * 10) / 10,
        full: Math.round(scW.fullPossible * 10) / 10,
        score100: Math.round(scW.score100 * 10) / 10,
        isFullPaper: scW.isFullPaper,
      },
      scoreEqual: {
        earned: Math.round(scE.earned * 10) / 10,
        full: Math.round(scE.fullPossible * 10) / 10,
        score100: Math.round(scE.score100 * 10) / 10,
        isFullPaper: scE.isFullPaper,
      },
      modStats,
      qIds: qz.ids.slice(0, 200),
      wrongIds: wrongIds.slice(0, 200),
    });
    if (store.sessions.length > 200) store.sessions = store.sessions.slice(0, 200);
    saveStore();
  }

  function finishQuiz() {
    const qz = state.quiz;
    if (!qz || qz.submitted) return;
    commitCurQuestionTime();
    // Batch-record exam-mode answers in memory first, then persist ONCE atomically
    let recordedAny = false;
    if (qz.mode === 'exam') {
      for (const id of qz.ids) {
        const q = Q_MAP.get(id);
        const p = qz.picked[id];
        if (q && p) {
          recordResult(id, p === q.ans ? 'ok' : 'bad', p, qz.qSecs[id] || 1, '', true);
          recordedAny = true;
        }
      }
    }
    saveQuizSession(qz);
    if (recordedAny && !qz.savedSessionId) saveStore();
    qz.submitted = true;
    stopQuizTimer();
    renderQuizView();
  }

  function renderQuizReport(pane) {
    const qz = state.quiz;
    const scMode = getScoreMode();
    const sc = computeQuizScore(qz, scMode);
    const scAlt = computeQuizScore(qz, scMode === 'weighted' ? 'equal' : 'weighted');
    const tier = getScoreTier(sc.score100);
    const wrongOnlyIds = [];
    const wrongIds = [];
    for (const id of qz.ids) {
      const q = Q_MAP.get(id);
      const p = qz.picked[id];
      if (!p) {
        wrongIds.push(id);
      } else if (q && p !== q.ans) {
        wrongOnlyIds.push(id);
        wrongIds.push(id);
      }
    }
    const right = sc.right, wrong = sc.wrong, blank = sc.blank;
    const exportTargetIds = (state.repIncludeBlank || !wrongOnlyIds.length) ? wrongIds : wrongOnlyIds;
    const repScoreLine = `${sc.isFullPaper ? `预估 ${fmtScore(sc.score100)}/100分` : `实得 ${fmtScore(sc.earned)}/${fmtScore(sc.fullPossible)}分（折合 ${fmtScore(sc.score100)}分）`} · 正确率 ${rate}% · 用时 ${fmtSec(qz.sec)}`;
    const byMod = sc.byMod;
    const rate = qz.ids.length ? Math.round((right / qz.ids.length) * 100) : 0;
    const avgSec = qz.ids.length ? Math.round(qz.sec / qz.ids.length) : 0;
    const limitDelta = qz.limitSec > 0 ? (qz.limitSec - qz.sec) : null;
    const totalModSec = Object.values(byMod).reduce((a, b) => a + b.sec, 0) || qz.sec || 1;
    const firstQ = Q_MAP.get(qz.ids[0]);
    const refRegion = sc.paper ? sc.paper.region : (firstQ ? firstQ.region : state.region);
    const refAvgSec = getRegionAvgTargetSec(refRegion);
    const modCountForRule = {};
    for (const [mid, b] of Object.entries(byMod)) modCountForRule[mid] = b.total;

    pane.innerHTML = `
      <div class="card" style="max-width:980px;margin:0 auto">
        <div class="section-head">
          <div>
            <h2>刷题成绩单 · ${esc(qz.title)}</h2>
            <div class="section-sub">总用时 ${fmtSec(qz.sec)}${qz.limitSec > 0 ? ` / 规定限时 ${fmtSec(qz.limitSec)}（${limitDelta >= 0 ? `结余 ${fmtMinSec(limitDelta)}` : `超时 ${fmtMinSec(-limitDelta)}`}）` : ''} · 平均单题 ${avgSec} 秒</div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            ${wrongIds.length ? `<button type="button" class="btn bad" id="repRetryWrongBtn">重刷错题/未答 (${wrongIds.length})</button>` : ''}
            <button type="button" class="btn soft" id="repGoTimeBtn">⏱ 去时间板块看全局配速</button>
            <button type="button" class="btn primary" id="repBackLobbyBtn">返回刷题大厅</button>
          </div>
        </div>

        <div class="score-hero-banner">
          <div class="score-hero-main">
            <div class="score-hero-label">${sc.isFullPaper ? '🎯 本卷预估总分（满分 100 分）' : `🎯 本次实得分数（本组满分 ${fmtScore(sc.fullPossible)} 分）`}</div>
            <div class="score-hero-val-row">
              <span class="score-hero-num" style="color:${tier.color}">${fmtScore(sc.isFullPaper ? sc.score100 : sc.earned)}</span>
              <span class="score-hero-unit">/ ${sc.isFullPaper ? '100.0' : fmtScore(sc.fullPossible)} 分</span>
              <span class="tag ${tier.cls}" title="${esc(tier.tip)}">${tier.label}</span>
              ${!sc.isFullPaper ? `<span class="tag soft">折合百分制 <b>${fmtScore(sc.score100)} 分</b></span>` : ''}
            </div>
            <div class="score-hero-sub">
              当前判分：<b>${scMode === 'weighted' ? '官方参考加权分' : '每题等权折算'}</b>
              ｜ 对比${scMode === 'weighted' ? '等权折算' : '官方加权估分'}：<b>${fmtScore(scAlt.score100)} 分</b>（差值 ${sc.score100 - scAlt.score100 >= 0 ? '+' : ''}${fmtScore(sc.score100 - scAlt.score100)} 分）
              ${blank > 0 && sc.doneScore100 !== null ? ` ｜ 仅计已答 ${sc.done} 题折合 <b>${fmtScore(sc.doneScore100)} 分</b>` : ''}
            </div>
          </div>
          <div class="score-hero-switch">
            <span style="font-size:11.5px;color:var(--muted);font-weight:700">判分口径</span>
            <div class="seg-ctrl">
              <button type="button" class="${scMode === 'weighted' ? 'active' : ''}" data-rep-scmode="weighted">官方加权</button>
              <button type="button" class="${scMode === 'equal' ? 'active' : ''}" data-rep-scmode="equal">等权折算</button>
            </div>
          </div>
        </div>

        <div class="kpi-grid">
          <div class="kpi-card"><div class="k-label">总正确率</div><div class="k-val" style="color:var(--ok)">${rate}%</div><div class="k-sub">${right} / ${qz.ids.length} 题</div></div>
          <div class="kpi-card"><div class="k-label">答对 / 答错 / 未答</div><div class="k-val">${right} / <span style="color:var(--bad)">${wrong}</span> / ${blank}</div><div class="k-sub">已自动同步至错题状态</div></div>
          <div class="kpi-card"><div class="k-label">总耗时${qz.limitSec > 0 ? ' vs 限时' : ''}</div><div class="k-val" style="color:${limitDelta !== null && limitDelta < 0 ? 'var(--bad)' : 'var(--ink)'}">${fmtSec(qz.sec)}</div><div class="k-sub">${qz.limitSec > 0 ? (limitDelta >= 0 ? `✓ 在 ${Math.round(qz.limitSec / 60)} 分钟限时内完成` : `⚠️ 超出限时 ${fmtMinSec(-limitDelta)}`) : '正计时模式'}</div></div>
          <div class="kpi-card"><div class="k-label">平均单题耗时</div><div class="k-val">${avgSec}s</div><div class="k-sub">参考均速：≤ ${refAvgSec}s / 题</div></div>
        </div>
        ${wrongIds.length ? `
          <div class="wrong-export-bar">
            <div class="wrong-export-left">
              <b>📤 导出本卷错题（共 ${exportTargetIds.length} 题）</b>
              <small>自动附带给定材料、你的作答、官方解析与分模块失分统计</small>
              ${wrong > 0 && blank > 0 ? `<label style="display:inline-flex;align-items:center;gap:4px;font-size:12px;color:var(--text);cursor:pointer;margin-left:6px"><input type="checkbox" id="repIncBlankChk" ${state.repIncludeBlank ? 'checked' : ''}>含未答题(${blank})</label>` : ''}
            </div>
            <div class="wrong-export-actions">
              <button type="button" class="btn sm primary" id="repExpMdBtn">📥 导出错题本 (.md)</button>
              ${window.GWY_DISK?.online ? `<button type="button" class="btn sm ok" id="repExpObsBtn" title="直接写入 Obsidian 公务员备考/学习数据/错题本/（自动转换图片双向链接）">💾 存入 Obsidian</button>` : ''}
              <button type="button" class="btn sm soft" id="repExpPdfBtn">🖨 打印 / 存 PDF 错题卷</button>
              <button type="button" class="btn sm" id="repExpAiBtn">🤖 复制给 AI 复盘</button>
            </div>
          </div>
        ` : ''}
        <h3 style="margin:16px 0 8px;font-size:14.5px">📊 各板块得分、正确率与耗时明细</h3>
        <div style="overflow-x:auto">
          <table class="data-table">
            <thead>
              <tr>
                <th>板块</th>
                <th class="num">题数</th>
                <th class="num">参考分值</th>
                <th class="num">得分 / 满分</th>
                <th class="num">正确率</th>
                <th class="num">本板块用时</th>
                <th class="num">均时 / 建议</th>
                <th>控速诊断</th>
              </tr>
            </thead>
            <tbody>
              ${XC.modules.filter(m => byMod[m.id]).map(m => {
                const b = byMod[m.id];
                const r = Math.round((b.ok / b.total) * 100);
                const ms = b.done ? Math.round(b.sec / b.done) : Math.round(b.sec / b.total);
                const tgt = MODULE_TARGET_SEC[m.id] || 55;
                const badge = ms <= tgt
                  ? '<span class="tag ok">⚡ 达标</span>'
                  : (ms <= Math.round(tgt * 1.2)
                    ? '<span class="tag half">🟡 略慢</span>'
                    : '<span class="tag bad">🔴 超时</span>');
                return `<tr data-mod="${m.id}">
                  <td><span class="tag mod">${esc(m.short)}</span></td>
                  <td class="num">${b.ok}/${b.total}</td>
                  <td class="num" style="color:var(--muted)">${fmtPt(b.avgPt)}分/题</td>
                  <td class="num"><b style="color:${r >= 80 ? 'var(--ok)' : r >= 60 ? 'var(--half)' : 'var(--bad)'}">${fmtScore(b.earned)}</b> / ${fmtScore(b.fullPossible)}</td>
                  <td class="num" style="font-weight:750;color:${r >= 80 ? 'var(--ok)' : r >= 60 ? 'var(--half)' : 'var(--bad)'}">${r}%</td>
                  <td class="num"><b>${fmtSec(b.sec)}</b></td>
                  <td class="num">${ms}s / <span style="color:var(--muted)">${tgt}s</span></td>
                  <td>${badge}</td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
        ${renderScoreRuleExplainerHtml(refRegion, sc.paper ? sc.paper.modCounts : modCountForRule, sc.paper ? sc.paper.qCount : qz.ids.length)}
        <h3 style="margin:16px 0 8px;font-size:14.5px">逐题核对（点击打开抽屉看解析与记 AI 笔记）</h3>
        <div style="display:flex;flex-wrap:wrap;gap:6px">
          ${qz.ids.map((id, i) => {
            const q = Q_MAP.get(id);
            const p = qz.picked[id];
            const s = qz.qSecs[id] || 0;
            const pt = getQuestionPoint(q, scMode);
            const cls = !p ? 'btn xs' : (p === q.ans ? 'btn xs ok' : 'btn xs bad');
            return `<button type="button" class="${cls}" data-rep-open="${esc(id)}" title="分值 ${fmtPt(pt)} 分 · 耗时 ${s} 秒">#${i + 1} ${p || '空'}/${q.ans}${s ? ` (${s}s)` : ''}</button>`;
          }).join('')}
        </div>
      </div>`;

    pane.querySelectorAll('[data-rep-scmode]').forEach(b => b.addEventListener('click', () => {
      setScoreMode(b.getAttribute('data-rep-scmode'));
      renderRangeStats();
      renderQuizReport(pane);
    }));
    pane.querySelector('#repIncBlankChk')?.addEventListener('change', e => {
      state.repIncludeBlank = e.target.checked;
      renderQuizReport(pane);
    });
    const runRepExport = fmt => exportWrongBook({
      title: qz.title,
      qIds: exportTargetIds,
      pickedMap: qz.picked,
      secMap: qz.qSecs,
      scoreLine: repScoreLine,
      format: fmt,
    });
    pane.querySelector('#repExpMdBtn')?.addEventListener('click', () => runRepExport('md'));
    pane.querySelector('#repExpObsBtn')?.addEventListener('click', () => runRepExport('obsidian'));
    pane.querySelector('#repExpPdfBtn')?.addEventListener('click', () => runRepExport('pdf'));
    pane.querySelector('#repExpAiBtn')?.addEventListener('click', () => runRepExport('ai'));
    pane.querySelector('#repRetryWrongBtn')?.addEventListener('click', () => {
      startQuizSession(`错题重刷：${qz.title}`, wrongIds, 'instant', false);
    });
    pane.querySelector('#repGoTimeBtn')?.addEventListener('click', () => {
      state.view = 'time';
      syncViewNav();
      renderAll();
    });
    pane.querySelector('#repBackLobbyBtn')?.addEventListener('click', () => {
      state.quiz = null; renderQuizView();
    });
    pane.querySelectorAll('[data-rep-open]').forEach(b => b.addEventListener('click', () => {
      openDrawer(b.getAttribute('data-rep-open'), qz.ids);
    }));
  }

  function renderQuizLobby(pane) {
    const groupsForMod = state.lobbyMod === 'all' ? XC.groups : XC.groups.filter(g => g.mod === state.lobbyMod);
    const topicsForSel = XC.topics.filter(t => {
      if (t.isFormat) return false;
      if (state.lobbyMod !== 'all' && t.mod !== state.lobbyMod) return false;
      if (state.lobbyGroup && t.group !== state.lobbyGroup) return false;
      return true;
    });

    let customQs = getFilteredQuestions({
      mod: state.lobbyMod,
      group: state.lobbyGroup,
      topic: state.lobbyTopic,
      ignoreStatus: true,
      search: '',
    });
    if (state.lobbyFilter === 'todo') customQs = customQs.filter(q => !store.marks[q.id]);
    else if (state.lobbyFilter === 'wrong') customQs = customQs.filter(q => store.marks[q.id] === 'bad' || store.marks[q.id] === 'half');

    const lim = Number(state.lobbyLimit) || 0;
    const finalCustomIds = lim > 0 ? customQs.slice(0, lim).map(q => q.id) : customQs.map(q => q.id);

    const wrongAll = XC.questions.filter(q => (!q.isDup) && (store.marks[q.id] === 'bad' || store.marks[q.id] === 'half'));
    const favAll = XC.questions.filter(q => store.favs[q.id]);
    const notedAll = XC.questions.filter(q => store.notes[q.id]?.trim());

    pane.innerHTML = `
      <div class="section-head">
        <div>
          <h2>行测在线刷题工作台</h2>
          <div class="section-sub">支持按考点专项直刷、国考 120 分 / 广东·深圳 90 分自动限时倒计时、实时分板块耗时追踪与资料分析双栏沉浸作答</div>
        </div>
      </div>

      <div class="quiz-lobby-grid">
        <div class="lobby-box" style="border-top:3px solid var(--accent)">
          <h3><svg class="icon"><use href="#i-target"/></svg>按模块 / 专题 / 精准考点一键直刷</h3>
          <p>想攻克哪个薄弱考点，选好条件直接开刷（自动应用顶部年份范围与同题去重）</p>
          <div class="lobby-form">
            <div class="lobby-row">
              <select id="lbMod">
                <option value="all">全部六大模块</option>
                ${XC.modules.map(m => `<option value="${m.id}" ${state.lobbyMod === m.id ? 'selected' : ''}>${esc(m.name)}</option>`).join('')}
              </select>
              <select id="lbGroup">
                <option value="">全部二级专题 (${groupsForMod.length})</option>
                ${groupsForMod.map(g => `<option value="${esc(g.name)}" ${state.lobbyGroup === g.name ? 'selected' : ''}>${esc(MOD_MAP[g.mod].short)} · ${esc(g.name)}</option>`).join('')}
              </select>
            </div>
            <div class="lobby-row">
              <select id="lbTopic">
                <option value="">全部细分考点 (${topicsForSel.length})</option>
                ${topicsForSel.map(t => `<option value="${esc(t.id)}" ${state.lobbyTopic === t.id ? 'selected' : ''}>${esc(t.name)} (${t.uniqueCount}题)</option>`).join('')}
              </select>
            </div>
            <div class="lobby-row">
              <select id="lbFilter">
                <option value="all" ${state.lobbyFilter === 'all' ? 'selected' : ''}>全部题目</option>
                <option value="todo" ${state.lobbyFilter === 'todo' ? 'selected' : ''}>仅未刷题目</option>
                <option value="wrong" ${state.lobbyFilter === 'wrong' ? 'selected' : ''}>仅不会/半会错题</option>
              </select>
              <select id="lbLimit">
                <option value="0" ${state.lobbyLimit === '0' ? 'selected' : ''}>全部题量</option>
                <option value="10" ${state.lobbyLimit === '10' ? 'selected' : ''}>抽 10 题速练</option>
                <option value="20" ${state.lobbyLimit === '20' ? 'selected' : ''}>抽 20 题专项</option>
                <option value="35" ${state.lobbyLimit === '35' ? 'selected' : ''}>抽 35 题强化</option>
              </select>
              <select id="lbMode">
                <option value="instant" ${state.lobbyMode === 'instant' ? 'selected' : ''}>即选即判</option>
                <option value="exam" ${state.lobbyMode === 'exam' ? 'selected' : ''}>模考交卷</option>
                <option value="study" ${state.lobbyMode === 'study' ? 'selected' : ''}>背题模式</option>
              </select>
              <select id="lbLimitMin" title="刷题倒计时设置（整卷模考自动匹配国考120分/广东深圳90分）">
                <option value="auto" ${state.lobbyLimitMin === 'auto' ? 'selected' : ''}>⏱ 智能推荐倒计时</option>
                <option value="0" ${state.lobbyLimitMin === '0' ? 'selected' : ''}>不限时（仅正计时）</option>
                <option value="10" ${state.lobbyLimitMin === '10' ? 'selected' : ''}>限时 10 分钟</option>
                <option value="15" ${state.lobbyLimitMin === '15' ? 'selected' : ''}>限时 15 分钟</option>
                <option value="20" ${state.lobbyLimitMin === '20' ? 'selected' : ''}>限时 20 分钟</option>
                <option value="25" ${state.lobbyLimitMin === '25' ? 'selected' : ''}>限时 25 分钟</option>
                <option value="30" ${state.lobbyLimitMin === '30' ? 'selected' : ''}>限时 30 分钟</option>
                <option value="60" ${state.lobbyLimitMin === '60' ? 'selected' : ''}>限时 60 分钟</option>
                <option value="90" ${state.lobbyLimitMin === '90' ? 'selected' : ''}>限时 90 分钟（广东/深圳）</option>
                <option value="120" ${state.lobbyLimitMin === '120' ? 'selected' : ''}>限时 120 分钟（国考/联考）</option>
              </select>
            </div>
            <label style="font-size:12.5px;display:flex;align-items:center;gap:6px;color:var(--muted)">
              <input type="checkbox" id="lbShuffle" ${state.lobbyShuffle ? 'checked' : ''}> 随机打乱顺序（适合考前防背答案）
            </label>
            <button type="button" class="btn primary" id="lbStartCustomBtn" ${!finalCustomIds.length ? 'disabled' : ''}>
              <svg class="icon"><use href="#i-zap"/></svg>立即开刷（匹配 ${customQs.length} 题，本轮 ${finalCustomIds.length} 题）
            </button>
          </div>
        </div>

        <div class="lobby-box" style="border-top:3px solid var(--pd-color)">
          <h3><svg class="icon"><use href="#i-spark"/></svg>错题攻坚 & 高频专项套餐</h3>
          <p>一键启动日常高频训练包，保持题感与做题速度</p>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
            <button type="button" class="btn bad" id="pkgWrongBtn" ${!wrongAll.length ? 'disabled' : ''}>重刷错题/半会 (${wrongAll.length})</button>
            <button type="button" class="btn soft" id="pkgFavBtn" ${!favAll.length ? 'disabled' : ''}>刷收藏夹 (${favAll.length})</button>
            <button type="button" class="btn" id="pkgNoteBtn" ${!notedAll.length ? 'disabled' : ''}>复习 AI 笔记题 (${notedAll.length})</button>
            <button type="button" class="btn" id="pkgRand20Btn">🎲 每日随机 20 题</button>
            <button type="button" class="btn" data-mod="zl" style="background:var(--zl-tint);color:var(--zl-color);border-color:var(--zl-border)" id="pkgZlBtn">📊 近5年资料分析 20题</button>
            <button type="button" class="btn" data-mod="pd" style="background:var(--pd-tint);color:var(--pd-color);border-color:var(--pd-border)" id="pkgTuBtn">🧩 近5年图形推理 20题</button>
            <button type="button" class="btn" data-mod="kx" style="background:var(--kx-tint);color:var(--kx-color);border-color:var(--kx-border)" id="pkgKxBtn">🔬 广东省考科学推理 20题</button>
            <button type="button" class="btn" data-mod="sl" style="background:var(--sl-tint);color:var(--sl-color);border-color:var(--sl-border)" id="pkgStBtn">🔢 粤/深数字推理 20题</button>
          </div>
        </div>

        <div class="lobby-box" style="grid-column:1 / -1">
          <h3><svg class="icon"><use href="#i-grid"/></svg>历年整卷模考（${esc(regionLabel(state.region))} · ${XC.papers.filter(p => state.region === 'all' || p.region === state.region).length} 套）</h3>
          <p>严格还原原卷题序与共享材料（顶部切换考区可快速过滤 国考 / 广东 / 深圳）</p>
          <div class="paper-grid-mini">
            ${XC.papers.filter(p => state.region === 'all' || p.region === state.region).map(p => {
              const pqs = XC.questions.filter(q => q.paperId === p.id);
              const pIds = pqs.map(q => q.id);
              const acc = computeAccuracy(pIds);
              const pSc = acc.done ? computeScoreFromMarks(pIds) : null;
              const isAll = pSc && acc.done >= p.qCount;
              return `<button type="button" class="paper-mini-btn" data-lb-paper="${esc(p.id)}">
                <b>[${esc(p.region)}] ${p.year} ${esc(p.ptype)}</b>
                <small>${p.qCount} 题 · ⏱${getPaperTimeLimitMin(p)}分 · ${acc.done ? `${isAll ? `估分 ${fmtScore(pSc.earned)}分` : `已刷${acc.done} · 折${fmtScore(pSc.doneScore100)}分`}` : '未刷'}</small>
              </button>`;
            }).join('')}
          </div>
        </div>
      </div>`;

    pane.querySelector('#lbMod')?.addEventListener('change', e => {
      state.lobbyMod = e.target.value; state.lobbyGroup = ''; state.lobbyTopic = ''; renderQuizView();
    });
    pane.querySelector('#lbGroup')?.addEventListener('change', e => {
      state.lobbyGroup = e.target.value; state.lobbyTopic = ''; renderQuizView();
    });
    pane.querySelector('#lbTopic')?.addEventListener('change', e => { state.lobbyTopic = e.target.value; renderQuizView(); });
    pane.querySelector('#lbFilter')?.addEventListener('change', e => { state.lobbyFilter = e.target.value; renderQuizView(); });
    pane.querySelector('#lbLimit')?.addEventListener('change', e => { state.lobbyLimit = e.target.value; renderQuizView(); });
    pane.querySelector('#lbMode')?.addEventListener('change', e => {
      state.lobbyMode = e.target.value; store.prefs.quizMode = state.lobbyMode; saveStore();
    });
    pane.querySelector('#lbLimitMin')?.addEventListener('change', e => {
      state.lobbyLimitMin = e.target.value;
    });
    pane.querySelector('#lbShuffle')?.addEventListener('change', e => {
      state.lobbyShuffle = e.target.checked; store.prefs.quizShuffle = state.lobbyShuffle; saveStore();
    });
    pane.querySelector('#lbStartCustomBtn')?.addEventListener('click', () => {
      const label = [
        state.lobbyMod !== 'all' ? MOD_MAP[state.lobbyMod]?.short : '行测综合',
        state.lobbyGroup,
        state.lobbyTopic ? TOPIC_MAP[state.lobbyTopic]?.name : '',
      ].filter(Boolean).join(' · ');
      startQuizSession(label, finalCustomIds, state.lobbyMode, state.lobbyShuffle);
    });

    pane.querySelector('#pkgWrongBtn')?.addEventListener('click', () => startQuizSession('错题与半会攻坚', wrongAll.map(q => q.id), 'instant', false));
    pane.querySelector('#pkgFavBtn')?.addEventListener('click', () => startQuizSession('收藏夹专项复习', favAll.map(q => q.id), 'instant', false));
    pane.querySelector('#pkgNoteBtn')?.addEventListener('click', () => startQuizSession('AI 笔记真题回顾', notedAll.map(q => q.id), 'study', false));
    pane.querySelector('#pkgRand20Btn')?.addEventListener('click', () => {
      const pool = getFilteredQuestions({ ignoreStatus: true, search: '' });
      startQuizSession('每日随机 20 题', pool.map(q => q.id), 'instant', true);
      if (state.quiz) { state.quiz.ids = state.quiz.ids.slice(0, 20); renderQuizView(); }
    });
    pane.querySelector('#pkgZlBtn')?.addEventListener('click', () => {
      // Pick 4 consecutive 5-question material sets from 2022–2026
      const zl = XC.questions.filter(q => q.mod === 'zl' && q.year >= 2022 && !q.isDup).slice(0, 20);
      startQuizSession('近5年资料分析 4 篇套刷 (20题)', zl.map(q => q.id), 'instant', false);
    });
    pane.querySelector('#pkgTuBtn')?.addEventListener('click', () => {
      const tu = getFilteredQuestions({ mod: 'pd', group: '图形推理', yearStart: Math.max(state.yearStart, 2022), ignoreStatus: true, search: '' }).slice(0, 20);
      startQuizSession('近5年图形推理速刷 (20题)', tu.map(q => q.id), 'instant', false);
    });
    pane.querySelector('#pkgKxBtn')?.addEventListener('click', () => {
      const kx = XC.questions.filter(q => q.mod === 'kx' && !q.isDup).slice(0, 20);
      startQuizSession('广东省考科学推理速刷 (20题)', kx.map(q => q.id), 'instant', false);
    });
    pane.querySelector('#pkgStBtn')?.addEventListener('click', () => {
      const st = XC.questions.filter(q => q.mod === 'sl' && q.groups.includes('数字推理（粤/深特色）') && !q.isDup).slice(0, 20);
      startQuizSession('粤/深数字推理专项 (20题)', st.map(q => q.id), 'instant', false);
    });
    pane.querySelectorAll('[data-lb-paper]').forEach(b => b.addEventListener('click', () => {
      const pid = b.getAttribute('data-lb-paper');
      const p = PAPER_MAP[pid];
      const ids = XC.questions.filter(q => q.paperId === pid).map(q => q.id);
      startQuizSession(`${p.year}年${regionLabel(p.region)}行测（${p.ptype}）`, ids, state.lobbyMode, false, { paper: p });
    }));
  }

  /* ================= SHARED QUESTION BODY (QUIZ & DRAWER) ================= */
  function renderQuestionBodyHtml(q, host, opts) {
    const picked = opts.picked || '';
    const revealed = !!opts.revealed;
    const isExam = !!opts.isExam;
    const mk = store.marks[q.id] || '';
    const isFav = !!store.favs[q.id];
    const mat = (host === 'drawer' && q.matId && MAT_MAP[q.matId]) ? MAT_MAP[q.matId] : null;

    return `
      <div class="q-meta-bar">
        <div style="display:flex;align-items:center;flex-wrap:wrap;gap:6px">
          <span class="tag mod">${esc(MOD_MAP[q.mod]?.name)}</span>
          <span class="tag">${esc(q.region)} · ${q.year} ${esc(q.ptype)} · 第 ${q.qnum} 题</span>
          <span class="tag" style="font-family:var(--mono)" title="本卷按${getScoreMode() === 'weighted' ? '官方加权' : '等权'}归一化至100分的单题参考分值">约 ${fmtPt(getQuestionPoint(q))} 分</span>
          ${q.rawTopics.map(t => `<span class="tag">${esc(t)}</span>`).join('')}
          ${q.alsoIn && q.alsoIn.length ? `<span class="tag dup" title="同题还出现于：${esc(q.alsoIn.join('、'))}">同考：${esc(q.alsoIn.slice(0, 2).join(' / '))}${q.alsoIn.length > 2 ? '…' : ''}</span>` : ''}
        </div>
        <div style="display:flex;align-items:center;gap:5px;flex-wrap:wrap">
          <button type="button" class="btn xs ${isFav ? 'half' : ''}" data-q-fav="1">${isFav ? '★ 已收藏' : '☆ 收藏'}</button>
          <button type="button" class="btn xs" data-q-copy-plain="1" title="复制纯净题干与选项">📋 复制题目</button>
          <button type="button" class="btn xs" data-q-copy-wrong="1" title="复制标准 /wrong 错题归档模板给 Obsidian Coach">📋 /wrong</button>
          <button type="button" class="btn xs soft" data-q-send-coach="1" title="一键送入 Obsidian 公考教练待讲队列（学习数据/wrong_queue.json）">📥 送教练</button>
          <button type="button" class="btn xs soft" data-q-copy-ai="1"><svg class="icon"><use href="#i-spark"/></svg>🤖 问 AI</button>
        </div>
      </div>

      ${mat ? `<details open style="margin-bottom:12px;padding:10px 13px;border-radius:10px;background:var(--soft);border:1px solid var(--line)">
        <summary style="cursor:pointer;font-weight:750;font-size:13px;color:var(--m-c);margin-bottom:6px">📄 给定材料 ${mat.num}（点击可折叠 / 图表可点击放大）</summary>
        <div class="md-body">${renderMd(mat.md)}</div>
      </details>` : ''}

      <div class="q-stem md-body">${renderMd(q.stemMd)}</div>

      <div class="q-options">
        ${q.options.map(o => {
          let cls = 'opt-btn';
          if (revealed && !isExam) {
            if (o.k === q.ans) cls += ' correct';
            else if (o.k === picked && picked !== q.ans) cls += ' wrong';
          } else if (o.k === picked) {
            cls += ' picked';
          }
          return `<button type="button" class="${cls}" data-opt-pick="${o.k}">
            <span class="opt-key">${o.k}</span>
            <span class="opt-txt md-body">${renderMd(o.md)}</span>
          </button>`;
        }).join('')}
      </div>

      <div class="q-action-row">
        <div style="display:flex;gap:6px;flex-wrap:wrap">
          <button type="button" class="btn sm ${revealed ? 'soft' : ''}" data-q-toggle-exp="1">${revealed ? '收起解析 (S)' : '查看答案与解析 (S)'}</button>
        </div>
        <div style="display:flex;gap:5px;flex-wrap:wrap">
          <button type="button" class="btn xs ${mk === 'ok' ? 'ok' : ''}" data-q-mark="ok">🟢 会</button>
          <button type="button" class="btn xs ${mk === 'half' ? 'half' : ''}" data-q-mark="half">🟡 半会</button>
          <button type="button" class="btn xs ${mk === 'bad' ? 'bad' : ''}" data-q-mark="bad">🔴 不会</button>
        </div>
      </div>

      ${revealed ? `<div class="exp-box">
        <div class="exp-ans-banner">
          <div>
            <b>参考答案：<span style="color:var(--ok);font-size:16px">${esc(q.ans)}</span></b>
            ${picked ? `<span style="margin-left:10px;color:${picked === q.ans ? 'var(--ok)' : 'var(--bad)'};font-weight:700">${picked === q.ans ? '✓ 回答正确' : `✕ 你的选择：${picked}`}</span>` : ''}
          </div>
          <span style="font-size:11.5px;color:var(--muted)">${esc(q.source)}</span>
        </div>
        <div class="md-body">${renderMd(q.expMd)}</div>
      </div>` : ''}

      ${render408HistoryCardHtml(q.id)}
      ${renderNoteWidgetHtml(q.id, host)}
    `;
  }

  function bindQuestionBodyEvents(container, q, host, cb) {
    container.querySelectorAll('[data-opt-pick]').forEach(btn => {
      btn.addEventListener('click', () => cb.onPick(btn.getAttribute('data-opt-pick')));
    });
    container.querySelector('[data-q-toggle-exp]')?.addEventListener('click', () => cb.onToggleReveal());
    container.querySelectorAll('[data-q-mark]').forEach(btn => {
      btn.addEventListener('click', () => cb.onMark(btn.getAttribute('data-q-mark')));
    });
    container.querySelector('[data-q-fav]')?.addEventListener('click', () => {
      if (store.favs[q.id]) delete store.favs[q.id];
      else store.favs[q.id] = 1;
      saveStore();
      cb.onRerender();
    });
    container.querySelector('[data-q-copy-plain]')?.addEventListener('click', () => {
      copyText(buildPlainQuestionCopy(q), '已复制纯净题干与选项');
    });
    container.querySelector('[data-q-copy-wrong]')?.addEventListener('click', () => {
      const picked = host === 'quiz' && state.quiz ? state.quiz.picked[q.id] : store.answers[q.id];
      copyText(buildWrongCardTemplate(q, picked), '已复制 /wrong 错题模板，可直接贴给 Obsidian Coach');
    });
    container.querySelector('[data-q-send-coach]')?.addEventListener('click', async () => {
      const picked = host === 'quiz' && state.quiz ? state.quiz.picked[q.id] : store.answers[q.id];
      const logsArr = store.logs[q.id] || [];
      const lastSec = logsArr.length ? (logsArr[logsArr.length - 1].sec || 0) : 0;
      const mat = q.matId && MAT_MAP[q.matId] ? cleanCopyMd(MAT_MAP[q.matId].md) : '';
      const optsTxt = q.options.map(o => `${o.k}. ${cleanCopyMd(o.md)}`).join('\n');
      if (window.GWY_DISK && window.GWY_DISK.online && typeof window.GWY_DISK.enqueueWrongForCoach === 'function') {
        const res = await window.GWY_DISK.enqueueWrongForCoach({
          qid: q.id,
          region: q.region,
          year: q.year,
          ptype: q.ptype,
          qnum: q.qnum,
          mod: q.mod,
          module: MOD_MAP[q.mod]?.name || q.mod,
          topic: (q.rawTopics || []).join('、'),
          ans: q.ans,
          picked: picked || '',
          sec: lastSec,
          stem: cleanCopyMd(q.stemMd),
          options: optsTxt,
          material: mat,
          note: store.notes[q.id] || '',
        });
        if (res && res.ok) {
          showToast(`📥 已送入教练队列（当前 ${res.count} 题），在对话发 /wrong queue 即可精讲归档`);
          return;
        }
      }
      copyText(buildWrongCardTemplate(q, picked), '本地服务未启动，已改为复制 /wrong 模板（启动 server.py 可一键入队）');
    });
    container.querySelector('[data-q-copy-ai]')?.addEventListener('click', () => {
      const picked = host === 'quiz' && state.quiz ? state.quiz.picked[q.id] : store.answers[q.id];
      copyText(buildXingceAiPrompt(q, picked), '已复制问 AI 提示词，直接发给 Gemini / ChatGPT 即可');
    });
    bind408HistoryCard(container, cb.onRerender);
    bindNoteWidgetEvents(container, cb.onRerender);
  }

  /* ================= VIEW 5: 申论真题 ================= */
  function stopSlTimer() {
    if (state.slTimer.handle) {
      clearInterval(state.slTimer.handle);
      state.slTimer.handle = null;
    }
    state.slTimer.running = false;
  }

  function startSlTimer() {
    if (state.slTimer.running) return;
    state.slTimer.running = true;
    state.slTimer.handle = setInterval(() => {
      const t = state.slTimer;
      if (!t.running) return;
      t.remainSec--;
      const dig = document.getElementById('slTimerDigits');
      if (dig) {
        dig.textContent = t.remainSec >= 0 ? fmtSec(t.remainSec) : `超时 +${fmtSec(-t.remainSec)}`;
        dig.classList.toggle('over', t.remainSec <= 0);
        dig.classList.toggle('warn', t.remainSec > 0 && t.remainSec <= 900);
      }
      if (!t.warned && t.remainSec <= 0) {
        t.warned = true;
        playTimerBeep();
        showToast('🔔 申论模考时间已到！');
      }
    }, 1000);
  }

  function renderShenlunView() {
    const pane = document.getElementById('view-shenlun');
    const kw = state.slSearch.trim().toLowerCase();
    const papers = SL.papers.filter(p => {
      if (state.region !== 'all' && p.region !== state.region) return false;
      if (p.year < state.yearStart || p.year > state.yearEnd) return false;
      if (state.ptype !== 'all' && p.ptype !== state.ptype) return false;
      if (kw) {
        const hay = `${p.region} ${regionLabel(p.region)} ${p.year} ${p.ptype} ${p.title} ${p.questions.map(q => q.topic + ' ' + q.stemMd).join(' ')}`.toLowerCase();
        if (!hay.includes(kw)) return false;
      }
      return true;
    });
    if (!state.slPaperId || !papers.some(p => p.id === state.slPaperId)) {
      state.slPaperId = papers[0] ? papers[0].id : '';
    }
    const cur = SL_PAPER_MAP[state.slPaperId] || papers[0] || null;
    const slMin = getShenlunTimeLimitMin(cur);
    if (cur && state.slTimer.paperId !== cur.id && !state.slTimer.running) {
      state.slTimer.paperId = cur.id;
      state.slTimer.totalSec = slMin * 60;
      state.slTimer.remainSec = slMin * 60;
      state.slTimer.warned = false;
    }
    const slRem = state.slTimer.remainSec;
    const slDigCls = ['sl-timer-digits', slRem <= 0 ? 'over' : (slRem <= 900 ? 'warn' : '')].filter(Boolean).join(' ');
    const slPaceHint = slMin >= 180
      ? '建议配速：审题读材料 35分 · 小题 80分 · 大作文 60分 · 检查 5分'
      : (slMin >= 150
        ? '建议配速：审题读材料 25分 · 小题 60分 · 大作文 60分 · 检查 5分'
        : '建议配速：审题读材料 20分 · 小题 45分 · 大作文 50分 · 检查 5分');

    pane.innerHTML = `
      <div class="section-head">
        <div>
          <h2>${esc(regionLabel(state.region))}申论真题双栏工作台（共 ${papers.length} 套）</h2>
          <div class="section-sub">左栏完整给定材料（点题目自动高亮对应材料）· 右栏带实时字数统计草稿箱 + 一键复制问 AI 采分批改</div>
        </div>
        <input id="slSearchInp" type="search" value="${esc(state.slSearch)}" placeholder="搜索申论考区 / 主题 / 题型（如 广东 / 深圳 / 公文）..." style="padding:6px 11px;border-radius:9px;border:1px solid var(--line-strong);background:var(--paper);width:310px;font-size:12.5px">
      </div>
      ${cur ? `<div class="sl-timer-bar">
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <span class="tag ok">⏱ 本卷官方时限：${slMin} 分钟</span>
          <span style="font-size:12px;color:var(--muted)">${slPaceHint}</span>
        </div>
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
          <span id="slTimerDigits" class="${slDigCls}">${slRem >= 0 ? fmtSec(slRem) : `超时 +${fmtSec(-slRem)}`}</span>
          <button type="button" class="btn xs primary" id="slTimerToggleBtn">${state.slTimer.running ? '暂停计时' : '开始申论模考计时'}</button>
          <button type="button" class="btn xs" id="slTimerResetBtn">重置 (${slMin}分)</button>
        </div>
      </div>` : ''}
      <div class="sl-layout">
        <div class="sl-sidebar">
          <div style="font-size:11.5px;font-weight:750;color:var(--muted);margin-bottom:8px">申论试卷目录（${papers.length} 套）</div>
          ${papers.map(p => {
            const drafted = p.questions.filter(q => (store.slDrafts[q.id] || '').trim()).length;
            return `<button type="button" class="sl-paper-item ${cur && p.id === cur.id ? 'active' : ''}" data-sl-pick="${esc(p.id)}">
              <span><b style="opacity:.7;margin-right:4px">[${esc(p.region)}]</b>${p.year} ${esc(p.ptype)}</span>
              <small style="color:var(--muted)">${drafted ? `✎${drafted}/` : ''}${p.questions.length}题</small>
            </button>`;
          }).join('') || '<div style="color:var(--muted);font-size:12px;padding:12px">无匹配申论试卷</div>'}
        </div>

        ${cur ? `<div class="sl-workspace">
          <div class="sl-materials-pane" id="slMatPane">
            <h3 style="margin:0 0 8px;font-size:15.5px">${esc(cur.title)} · 给定材料</h3>
            <div class="sl-mat-nav">
              ${cur.materials.map(m => `<button type="button" class="btn xs ${state.slHighlightMat === m.num ? 'primary' : ''}" data-sl-mat-jump="${m.num}">材料 ${m.num}</button>`).join('')}
            </div>
            ${cur.materials.map(m => `
              <div class="sl-mat-block ${state.slHighlightMat === m.num ? 'hl' : ''}" id="sl-mat-${m.num}">
                <div style="font-weight:800;font-size:13.5px;margin-bottom:6px;color:var(--accent)">${esc(m.title)}</div>
                <div class="md-body">${renderMd(m.md)}</div>
              </div>`).join('')}
          </div>

          <div class="sl-questions-pane">
            <h3 style="margin:0 0 12px;font-size:15.5px">作答题目（共 ${cur.questions.length} 题）</h3>
            ${cur.questions.map(q => {
              const draft = store.slDrafts[q.id] || '';
              const len = draft.replace(/\s+/g, '').length;
              const over = q.wordLimit > 0 && len > q.wordLimit;
              const rev = !!state.slRevealed[q.id];
              return `<div class="sl-q-card">
                <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;margin-bottom:8px">
                  <div style="display:flex;gap:5px;flex-wrap:wrap;align-items:center">
                    <span class="tag mod" data-mod="yy">第 ${q.qnum} 题</span>
                    <span class="tag">${esc(q.topic)}</span>
                    ${q.score ? `<span class="tag">${q.score} 分</span>` : ''}
                    ${q.wordLimit ? `<span class="tag">限 ${q.wordLimit} 字</span>` : ''}
                  </div>
                  <div style="display:flex;gap:5px">
                    ${q.relatedMats.length ? `<button type="button" class="btn xs" data-sl-focus-mat="${q.relatedMats[0]}">定位材料 ${q.relatedMats.join('、')}</button>` : ''}
                    <button type="button" class="btn xs soft" data-sl-copy-ai="${esc(q.id)}"><svg class="icon"><use href="#i-spark"/></svg>复制问 AI 批改</button>
                  </div>
                </div>
                <div class="md-body" style="font-size:14px">${renderMd(q.stemMd)}</div>
                <div class="sl-draft-wrap">
                  <div class="sl-draft-head">
                    <span>我的作答草稿（自动保存）</span>
                    <span class="sl-word-cnt ${over ? 'over' : ''}" data-sl-cnt="${esc(q.id)}">${len}${q.wordLimit ? ' / ' + q.wordLimit : ''} 字${over ? '（已超字数！）' : ''}</span>
                  </div>
                  <textarea class="sl-draft-ta" data-sl-draft="${esc(q.id)}" data-sl-limit="${q.wordLimit}" placeholder="在此分条写下你的申论作答要点，写完点右上角「复制问 AI 批改」即可获取逐点采分评估...">${esc(draft)}</textarea>
                </div>
                <div style="margin-top:9px">
                  <button type="button" class="btn sm ${rev ? 'soft' : ''}" data-sl-toggle-ans="${esc(q.id)}">${rev ? '收起参考答案与解析' : '展开参考答案与解析'}</button>
                </div>
                ${rev ? `<div class="exp-box md-body">${renderMd(q.ansMd)}</div>` : ''}
                ${renderNoteWidgetHtml(q.id, 'shenlun', '粘贴 AI 批改打分与升级示范稿，或记录本题材料归纳技巧...')}
              </div>`;
            }).join('')}
          </div>
        </div>` : '<div class="card">暂无申论试卷</div>'}
      </div>`;

    hydrateMath(pane);
    const slInp = pane.querySelector('#slSearchInp');
    if (slInp) {
      slInp.addEventListener('input', e => {
        state.slSearch = e.target.value;
        const pos = e.target.selectionStart;
        renderShenlunView();
        const ni = document.getElementById('slSearchInp');
        if (ni) { ni.focus(); ni.setSelectionRange(pos, pos); }
      });
    }
    pane.querySelectorAll('[data-sl-pick]').forEach(b => b.addEventListener('click', () => {
      state.slPaperId = b.getAttribute('data-sl-pick');
      state.slHighlightMat = 0;
      renderShenlunView();
    }));
    pane.querySelectorAll('[data-sl-mat-jump], [data-sl-focus-mat]').forEach(b => b.addEventListener('click', () => {
      const mnum = Number(b.getAttribute('data-sl-mat-jump') || b.getAttribute('data-sl-focus-mat'));
      state.slHighlightMat = mnum;
      renderShenlunView();
      const el = document.getElementById(`sl-mat-${mnum}`);
      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }));
    pane.querySelectorAll('[data-sl-draft]').forEach(ta => {
      ta.addEventListener('input', () => {
        const id = ta.getAttribute('data-sl-draft');
        const lim = Number(ta.getAttribute('data-sl-limit')) || 0;
        store.slDrafts[id] = ta.value;
        store.slDraftTimes[id] = new Date().toISOString();
        saveStore();
        const len = ta.value.replace(/\s+/g, '').length;
        const over = lim > 0 && len > lim;
        const cntEl = pane.querySelector(`[data-sl-cnt="${CSS.escape(id)}"]`);
        if (cntEl) {
          cntEl.textContent = `${len}${lim ? ' / ' + lim : ''} 字${over ? '（已超字数！）' : ''}`;
          cntEl.classList.toggle('over', over);
        }
      });
    });
    pane.querySelectorAll('[data-sl-toggle-ans]').forEach(b => b.addEventListener('click', () => {
      const id = b.getAttribute('data-sl-toggle-ans');
      state.slRevealed[id] = !state.slRevealed[id];
      renderShenlunView();
    }));
    pane.querySelectorAll('[data-sl-copy-ai]').forEach(b => b.addEventListener('click', () => {
      const id = b.getAttribute('data-sl-copy-ai');
      const q = SL_Q_MAP.get(id);
      if (q && cur) copyText(buildShenlunAiPrompt(cur, q), '已复制「给定材料 + 题干 + 我的作答」AI 批改提示词');
    }));
    pane.querySelector('#slTimerToggleBtn')?.addEventListener('click', () => {
      if (state.slTimer.running) stopSlTimer();
      else startSlTimer();
      renderShenlunView();
    });
    pane.querySelector('#slTimerResetBtn')?.addEventListener('click', () => {
      stopSlTimer();
      state.slTimer.paperId = cur ? cur.id : '';
      state.slTimer.totalSec = slMin * 60;
      state.slTimer.remainSec = slMin * 60;
      state.slTimer.warned = false;
      renderShenlunView();
    });
    bindNoteWidgetEvents(pane, () => renderShenlunView());
  }

  /* ================= VIEW 5B: 时间板块（考场控速 & 各板块耗时实测） ================= */
  function stopExamClock() {
    if (state.examClock.handle) {
      clearInterval(state.examClock.handle);
      state.examClock.handle = null;
    }
    state.examClock.running = false;
  }

  function updateExamClockDom() {
    const ck = state.examClock;
    const dig = document.getElementById('examClockDigits');
    const disp = document.getElementById('examClockDisplay');
    const sub = document.getElementById('examClockSub');
    if (!dig) return;
    if (ck.mode === 'down') {
      dig.textContent = ck.remainSec >= 0 ? fmtSec(ck.remainSec) : `+${fmtSec(-ck.remainSec)}`;
      if (disp) {
        disp.classList.toggle('over', ck.remainSec <= 0);
        disp.classList.toggle('warn', ck.remainSec > 0 && ck.remainSec <= Math.min(600, Math.round(ck.totalSec * 0.15)));
      }
      if (sub) {
        const donePct = ck.totalSec > 0 ? Math.min(100, Math.round(((ck.totalSec - Math.max(0, ck.remainSec)) / ck.totalSec) * 100)) : 0;
        sub.textContent = ck.remainSec <= 0
          ? `🔔 已超出设定时长（${Math.round(ck.totalSec / 60)} 分钟）`
          : `${ck.label} · 进度 ${donePct}% · 已过 ${fmtSec(ck.totalSec - ck.remainSec)}`;
      }
    } else {
      dig.textContent = fmtSec(ck.elapsedSec);
      if (disp) { disp.classList.remove('over', 'warn'); }
      if (sub) sub.textContent = `${ck.label} · 正计时模式`;
    }
  }

  function startExamClock() {
    if (state.examClock.running) return;
    state.examClock.running = true;
    state.examClock.handle = setInterval(() => {
      const ck = state.examClock;
      if (!ck.running) return;
      if (ck.mode === 'down') {
        ck.remainSec--;
        if (!ck.warned && ck.remainSec <= 0) {
          ck.warned = true;
          if (ck.sound) playTimerBeep();
          showToast(`🔔 「${ck.label}」倒计时结束！`);
        }
      } else {
        ck.elapsedSec++;
      }
      updateExamClockDom();
    }, 1000);
  }

  function setExamClockPreset(label, mins, mode = 'down') {
    stopExamClock();
    const ck = state.examClock;
    ck.label = label;
    ck.mode = mode;
    ck.totalSec = Math.max(60, Math.round(mins * 60));
    ck.remainSec = ck.totalSec;
    ck.elapsedSec = 0;
    ck.warned = false;
    renderTimeView();
  }

  function computeModuleTimingStats(timeRange) {
    const allLogs = buildFlatLogs();
    const today = localDateStr(new Date());
    const nowMs = Date.now();
    const byMod = {};
    for (const m of XC.modules) {
      byMod[m.id] = {
        mod: m,
        timedCount: 0,
        totalCount: 0,
        okCount: 0,
        totalSec: 0,
        minSec: Infinity,
        maxSec: 0,
        targetSec: MODULE_TARGET_SEC[m.id] || 55,
      };
    }
    let grandTotalSec = 0;
    let grandTimedCount = 0;
    let grandOkCount = 0;
    for (const r of allLogs) {
      if (state.region !== 'all' && r.q.region !== state.region) continue;
      if (timeRange === 'today' && r.date !== today) continue;
      if (timeRange === '7d' && (nowMs - new Date(r.ts).getTime()) > 7 * 86400000) continue;
      if (timeRange === '30d' && (nowMs - new Date(r.ts).getTime()) > 30 * 86400000) continue;
      const bucket = byMod[r.q.mod];
      if (!bucket) continue;
      bucket.totalCount++;
      if (r.res === 'ok') bucket.okCount++;
      if (r.sec > 0 && r.sec < 600) {
        bucket.timedCount++;
        bucket.totalSec += r.sec;
        if (r.sec < bucket.minSec) bucket.minSec = r.sec;
        if (r.sec > bucket.maxSec) bucket.maxSec = r.sec;
        grandTotalSec += r.sec;
        grandTimedCount++;
        if (r.res === 'ok') grandOkCount++;
      }
    }
    return { byMod, grandTotalSec, grandTimedCount, grandOkCount };
  }

  function renderTimeView() {
    const pane = document.getElementById('view-time');
    const bp = PACE_BLUEPRINTS[state.timeBlueprint] || PACE_BLUEPRINTS.gk_fs;
    const stats = computeModuleTimingStats(state.timeRange);
    const ck = state.examClock;
    const regionTarget = getRegionAvgTargetSec(state.region);
    const overallAvg = stats.grandTimedCount ? Math.round(stats.grandTotalSec / stats.grandTimedCount) : null;

    // Identify slowest & fastest timed module
    const timedMods = XC.modules
      .map(m => ({ ...stats.byMod[m.id], avgSec: stats.byMod[m.id].timedCount ? Math.round(stats.byMod[m.id].totalSec / stats.byMod[m.id].timedCount) : null }))
      .filter(x => x.avgSec !== null);
    const overMods = timedMods.filter(x => x.avgSec > x.targetSec).sort((a, b) => (b.avgSec / b.targetSec) - (a.avgSec / a.targetSec));

    // Recent sessions with module stats (or reconstructed from qIds)
    const recentSessions = (store.sessions || []).slice(0, 8);

    const ckDispCls = [
      'exam-clock-display',
      ck.mode === 'down' && ck.remainSec <= 0 ? 'over' : (ck.mode === 'down' && ck.remainSec <= Math.min(600, Math.round(ck.totalSec * 0.15)) ? 'warn' : ''),
    ].filter(Boolean).join(' ');

    pane.innerHTML = `
      <div class="section-head">
        <div>
          <h2>⏱ 时间板块 · 考场限时标准 & 各板块耗时实测</h2>
          <div class="section-sub">国考行测 120 分钟 / 申论 180 分钟 · 广东省考（含广深）行测 90 分钟 / 申论 150 分钟 · 刷题时自动实时追踪每个板块用时</div>
        </div>
        <div class="seg-ctrl">
          <button type="button" class="${state.timeRange === 'all' ? 'active' : ''}" data-trange="all">全部记录</button>
          <button type="button" class="${state.timeRange === 'today' ? 'active' : ''}" data-trange="today">今天</button>
          <button type="button" class="${state.timeRange === '7d' ? 'active' : ''}" data-trange="7d">近 7 天</button>
          <button type="button" class="${state.timeRange === '30d' ? 'active' : ''}" data-trange="30d">近 30 天</button>
        </div>
      </div>

      <!-- 1. Official Exam Time Limits Comparison -->
      <div class="card" style="margin-bottom:14px">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:10px">
          <div>
            <h3 style="margin:0;font-size:15px">📋 国考 & 省考官方考试时间限制对照表</h3>
            <div style="font-size:12px;color:var(--muted);margin-top:2px">点击整卷模考时，系统会自动按对应考区官方时长开启考场倒计时（国考 120 分 / 广东·深圳·广州 90 分）</div>
          </div>
          <span class="tag ok">✓ 2025–2026 最新考纲核验</span>
        </div>
        <div class="time-std-grid">
          ${EXAM_STANDARDS.map(s => `
            <div class="time-std-card ${s.featured ? 'featured' : ''}">
              <div class="time-std-head">
                <span class="time-std-title">${esc(s.title)}</span>
                <span class="tag" style="font-size:10.5px;padding:1px 6px">${esc(s.tag)}</span>
              </div>
              <div class="time-std-nums">
                <div class="time-std-box">
                  <small>行测时限</small>
                  <b>${s.xcMin} 分钟</b>
                  <span>${esc(s.xcCount)} · ${esc(s.xcPace)}</span>
                </div>
                <div class="time-std-box">
                  <small>申论时限</small>
                  <b>${s.slMin} 分钟</b>
                  <span>${esc(s.slSlot)}</span>
                </div>
              </div>
              <div style="font-size:11.5px;color:var(--muted);line-height:1.45">${esc(s.note)}</div>
            </div>
          `).join('')}
        </div>
      </div>

      <!-- 2. My Per-Module Time Tracking + Standalone Exam Clock -->
      <div class="time-grid-2">
        <div class="card" style="grid-column: span 1">
          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:10px">
            <div>
              <h3 style="margin:0;font-size:15px">📊 我的各板块做题耗时实测（${esc(regionLabel(state.region))}）</h3>
              <div style="font-size:12px;color:var(--muted);margin-top:2px">
                ${stats.grandTimedCount
                  ? `累计有效计时 <b>${fmtMinSec(stats.grandTotalSec)}</b>（${stats.grandTimedCount} 题 · 均 <b>${overallAvg}s</b>/题 · 参考线 ${regionTarget}s）`
                  : '在「刷题模式」或点击题目抽屉作答后，系统会自动记录每道题与每个板块的真实耗时！'}
              </div>
            </div>
            ${overMods.length ? `<span class="tag bad">⚠️ ${overMods.length} 个板块偏慢：${overMods.slice(0, 2).map(x => x.mod.short).join('、')}</span>` : (timedMods.length ? '<span class="tag ok">⚡ 全部已测板块均达标</span>' : '')}
          </div>

          ${XC.modules.map(m => {
            const b = stats.byMod[m.id];
            const avg = b.timedCount ? Math.round(b.totalSec / b.timedCount) : null;
            const rate = b.totalCount ? Math.round((b.okCount / b.totalCount) * 100) : null;
            const share = stats.grandTotalSec > 0 ? Math.round((b.totalSec / stats.grandTotalSec) * 100) : 0;
            const maxBarSec = Math.max(b.targetSec * 1.6, avg || 0, 100);
            const fillPct = avg !== null ? Math.min(100, Math.round((avg / maxBarSec) * 100)) : 0;
            const targetPct = Math.min(96, Math.round((b.targetSec / maxBarSec) * 100));
            const statusCls = avg === null ? '' : (avg <= b.targetSec ? 'ok' : (avg <= Math.round(b.targetSec * 1.2) ? 'half' : 'bad'));
            const statusLbl = avg === null
              ? '<span class="tag">待测速</span>'
              : (statusCls === 'ok'
                ? '<span class="tag ok">⚡ 达标</span>'
                : (statusCls === 'half' ? '<span class="tag half">🟡 略慢</span>' : '<span class="tag bad">🔴 超时</span>'));
            return `
              <div class="mod-time-row" data-mod="${m.id}">
                <div class="mod-time-name">
                  <b>${esc(m.short)}</b>
                  <small>建议 ≤ ${b.targetSec}s/题</small>
                </div>
                <div class="mod-time-bar-wrap">
                  <div class="mod-time-track" title="竖线为建议红线（${b.targetSec}s/题）">
                    <div class="mod-time-fill ${statusCls}" style="width:${fillPct}%"></div>
                    <span class="mod-time-target-line" style="left:${targetPct}%"></span>
                  </div>
                  <div class="mod-time-meta">
                    <span>${b.timedCount ? `已计时 ${b.timedCount} 题 · 占总时长 ${share}%` : '暂未产生计时数据'}${b.timedCount >= 2 ? ` · 最快 ${b.minSec}s / 最慢 ${b.maxSec}s` : ''}</span>
                    ${rate !== null ? `<span>正确率 <b>${rate}%</b></span>` : ''}
                  </div>
                </div>
                <div class="mod-time-nums">
                  <b>${b.timedCount ? fmtMinSec(b.totalSec) : '—'}</b>
                  <span>${avg !== null ? `实测 ${avg}s / 建议 ${b.targetSec}s` : `目标 ${b.targetSec}s/题`}</span>
                </div>
                <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                  ${statusLbl}
                  <button type="button" class="btn xs soft" data-time-drill-mod="${m.id}" title="按该板块标准配速抽 20 题开启限时倒计时训练">⏱ 限时练</button>
                </div>
              </div>`;
          }).join('')}
        </div>

        <div class="exam-clock-card">
          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px">
            <h3 style="margin:0;font-size:15px">⏲️ 独立考场倒计时器</h3>
            <div class="seg-ctrl">
              <button type="button" class="${ck.mode === 'down' ? 'active' : ''}" data-ck-mode="down">倒计时</button>
              <button type="button" class="${ck.mode === 'up' ? 'active' : ''}" data-ck-mode="up">正计时</button>
            </div>
          </div>
          <div style="font-size:12px;color:var(--muted);margin-top:-6px">适合刷纸质真题卷、手写申论或单板块脱机限时训练（到点自动响铃提醒）</div>

          <div class="${ckDispCls}" id="examClockDisplay">
            <div class="exam-clock-digits" id="examClockDigits">${ck.mode === 'down' ? (ck.remainSec >= 0 ? fmtSec(ck.remainSec) : `+${fmtSec(-ck.remainSec)}`) : fmtSec(ck.elapsedSec)}</div>
            <div style="font-size:12px;color:var(--muted);margin-top:4px" id="examClockSub">${esc(ck.label)} · ${ck.mode === 'down' ? `设定 ${Math.round(ck.totalSec / 60)} 分钟` : '正计时模式'}</div>
          </div>

          <div class="exam-clock-controls">
            <button type="button" class="btn primary" id="ckToggleBtn">${ck.running ? '⏸ 暂停' : '▶ 开始计时'}</button>
            <button type="button" class="btn" id="ckResetBtn">↺ 重置</button>
            <button type="button" class="btn sm ${ck.sound ? 'soft' : ''}" id="ckSoundBtn">${ck.sound ? '🔔 到点提示音：开' : '🔕 提示音：关'}</button>
          </div>

          <div>
            <div style="font-size:11.5px;font-weight:750;color:var(--muted);margin-bottom:6px">考场快捷预设：</div>
            <div class="exam-clock-presets">
              <button type="button" class="btn xs soft" data-ck-preset="国考行测模考|120">国考行测 120分</button>
              <button type="button" class="btn xs soft" data-ck-preset="广东/深圳行测模考|90">广东/深圳行测 90分</button>
              <button type="button" class="btn xs soft" data-ck-preset="国考申论模考|180">国考申论 180分</button>
              <button type="button" class="btn xs soft" data-ck-preset="广东/省考申论模考|150">广东申论 150分</button>
              <button type="button" class="btn xs" data-ck-preset="资料分析 4篇(20题)|25">资料 25分</button>
              <button type="button" class="btn xs" data-ck-preset="言语理解 30题|28">言语 28分</button>
              <button type="button" class="btn xs" data-ck-preset="判断推理 35题|32">判断 32分</button>
              <button type="button" class="btn xs" data-ck-preset="数量关系 10-15题|12">数量 12分</button>
            </div>
          </div>

          <div style="display:flex;align-items:center;gap:6px;padding-top:8px;border-top:1px solid var(--line)">
            <span style="font-size:12px;color:var(--muted)">自定义分钟：</span>
            <input type="number" id="ckCustomMin" min="1" max="300" value="${Math.round(ck.totalSec / 60)}" style="width:76px;padding:4px 8px;border-radius:7px;border:1px solid var(--line-strong);background:var(--soft);font-family:var(--mono)">
            <button type="button" class="btn xs primary" id="ckApplyCustomBtn">应用</button>
          </div>
        </div>
      </div>

      <!-- 3. Interactive Pacing Blueprint -->
      <div class="card" style="margin-bottom:14px">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:10px">
          <div>
            <h3 style="margin:0;font-size:15px">🎯 整卷时间分配蓝图（点击切换考区与科目）</h3>
            <div style="font-size:12px;color:var(--muted);margin-top:2px">${esc(bp.orderTip)}</div>
          </div>
          ${bp.kind === 'xc' && bp.region !== 'all'
            ? `<button type="button" class="btn sm primary" id="bpStartLatestBtn">⚡ 按此限时开刷最新${esc(bp.region)}真题 (${bp.totalMin}分)</button>`
            : (bp.kind === 'sl' ? `<button type="button" class="btn sm primary" id="bpGoSlBtn">📖 去申论工作台限时模考 (${bp.totalMin}分)</button>` : '')}
        </div>

        <div class="seg-ctrl" style="margin-bottom:10px;flex-wrap:wrap">
          <button type="button" class="${state.timeBlueprint === 'gk_fs' ? 'active' : ''}" data-bp="gk_fs">国考副省 120分</button>
          <button type="button" class="${state.timeBlueprint === 'gk_ds' ? 'active' : ''}" data-bp="gk_ds">国考地市 120分</button>
          <button type="button" class="${state.timeBlueprint === 'gd' ? 'active' : ''}" data-bp="gd">广东省考 90分</button>
          <button type="button" class="${state.timeBlueprint === 'sz' ? 'active' : ''}" data-bp="sz">深圳市考 90分</button>
          <button type="button" class="${state.timeBlueprint === 'lk' ? 'active' : ''}" data-bp="lk">全国联考 120分</button>
          <button type="button" class="${state.timeBlueprint === 'sl_gk' ? 'active' : ''}" data-bp="sl_gk">国考申论 180分</button>
          <button type="button" class="${state.timeBlueprint === 'sl_gd' ? 'active' : ''}" data-bp="sl_gd">广东申论 150分</button>
        </div>

        <div class="pace-timeline" title="${esc(bp.name)}">
          ${bp.items.map(it => {
            const w = ((it.min / bp.totalMin) * 100).toFixed(2);
            const isCard = it.mod === 'card';
            return `<div class="pace-seg ${isCard ? 'card-seg' : ''}" ${!isCard ? `data-mod="${it.mod}"` : ''} style="width:${w}%" title="${esc(it.name)}：建议 ${it.min} 分钟（占 ${Math.round((it.min / bp.totalMin) * 100)}%）">${it.min >= 7 ? `${esc(it.name.slice(0, 4))} ${it.min}m` : `${it.min}m`}</div>`;
          }).join('')}
        </div>

        <div style="overflow-x:auto">
          <table class="data-table">
            <thead>
              <tr>
                <th>板块 / 阶段</th>
                <th class="num">题量 / 任务</th>
                <th class="num">建议时长</th>
                <th class="num">单题红线</th>
                <th>实战控速策略</th>
              </tr>
            </thead>
            <tbody>
              ${bp.items.map(it => {
                const isCard = it.mod === 'card';
                return `<tr ${!isCard ? `data-mod="${it.mod}"` : ''}>
                  <td>${isCard ? `<span class="tag">${esc(it.name)}</span>` : `<span class="tag mod">${esc(it.name)}</span>`}</td>
                  <td class="num">${esc(it.count)}</td>
                  <td class="num"><b>${it.min} 分钟</b></td>
                  <td class="num">${it.perSec ? `${it.perSec}s / 题` : '—'}</td>
                  <td style="color:var(--text)">${esc(it.tip)}</td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
      </div>

      <!-- 4. Recent Session Per-Module Timing Breakdown -->
      <div class="card">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px;margin-bottom:10px">
          <div>
            <h3 style="margin:0;font-size:15px">🗂️ 近期整卷 / 专项「各板块耗时」实录</h3>
            <div style="font-size:12px;color:var(--muted);margin-top:2px">每次在「刷题模式」交卷后，各板块实际用时会自动存档于此，方便纵向对比控速进步</div>
          </div>
          <button type="button" class="btn xs soft" id="timeGoHistSessBtn">查看全部会话 →</button>
        </div>
        ${recentSessions.length ? recentSessions.map(s => {
          const msObj = s.modStats || {};
          const modChips = XC.modules.filter(m => msObj[m.id] && msObj[m.id].total > 0).map(m => {
            const b = msObj[m.id];
            const mAvg = b.done ? Math.round(b.sec / b.done) : 0;
            return `<span class="sess-mod-chip" data-mod="${m.id}" title="${esc(m.name)}：共 ${b.total} 题，答对 ${b.ok} 题，总用时 ${fmtMinSec(b.sec)}">${esc(m.short)} ${fmtSec(b.sec)}${mAvg ? ` (${mAvg}s/题)` : ''}</span>`;
          }).join('');
          const limTxt = s.limitSec > 0
            ? (s.sec <= s.limitSec
              ? `<span class="tag ok">限时 ${Math.round(s.limitSec / 60)}分 · 结余 ${fmtMinSec(s.limitSec - s.sec)}</span>`
              : `<span class="tag bad">限时 ${Math.round(s.limitSec / 60)}分 · 超时 ${fmtMinSec(s.sec - s.limitSec)}</span>`)
            : '';
          return `<div class="session-card" style="margin-bottom:8px">
            <div class="session-meta">
              <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
                <b>${esc(s.title)}</b>
                <span style="font-size:11.5px;color:var(--muted);font-family:var(--mono)">${localDateStr(s.ts)} ${localTimeStr(s.ts)}</span>
                ${limTxt}
              </div>
              <div class="session-stats">
                <span>作答 <b>${s.done}/${s.total}</b></span>
                <span>正确率 <b style="color:${s.rate >= 80 ? 'var(--ok)' : s.rate >= 60 ? 'var(--half)' : 'var(--bad)'}">${s.rate}%</b></span>
                <span>总用时 <b>${fmtSec(s.sec)}</b>（均 <b>${s.avgSec}s</b>/题）</span>
              </div>
              ${modChips ? `<div class="sess-mod-chips">${modChips}</div>` : ''}
            </div>
          </div>`;
        }).join('') : '<div style="text-align:center;color:var(--muted);padding:24px">还没有交卷记录。去「刷题模式」刷一套真题或 20 题专项，交卷后各板块实际用时就会自动汇总在这里！</div>'}
      </div>`;

    // Bind Time View events
    pane.querySelectorAll('[data-trange]').forEach(b => b.addEventListener('click', () => {
      state.timeRange = b.getAttribute('data-trange');
      renderTimeView();
    }));
    pane.querySelectorAll('[data-bp]').forEach(b => b.addEventListener('click', () => {
      state.timeBlueprint = b.getAttribute('data-bp');
      renderTimeView();
    }));
    pane.querySelectorAll('[data-time-drill-mod]').forEach(b => b.addEventListener('click', () => {
      const mid = b.getAttribute('data-time-drill-mod');
      const m = MOD_MAP[mid];
      const pool = getFilteredQuestions({ mod: mid, ignoreStatus: true, search: '' });
      const chosen = pool.slice(0, 20).map(q => q.id);
      if (!chosen.length) { showToast(`当前筛选范围下暂无「${m?.short || mid}」题目`); return; }
      const limitSec = computeRecommendedLimitSec(chosen);
      startQuizSession(`⏱ 限时提速专练 · ${m?.name || mid} (${chosen.length}题)`, chosen, 'exam', false, { limitSec });
    }));
    pane.querySelector('#bpStartLatestBtn')?.addEventListener('click', () => {
      const cand = XC.papers.find(p => p.region === bp.region && (!bp.ptype || p.ptype === bp.ptype))
        || XC.papers.find(p => p.region === bp.region);
      if (!cand) { showToast('未找到匹配试卷'); return; }
      const ids = XC.questions.filter(q => q.paperId === cand.id).map(q => q.id);
      startQuizSession(`${cand.year}年${regionLabel(cand.region)}行测（${cand.ptype} · 限时${bp.totalMin}分）`, ids, 'exam', false, { limitSec: bp.totalMin * 60 });
    });
    pane.querySelector('#bpGoSlBtn')?.addEventListener('click', () => {
      const cand = SL.papers.find(p => p.region === bp.region) || SL.papers[0];
      if (cand) state.slPaperId = cand.id;
      state.view = 'shenlun';
      syncViewNav();
      renderAll();
    });
    pane.querySelector('#timeGoHistSessBtn')?.addEventListener('click', () => {
      state.view = 'history';
      state.histTab = 'sessions';
      syncViewNav();
      renderAll();
    });

    // Exam clock bindings
    pane.querySelectorAll('[data-ck-mode]').forEach(b => b.addEventListener('click', () => {
      stopExamClock();
      state.examClock.mode = b.getAttribute('data-ck-mode');
      renderTimeView();
    }));
    pane.querySelector('#ckToggleBtn')?.addEventListener('click', () => {
      if (state.examClock.running) stopExamClock();
      else startExamClock();
      renderTimeView();
    });
    pane.querySelector('#ckResetBtn')?.addEventListener('click', () => {
      stopExamClock();
      state.examClock.remainSec = state.examClock.totalSec;
      state.examClock.elapsedSec = 0;
      state.examClock.warned = false;
      renderTimeView();
    });
    pane.querySelector('#ckSoundBtn')?.addEventListener('click', () => {
      state.examClock.sound = !state.examClock.sound;
      renderTimeView();
    });
    pane.querySelectorAll('[data-ck-preset]').forEach(b => b.addEventListener('click', () => {
      const [lbl, mins] = b.getAttribute('data-ck-preset').split('|');
      setExamClockPreset(lbl, Number(mins), 'down');
    }));
    pane.querySelector('#ckApplyCustomBtn')?.addEventListener('click', () => {
      const v = Math.max(1, Math.min(300, Number(pane.querySelector('#ckCustomMin')?.value) || 30));
      setExamClockPreset(`自定义限时 ${v} 分钟`, v, 'down');
    });
    updateExamClockDom();
  }

  /* ================= VIEW 6: 做题记录 ================= */
  function localDateStr(isoOrDate) {
    const d = isoOrDate instanceof Date ? isoOrDate : new Date(isoOrDate);
    if (isNaN(d.getTime())) return '';
    const pad = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  function localTimeStr(iso) {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '--:--';
    const pad = n => String(n).padStart(2, '0');
    return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function buildFlatLogs() {
    const rows = [];
    for (const [qid, arr] of Object.entries(store.logs || {})) {
      const q = Q_MAP.get(qid);
      if (!q) continue;
      for (let i = 0; i < arr.length; i++) {
        const l = arr[i];
        if (!l || !l.ts) continue;
        rows.push({
          qid,
          q,
          ts: l.ts,
          date: localDateStr(l.ts),
          time: localTimeStr(l.ts),
          res: l.res || 'ok',
          opt: l.opt || '',
          sec: l.sec || 0,
          attemptNo: i + 1,
          totalAttempts: arr.length,
        });
      }
    }
    rows.sort((a, b) => (b.ts > a.ts ? 1 : b.ts < a.ts ? -1 : 0));
    return rows;
  }

  function computeDayStreak(dayCounts) {
    let streak = 0;
    const d = new Date();
    // If today has 0, allow streak ending yesterday
    if (!dayCounts[localDateStr(d)]) d.setDate(d.getDate() - 1);
    while (dayCounts[localDateStr(d)] > 0) {
      streak++;
      d.setDate(d.getDate() - 1);
    }
    return streak;
  }

  const WEEKDAYS_ZH = ['日', '一', '二', '三', '四', '五', '六'];

  function buildGithubHeatmapHtml(dayStats, spanMode) {
    const weeks = spanMode === 'year' ? 52 : 26;
    const today = new Date();
    const todayStr = localDateStr(today);
    const endDay = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    // Align startDay to Monday (weeks - 1) weeks before endDay's Monday
    const endDow = (endDay.getDay() + 6) % 7; // Mon=0 .. Sun=6
    const startDay = new Date(endDay);
    startDay.setDate(endDay.getDate() - endDow - (weeks - 1) * 7);

    const monthLabels = [];
    const colsHtml = [];
    let spanTotal = 0;
    let lastMonth = -1;

    for (let w = 0; w < weeks; w++) {
      const colStart = new Date(startDay);
      colStart.setDate(startDay.getDate() + w * 7);
      const m = colStart.getMonth() + 1;
      let mLbl = '';
      if (m !== lastMonth) {
        // Avoid overlapping adjacent month labels at column 0 vs 1
        if (w === 0 || m !== lastMonth) mLbl = `${m}月`;
        lastMonth = m;
      }
      monthLabels.push(`<span class="kylog-hm-mlbl">${mLbl}</span>`);

      let cells = '';
      for (let d = 0; d < 7; d++) {
        const cur = new Date(colStart);
        cur.setDate(colStart.getDate() + d);
        const ds = localDateStr(cur);
        const isFuture = cur > endDay;
        const st = dayStats[ds] || { total: 0, ok: 0, half: 0, bad: 0 };
        if (!isFuture) spanTotal += st.total;
        const lv = st.total === 0 ? '' : st.total < 10 ? 'l1' : st.total < 30 ? 'l2' : st.total < 60 ? 'l3' : 'l4';
        const wd = WEEKDAYS_ZH[cur.getDay()];
        const cls = [
          'kylog-hm-cell',
          lv,
          isFuture ? 'future' : '',
          ds === todayStr ? 'today' : '',
          state.histDate === ds ? 'active' : '',
        ].filter(Boolean).join(' ');
        cells += `<button type="button" class="${cls}" ${isFuture ? 'disabled' : ''} data-hm-day="${ds}" data-hm-wd="${wd}" data-hm-tot="${st.total}" data-hm-ok="${st.ok}" data-hm-half="${st.half}" data-hm-bad="${st.bad}"></button>`;
      }
      colsHtml.push(`<div class="kylog-hm-col">${cells}</div>`);
    }

    const todayCnt = (dayStats[todayStr] && dayStats[todayStr].total) || 0;
    return {
      spanTotal,
      todayCnt,
      html: `<div class="kylog-hm-scroll">
        <div class="kylog-hm-box">
          <div class="kylog-hm-months">
            <span class="kylog-hm-spacer"></span>
            <div class="kylog-hm-mrow">${monthLabels.join('')}</div>
          </div>
          <div class="kylog-hm-body">
            <div class="kylog-hm-axis"><span>一</span><span></span><span>三</span><span></span><span>五</span><span></span><span>日</span></div>
            <div class="kylog-hm-grid">${colsHtml.join('')}</div>
          </div>
        </div>
      </div>`,
    };
  }

  function bindGithubHeatmapTooltips(container) {
    const tip = document.getElementById('ghTooltip');
    if (!tip || !container) return;
    container.querySelectorAll('.kylog-hm-cell:not(.future)').forEach(cell => {
      cell.addEventListener('mouseenter', () => {
        const ds = cell.getAttribute('data-hm-day');
        const wd = cell.getAttribute('data-hm-wd');
        const tot = Number(cell.getAttribute('data-hm-tot') || 0);
        const ok = Number(cell.getAttribute('data-hm-ok') || 0);
        const half = Number(cell.getAttribute('data-hm-half') || 0);
        const bad = Number(cell.getAttribute('data-hm-bad') || 0);
        tip.innerHTML = `<div class="tip-main">${ds}（周${wd}）· 提交 ${tot} 次</div>` +
          (tot ? `<div class="tip-sub">🟢 会 ${ok} · 🟡 半会 ${half} · 🔴 不会 ${bad}（点击下钻当天明细）</div>` : `<div class="tip-sub">当天暂无刷题提交</div>`);
        const rect = cell.getBoundingClientRect();
        tip.style.left = (rect.left + rect.width / 2) + 'px';
        tip.style.top = (rect.top - 8) + 'px';
        tip.classList.add('show');
      });
      cell.addEventListener('mouseleave', () => { tip.classList.remove('show'); });
    });
  }

  async function safeClearAllRecords() {
    const typed = prompt('⚠️ 危险操作：将清空本机与 Obsidian 本地硬盘中的全部刷题记录、AI 笔记与申论草稿（服务端会先自动生成 pre_clear 恢复快照）。\n\n如确认清空，请输入「清空」二字：');
    if (typed !== '清空') {
      if (typed !== null) showToast('未输入「清空」，已取消操作');
      return;
    }
    try {
      let snap = '';
      if (window.GWY_DISK && typeof window.GWY_DISK.clearKeysEverywhere === 'function') {
        const r = await window.GWY_DISK.clearKeysEverywhere(['gwy_wall_v1_state']);
        snap = r.snapshot || '';
      } else {
        localStorage.removeItem(STORAGE_KEY);
      }
      store = defaultStore();
      saveStore();
      renderAll();
      showToast(snap ? `已清空全部记录（已自动保存恢复快照 ${snap}）` : '已清空全部记录');
    } catch (e) {
      showToast('清空失败：' + (e.message || e));
    }
  }

  function renderHistoryView() {
    const pane = document.getElementById('view-history');
    const allLogs = buildFlatLogs();
    const today = localDateStr(new Date());
    const dueIds = getDueQuestionIds();

    const dayStats = {};
    const dayCounts = {};
    let totalSec = 0, secCount = 0;
    for (const r of allLogs) {
      if (!dayStats[r.date]) dayStats[r.date] = { total: 0, ok: 0, half: 0, bad: 0 };
      dayStats[r.date].total++;
      if (r.res === 'ok') dayStats[r.date].ok++;
      else if (r.res === 'half') dayStats[r.date].half++;
      else dayStats[r.date].bad++;
      dayCounts[r.date] = dayStats[r.date].total;
      if (r.sec > 0 && r.sec < 600) { totalSec += r.sec; secCount++; }
    }
    const todaySt = dayStats[today] || { total: 0, ok: 0, half: 0, bad: 0 };
    const todayCnt = todaySt.total;
    const todayRate = todayCnt ? Math.round((todaySt.ok / todayCnt) * 100) : null;
    const totalOk = allLogs.filter(r => r.res === 'ok').length;
    const totalRate = allLogs.length ? Math.round((totalOk / allLogs.length) * 100) : null;
    const streak = computeDayStreak(dayCounts);
    const avgSec = secCount ? Math.round(totalSec / secCount) : null;

    const ghHm = buildGithubHeatmapHtml(dayStats, state.histHmSpan);

    // Filter logs for timeline
    const nowMs = Date.now();
    const filteredLogs = allLogs.filter(r => {
      if (state.region !== 'all' && r.q.region !== state.region) return false;
      if (state.mod !== 'all' && r.q.mod !== state.mod) return false;
      if (state.histDate && r.date !== state.histDate) return false;
      if (!state.histDate) {
        if (state.histRange === 'today' && r.date !== today) return false;
        if (state.histRange === '7d' && (nowMs - new Date(r.ts).getTime()) > 7 * 86400000) return false;
        if (state.histRange === '30d' && (nowMs - new Date(r.ts).getTime()) > 30 * 86400000) return false;
      }
      if (state.histRes === 'wrong' && r.res === 'ok') return false;
      if (state.histRes === 'bad' && r.res !== 'bad') return false;
      if (state.histRes === 'half' && r.res !== 'half') return false;
      if (state.histRes === 'ok' && r.res !== 'ok') return false;
      return true;
    });

    const repeatQs = Object.entries(store.logs || {})
      .filter(([qid, arr]) => arr.length >= 2 && Q_MAP.has(qid))
      .map(([qid, arr]) => ({ q: Q_MAP.get(qid), logs: arr, lastTs: arr[arr.length - 1].ts }))
      .filter(x => (state.region === 'all' || x.q.region === state.region) && (state.mod === 'all' || x.q.mod === state.mod))
      .sort((a, b) => (b.lastTs > a.lastTs ? 1 : -1));

    let bodyHtml = '';
    if (state.histTab === 'timeline') {
      const slice = filteredLogs.slice(0, state.histLimit);
      const byDay = new Map();
      for (const r of slice) {
        if (!byDay.has(r.date)) byDay.set(r.date, []);
        byDay.get(r.date).push(r);
      }

      bodyHtml = `
        <div class="topics-toolbar" style="margin-bottom:12px">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <div class="seg-ctrl">
              <button type="button" class="${!state.histDate && state.histRange === 'all' ? 'active' : ''}" data-hrange="all">全部时间</button>
              <button type="button" class="${!state.histDate && state.histRange === 'today' ? 'active' : ''}" data-hrange="today">今天</button>
              <button type="button" class="${!state.histDate && state.histRange === '7d' ? 'active' : ''}" data-hrange="7d">近 7 天</button>
              <button type="button" class="${!state.histDate && state.histRange === '30d' ? 'active' : ''}" data-hrange="30d">近 30 天</button>
            </div>
            ${state.histDate ? `<span class="tag ok">已选中日期：${state.histDate} <button type="button" id="clearHistDateBtn" style="margin-left:4px;font-weight:800">×</button></span>` : ''}
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <div class="seg-ctrl">
              <button type="button" class="${state.histRes === 'all' ? 'active' : ''}" data-hres="all">全部结果</button>
              <button type="button" class="${state.histRes === 'wrong' ? 'active' : ''}" data-hres="wrong">仅错题/半会</button>
              <button type="button" class="${state.histRes === 'bad' ? 'active' : ''}" data-hres="bad">不会</button>
              <button type="button" class="${state.histRes === 'half' ? 'active' : ''}" data-hres="half">半会</button>
              <button type="button" class="${state.histRes === 'ok' ? 'active' : ''}" data-hres="ok">答对</button>
            </div>
          </div>
        </div>`;

      if (!slice.length) {
        bodyHtml += `<div class="card" style="text-align:center;color:var(--muted);padding:38px">
          ${allLogs.length ? '当前筛选条件下没有做题记录，试试切换时间或结果筛选' : '还没有做题记录哦！去「考点分布」「试卷墙」或「刷题模式」刷几道题，你的每一次作答、用时与三连绿进度都会自动记在这里。'}
        </div>`;
      } else {
        for (const [dateStr, items] of byDay.entries()) {
          const dOk = items.filter(x => x.res === 'ok').length;
          const dRate = Math.round((dOk / items.length) * 100);
          const dWrongIds = Array.from(new Set(items.filter(x => x.res !== 'ok').map(x => x.qid)));
          const isToday = dateStr === today;
          bodyHtml += `<div class="hist-day-group">
            <div class="hist-day-head">
              <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
                <b>${dateStr}${isToday ? '（今天）' : ''}</b>
                <span class="tag">${items.length} 次提交</span>
                <span class="tag ${dRate >= 80 ? 'ok' : dRate >= 60 ? 'half' : 'bad'}">正确率 ${dRate}%</span>
              </div>
              <div style="display:flex;gap:6px">
                ${dWrongIds.length ? `<button type="button" class="btn xs bad" data-hist-drill-day="${esc(dateStr)}">⚡ 重刷当天错题 (${dWrongIds.length})</button>` : ''}
              </div>
            </div>
            ${items.map(r => {
              const q = r.q;
              const resTag = r.res === 'ok' ? '<span class="tag ok">🟢 会</span>' : r.res === 'half' ? '<span class="tag half">🟡 半会</span>' : '<span class="tag bad">🔴 不会</span>';
              const ansDiff = r.opt ? `<span class="tag" style="font-family:var(--mono)">选 ${esc(r.opt)} / 答 ${esc(q.ans)}</span>` : `<span class="tag" style="font-family:var(--mono)">答 ${esc(q.ans)}</span>`;
              return `<div class="hist-item" data-mod="${q.mod}" data-hist-open="${esc(q.id)}">
                <div class="hist-time">${r.time}</div>
                <div class="hist-main">
                  <div class="hist-top">
                    <span class="tag mod" style="padding:1px 6px;font-size:10.5px">${esc(MOD_MAP[q.mod]?.short)}</span>
                    <b style="font-size:13px">[${esc(q.region)}] ${q.year} ${esc(q.ptype)} · 第 ${q.qnum} 题</b>
                    ${q.rawTopics.slice(0, 2).map(t => `<span class="tag" style="font-size:10.5px;padding:1px 6px">${esc(t)}</span>`).join('')}
                    ${r.totalAttempts > 1 ? `<span class="tag" style="font-size:10.5px;padding:1px 6px">#${r.attemptNo}/${r.totalAttempts} 刷</span>` : ''}
                  </div>
                  <div class="hist-stem">${esc(plainSnippet(q.stemMd, 120))}</div>
                </div>
                <div class="hist-right">
                  ${r.sec > 0 ? `<span style="font-family:var(--mono);font-size:11.5px;color:var(--muted)">${r.sec}s</span>` : ''}
                  ${ansDiff}
                  ${resTag}
                </div>
              </div>`;
            }).join('')}
          </div>`;
        }
        if (filteredLogs.length > slice.length) {
          bodyHtml += `<div style="text-align:center;margin-top:12px"><button type="button" class="btn" id="histLoadMoreBtn">加载更多记录（剩余 ${filteredLogs.length - slice.length} 条）</button></div>`;
        }
      }
    } else if (state.histTab === 'sessions') {
      const sess = store.sessions || [];
      if (!sess.length) {
        bodyHtml = `<div class="card" style="text-align:center;color:var(--muted);padding:38px">暂无整卷 / 专项刷题会话存档。每次在「刷题模式」交卷或退出（至少答 1 题）后会自动生成成绩单记录。</div>`;
      } else {
        bodyHtml = sess.map(s => {
          const modeLabel = s.mode === 'exam' ? '模考交卷' : s.mode === 'study' ? '背题模式' : '即选即判';
          const msObj = s.modStats || {};
          const modChips = XC.modules.filter(m => msObj[m.id] && msObj[m.id].total > 0).map(m => {
            const b = msObj[m.id];
            const mAvg = b.done ? Math.round(b.sec / b.done) : 0;
            return `<span class="sess-mod-chip" data-mod="${m.id}" title="${esc(m.name)}：共 ${b.total} 题，答对 ${b.ok} 题">${esc(m.short)} ${fmtSec(b.sec)}${mAvg ? ` (${mAvg}s/题)` : ''}</span>`;
          }).join('');
          const limBadge = s.limitSec > 0
            ? `<span class="tag ${s.sec <= s.limitSec ? 'ok' : 'bad'}">限时 ${Math.round(s.limitSec / 60)}分</span>`
            : '';
          const sSc = computeSessionScore(s);
          const sTier = getScoreTier(sSc.score100);
          return `<div class="session-card">
            <div class="session-meta">
              <div style="display:flex;align-items:center;gap:7px;flex-wrap:wrap">
                <b style="font-size:14.5px">${esc(s.title)}</b>
                <span class="score-pill ${sTier.cls}" title="当前口径：${getScoreMode() === 'weighted' ? '官方加权估分' : '等权折算'}">${sSc.isFullPaper ? `估分 ${fmtScore(sSc.score100)}分` : `${fmtScore(sSc.earned)}/${fmtScore(sSc.full)}分（折${fmtScore(sSc.score100)}分）`}</span>
                <span class="tag">${modeLabel}</span>
                ${limBadge}
                <span style="font-size:12px;color:var(--muted);font-family:var(--mono)">${localDateStr(s.ts)} ${localTimeStr(s.ts)}</span>
              </div>
              <div class="session-stats">
                <span>作答 <b>${s.done}/${s.total}</b> 题</span>
                <span>正确率 <b style="color:${s.rate >= 80 ? 'var(--ok)' : s.rate >= 60 ? 'var(--half)' : 'var(--bad)'}">${s.rate}%</b>（对 ${s.right} · 错 ${s.wrong}${s.blank ? ` · 未答 ${s.blank}` : ''}）</span>
                <span>总用时 <b>${fmtSec(s.sec)}</b>（均 <b>${s.avgSec}s</b>/题）</span>
              </div>
              ${modChips ? `<div class="sess-mod-chips">${modChips}</div>` : ''}
            </div>
            <div style="display:flex;gap:6px;flex-wrap:wrap">
              ${s.wrongIds && s.wrongIds.length ? `
                <button type="button" class="btn sm bad" data-sess-wrong="${esc(s.id)}">⚡ 重刷错题 (${s.wrongIds.length})</button>
                <button type="button" class="btn sm soft" data-sess-exp-md="${esc(s.id)}" title="导出本次会话错题为 Markdown">📥 导出错题</button>
                <button type="button" class="btn sm" data-sess-exp-pdf="${esc(s.id)}" title="导出本次会话错题为 A4/iPad PDF 打印卷">🖨 PDF</button>
              ` : ''}
              ${s.qIds && s.qIds.length ? `<button type="button" class="btn sm soft" data-sess-redo="${esc(s.id)}">再刷一遍</button>` : ''}
              <button type="button" class="btn sm" data-sess-del="${esc(s.id)}" title="删除此条会话记录">删除</button>
            </div>
          </div>`;
        }).join('');
      }
    } else {
      if (!repeatQs.length) {
        bodyHtml = `<div class="card" style="text-align:center;color:var(--muted);padding:38px">还没有刷过 ≥2 次的题目。重复刷错题后，这里会自动展示你每道题从「🔴 不会 → 🟡 半会 → 🟢🟢🟢 三连绿稳固」的演变轨迹。</div>`;
      } else {
        bodyHtml = `<div class="hist-day-group">
          <div class="hist-day-head">
            <b>同题多刷成长轨迹（共 ${repeatQs.length} 道重刷题）</b>
            <button type="button" class="btn xs bad" id="histDrillStillBadBtn">⚡ 专攻仍未通关题</button>
          </div>
          ${repeatQs.map(x => {
            const q = x.q;
            const dots = x.logs.map(l => {
              const icon = l.res === 'ok' ? '🟢' : l.res === 'half' ? '🟡' : '🔴';
              return `<span title="${localDateStr(l.ts)} ${localTimeStr(l.ts)}${l.opt ? ' 选' + l.opt : ''}">${icon}${l.opt || ''}</span>`;
            }).join(' → ');
            const m = computeMastery(q.id);
            return `<div class="hist-item" data-mod="${q.mod}" data-hist-open="${esc(q.id)}">
              <div class="hist-time">${x.logs.length} 刷</div>
              <div class="hist-main">
                <div class="hist-top">
                  <span class="tag mod" style="padding:1px 6px;font-size:10.5px">${esc(MOD_MAP[q.mod]?.short)}</span>
                  <b style="font-size:13px">[${esc(q.region)}] ${q.year} ${esc(q.ptype)} · 第 ${q.qnum} 题</b>
                  ${q.rawTopics.slice(0, 2).map(t => `<span class="tag" style="font-size:10.5px;padding:1px 6px">${esc(t)}</span>`).join('')}
                  ${m.solid ? '<span class="tag ok">🏆 已三连绿</span>' : m.isDue ? '<span class="tag bad">⏰ 今日到期</span>' : ''}
                </div>
                <div class="hist-stem">${esc(plainSnippet(q.stemMd, 110))}</div>
              </div>
              <div class="hist-right"><span class="traj-dots">${dots}</span></div>
            </div>`;
          }).join('')}
        </div>`;
      }
    }

    pane.innerHTML = `
      <div class="section-head">
        <div>
          <h2>做题记录 · 三连绿 SRS 到期队列 & GitHub 热力图</h2>
          <div class="section-sub">抗遗忘阶梯：🔴 不会 1天 → 🟡 半会 3天 → 🟢 1绿 7天 → 🟢🟢 2绿 15天 → 🏆 3绿稳固通关</div>
        </div>
        <div style="display:flex;gap:7px;flex-wrap:wrap">
          ${window.GWY_DISK && window.GWY_DISK.online ? `<button type="button" class="btn sm ok" id="writeObsSummaryBtn">写入今日 Obsidian 战报</button>` : ''}
          <button type="button" class="btn sm soft" id="exportHistMdBtn" ${!allLogs.length ? 'disabled' : ''}>导出做题日志 (.md)</button>
          <button type="button" class="btn sm bad" id="histClearAllBtn">🗑️ 清空所有记录</button>
        </div>
      </div>

      <div class="srs-due-panel">
        <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:8px">
          <div>
            <b style="font-size:14.5px;color:#c2410c">⏰ 今日到期复刷队列（${dueIds.length} 题）</b>
            <div style="font-size:12px;color:var(--muted);margin-top:2px">${dueIds.length ? '以下题目已按「三连绿 SRS」节奏到达复习节点，建议优先清空今日到期队列！' : '🎉 太棒了！今天暂时没有到期复刷题，可以安心开拓新考点或刷套卷。'}</div>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <button type="button" class="btn sm primary" id="srsDrillDueBtn" ${!dueIds.length ? 'disabled' : ''}>⚡ 一键开刷今日到期 (${dueIds.length})</button>
            <button type="button" class="btn sm" id="srsPrintDueBtn" ${!dueIds.length ? 'disabled' : ''}>🖨 打印到期题 PDF</button>
          </div>
        </div>
        ${dueIds.length ? `<div class="srs-due-list">
          ${dueIds.slice(0, 40).map(id => {
            const q = Q_MAP.get(id);
            const m = computeMastery(id);
            const icon = m.lastRes === 'bad' ? '🔴' : m.lastRes === 'half' ? '🟡' : '🟢';
            return `<button type="button" class="btn xs" data-mod="${q.mod}" style="background:var(--m-bg);color:var(--m-c);border-color:var(--m-bd)" data-hist-open="${esc(id)}">${icon} ${esc(q.region)} ${q.year}${esc(q.pshort)} #${q.qnum}</button>`;
          }).join('')}
          ${dueIds.length > 40 ? `<span class="tag">…还有 ${dueIds.length - 40} 题</span>` : ''}
        </div>` : ''}
      </div>

      <div class="kpi-grid">
        <div class="kpi-card"><div class="k-label">今日提交</div><div class="k-val">${todayCnt}</div><div class="k-sub">${todayRate !== null ? `今日正确率 ${todayRate}%` : '今天还未开刷'}</div></div>
        <div class="kpi-card"><div class="k-label">累计刷题人次</div><div class="k-val">${allLogs.length}</div><div class="k-sub">${totalRate !== null ? `历史总正确率 ${totalRate}%` : '等待首次作答'}</div></div>
        <div class="kpi-card"><div class="k-label">连续打卡天数</div><div class="k-val" style="color:var(--ok)">${streak} <span style="font-size:14px">天</span></div><div class="k-sub">活跃 ${Object.keys(dayCounts).length} 天 · 会话 ${(store.sessions || []).length} 次</div></div>
        <div class="kpi-card"><div class="k-label">累计计时 / 均时</div><div class="k-val">${fmtSec(totalSec)}</div><div class="k-sub">${avgSec !== null ? `平均 ${avgSec} 秒 / 题` : '刷题模式自动计时'}</div></div>
      </div>

      <div class="cal-wrap">
        <div class="cal-head">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <span style="font-size:13px;font-weight:750">${state.histHmSpan === 'year' ? '近一年' : '近半年'}共提交 <b>${ghHm.spanTotal}</b> 次</span>
            <span class="kylog-today-pill">今日提交 ${ghHm.todayCnt} 次</span>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <div class="seg-ctrl">
              <button type="button" class="${state.histHmSpan === 'half' ? 'active' : ''}" data-hmspan="half">近半年</button>
              <button type="button" class="${state.histHmSpan === 'year' ? 'active' : ''}" data-hmspan="year">近一年</button>
            </div>
            <div style="display:flex;align-items:center;gap:3px;font-size:11px;color:var(--muted)">
              <span>少</span>
              <span class="kylog-hm-cell" style="display:inline-block;cursor:default"></span>
              <span class="kylog-hm-cell l1" style="display:inline-block;cursor:default"></span>
              <span class="kylog-hm-cell l2" style="display:inline-block;cursor:default"></span>
              <span class="kylog-hm-cell l3" style="display:inline-block;cursor:default"></span>
              <span class="kylog-hm-cell l4" style="display:inline-block;cursor:default"></span>
              <span>多</span>
            </div>
          </div>
        </div>
        ${ghHm.html}
      </div>

      <div style="margin-bottom:12px">
        <div class="seg-ctrl">
          <button type="button" class="${state.histTab === 'timeline' ? 'active' : ''}" data-htab="timeline">逐题流水明细 (${filteredLogs.length})</button>
          <button type="button" class="${state.histTab === 'sessions' ? 'active' : ''}" data-htab="sessions">整卷 / 专项会话 (${(store.sessions || []).length})</button>
          <button type="button" class="${state.histTab === 'repeat' ? 'active' : ''}" data-htab="repeat">多刷成长轨迹 (${repeatQs.length})</button>
        </div>
      </div>

      ${bodyHtml}
    `;

    bindGithubHeatmapTooltips(pane);

    // Bind events
    pane.querySelector('#srsDrillDueBtn')?.addEventListener('click', () => startQuizSession(`今日到期复刷队列 (${dueIds.length}题)`, dueIds, 'instant', false));
    pane.querySelector('#srsPrintDueBtn')?.addEventListener('click', () => openPrintWorksheet(`今日到期复刷卷 (${today})`, dueIds));
    pane.querySelector('#histClearAllBtn')?.addEventListener('click', safeClearAllRecords);
    pane.querySelector('#writeObsSummaryBtn')?.addEventListener('click', async () => {
      const md = `# 公考刷题日报 (${today})\n\n- 今日提交：${todayCnt} 次（会 ${todaySt.ok} · 半会 ${todaySt.half} · 不会 ${todaySt.bad}${todayRate !== null ? ` · 正确率 ${todayRate}%` : ''}）\n- 累计刷题人次：${allLogs.length} ｜ 连续打卡：${streak} 天 ｜ 今日待复刷到期：${dueIds.length} 题\n`;
      const r = await window.GWY_DISK.writeDailySummary(today, { date: today, todayCnt, todayRate, totalLogs: allLogs.length, streak, dueCount: dueIds.length }, md);
      showToast(r && r.ok ? `已写入 Obsidian 战报：${today}.md` : '写入失败，请确认 server.py 正在运行');
    });
    pane.querySelectorAll('[data-hmspan]').forEach(b => b.addEventListener('click', () => {
      state.histHmSpan = b.getAttribute('data-hmspan'); renderHistoryView();
    }));
    pane.querySelectorAll('[data-hm-day]').forEach(b => b.addEventListener('click', () => {
      const ds = b.getAttribute('data-hm-day');
      state.histDate = state.histDate === ds ? '' : ds;
      state.histTab = 'timeline';
      document.getElementById('ghTooltip')?.classList.remove('show');
      renderHistoryView();
    }));
    pane.querySelectorAll('[data-htab]').forEach(b => b.addEventListener('click', () => {
      state.histTab = b.getAttribute('data-htab'); renderHistoryView();
    }));
    pane.querySelector('#clearHistDateBtn')?.addEventListener('click', () => {
      state.histDate = ''; renderHistoryView();
    });
    pane.querySelectorAll('[data-hrange]').forEach(b => b.addEventListener('click', () => {
      state.histDate = ''; state.histRange = b.getAttribute('data-hrange'); renderHistoryView();
    }));
    pane.querySelectorAll('[data-hres]').forEach(b => b.addEventListener('click', () => {
      state.histRes = b.getAttribute('data-hres'); renderHistoryView();
    }));
    pane.querySelector('#histLoadMoreBtn')?.addEventListener('click', () => {
      state.histLimit += 80; renderHistoryView();
    });
    const ctxIds = Array.from(new Set(filteredLogs.map(r => r.qid)));
    pane.querySelectorAll('[data-hist-open]').forEach(el => el.addEventListener('click', () => {
      openDrawer(el.getAttribute('data-hist-open'), ctxIds.length ? ctxIds : dueIds);
    }));
    pane.querySelectorAll('[data-hist-drill-day]').forEach(b => b.addEventListener('click', () => {
      const ds = b.getAttribute('data-hist-drill-day');
      const ids = Array.from(new Set(filteredLogs.filter(r => r.date === ds && r.res !== 'ok').map(r => r.qid)));
      startQuizSession(`${ds} 当天错题重刷`, ids, 'instant', false);
    }));
    pane.querySelectorAll('[data-sess-wrong]').forEach(b => b.addEventListener('click', () => {
      const s = (store.sessions || []).find(x => x.id === b.getAttribute('data-sess-wrong'));
      if (s && s.wrongIds?.length) startQuizSession(`错题重刷：${s.title}`, s.wrongIds, 'instant', false);
    }));
    pane.querySelectorAll('[data-sess-exp-md]').forEach(b => b.addEventListener('click', () => {
      const s = (store.sessions || []).find(x => x.id === b.getAttribute('data-sess-exp-md'));
      if (!s || !s.wrongIds?.length) return;
      const sSc = computeSessionScore(s);
      exportWrongBook({
        title: s.title,
        qIds: s.wrongIds,
        scoreLine: `估分 ${fmtScore(sSc.score100)}分 · 正确率 ${s.rate}% · 用时 ${fmtSec(s.sec)}`,
        format: 'md',
      });
    }));
    pane.querySelectorAll('[data-sess-exp-pdf]').forEach(b => b.addEventListener('click', () => {
      const s = (store.sessions || []).find(x => x.id === b.getAttribute('data-sess-exp-pdf'));
      if (!s || !s.wrongIds?.length) return;
      exportWrongBook({ title: s.title, qIds: s.wrongIds, format: 'pdf' });
    }));
    pane.querySelectorAll('[data-sess-redo]').forEach(b => b.addEventListener('click', () => {
      const s = (store.sessions || []).find(x => x.id === b.getAttribute('data-sess-redo'));
      if (s && s.qIds?.length) startQuizSession(s.title, s.qIds, s.mode || 'instant', false);
    }));
    pane.querySelectorAll('[data-sess-del]').forEach(b => b.addEventListener('click', () => {
      const sid = b.getAttribute('data-sess-del');
      store.sessions = (store.sessions || []).filter(x => x.id !== sid);
      saveStore();
      renderHistoryView();
    }));
    pane.querySelector('#histDrillStillBadBtn')?.addEventListener('click', () => {
      const ids = repeatQs.filter(x => !computeMastery(x.q.id).solid).map(x => x.q.id);
      if (!ids.length) { showToast('所有多刷题均已三连绿稳固通关！'); return; }
      startQuizSession('多刷未通关题专攻', ids, 'instant', false);
    });
    pane.querySelector('#exportHistMdBtn')?.addEventListener('click', () => {
      const lines = [
        `# 公考刷题记录日志（导出于 ${today}）`,
        '',
        `- 累计刷题人次：${allLogs.length} ｜ 历史总正确率：${totalRate !== null ? totalRate + '%' : '—'} ｜ 连续打卡：${streak} 天 ｜ 今日到期复刷：${dueIds.length} 题`,
        '',
      ];
      if ((store.sessions || []).length) {
        lines.push('## 整卷 / 专项刷题会话', '', '| 时间 | 标题 | 作答 | 正确率 | 用时 |', '| :--- | :--- | :---: | :---: | :---: |');
        for (const s of store.sessions.slice(0, 50)) {
          lines.push(`| ${localDateStr(s.ts)} ${localTimeStr(s.ts)} | ${s.title} | ${s.done}/${s.total} | ${s.rate}% | ${fmtSec(s.sec)} |`);
        }
        lines.push('');
      }
      lines.push('## 近期逐题流水（最近 200 条）', '', '| 日期时间 | 题目 | 模块 | 考点 | 作答/答案 | 结果 | 用时 |', '| :--- | :--- | :---: | :--- | :---: | :---: | ---: |');
      for (const r of allLogs.slice(0, 200)) {
        const resLabel = r.res === 'ok' ? '🟢会' : r.res === 'half' ? '🟡半会' : '🔴不会';
        lines.push(`| ${r.date} ${r.time} | [${r.q.region}] ${r.q.year} ${r.q.ptype} 第${r.q.qnum}题 | ${MOD_MAP[r.q.mod]?.short} | ${r.q.rawTopics.join('、')} | ${r.opt || '-'}/${r.q.ans} | ${resLabel} | ${r.sec ? r.sec + 's' : '-'} |`);
      }
      downloadFile(`公考做题记录-${today}.md`, lines.join('\n'), 'text/markdown');
      showToast('已导出做题记录日志 (.md)');
    });
  }

  /* ================= VIEW 7: 年度分析与我的统计 ================= */
  function renderAnalysisView() {
    const pane = document.getElementById('view-analysis');
    const uniqueQs = XC.questions.filter(q => !q.isDup && (state.region === 'all' || q.region === state.region));
    const totalAcc = computeAccuracy(uniqueQs.map(q => q.id));

    // Average sec across all logs with sec (overall & per-module)
    let totSec = 0, secCnt = 0;
    const modTimeMap = {};
    for (const [qid, arr] of Object.entries(store.logs)) {
      const q = Q_MAP.get(qid);
      if (state.region !== 'all' && q && q.region !== state.region) continue;
      for (const l of arr) {
        if (l.sec > 0 && l.sec < 600) {
          totSec += l.sec; secCnt++;
          if (q) {
            if (!modTimeMap[q.mod]) modTimeMap[q.mod] = { sec: 0, cnt: 0 };
            modTimeMap[q.mod].sec += l.sec;
            modTimeMap[q.mod].cnt++;
          }
        }
      }
    }
    const avgSec = secCnt ? Math.round(totSec / secCnt) : null;
    const regionTargetSec = getRegionAvgTargetSec(state.region);

    // Weakest topics (at least 1 attempt)
    const weakTopics = XC.topics.filter(t => !t.isFormat).map(t => {
      const acc = computeAccuracy(t.uniqueQIds);
      return { t, acc };
    }).filter(x => x.acc.done > 0).sort((a, b) => a.acc.rate - b.acc.rate || b.acc.bad - a.acc.bad).slice(0, 15);

    const scMode = getScoreMode();
    const bpId = resolveScoreBlueprintId();
    const proj = computeProjectedBlueprintScore(bpId, uniqueQs, scMode);
    const projTier = getScoreTier(proj.projected100);
    const qsByPaperAn = {};
    for (const q of XC.questions) {
      if (!qsByPaperAn[q.paperId]) qsByPaperAn[q.paperId] = [];
      qsByPaperAn[q.paperId].push(q.id);
    }

    pane.innerHTML = `
      <div class="section-head">
        <div>
          <h2>年度命题演变 & 个人刷题估分诊断</h2>
          <div class="section-sub">基于国考/广东/深圳/广州行测官方权重模型实时估分，追踪七大模块得分率与高频薄弱考点</div>
        </div>
        <div class="seg-ctrl">
          <button type="button" class="${state.analysisTab === 'my' ? 'active' : ''}" data-atab="my">我的刷题与估分</button>
          <button type="button" class="${state.analysisTab === 'papers' ? 'active' : ''}" data-atab="papers">2008–2026 试卷与估分表</button>
        </div>
      </div>
      ${state.analysisTab === 'my' ? `
        <div class="kpi-grid">
          <div class="kpi-card">
            <div class="k-label">🎯 模拟行测预估总分（${esc(proj.bp.label.split(' ')[0])}）</div>
            <div class="k-val" style="color:${projTier.color}">${proj.projected100 !== null ? fmtScore(proj.projected100) + '<span style="font-size:14px;font-weight:700"> 分</span>' : '—'}</div>
            <div class="k-sub">${proj.projected100 !== null ? `${projTier.label} · 已覆盖 ${proj.coveredMods}/${proj.totalMods} 板块` : '开始刷题后自动按模块权重推算'}</div>
          </div>
          <div class="kpi-card"><div class="k-label">累计已刷独立真题</div><div class="k-val">${totalAcc.done}</div><div class="k-sub">共 ${uniqueQs.length} 道独立行测真题</div></div>
          <div class="kpi-card"><div class="k-label">全局正确率</div><div class="k-val" style="color:var(--ok)">${totalAcc.rate !== null ? totalAcc.rate + '%' : '—'}</div><div class="k-sub">会 ${totalAcc.ok} · 半会 ${totalAcc.half} · 不会 ${totalAcc.bad}</div></div>
          <div class="kpi-card"><div class="k-label">平均单题耗时</div><div class="k-val">${avgSec !== null ? avgSec + 's' : '—'}</div><div class="k-sub">${esc(regionLabel(state.region))}参考 ≤ ${regionTargetSec}s / 题 · 笔记 ${Object.values(store.notes).filter(v => v && v.trim()).length} 条</div></div>
        </div>

        <div class="card" style="margin-bottom:14px">
          <div style="display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px;margin-bottom:10px">
            <div>
              <h3 style="margin:0;font-size:15.5px">🎯 行测模考估分模拟器 & 判分权重明细</h3>
              <div style="font-size:12px;color:var(--muted);margin-top:2px">${esc(proj.bp.note)}</div>
            </div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
              <div class="seg-ctrl">
                ${SCORE_BLUEPRINTS.map(bp => `<button type="button" class="${bp.id === bpId ? 'active' : ''}" data-an-bp="${bp.id}">${esc(bp.label.replace(/ · | \(.*?\)/g, ' ').trim())}</button>`).join('')}
              </div>
              <div class="seg-ctrl">
                <button type="button" class="${scMode === 'weighted' ? 'active' : ''}" data-an-scmode="weighted">官方加权</button>
                <button type="button" class="${scMode === 'equal' ? 'active' : ''}" data-an-scmode="equal">等权折算</button>
              </div>
            </div>
          </div>
          <div style="overflow-x:auto">
            <table class="data-table">
              <thead>
                <tr>
                  <th>板块</th>
                  <th class="num">标准题量</th>
                  <th class="num">单题参考分值</th>
                  <th class="num">板块满分</th>
                  <th class="num">你的已刷 / 正确率</th>
                  <th class="num">预估得分</th>
                  <th class="num">可提分空间</th>
                </tr>
              </thead>
              <tbody>
                ${proj.rows.map(r => `<tr data-mod="${r.mod}">
                  <td><span class="tag mod">${esc(r.name)}</span></td>
                  <td class="num">${r.count} 题</td>
                  <td class="num" style="color:var(--muted)">${fmtPt(r.pt)} 分</td>
                  <td class="num"><b>${fmtScore(r.modMax)}</b> 分</td>
                  <td class="num">${r.done ? `${r.done} 题 · <b style="color:${r.rate >= 80 ? 'var(--ok)' : r.rate >= 60 ? 'var(--half)' : 'var(--bad)'}">${r.rate}%</b>` : '<span style="color:var(--muted)">未刷</span>'}</td>
                  <td class="num">${r.estEarned !== null ? `<b style="color:${r.rate >= 80 ? 'var(--ok)' : r.rate >= 60 ? 'var(--half)' : 'var(--bad)'}">${fmtScore(r.estEarned)}</b> 分` : '—'}</td>
                  <td class="num">${r.gap !== null ? `<span style="color:${r.gap >= 5 ? 'var(--bad)' : 'var(--muted)'}">+${fmtScore(r.gap)} 分</span>` : '—'}</td>
                </tr>`).join('')}
              </tbody>
              <tfoot>
                <tr style="background:var(--soft);font-weight:750">
                  <td>合计（${esc(proj.bp.label)}）</td>
                  <td class="num">${proj.bp.qCount} 题</td>
                  <td class="num" style="color:var(--muted)">${scMode === 'weighted' ? '加权归一化' : `${fmtPt(100 / proj.bp.qCount)}分`}</td>
                  <td class="num">100.0 分</td>
                  <td class="num">覆盖 ${proj.coveredMods}/${proj.totalMods} 板块</td>
                  <td class="num" style="color:${projTier.color}">${proj.projected100 !== null ? `${fmtScore(proj.projected100)} 分` : '—'}</td>
                  <td class="num">${proj.topRoi ? `优先补「${esc(proj.topRoi.short)}」(+${fmtScore(proj.topRoi.gap)})` : '—'}</td>
                </tr>
              </tfoot>
            </table>
          </div>
          ${renderScoreRuleExplainerHtml(proj.bp.region, proj.bp.modCounts, proj.bp.qCount)}
        </div>

        <div class="analysis-grid">
          <div class="card">
            <h3 style="margin:0 0 12px;font-size:15px">七大模块掌握度 & 平均耗时</h3>
            ${XC.modules.map(m => {
              const ids = uniqueQs.filter(q => q.mod === m.id).map(q => q.id);
              const acc = computeAccuracy(ids);
              const mt = modTimeMap[m.id];
              const mAvg = mt && mt.cnt ? Math.round(mt.sec / mt.cnt) : null;
              return `<div class="bar-row" data-mod="${m.id}" style="grid-template-columns:100px 1fr 145px">
                <span style="font-weight:750;color:var(--m-c)">${esc(m.short)}</span>
                <div class="bar-track"><div class="bar-fill" style="width:${acc.rate || 0}%"></div></div>
                <span style="font-family:var(--mono);font-size:11.5px;text-align:right">${acc.done ? `${acc.rate}% (${acc.done}/${acc.total})` : `0/${acc.total}`}${mAvg !== null ? ` · ${mAvg}s` : ''}</span>
              </div>`;
            }).join('')}
          </div>
          <div class="card">
            <h3 style="margin:0 0 12px;font-size:15px">薄弱考点 Top 15（点击立即专攻）</h3>
            ${weakTopics.length ? `<table class="data-table">
              <thead><tr><th>考点</th><th class="num">已刷</th><th class="num">正确率</th><th></th></tr></thead>
              <tbody>${weakTopics.map(x => `<tr data-mod="${x.t.mod}">
                <td><span class="tag mod" style="padding:1px 6px;font-size:10.5px;margin-right:5px">${esc(MOD_MAP[x.t.mod].short)}</span>${esc(x.t.name)}</td>
                <td class="num">${x.acc.done}/${x.acc.total}</td>
                <td class="num" style="color:${x.acc.rate < 60 ? 'var(--bad)' : 'var(--half)'};font-weight:750">${x.acc.rate}%</td>
                <td><button type="button" class="btn xs primary" data-an-drill="${esc(x.t.id)}">⚡专攻</button></td>
              </tr>`).join('')}</tbody>
            </table>` : '<div style="color:var(--muted);padding:24px;text-align:center">开始刷题后，系统将自动统计你的高频薄弱考点并提供一键专攻入口</div>'}
          </div>
        </div>
      ` : `
        <div class="card" style="overflow-x:auto">
          <table class="data-table">
            <thead><tr>
              <th>考区</th><th>年份</th><th>卷型</th><th class="num">总题量</th><th class="num">官方时限</th>
              ${XC.modules.map(m => `<th class="num">${esc(m.short)}</th>`).join('')}
              <th class="num">当前估分</th>
              <th>操作</th>
            </tr></thead>
            <tbody>
              ${XC.papers.filter(p => state.region === 'all' || p.region === state.region).map(p => {
                const pIds = qsByPaperAn[p.id] || [];
                const pWrongIds = pIds.filter(id => store.marks[id] === 'bad' || store.marks[id] === 'half');
                const pSc = computeScoreFromMarks(pIds, scMode);
                const isAll = pSc.done >= p.qCount;
                const pTier = pSc.done ? getScoreTier(isAll ? pSc.earned : pSc.doneScore100) : null;
                return `<tr>
                  <td><span class="tag">${esc(p.region)}</span></td>
                  <td><b>${p.year}</b></td>
                  <td>${esc(p.ptype)}</td>
                  <td class="num"><b>${p.qCount}</b></td>
                  <td class="num">${getPaperTimeLimitMin(p)}分</td>
                  ${XC.modules.map(m => `<td class="num">${p.modCounts[m.id] || '—'}</td>`).join('')}
                  <td class="num">${pSc.done ? `<span class="score-pill sm ${pTier.cls}" title="已刷 ${pSc.done}/${p.qCount} 题，答对 ${pSc.ok} 题">${isAll ? `${fmtScore(pSc.earned)}分` : `${fmtScore(pSc.earned)}分(折${fmtScore(pSc.doneScore100)})`}</span>` : '<span style="color:var(--muted)">—</span>'}</td>
                  <td style="white-space:nowrap">
                    <button type="button" class="btn xs soft" data-an-paper="${esc(p.id)}">整卷刷</button>
                    ${pWrongIds.length ? `<button type="button" class="btn xs bad" data-an-exp-wrong="${esc(p.id)}" title="导出本卷 ${pWrongIds.length} 道错题">📥 错题(${pWrongIds.length})</button>` : ''}
                  </td>
                </tr>`;
              }).join('')}
            </tbody>
          </table>
        </div>
      `}`;

    pane.querySelectorAll('[data-atab]').forEach(b => b.addEventListener('click', () => {
      state.analysisTab = b.getAttribute('data-atab'); renderAnalysisView();
    }));
    pane.querySelectorAll('[data-an-bp]').forEach(b => b.addEventListener('click', () => {
      state.scoreBlueprint = b.getAttribute('data-an-bp'); renderAnalysisView();
    }));
    pane.querySelectorAll('[data-an-scmode]').forEach(b => b.addEventListener('click', () => {
      setScoreMode(b.getAttribute('data-an-scmode')); renderRangeStats(); renderAnalysisView();
    }));
    pane.querySelectorAll('[data-an-drill]').forEach(b => b.addEventListener('click', () => {
      startTopicDrill(b.getAttribute('data-an-drill'), false);
    }));
    pane.querySelectorAll('[data-an-paper]').forEach(b => b.addEventListener('click', () => {
      const pid = b.getAttribute('data-an-paper');
      const p = PAPER_MAP[pid];
      const ids = XC.questions.filter(q => q.paperId === pid).map(q => q.id);
      startQuizSession(`${p.year}年${regionLabel(p.region)}行测（${p.ptype}）`, ids, state.lobbyMode, false, { paper: p });
    }));
    pane.querySelectorAll('[data-an-exp-wrong]').forEach(b => b.addEventListener('click', () => {
      const pid = b.getAttribute('data-an-exp-wrong');
      const p = PAPER_MAP[pid];
      const pIds = qsByPaperAn[pid] || [];
      const wIds = pIds.filter(id => store.marks[id] === 'bad' || store.marks[id] === 'half');
      const pSc = computeScoreFromMarks(pIds, scMode);
      exportWrongBook({
        title: `${p.year}年${regionLabel(p.region)}行测（${p.ptype}）`,
        qIds: wIds,
        scoreLine: `已刷 ${pSc.done}/${p.qCount} 题 · 实得 ${fmtScore(pSc.earned)} 分`,
        format: 'md',
      });
    }));
  }

  /* ================= DRAWER & HOVER TIP ================= */
  function openDrawer(qid, contextIds) {
    state.drawerId = qid;
    state.drawerContextIds = contextIds && contextIds.length ? contextIds : [qid];
    state.drawerRevealed = !!store.marks[qid];
    state.drawerOpenedAt = Date.now();
    state.noteUi.drawer.open = false;
    renderDrawer();
    document.getElementById('drawerBackdrop').hidden = false;
    const dr = document.getElementById('questionDrawer');
    dr.classList.add('open');
    dr.setAttribute('aria-hidden', 'false');
  }

  function closeDrawer() {
    document.getElementById('drawerBackdrop').hidden = true;
    const dr = document.getElementById('questionDrawer');
    dr.classList.remove('open');
    dr.setAttribute('aria-hidden', 'true');
    state.drawerId = null;
  }

  function renderDrawer() {
    if (!state.drawerId) return;
    const q = Q_MAP.get(state.drawerId);
    if (!q) return;
    const idx = state.drawerContextIds.indexOf(q.id);
    document.getElementById('drawerHead').innerHTML = `
      <div style="display:flex;align-items:center;gap:8px">
        <span class="tag mod" data-mod="${q.mod}">${esc(MOD_MAP[q.mod]?.short)}</span>
        <b>${q.year}年${esc(regionLabel(q.region))}《行测》（${esc(q.ptype)}）第 ${q.qnum} 题</b>
      </div>
      <button type="button" class="icon-btn" id="drawerCloseBtn"><svg class="icon"><use href="#i-close"/></svg></button>`;

    const body = document.getElementById('drawerBody');
    body.setAttribute('data-mod', q.mod);
    body.innerHTML = renderQuestionBodyHtml(q, 'drawer', {
      picked: store.answers[q.id] || '',
      revealed: state.drawerRevealed,
      isExam: false,
    });
    hydrateMath(body);

    bindQuestionBodyEvents(body, q, 'drawer', {
      onPick: opt => {
        state.drawerRevealed = true;
        const elap = state.drawerOpenedAt ? Math.min(600, Math.max(1, Math.round((Date.now() - state.drawerOpenedAt) / 1000))) : 0;
        state.drawerOpenedAt = Date.now();
        recordResult(q.id, opt === q.ans ? 'ok' : 'bad', opt, elap);
        renderDrawer();
        renderActiveView();
      },
      onToggleReveal: () => { state.drawerRevealed = !state.drawerRevealed; renderDrawer(); },
      onMark: res => { recordResult(q.id, res, store.answers[q.id]); renderDrawer(); renderActiveView(); },
      onRerender: () => { renderDrawer(); renderActiveView(); },
    });

    document.getElementById('drawerFoot').innerHTML = `
      <button type="button" class="btn sm" id="drPrev" ${idx <= 0 ? 'disabled' : ''}>← 上一题</button>
      <span style="font-size:12px;color:var(--muted)">${idx >= 0 ? `${idx + 1} / ${state.drawerContextIds.length}` : ''}</span>
      <button type="button" class="btn sm" id="drNext" ${idx < 0 || idx >= state.drawerContextIds.length - 1 ? 'disabled' : ''}>下一题 →</button>`;

    document.getElementById('drawerCloseBtn')?.addEventListener('click', closeDrawer);
    document.getElementById('drPrev')?.addEventListener('click', () => {
      if (idx > 0) openDrawer(state.drawerContextIds[idx - 1], state.drawerContextIds);
    });
    document.getElementById('drNext')?.addEventListener('click', () => {
      if (idx >= 0 && idx < state.drawerContextIds.length - 1) openDrawer(state.drawerContextIds[idx + 1], state.drawerContextIds);
    });
  }

  function showHoverTip(qid, e) {
    const q = Q_MAP.get(qid);
    if (!q) return;
    const tip = document.getElementById('hoverTip');
    tip.innerHTML = `<div style="font-weight:750;margin-bottom:4px">[${esc(q.region)}] ${q.year} ${esc(q.ptype)} · 第${q.qnum}题 ｜ ${esc(MOD_MAP[q.mod]?.short)}</div>
      <div style="opacity:.85;margin-bottom:4px">考点：${esc(q.rawTopics.join('、'))}</div>
      <div>${esc(plainSnippet(q.stemMd, 110))}</div>`;
    tip.hidden = false;
    moveHoverTip(e);
  }
  function moveHoverTip(e) {
    const tip = document.getElementById('hoverTip');
    if (tip.hidden) return;
    const x = Math.min(window.innerWidth - 360, e.clientX + 14);
    const y = Math.min(window.innerHeight - 150, e.clientY + 14);
    tip.style.left = Math.max(8, x) + 'px';
    tip.style.top = Math.max(8, y) + 'px';
  }
  function hideHoverTip() { document.getElementById('hoverTip').hidden = true; }

  /* ================= BACKUP & EXPORT OBSIDIAN ================= */
  function downloadFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 300);
  }

  function openBackupModal() {
    const dlg = document.getElementById('backupModal');
    const markedCnt = Object.keys(store.marks).length;
    const wrongCnt = Object.entries(store.marks).filter(([, v]) => v === 'bad' || v === 'half').length;
    const noteCnt = Object.values(store.notes).filter(v => v && v.trim()).length;
    const draftCnt = Object.values(store.slDrafts).filter(v => v && v.trim()).length;

    document.getElementById('backupModalBody').innerHTML = `
      <p style="margin-top:0;color:var(--muted)">所有做题进度、耗时记录、收藏、AI 解析笔记与申论草稿均离线保存在本机浏览器 <code>localStorage</code> 中。</p>
      <div class="kpi-grid" style="margin-bottom:14px">
        <div class="kpi-card"><div class="k-label">已刷题数</div><div class="k-val">${markedCnt}</div></div>
        <div class="kpi-card"><div class="k-label">不会/半会</div><div class="k-val" style="color:var(--bad)">${wrongCnt}</div></div>
        <div class="kpi-card"><div class="k-label">AI 笔记 / 申论草稿</div><div class="k-val">${noteCnt} / ${draftCnt}</div></div>
      </div>
      <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:16px">
        <button type="button" class="btn primary" id="expJsonBtn">导出完整 JSON 备份</button>
        <button type="button" class="btn" id="impJsonBtn">导入 JSON 恢复</button>
        <button type="button" class="btn soft" id="expWrongMdBtn">导出错题本 (.md)</button>
        <button type="button" class="btn soft" id="expNoteMdBtn">导出 AI 笔记 & 申论草稿 (.md)</button>
        <button type="button" class="btn bad" id="clearAllBtn">清空本地记录</button>
      </div>
      <h4 style="margin:12px 0 6px">快捷键速查</h4>
      <table class="data-table">
        <tbody>
          <tr><td><code>A / B / C / D</code> 或 <code>1–4</code></td><td>刷题模式快速选择选项</td></tr>
          <tr><td><code>← / →</code></td><td>上一题 / 下一题（刷题模式与抽屉均生效）</td></tr>
          <tr><td><code>S</code></td><td>展开 / 收起答案与官方解析</td></tr>
          <tr><td><code>F</code></td><td>收藏 / 取消收藏当前题</td></tr>
          <tr><td><code>/</code></td><td>快速聚焦侧边栏搜索框</td></tr>
          <tr><td><code>[</code></td><td>收起 / 展开左侧考点目录栏</td></tr>
          <tr><td><code>Esc</code></td><td>关闭抽屉或图片灯箱</td></tr>
        </tbody>
      </table>`;

    document.getElementById('expJsonBtn').onclick = () => {
      const rawStr = JSON.stringify(store);
      const env = {
        schema: 'gwy_wall_backup_v2',
        exported_at: new Date().toISOString(),
        source: 'browser_export',
        total_bytes: rawStr.length,
        sites: {
          [STORAGE_KEY]: { storage_key: STORAGE_KEY, updated_at: new Date().toISOString(), raw: rawStr },
        },
      };
      downloadFile(`公考真题墙备份-v2-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(env, null, 2), 'application/json');
      showToast('已导出 v2 统一协议备份 JSON');
    };
    document.getElementById('impJsonBtn').onclick = () => document.getElementById('importJsonInput').click();
    document.getElementById('expWrongMdBtn').onclick = () => {
      const wrongs = XC.questions.filter(q => store.marks[q.id] === 'bad' || store.marks[q.id] === 'half');
      if (!wrongs.length) { showToast('当前没有错题或半会记录'); return; }
      exportWrongBook({
        title: '公考行测全库错题本',
        qIds: wrongs.map(q => q.id),
        format: 'md',
      });
    };
    document.getElementById('expNoteMdBtn').onclick = () => {
      const lines = [`# 公考 AI 解析笔记与申论草稿（${new Date().toISOString().slice(0, 10)}）`, ''];
      let cnt = 0;
      for (const [id, md] of Object.entries(store.notes)) {
        if (!md || !md.trim()) continue;
        const q = Q_MAP.get(id) || SL_Q_MAP.get(id);
        lines.push(`## ${q ? `${q.year} ${q.ptype} 第${q.qnum}题` : id}`, '', md.trim(), '', '---', '');
        cnt++;
      }
      for (const [id, dr] of Object.entries(store.slDrafts)) {
        if (!dr || !dr.trim()) continue;
        const q = SL_Q_MAP.get(id);
        lines.push(`## 申论草稿 · ${q ? `${q.year} ${q.ptype} 第${q.qnum}题` : id}`, '', dr.trim(), '', '---', '');
        cnt++;
      }
      if (!cnt) { showToast('当前没有笔记或申论草稿'); return; }
      downloadFile(`公考AI笔记与申论草稿-${new Date().toISOString().slice(0, 10)}.md`, lines.join('\n'), 'text/markdown');
      showToast(`已导出 ${cnt} 条笔记与草稿`);
    };
    document.getElementById('clearAllBtn').onclick = async () => {
      dlg.close();
      await safeClearAllRecords();
    };
    dlg.showModal();
  }

  /* ================= ROUTING & BOOT ================= */
  function syncViewNav() {
    document.querySelectorAll('#viewNav button').forEach(b => {
      b.classList.toggle('active', b.getAttribute('data-view') === state.view);
    });
    document.querySelectorAll('.view-pane').forEach(p => {
      p.hidden = p.id !== `view-${state.view}`;
    });
  }

  function renderActiveView() {
    renderRangeStats();
    if (state.view === 'topics') renderTopicsView();
    else if (state.view === 'wall') renderWallView();
    else if (state.view === 'list') renderListView();
    else if (state.view === 'quiz') renderQuizView();
    else if (state.view === 'shenlun') renderShenlunView();
    else if (state.view === 'time') renderTimeView();
    else if (state.view === 'history') renderHistoryView();
    else if (state.view === 'analysis') renderAnalysisView();
  }

  function renderAll() {
    syncViewNav();
    renderSidebar();
    renderActiveView();
    updateBadges();
  }

  function mergeImportedStore(incoming) {
    if (!incoming || typeof incoming !== 'object') return;
    // Smart merge logs union by (ts + res)
    const incLogs = incoming.logs || {};
    for (const [qid, arr] of Object.entries(incLogs)) {
      if (!Array.isArray(arr)) continue;
      const cur = store.logs[qid] || [];
      const seen = new Set(cur.map(x => `${x.ts}|${x.res}`));
      for (const item of arr) {
        if (!item || !item.ts) continue;
        const k = `${item.ts}|${item.res}`;
        if (!seen.has(k)) { cur.push(item); seen.add(k); }
      }
      cur.sort((a, b) => (a.ts > b.ts ? 1 : -1));
      store.logs[qid] = cur;
      if (cur.length) store.marks[qid] = cur[cur.length - 1].res;
    }
    // Marks fallback if no log
    for (const [qid, v] of Object.entries(incoming.marks || {})) {
      if (!store.marks[qid]) store.marks[qid] = v;
    }
    for (const [qid, v] of Object.entries(incoming.favs || {})) if (v) store.favs[qid] = 1;
    for (const [qid, v] of Object.entries(incoming.answers || {})) if (!store.answers[qid]) store.answers[qid] = v;
    // Notes & drafts: keep non-empty & longer version
    for (const [qid, v] of Object.entries(incoming.notes || {})) {
      if (v && v.length > (store.notes[qid] || '').length) {
        store.notes[qid] = v;
        if (incoming.noteTimes?.[qid]) store.noteTimes[qid] = incoming.noteTimes[qid];
      }
    }
    for (const [qid, v] of Object.entries(incoming.slDrafts || {})) {
      if (v && v.length > (store.slDrafts[qid] || '').length) {
        store.slDrafts[qid] = v;
        if (incoming.slDraftTimes?.[qid]) store.slDraftTimes[qid] = incoming.slDraftTimes[qid];
      }
    }
    // Sessions union by id
    const seenSess = new Set((store.sessions || []).map(s => s.id));
    for (const s of (incoming.sessions || [])) {
      if (s && s.id && !seenSess.has(s.id)) { store.sessions.push(s); seenSess.add(s.id); }
    }
    store.sessions.sort((a, b) => (b.ts > a.ts ? 1 : -1));
    if (incoming.prefs) store.prefs = { ...store.prefs, ...incoming.prefs };
  }

  function init() {
    // Hydrate from SOP §2.1 JS shards (or legacy monolith fallback)
    if (window.GWY_META && window.__GWY_XC_SHARDS__) {
      const qs = [];
      const mats = {};
      for (const r of (window.GWY_META.meta.regions || [])) {
        const sh = window.__GWY_XC_SHARDS__[r];
        if (!sh) continue;
        if (Array.isArray(sh.questions)) qs.push(...sh.questions);
        if (sh.materials) Object.assign(mats, sh.materials);
      }
      XC = { ...window.GWY_META, questions: qs, materials: mats };
    } else {
      XC = window.GWY_XINGCE;
    }
    SL = window.GWY_SHENLUN;
    if (!XC || !SL || !XC.questions || !XC.questions.length) {
      document.getElementById('mainArea').innerHTML = '<div class="card" style="color:var(--bad)">分片数据文件 <code>data/index-meta.js</code> 或 <code>data/shards/*.js</code> 未加载，请保持目录结构完整后重新打开。</div>';
      return;
    }

    MOD_MAP = Object.fromEntries(XC.modules.map(m => [m.id, m]));
    PAPER_MAP = Object.fromEntries(XC.papers.map(p => [p.id, p]));
    MAT_MAP = XC.materials || {};
    Q_MAP = new Map(XC.questions.map(q => [q.id, q]));
    TOPIC_MAP = Object.fromEntries(XC.topics.map(t => [t.id, t]));
    GROUP_MAP = Object.fromEntries(XC.groups.map(g => [g.id, g]));
    SL_PAPER_MAP = Object.fromEntries(SL.papers.map(p => [p.id, p]));
    SL_Q_MAP = new Map(SL.papers.flatMap(p => p.questions.map(q => [q.id, q])));

    // Populate year selects
    const ys = XC.meta.years;
    state.yearStart = ys[0];
    state.yearEnd = ys[ys.length - 1];
    const yStartSel = document.getElementById('yearStartSel');
    const yEndSel = document.getElementById('yearEndSel');
    const optsHtml = ys.map(y => `<option value="${y}">${y}</option>`).join('');
    yStartSel.innerHTML = optsHtml;
    yEndSel.innerHTML = optsHtml;
    yStartSel.value = String(state.yearStart);
    yEndSel.value = String(state.yearEnd);

    // Theme restore
    const savedTheme = localStorage.getItem(THEME_KEY) || 'light';
    if (savedTheme === 'dark') document.documentElement.setAttribute('data-theme', 'dark');

    // Bind topbar & range bar
    document.getElementById('brandHome').addEventListener('click', () => { state.view = 'topics'; renderAll(); });
    document.querySelectorAll('#viewNav button').forEach(b => {
      b.addEventListener('click', () => { state.view = b.getAttribute('data-view'); renderAll(); });
    });
    document.getElementById('toggleSidebarBtn').addEventListener('click', () => {
      if (window.innerWidth <= 980) {
        const sb = document.getElementById('sidebar');
        const bd = document.getElementById('mobileBackdrop');
        sb.classList.toggle('mobile-open');
        bd.hidden = !sb.classList.contains('mobile-open');
      } else {
        document.getElementById('appShell').classList.toggle('collapsed');
      }
    });
    document.getElementById('mobileBackdrop').addEventListener('click', () => {
      document.getElementById('sidebar').classList.remove('mobile-open');
      document.getElementById('mobileBackdrop').hidden = true;
    });
    window.addEventListener('resize', () => {
      if (window.innerWidth > 980) {
        document.getElementById('sidebar')?.classList.remove('mobile-open');
        const bd = document.getElementById('mobileBackdrop');
        if (bd) bd.hidden = true;
      }
    });
    document.getElementById('themeToggleBtn').addEventListener('click', () => {
      const dark = document.documentElement.getAttribute('data-theme') === 'dark';
      document.documentElement.setAttribute('data-theme', dark ? 'light' : 'dark');
      localStorage.setItem(THEME_KEY, dark ? 'light' : 'dark');
    });
    document.getElementById('backupBtn').addEventListener('click', openBackupModal);
    document.getElementById('diskSyncPill')?.addEventListener('click', openBackupModal);
    window.addEventListener('gwy-disk-sync', updateDiskSyncPill);
    document.getElementById('printViewBtn')?.addEventListener('click', () => {
      if (state.view === 'history') {
        const due = getDueQuestionIds();
        if (due.length) { openPrintWorksheet(`今日到期复刷卷 (${localDateStr(new Date())})`, due); return; }
      }
      const list = getFilteredQuestions().slice(0, 60);
      openPrintWorksheet(`${regionLabel(state.region)}行测专项打印卷 (${list.length}题)`, list.map(q => q.id));
    });
    document.getElementById('closeBackupModal').addEventListener('click', () => document.getElementById('backupModal').close());

    document.querySelectorAll('#rangePresets button').forEach(b => {
      b.addEventListener('click', () => {
        const [a, z] = b.getAttribute('data-range').split('-').map(Number);
        state.yearStart = a; state.yearEnd = z;
        yStartSel.value = String(a); yEndSel.value = String(z);
        document.querySelectorAll('#rangePresets button').forEach(x => x.classList.toggle('active', x === b));
        renderAll();
      });
    });
    const syncCustomYear = () => {
      let a = Number(yStartSel.value), z = Number(yEndSel.value);
      if (a > z) { const t = a; a = z; z = t; yStartSel.value = String(a); yEndSel.value = String(z); }
      state.yearStart = a; state.yearEnd = z;
      document.querySelectorAll('#rangePresets button').forEach(x => x.classList.remove('active'));
      renderAll();
    };
    yStartSel.addEventListener('change', syncCustomYear);
    yEndSel.addEventListener('change', syncCustomYear);

    // Populate region pills & dynamic ptype select
    const rPills = document.getElementById('regionPills');
    const pSel = document.getElementById('ptypeSel');
    function renderRegionControls() {
      const regions = XC.meta.regions || ['国考'];
      rPills.innerHTML = `<button type="button" data-region="all" class="${state.region === 'all' ? 'active' : ''}">全部</button>` +
        regions.map(r => `<button type="button" data-region="${esc(r)}" class="${state.region === r ? 'active' : ''}">${esc(regionLabel(r))}</button>`).join('');
      rPills.querySelectorAll('[data-region]').forEach(b => {
        b.addEventListener('click', () => {
          state.region = b.getAttribute('data-region');
          state.ptype = 'all';
          renderRegionControls();
          renderAll();
        });
      });
      const pts = state.region === 'all'
        ? Array.from(new Set(Object.values(XC.meta.ptypesByRegion || {}).flat()))
        : (XC.meta.ptypesByRegion?.[state.region] || []);
      pSel.innerHTML = `<option value="all">全部卷型</option>` +
        pts.map(pt => `<option value="${esc(pt)}" ${state.ptype === pt ? 'selected' : ''}>${esc(pt)}</option>`).join('');
    }
    renderRegionControls();
    pSel.addEventListener('change', () => { state.ptype = pSel.value; renderAll(); });

    const dedupChk = document.getElementById('dedupCheck');
    dedupChk.checked = state.dedup;
    dedupChk.addEventListener('change', () => {
      state.dedup = dedupChk.checked;
      store.prefs.dedup = state.dedup;
      saveStore();
      renderAll();
    });

    // Sidebar search & status chips
    const sInp = document.getElementById('searchInput');
    const cBtn = document.getElementById('clearSearchBtn');
    sInp.addEventListener('input', () => {
      state.search = sInp.value;
      cBtn.hidden = !state.search;
      renderSidebar();
      renderActiveView();
    });
    cBtn.addEventListener('click', () => {
      state.search = ''; sInp.value = ''; cBtn.hidden = true; renderAll();
    });
    document.querySelectorAll('#statusChips button').forEach(b => {
      b.addEventListener('click', () => {
        state.status = b.getAttribute('data-status');
        document.querySelectorAll('#statusChips button').forEach(x => x.classList.toggle('active', x === b));
        renderAll();
      });
    });
    document.getElementById('resetFiltersBtn').addEventListener('click', () => {
      state.region = 'all'; state.mod = 'all'; state.status = 'all'; state.group = ''; state.topic = ''; state.search = ''; state.ptype = 'all';
      sInp.value = ''; cBtn.hidden = true;
      document.querySelectorAll('#statusChips button').forEach(x => x.classList.toggle('active', x.getAttribute('data-status') === 'all'));
      renderRegionControls();
      renderAll();
    });
    document.getElementById('collapseTopicsBtn').addEventListener('click', () => {
      if (state.collapsedMods.size < XC.modules.length) XC.modules.forEach(m => state.collapsedMods.add(m.id));
      else state.collapsedMods.clear();
      renderSidebar();
    });

    // Drawer backdrop
    document.getElementById('drawerBackdrop').addEventListener('click', closeDrawer);

    // Import JSON (supports both v2 envelope & v1 raw state with smart merge)
    document.getElementById('importJsonInput').addEventListener('change', e => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          let incoming = parsed;
          if (parsed && parsed.schema === 'gwy_wall_backup_v2' && parsed.sites && parsed.sites[STORAGE_KEY]) {
            incoming = JSON.parse(parsed.sites[STORAGE_KEY].raw);
          }
          mergeImportedStore(incoming);
          saveStore();
          document.getElementById('backupModal').close();
          renderAll();
          showToast('JSON 备份已智能合并恢复（零覆盖）');
        } catch { showToast('导入失败：JSON 格式无效'); }
      };
      reader.readAsText(file);
      e.target.value = '';
    });

    // Image Lightbox delegation
    document.body.addEventListener('click', e => {
      const img = e.target.closest('.md-body img');
      if (!img) return;
      const lb = document.getElementById('lightbox');
      document.getElementById('lightboxImg').src = img.src;
      document.getElementById('lightboxCap').textContent = img.alt || '原题高清配图（点击空白处或按 Esc 关闭）';
      lb.hidden = false;
    });
    const closeLb = () => { document.getElementById('lightbox').hidden = true; };
    document.getElementById('lightboxClose').addEventListener('click', closeLb);
    document.getElementById('lightbox').addEventListener('click', e => { if (e.target.id === 'lightbox') closeLb(); });

    // Global Keyboard Shortcuts
    document.addEventListener('keydown', e => {
      const tag = (e.target.tagName || '').toLowerCase();
      const inInput = tag === 'input' || tag === 'textarea' || tag === 'select' || e.target.isContentEditable;
      if (e.key === 'Escape') {
        if (!document.getElementById('lightbox').hidden) { closeLb(); return; }
        if (state.drawerId) { closeDrawer(); return; }
        return;
      }
      if (inInput) return;
      if (e.key === '/') { e.preventDefault(); sInp.focus(); return; }
      if (e.key === '[') { e.preventDefault(); document.getElementById('toggleSidebarBtn').click(); return; }

      if (state.view === 'quiz' && state.quiz && !state.quiz.submitted) {
        const qz = state.quiz;
        const qid = qz.ids[qz.idx];
        const q = Q_MAP.get(qid);
        const mapKey = { a: 'A', b: 'B', c: 'C', d: 'D', '1': 'A', '2': 'B', '3': 'C', '4': 'D' }[e.key.toLowerCase()];
        if (mapKey) {
          e.preventDefault();
          commitCurQuestionTime();
          qz.picked[qid] = mapKey;
          if (qz.mode !== 'exam') {
            qz.revealed[qid] = true;
            recordResult(qid, mapKey === q.ans ? 'ok' : 'bad', mapKey, qz.qSecs[qid] || 1);
          }
          renderQuizView();
        } else if (e.key === 'ArrowLeft') { e.preventDefault(); quizGo(qz.idx - 1); }
        else if (e.key === 'ArrowRight') { e.preventDefault(); if (qz.idx < qz.ids.length - 1) quizGo(qz.idx + 1); }
        else if (e.key.toLowerCase() === 's') { e.preventDefault(); qz.revealed[qid] = !qz.revealed[qid]; renderQuizView(); }
        else if (e.key.toLowerCase() === 'f') {
          e.preventDefault();
          if (store.favs[qid]) delete store.favs[qid]; else store.favs[qid] = 1;
          saveStore(); renderQuizView();
        }
      } else if (state.drawerId) {
        const idx = state.drawerContextIds.indexOf(state.drawerId);
        if (e.key === 'ArrowLeft' && idx > 0) openDrawer(state.drawerContextIds[idx - 1], state.drawerContextIds);
        else if (e.key === 'ArrowRight' && idx >= 0 && idx < state.drawerContextIds.length - 1) openDrawer(state.drawerContextIds[idx + 1], state.drawerContextIds);
        else if (e.key.toLowerCase() === 's') { state.drawerRevealed = !state.drawerRevealed; renderDrawer(); }
      }
    });

    renderAll();
  }

  window.addEventListener('DOMContentLoaded', init);
})();
