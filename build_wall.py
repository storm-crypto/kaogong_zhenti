#!/usr/bin/env python3
"""
公考真题墙 · 构建脚本 (build_wall.py)
读取 Obsidian `公务员备考/历年真题_MD/`（自动支持国考 + 广东省考 + 深圳市考及后续任意追加省考），
解析行测与申论真题、清洗 3 级考点体系（含广东科学推理与粤/深数字推理）、识别跨卷同题、
同步 WebP 配图、生成 Obsidian 索引与考点全景文档，并编译离线刷题网站 `index.html`。
"""

import os
import re
import glob
import json
import shutil
import hashlib
from collections import Counter, defaultdict

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
DEFAULT_OBS_ROOT = os.path.expanduser(
    "~/Library/Mobile Documents/iCloud~md~obsidian/"
    "Documents/second_brain/10_Projects/公务员备考"
)
OBS_ROOT = os.environ.get("GWY_WORKSPACE", DEFAULT_OBS_ROOT)
MD_ROOT = os.path.join(OBS_ROOT, "历年真题_MD")
OBS_ASSETS_DIR = os.path.join(MD_ROOT, "assets")
SITE_IMG_DIR = os.path.join(SCRIPT_DIR, "assets", "img")
DATA_DIR = os.path.join(SCRIPT_DIR, "data")
SRC_DIR = os.path.join(SCRIPT_DIR, "src")

MODULES = [
    {"id": "zz", "name": "政治理论", "short": "政治", "desc": "党的创新理论、重要会议文件与马哲政经"},
    {"id": "cs", "name": "常识判断", "short": "常识", "desc": "法律、科技生活、人文历史、地理、经济与时政"},
    {"id": "yy", "name": "言语理解与表达", "short": "言语", "desc": "逻辑填空、中心理解、细节判断、语句表达与篇章阅读"},
    {"id": "sl", "name": "数量关系", "short": "数量", "desc": "数字推理（粤/深特色）、和差倍比、几何、排列组合概率与行程工程"},
    {"id": "pd", "name": "判断推理", "short": "判断", "desc": "图形推理、定义判断、类比推理与逻辑判断（含一拖五）"},
    {"id": "kx", "name": "科学推理", "short": "科推", "desc": "广东省考特色：物理力电光热、化学、生物与地理科学原理"},
    {"id": "zl", "name": "资料分析", "short": "资料", "desc": "基期现期、增长率/量、比重、平均数倍数与综合分析"},
]

MOD_NAME_TO_ID = {
    "政治理论": "zz",
    "常识判断": "cs",
    "常识应用": "cs",
    "公共基础知识": "cs",
    "言语理解与表达": "yy",
    "言语理解": "yy",
    "阅读理解": "yy",
    "实词填空": "yy",
    "选词填空": "yy",
    "数量关系": "sl",
    "数理能力": "sl",
    "数字推理": "sl",
    "判断推理": "pd",
    "推理判断": "pd",
    "科学推理": "kx",
    "资料分析": "zl",
    "思维能力测验": "sw",  # 深圳市考特色，按题自动路由至 sl 或 pd
}

REGION_ORDER = {"国考": 1, "广东": 2, "深圳": 3, "广州": 4}
REGION_DISPLAY = {"国考": "国考", "广东": "广东省考", "深圳": "深圳市考", "广州": "广州市考"}

PAPER_TYPE_ORDER = {
    "副省级": 1, "地市级": 2, "行政执法": 3,
    "县级卷": 1, "县级以上": 2, "县级、乡镇统一卷": 3, "乡镇卷": 4, "选调生": 5,
    "行测1": 1, "行测2": 2, "思维能力测验": 3,
    "统考": 9,
}
PAPER_TYPE_SHORT = {
    "副省级": "副省", "地市级": "地市", "行政执法": "执法",
    "县级卷": "县级", "县级以上": "县上", "县级、乡镇统一卷": "县乡", "乡镇卷": "乡镇", "选调生": "选调",
    "行测1": "卷1", "行测2": "卷2", "思维能力测验": "思维",
    "统考": "统考",
}

ZL_FORMAT_TAGS = {"综合资料", "文字资料", "统计表", "统计图"}

SL_TOPIC_HINTS = (
    "数列", "机械划分", "和差倍比", "行程", "相遇", "追及", "经济利润", "排列组合",
    "概率", "几何", "工程", "最值", "构造", "统筹", "容斥", "集合", "周期", "植树",
    "年龄", "星期", "钟表", "溶液", "方阵", "不定方程", "分段计算", "平均数问题", "流水行船",
)


def infer_ketui_topic(stem: str, exp: str) -> str:
    """将广东省考科学推理题按物理/化学/生物/地理精准归类，方便专项刷题。"""
    txt = f"{stem}\n{exp}"
    if any(k in txt for k in ("电路", "电阻", "电流", "电压", "磁场", "电磁", "感应电流", "并联", "串联", "功率", "安培", "欧姆", "导体", "正极", "负极", "磁铁", "磁极", "电荷")):
        return "物理·电学与磁学"
    if any(k in txt for k in ("折射", "反射", "透镜", "凸透镜", "凹透镜", "成像", "平面镜", "光线", "光学", "声波", "声音", "频率", "波长", "色散", "全反射", "激光")):
        return "物理·光学与声学"
    if any(k in txt for k in ("熔化", "凝固", "汽化", "液化", "升华", "凝华", "比热容", "热量", "热传递", "导热", "热胀冷缩", "沸点", "沸腾", "温度", "蒸发", "压强与温度", "内能")):
        return "物理·热学与物态"
    if any(k in txt for k in ("摩擦力", "重力", "浮力", "阿基米德", "压强", "杠杆", "滑轮", "惯性", "加速度", "牛顿", "受力", "做功", "动能", "势能", "机械能", "向心力", "合力", "平衡力", "重心", "力矩", "弹簧", "压强")):
        return "物理·力学与运动"
    if any(k in txt for k in ("化学反应", "氧化", "还原", "酸碱", "溶液", "溶解度", "离子", "分子", "原子", "元素", "催化剂", "沉淀", "气体", "二氧化碳", "氧气", "氢气", "燃烧", "pH", "金属", "盐酸", "碳酸")):
        return "化学与物质变化"
    if any(k in txt for k in ("光合作用", "呼吸作用", "细胞", "基因", "染色体", "酶", "植物", "动物", "生态系统", "食物链", "神经", "激素", "免疫", "微生物", "细菌", "病毒", "遗传", "蒸发作用", "蒸腾")):
        return "生物与生态原理"
    if any(k in txt for k in ("地球", "自转", "公转", "昼夜", "太阳", "月球", "气压带", "风带", "洋流", "板块", "等高线", "季风", "气候", "经度", "纬度", "潮汐", "地质", "岩石")):
        return "地理与天文现象"
    return "科学推理·综合"


def classify_topic_group(mod_id: str, topic: str) -> str:
    """将全库细粒度考点归入清晰直观的二级专题，方便考生按专题/考点直刷。"""
    t = topic.strip()
    if mod_id == "zz":
        if any(k in t for k in ("唯物", "哲学", "认识论", "商品经济", "政治经济")):
            return "马哲与政治经济学"
        if "建设" in t:
            return "五位一体与战略建设"
        return "创新理论与重要会议文件"

    if mod_id == "cs":
        if any(k in t for k in ("法", "宪法", "刑法", "民法", "诉讼")):
            return "法律常识"
        if any(k in t for k in ("科技", "物理", "化学", "生物", "生活")):
            return "科技与生活常识"
        if any(k in t for k in ("地理", "历史", "文化常识", "文学")):
            return "人文历史与地理"
        if any(k in t for k in ("经济", "市场")):
            return "经济与宏观政策"
        return "时政与党建理论"

    if mod_id == "yy":
        if any(k in t for k in ("填空", "对应关系", "词的辨析", "关联关系", "实词", "成语", "混搭")) and "语句填空" not in t:
            return "逻辑填空"
        if "篇章" in t:
            return "篇章阅读"
        if any(k in t for k in ("语句填空", "横线", "确定首句", "确定顺序", "确定捆绑", "确定尾句", "接语", "排序")):
            return "语句表达（排序/填空/接语）"
        if any(k in t for k in ("细节", "特殊问法")):
            return "细节判断"
        return "中心理解与标题词句"

    if mod_id == "sl":
        if any(k in t for k in ("多级数列", "递推数列", "机械划分", "多重数列", "幂次数列", "分数数列", "图形数列", "数图", "数字推理", "基础数列", "做商数列", "做和数列", "因数分解")):
            return "数字推理（粤/深特色）"
        if any(k in t for k in ("几何", "图形", "三角形", "相似")):
            return "几何问题"
        if any(k in t for k in ("排列", "组合", "概率", "相邻", "同素", "错位", "环形")):
            return "排列组合与概率"
        if any(k in t for k in ("行程", "相遇", "追及", "流水", "速度", "工程", "效率", "完工", "具体单位")):
            return "行程与工程问题"
        if any(k in t for k in ("经济", "最值", "构造", "统筹", "不利")):
            return "经济利润与最值统筹"
        if any(k in t for k in ("集合", "周期", "星期", "年龄", "钟表", "溶液", "方阵", "公倍数", "植树", "牛吃草", "过河")):
            return "容斥周期与趣味杂题"
        return "基础计算与方程数列"

    if mod_id == "pd":
        if any(k in t for k in ("规律", "空间类", "黑白", "文字/字母", "三视图", "截面", "六面体", "立体", "图形")):
            return "图形推理"
        if any(k in t for k in ("定义", "主客体", "方式目的", "原因结果", "拆词", "拆分思维", "大前提")):
            return "定义判断"
        if any(k in t for k in ("逻辑关系", "语义", "语法")):
            return "类比推理"
        if any(k in t for k in ("加强", "削弱", "搭桥", "拆桥", "论据", "论点", "假设", "必要条件", "他因", "实验类", "论证")):
            return "逻辑判断·加强削弱"
        if any(k in t for k in ("翻译", "推理", "集合", "真假", "一真")):
            return "逻辑判断·翻译与真假"
        if any(k in t for k in ("排列", "最大信息", "确定信息", "代入法", "一拖五", "框架")):
            return "逻辑判断·组合排列"
        return "逻辑判断·结论解释与综合"

    if mod_id == "kx":
        if "物理" in t:
            return "物理科学推理"
        if "化学" in t:
            return "化学与物质变化"
        if "生物" in t:
            return "生物与生态原理"
        if "地理" in t:
            return "地理与天文现象"
        return "科学推理·综合"

    if mod_id == "zl":
        if t in ZL_FORMAT_TAGS:
            return "材料载体形态"
        if "增长率" in t:
            return "增长率专题"
        if "增长量" in t:
            return "增长量专题"
        if "比重" in t:
            return "比重专题"
        if any(k in t for k in ("平均数", "倍数", "比值")):
            return "平均数与倍数专题"
        if any(k in t for k in ("基期", "现期")):
            return "基期与现期计算"
        return "综合分析与快速读数"

    return "综合考点"


def parse_frontmatter(txt: str) -> dict:
    fm = {}
    m = re.match(r"^---\s*\n(.*?)\n---\s*\n", txt, re.S)
    if not m:
        return fm
    for line in m.group(1).splitlines():
        kv = re.match(r'^([^:#]+?)\s*:\s*"?(.*?)"?\s*$', line.strip())
        if kv:
            fm[kv.group(1).strip()] = kv.group(2).strip()
    return fm


def rewrite_md_images(md: str) -> str:
    """将 Obsidian 相对路径 ../../assets/xxx.webp 改写为站点路径 ./assets/img/xxx.webp。"""
    def repl(m):
        alt, path = m.group(1), m.group(2).strip()
        fname = os.path.basename(path)
        return f"![{alt}](./assets/img/{fname})"
    return re.sub(r"!\[([^\]]*)\]\(([^)]+)\)", repl, md)


def clean_md(md: str) -> str:
    s = md.strip()
    s = re.sub(r"\n{3,}", "\n\n", s)
    return s


def parse_xingce_paper(fp: str):
    txt = open(fp, encoding="utf-8").read()
    fm = parse_frontmatter(txt)
    exam = fm.get("考试", "国考")
    region = fm.get("地区", "国考")
    year = int(fm.get("年份", os.path.basename(os.path.dirname(fp))))
    ptype = fm.get("卷型", os.path.splitext(os.path.basename(fp))[0].replace("行测-", ""))
    title_m = re.search(r"^#\s+(.+)$", txt, re.M)
    title = title_m.group(1).strip() if title_m else f"{year}年{region}《行测》（{ptype}）"

    ranges = []
    for m in re.finditer(r"^\|\s*([^|]+?)\s*\|\s*(\d+)\s*\|\s*(\d+)[–\-~](\d+)\s*\|", txt, re.M):
        mn = m.group(1).strip()
        if mn in ("题型模块", "合计", "**合计**"):
            continue
        mid = MOD_NAME_TO_ID.get(mn)
        if mid:
            ranges.append((int(m.group(3)), int(m.group(4)), mid, mn))

    def get_raw_mod(qn: int) -> str:
        for s, e, mid, _ in ranges:
            if s <= qn <= e:
                return mid
        return "cs"

    paper_short = PAPER_TYPE_SHORT.get(ptype, ptype)
    paper_id = f"{region}-{year}-{paper_short}"
    rel_obs = os.path.relpath(fp, MD_ROOT)

    body_start = txt.find("\n## 题目")
    body = txt[body_start:] if body_start != -1 else txt
    tokens = list(re.finditer(r"^(## 材料 (\d+)|### 第 (\d+) 题)", body, re.M))

    materials = {}
    questions = []
    current_mat_id = None
    current_mat_raw_mod = None

    for idx, tok in enumerate(tokens):
        start = tok.start()
        end = tokens[idx + 1].start() if idx + 1 < len(tokens) else len(body)
        chunk = body[start:end].strip()

        if tok.group(1).startswith("## 材料"):
            mnum = int(tok.group(2))
            mat_body = re.sub(r"^## 材料 \d+\s*", "", chunk).strip()
            mat_id = f"{paper_id}-M{mnum}"
            materials[mat_id] = {
                "id": mat_id,
                "paperId": paper_id,
                "num": mnum,
                "md": clean_md(rewrite_md_images(mat_body)),
            }
            current_mat_id = mat_id
            current_mat_raw_mod = None
            continue

        qnum = int(tok.group(3))
        raw_mod = get_raw_mod(qnum)

        # Skip missing-question placeholders from source
        if "粉笔暂未收录本题" in chunk or "答案状态：unknown" in chunk:
            continue

        mat_id_for_q = ""
        if current_mat_id:
            if current_mat_raw_mod is None:
                current_mat_raw_mod = raw_mod
                mat_id_for_q = current_mat_id
            elif raw_mod == current_mat_raw_mod:
                mat_id_for_q = current_mat_id
            else:
                current_mat_id = None
                current_mat_raw_mod = None

        det_idx = chunk.find("<details>")
        front = chunk[:det_idx].strip() if det_idx != -1 else chunk
        back = chunk[det_idx:].strip() if det_idx != -1 else ""

        front = re.sub(r"^### 第 \d+ 题\s*", "", front).strip()

        # Extract options: support 4-choice A-D or 2-choice 判断题 A-B
        opt_matches = list(re.finditer(r"(?m)^(?:\*\*)?([A-D])(?:\*\*)?[.．、]\s*", front))
        options = []
        seq = None
        if len(opt_matches) >= 4:
            for i in range(len(opt_matches) - 3):
                if [opt_matches[i + k].group(1) for k in range(4)] == ["A", "B", "C", "D"]:
                    seq = opt_matches[i : i + 4]
        if not seq and len(opt_matches) >= 2:
            for i in range(len(opt_matches) - 1):
                if [opt_matches[i + k].group(1) for k in range(2)] == ["A", "B"]:
                    seq = opt_matches[i : i + 2]

        if seq:
            stem_md = front[: seq[0].start()].strip()
            for k in range(len(seq)):
                o_start = seq[k].end()
                o_end = seq[k + 1].start() if k < len(seq) - 1 else len(front)
                o_txt = front[o_start:o_end].strip()
                options.append({"k": seq[k].group(1), "md": clean_md(rewrite_md_images(o_txt))})
        else:
            stem_md = front
            options = [
                {"k": k, "md": f"选项 {k}（详见题干表格 / 原图）"}
                for k in ("A", "B", "C", "D")
            ]

        stem_md = clean_md(rewrite_md_images(stem_md))

        ans_m = re.search(r"\*\*参考答案[^\n]*\*\*\s*\n+([A-H]+)", back)
        answer = ans_m.group(1).strip() if ans_m else ""

        exp_m = re.search(r"\*\*解析\*\*\s*\n+(.*?)(?=\n\*\*考点\*\*|\n\*\*来源\*\*|</details>|\Z)", back, re.S)
        analysis_md = clean_md(rewrite_md_images(exp_m.group(1))) if exp_m else ""

        topic_m = re.search(r"\*\*考点\*\*[：:]\s*([^\n]+)", back)
        raw_topics = []
        if topic_m:
            for t in re.split(r"[、,，]+", topic_m.group(1).strip()):
                t = t.strip()
                if t and t not in raw_topics:
                    raw_topics.append(t)

        # Smart route 深圳 `思维能力测验` (sw) into sl or pd
        mod = raw_mod
        if mod == "sw":
            is_math = any(any(h in t for h in SL_TOPIC_HINTS) for t in raw_topics) or bool(
                re.search(r"数列|项是|多少元|千米/小时|速度|概率|几何|方程", stem_md)
            )
            mod = "sl" if is_math else "pd"

        # Smart topic inference for 科学推理 (kx) and any unlabeled questions
        if mod == "kx" and not raw_topics:
            raw_topics = [infer_ketui_topic(stem_md, analysis_md)]
        elif not raw_topics:
            if mod == "pd" and "![" in stem_md:
                raw_topics = ["图形推理（未细分）"]
            elif mod == "pd" and mat_id_for_q:
                raw_topics = ["组合排列-一拖五"]
            elif mod == "yy" and mat_id_for_q:
                raw_topics = ["普通篇章"]
            elif mod == "zl":
                raw_topics = ["综合分析"]
            elif mod == "sl" and re.search(r"[（(]\s*[）)]", stem_md) and re.search(r"\d+[，,、]\s*\d+[，,、]\s*\d+", stem_md):
                raw_topics = ["数字推理（综合）"]
            else:
                mod_name = next((m["name"] for m in MODULES if m["id"] == mod), "综合")
                raw_topics = [f"{mod_name}·综合"]

        src_m = re.search(r"\*\*来源\*\*[：:]\s*([^\n]+)", back)
        source = src_m.group(1).strip() if src_m else f"{title} 第{qnum}题"

        fp_text = re.sub(r"\s+", "", stem_md + "".join(o["md"] for o in options))
        fingerprint = hashlib.md5(fp_text.encode("utf-8")).hexdigest()

        qid = f"{paper_id}-{qnum:03d}"
        questions.append(
            {
                "id": qid,
                "paperId": paper_id,
                "exam": exam,
                "region": region,
                "year": year,
                "ptype": ptype,
                "pshort": paper_short,
                "qnum": qnum,
                "mod": mod,
                "matId": mat_id_for_q,
                "stemMd": stem_md,
                "options": options,
                "ans": answer,
                "expMd": analysis_md,
                "rawTopics": raw_topics,
                "source": source,
                "fp": fingerprint,
                "hasImg": ("![" in stem_md) or any("![" in o["md"] for o in options),
            }
        )

    paper_meta = {
        "id": paper_id,
        "exam": exam,
        "region": region,
        "year": year,
        "ptype": ptype,
        "pshort": paper_short,
        "title": title,
        "qCount": len(questions),
        "modCounts": dict(Counter(q["mod"] for q in questions)),
        "obsPath": rel_obs,
    }
    return paper_meta, materials, questions


def parse_shenlun_paper(fp: str):
    txt = open(fp, encoding="utf-8").read()
    fm = parse_frontmatter(txt)
    exam = fm.get("考试", "国考")
    region = fm.get("地区", "国考")
    year = int(fm.get("年份", os.path.basename(os.path.dirname(fp))))
    ptype = fm.get("卷型", os.path.splitext(os.path.basename(fp))[0].replace("申论-", ""))
    pshort = PAPER_TYPE_SHORT.get(ptype, ptype)
    title_m = re.search(r"^#\s+(.+)$", txt, re.M)
    title = title_m.group(1).strip() if title_m else f"{year}年{region}《申论》（{ptype}）"
    paper_id = f"SL-{region}-{year}-{pshort}"
    rel_obs = os.path.relpath(fp, MD_ROOT)

    mat_sec_m = re.search(r"^## 给定材料\s*\n(.*?)(?=^## 题目|\Z)", txt, re.M | re.S)
    materials = []
    if mat_sec_m:
        mat_txt = mat_sec_m.group(1)
        m_parts = re.split(r"(?=^### 材料 \d+)", mat_txt, flags=re.M)
        for mp in m_parts:
            mp = mp.strip()
            hm = re.match(r"^### (材料 (\d+)[^\n]*)\n(.*)", mp, re.S)
            if hm:
                materials.append(
                    {
                        "num": int(hm.group(2)),
                        "title": hm.group(1).strip(),
                        "md": clean_md(rewrite_md_images(hm.group(3))),
                    }
                )

    q_sec_m = re.search(r"^## 题目\s*\n(.*)", txt, re.M | re.S)
    questions = []
    if q_sec_m:
        q_txt = q_sec_m.group(1)
        q_parts = re.split(r"(?=^### 第 \d+ 题\b)", q_txt, flags=re.M)
        for qp in q_parts:
            qp = qp.strip()
            qm = re.match(r"^### 第 (\d+) 题\s*\n(.*)", qp, re.S)
            if not qm:
                continue
            qnum = int(qm.group(1))
            rest = qm.group(2)
            det_idx = rest.find("<details>")
            front = rest[:det_idx].strip() if det_idx != -1 else rest.strip()
            back = rest[det_idx:].strip() if det_idx != -1 else ""

            rel_mats = []
            rm = re.search(r"关联材料[：:]\s*([^\n]+)", front)
            if rm:
                rel_mats = [int(n) for n in re.findall(r"\d+", rm.group(1))]
            score_m = re.search(r"[（(](\d+)\s*分[）)]", front)
            score = int(score_m.group(1)) if score_m else 0
            limit_m = re.search(r"(?:不超过|不少于|控制在|约|左右)?\s*(\d{2,4})\s*[—\-~～]\s*(\d{2,4})\s*字|不超过\s*(\d{2,4})\s*字|(\d{3,4})\s*字左右", front)
            word_limit = 0
            if limit_m:
                nums = [int(x) for x in limit_m.groups() if x]
                word_limit = max(nums) if nums else 0

            back_inner = re.sub(r"^<details><summary>.*?</summary>\s*", "", back, flags=re.S)
            back_inner = re.sub(r"</details>\s*$", "", back_inner, flags=re.S).strip()
            back_inner = re.sub(r"粉笔申论页面对本题只提供「解析视频」入口[^\n]*", "", back_inner).strip()

            topic_m = re.search(r"\*\*考点\*\*[：:]\s*([^\n]+)", back_inner)
            topic = topic_m.group(1).strip() if topic_m else ("文章写作" if word_limit >= 800 else "综合申论")

            ans_clean = re.sub(r"\n+\*\*来源\*\*[：:][^\n]*", "", back_inner)
            ans_clean = re.sub(r"\n+\*\*考点\*\*[：:][^\n]*", "", ans_clean)
            ans_clean = clean_md(rewrite_md_images(ans_clean))

            qid = f"{paper_id}-Q{qnum}"
            questions.append(
                {
                    "id": qid,
                    "paperId": paper_id,
                    "region": region,
                    "year": year,
                    "ptype": ptype,
                    "pshort": pshort,
                    "qnum": qnum,
                    "stemMd": clean_md(rewrite_md_images(front)),
                    "relatedMats": rel_mats,
                    "score": score,
                    "wordLimit": word_limit,
                    "topic": topic,
                    "ansMd": ans_clean,
                }
            )

    return {
        "id": paper_id,
        "exam": exam,
        "region": region,
        "year": year,
        "ptype": ptype,
        "pshort": pshort,
        "title": title,
        "materials": materials,
        "questions": questions,
        "obsPath": rel_obs,
    }


def sync_images():
    os.makedirs(SITE_IMG_DIR, exist_ok=True)
    if not os.path.isdir(OBS_ASSETS_DIR):
        return 0
    copied = 0
    for fn in os.listdir(OBS_ASSETS_DIR):
        src = os.path.join(OBS_ASSETS_DIR, fn)
        dst = os.path.join(SITE_IMG_DIR, fn)
        if os.path.isfile(src):
            if not os.path.exists(dst) or os.path.getsize(src) != os.path.getsize(dst):
                shutil.copy2(src, dst)
                copied += 1
    return copied


def generate_obsidian_docs(regions, xc_papers, xc_questions, topics_list, sl_papers):
    """生成覆盖全部考区（国考 + 广东 + 深圳）的 Obsidian 索引与考点全景文档。"""
    region_label = " · ".join(REGION_DISPLAY.get(r, r) for r in regions)
    unique_xc = sum(1 for q in xc_questions if not q["isDup"])
    total_sl_q = sum(len(p["questions"]) for p in sl_papers)

    lines = [
        "---",
        "title: 公务员历年真题 Markdown 库总索引",
        "updated: 2026-12-22",
        f"regions: [{', '.join(regions)}]",
        f"xc_papers: {len(xc_papers)}",
        f"xc_questions: {len(xc_questions)}",
        f"xc_unique_questions: {unique_xc}",
        f"sl_papers: {len(sl_papers)}",
        "---",
        "",
        f"# 公务员历年真题 Markdown 库（{region_label}）",
        "",
        f"> 收录 **{region_label}** 共 **{len(xc_papers) + len(sl_papers)} 份历年真题**（行测 **{len(xc_papers)} 份 / {len(xc_questions)} 题 / 去重独立 {unique_xc} 题** + 申论 **{len(sl_papers)} 份 / {total_sl_q} 题**），源自开源库 `ProfessorZhi/gwy-zhenti`。全部题图已 SHA-1 去重转为 WebP 存放在 `assets/`（0 断链）。",
        "",
        "## 快速导航",
        "- 📊 **行测考点分布全景（含广东科推与粤/深数推）**：[[行测考点分布全景]]",
        "- ✍️ **申论真题全景（国考/广东/深圳全卷）**：[[申论真题全景]]",
        "- 🖥️ **公考在线刷题网站（离线双击即刷）**：[[../做题网站总入口|打开公考真题墙网站]]",
        "",
        "## 考区概览",
        "",
        "| 考区 | 行测套数 | 行测题量（独立） | 申论套数 | 年份跨度 |",
        "| :--- | ---: | ---: | ---: | :---: |",
    ]
    for r in regions:
        rxp = [p for p in xc_papers if p["region"] == r]
        rxq = [q for q in xc_questions if q["region"] == r]
        rxu = sum(1 for q in rxq if not q["isDup"])
        rsl = [p for p in sl_papers if p["region"] == r]
        rys = sorted({p["year"] for p in rxp} | {p["year"] for p in rsl})
        span = f"{rys[0]}–{rys[-1]}" if rys else "—"
        lines.append(f"| **{REGION_DISPLAY.get(r, r)}** | {len(rxp)} | {len(rxq)} ({rxu}) | {len(rsl)} | {span} |")

    for r in regions:
        lines += ["", f"## {REGION_DISPLAY.get(r, r)}真题一览", "", "| 年份 | 行测真题 | 申论真题 |", "| :---: | :--- | :--- |"]
        xc_by_yr = defaultdict(list)
        sl_by_yr = defaultdict(list)
        for p in xc_papers:
            if p["region"] == r: xc_by_yr[p["year"]].append(p)
        for p in sl_papers:
            if p["region"] == r: sl_by_yr[p["year"]].append(p)
        yrs = sorted(set(xc_by_yr.keys()) | set(sl_by_yr.keys()), reverse=True)
        for y in yrs:
            xcs = sorted(xc_by_yr[y], key=lambda p: PAPER_TYPE_ORDER.get(p["ptype"], 9))
            sls = sorted(sl_by_yr[y], key=lambda p: PAPER_TYPE_ORDER.get(p["ptype"], 9))
            xc_l = " · ".join(f"[[{p['obsPath'][:-3]}|{p['ptype']}({p['qCount']}题)]]" for p in xcs) or "—"
            sl_l = " · ".join(f"[[{p['obsPath'][:-3]}|{p['ptype']}({len(p['questions'])}题)]]" for p in sls) or "—"
            lines.append(f"| **{y}** | {xc_l} | {sl_l} |")

    with open(os.path.join(MD_ROOT, "README.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(lines))

    # 2. 行测考点分布全景.md
    t_lines = [
        "---",
        "title: 公考行测考点分布全景（国考·广东·深圳·广州）",
        "updated: 2026-12-22",
        "---",
        "",
        f"# 行测考点分布全景（{region_label} · {len(xc_papers)} 卷去重统计）",
        "",
        f"> 全库共 **{len(xc_questions)} 题**（去重后独立真题 **{unique_xc} 题**），涵盖 7 大模块（含广东省考专属「科学推理」与粤/深特色「数字推理」）。在刷题网站顶部可一键按「全部 / 国考 / 广东 / 深圳」切换考区并直刷任意考点。",
        "",
        "## 模块总览",
        "",
        "| 模块 | 全量题数 | 去重独立题数 | 近5年(22–26)独立题 | 细分考点数 |",
        "| :--- | ---: | ---: | ---: | ---: |",
    ]
    for m in MODULES:
        mid = m["id"]
        mqs = [q for q in xc_questions if q["mod"] == mid]
        muqs = [q for q in mqs if not q["isDup"]]
        mr5 = [q for q in muqs if q["year"] >= 2022]
        mt_cnt = sum(1 for t in topics_list if t["mod"] == mid and not t["isFormat"])
        t_lines.append(f"| **{m['name']}** | {len(mqs)} | {len(muqs)} | {len(mr5)} | {mt_cnt} |")

    for m in MODULES:
        mid = m["id"]
        t_lines += ["", f"## {m['name']}（{m['desc']}）", ""]
        mod_ts = [t for t in topics_list if t["mod"] == mid and not t["isFormat"]]
        by_grp = defaultdict(list)
        for t in mod_ts:
            by_grp[t["group"]].append(t)
        grp_order = sorted(by_grp.keys(), key=lambda g: -sum(x["uniqueCount"] for x in by_grp[g]))
        for grp in grp_order:
            ts = sorted(by_grp[grp], key=lambda x: (-x["uniqueCount"], -x["recent5Unique"]))
            grp_tot = sum(x["uniqueCount"] for x in ts)
            t_lines += [
                f"### {grp}（独立题 {grp_tot} 道）",
                "",
                "| 细分考点 | 独立真题数 | 近5年(22–26) | 覆盖年份 | 最新真题示例 |",
                "| :--- | ---: | ---: | :---: | :--- |",
            ]
            for t in ts:
                ys = sorted(int(y) for y, c in t["byYear"].items() if c > 0)
                yr_span = f"{ys[0]}–{ys[-1]}（{len(ys)}年）" if ys else "—"
                sample = "、".join(t["uniqueQIds"][:3])
                t_lines.append(f"| **{t['name']}** | {t['uniqueCount']} | {t['recent5Unique']} | {yr_span} | `{sample}` |")
            t_lines.append("")

    with open(os.path.join(MD_ROOT, "行测考点分布全景.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(t_lines))

    # 3. 申论真题全景.md
    sl_lines = [
        "---",
        "title: 公考申论真题全景（国考·广东·深圳·广州）",
        "updated: 2026-12-22",
        "---",
        "",
        f"# 申论真题全景（{region_label} · 共 {len(sl_papers)} 套 / {total_sl_q} 题）",
        "",
        "| 考区 | 年份 | 卷型 | 材料数 | 题量 | 覆盖题型/考点 | 原卷链接 |",
        "| :---: | :---: | :---: | ---: | ---: | :--- | :--- |",
    ]
    for p in sl_papers:
        tps = " · ".join(dict.fromkeys(q["topic"] for q in p["questions"]))
        sl_lines.append(
            f"| {p['region']} | **{p['year']}** | {p['ptype']} | {len(p['materials'])} | {len(p['questions'])} | {tps} | [[{p['obsPath'][:-3]}\\|查看]] |"
        )
    with open(os.path.join(MD_ROOT, "申论真题全景.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(sl_lines))

    # 4. 做题网站总入口.md
    site_index_path = os.path.join(SCRIPT_DIR, "index.html")
    entry_md = f"""---
title: 公务员备考做题网站总入口
updated: 2026-12-22
---

# 公考真题墙 · 离线刷题工作台（{region_label}）

- **直接打开刷题网站**：[公考真题墙 index.html](file://{site_index_path})
- **本地网站目录**：`~/Documents/公考做题网站/`
- **Obsidian 真题 Markdown 源库**：[[历年真题_MD/README|{region_label} 全套 {len(xc_papers) + len(sl_papers)} 卷]]
- **行测考点分布全景**：[[历年真题_MD/行测考点分布全景|行测考点分布全景（含科推与数推）]]
- **申论真题全景**：[[历年真题_MD/申论真题全景|申论 {len(sl_papers)} 套真题全景]]

## 收录规模
- **行测 {len(xc_papers)} 套 / {len(xc_questions)} 题**（跨卷去重后 **{unique_xc} 道独立真题**，含广东省考「科学推理」与粤/深特色「数字推理」）
- **申论 {len(sl_papers)} 套 / {total_sl_q} 题**（双栏给定材料 + 实时字数草稿箱 + AI 采分批改提示词）

## 重新编译 / 追加其他省考
```bash
/usr/bin/python3 "/Users/junxuli/Documents/公考做题网站/build_wall.py"
```
"""
    with open(os.path.join(OBS_ROOT, "做题网站总入口.md"), "w", encoding="utf-8") as f:
        f.write(entry_md)


REGION_SLUGS = {"国考": "guokao", "广东": "guangdong", "深圳": "shenzhen", "广州": "guangzhou"}


def region_slug(r: str) -> str:
    return REGION_SLUGS.get(r, hashlib.md5(r.encode("utf-8")).hexdigest()[:8])


def build():
    if not os.path.isdir(MD_ROOT):
        raise SystemExit(f"Markdown source dir not found: {MD_ROOT}")

    copied_imgs = sync_images()

    xc_files = sorted(glob.glob(os.path.join(MD_ROOT, "**", "行测-*.md"), recursive=True))
    sl_files = sorted(glob.glob(os.path.join(MD_ROOT, "**", "申论-*.md"), recursive=True))

    xc_papers = []
    all_materials = {}
    all_questions = []

    for fp in xc_files:
        pm, mats, qs = parse_xingce_paper(fp)
        xc_papers.append(pm)
        all_materials.update(mats)
        all_questions.extend(qs)

    xc_papers.sort(key=lambda p: (REGION_ORDER.get(p["region"], 9), -p["year"], PAPER_TYPE_ORDER.get(p["ptype"], 9)))
    paper_rank = {p["id"]: i for i, p in enumerate(xc_papers)}
    all_questions.sort(key=lambda q: (paper_rank[q["paperId"]], q["qnum"]))

    # Cross-paper deduplication by fingerprint (prefer newest year, 国考/广东/深圳/广州 order)
    fp_groups = defaultdict(list)
    for q in all_questions:
        fp_groups[q["fp"]].append(q)

    for fp, grp in fp_groups.items():
        grp_sorted = sorted(grp, key=lambda g: (-g["year"], REGION_ORDER.get(g["region"], 9), PAPER_TYPE_ORDER.get(g["ptype"], 9)))
        canon = grp_sorted[0]
        canon["canonicalId"] = canon["id"]
        canon["isDup"] = False
        canon["alsoIn"] = [f"{g['year']}{g['region']}{g['pshort']}·第{g['qnum']}题" for g in grp_sorted[1:]]
        for dup in grp_sorted[1:]:
            dup["canonicalId"] = canon["id"]
            dup["isDup"] = True
            dup["alsoIn"] = [f"{canon['year']}{canon['region']}{canon['pshort']}·第{canon['qnum']}题"]

    # Build 3-level topic registry
    topic_buckets = {}
    for q in all_questions:
        mod = q["mod"]
        q_topic_ids = []
        q_groups = []
        for raw_t in q["rawTopics"]:
            grp = classify_topic_group(mod, raw_t)
            is_fmt = (mod == "zl" and raw_t in ZL_FORMAT_TAGS)
            tid = f"{mod}::{raw_t}"
            if tid not in topic_buckets:
                topic_buckets[tid] = {
                    "id": tid,
                    "name": raw_t,
                    "mod": mod,
                    "group": grp,
                    "isFormat": is_fmt,
                    "qIds": [],
                    "uniqueQIds": [],
                    "byYear": defaultdict(int),
                }
            b = topic_buckets[tid]
            b["qIds"].append(q["id"])
            if not q["isDup"]:
                b["uniqueQIds"].append(q["id"])
                b["byYear"][q["year"]] += 1
            if tid not in q_topic_ids:
                q_topic_ids.append(tid)
            if not is_fmt and grp not in q_groups:
                q_groups.append(grp)
        q["topicIds"] = q_topic_ids
        q["groups"] = q_groups or [classify_topic_group(mod, q["rawTopics"][0])]
        del q["fp"]

    topics_list = []
    for tid, b in topic_buckets.items():
        by_y = {str(y): c for y, c in sorted(b["byYear"].items())}
        r5 = sum(c for y, c in b["byYear"].items() if y >= 2022)
        topics_list.append(
            {
                "id": b["id"],
                "name": b["name"],
                "mod": b["mod"],
                "group": b["group"],
                "isFormat": b["isFormat"],
                "totalCount": len(b["qIds"]),
                "uniqueCount": len(b["uniqueQIds"]),
                "recent5Unique": r5,
                "byYear": by_y,
                "qIds": b["qIds"],
                "uniqueQIds": b["uniqueQIds"],
            }
        )
    mod_idx = {m["id"]: i for i, m in enumerate(MODULES)}
    topics_list.sort(key=lambda t: (mod_idx.get(t["mod"], 9), 1 if t["isFormat"] else 0, -t["uniqueCount"], t["name"]))

    group_map = {}
    for t in topics_list:
        if t["isFormat"]:
            continue
        gid = f"{t['mod']}::{t['group']}"
        if gid not in group_map:
            group_map[gid] = {"id": gid, "mod": t["mod"], "name": t["group"], "topicIds": [], "qSet": set(), "uqSet": set()}
        gm = group_map[gid]
        gm["topicIds"].append(t["id"])
        gm["qSet"].update(t["qIds"])
        gm["uqSet"].update(t["uniqueQIds"])

    q_year_map = {q["id"]: q["year"] for q in all_questions}
    groups_list = []
    for gid, gm in group_map.items():
        by_y = Counter(q_year_map[qid] for qid in gm["uqSet"])
        r5 = sum(c for y, c in by_y.items() if y >= 2022)
        groups_list.append(
            {
                "id": gm["id"],
                "mod": gm["mod"],
                "name": gm["name"],
                "topicIds": gm["topicIds"],
                "totalCount": len(gm["qSet"]),
                "uniqueCount": len(gm["uqSet"]),
                "recent5Unique": r5,
                "byYear": {str(y): c for y, c in sorted(by_y.items())},
            }
        )
    groups_list.sort(key=lambda g: (mod_idx.get(g["mod"], 9), -g["uniqueCount"], g["name"]))

    regions_sorted = sorted({p["region"] for p in xc_papers}, key=lambda r: (REGION_ORDER.get(r, 99), r))
    ptypes_by_region = {}
    for r in regions_sorted:
        pts = sorted({p["ptype"] for p in xc_papers if p["region"] == r}, key=lambda x: (PAPER_TYPE_ORDER.get(x, 99), x))
        ptypes_by_region[r] = pts

    years_sorted = sorted({p["year"] for p in xc_papers})

    sl_papers = [parse_shenlun_paper(fp) for fp in sl_files]
    sl_papers.sort(key=lambda p: (REGION_ORDER.get(p["region"], 9), -p["year"], PAPER_TYPE_ORDER.get(p["ptype"], 9)))

    generate_obsidian_docs(regions_sorted, xc_papers, all_questions, topics_list, sl_papers)

    # SOP §2.1: JS 全局挂载分片（单文件严控 < 10 MB，同时兼容 http:// 与 file://）
    shards_dir = os.path.join(DATA_DIR, "shards")
    os.makedirs(shards_dir, exist_ok=True)
    # Remove legacy monolithic files if present
    for old_f in ("xingce-data.js", "shenlun-data.js"):
        old_p = os.path.join(DATA_DIR, old_f)
        if os.path.exists(old_p):
            os.unlink(old_p)

    shard_script_tags = []
    shard_sizes = []

    meta_payload = {
        "meta": {
            "builtAt": "2026-12-22",
            "regions": regions_sorted,
            "regionDisplay": {r: REGION_DISPLAY.get(r, r) for r in regions_sorted},
            "ptypesByRegion": ptypes_by_region,
            "years": years_sorted,
            "paperCount": len(xc_papers),
            "totalQuestions": len(all_questions),
            "uniqueQuestions": sum(1 for q in all_questions if not q["isDup"]),
            "topicCount": sum(1 for t in topics_list if not t["isFormat"]),
            "groupCount": len(groups_list),
        },
        "modules": MODULES,
        "papers": xc_papers,
        "groups": groups_list,
        "topics": topics_list,
    }
    meta_path = os.path.join(DATA_DIR, "index-meta.js")
    with open(meta_path, "w", encoding="utf-8") as f:
        f.write("window.GWY_META = ")
        json.dump(meta_payload, f, ensure_ascii=False, separators=(",", ":"))
        f.write(";\nwindow.__GWY_XC_SHARDS__ = window.__GWY_XC_SHARDS__ || {};\n")
    shard_script_tags.append('  <script defer src="data/index-meta.js"></script>')
    shard_sizes.append(f"index-meta.js={os.path.getsize(meta_path)/1024:.0f}KB")

    paper_region = {p["id"]: p["region"] for p in xc_papers}
    for r in regions_sorted:
        slug = region_slug(r)
        r_qs = [q for q in all_questions if q["region"] == r]
        r_mats = {mid: m for mid, m in all_materials.items() if paper_region.get(m["paperId"]) == r}
        sp = os.path.join(shards_dir, f"xc_{slug}.js")
        with open(sp, "w", encoding="utf-8") as f:
            f.write(f'window.__GWY_XC_SHARDS__ = window.__GWY_XC_SHARDS__ || {{}};\nwindow.__GWY_XC_SHARDS__[{json.dumps(r, ensure_ascii=False)}] = ')
            json.dump({"questions": r_qs, "materials": r_mats}, f, ensure_ascii=False, separators=(",", ":"))
            f.write(";\n")
        mb = os.path.getsize(sp) / 1024 / 1024
        shard_sizes.append(f"xc_{slug}.js={mb:.2f}MB")
        shard_script_tags.append(f'  <script defer src="data/shards/xc_{slug}.js"></script>')

    sl_payload = {
        "meta": {
            "regions": sorted({p["region"] for p in sl_papers}, key=lambda r: (REGION_ORDER.get(r, 99), r)),
            "paperCount": len(sl_papers),
            "questionCount": sum(len(p["questions"]) for p in sl_papers),
            "years": sorted({p["year"] for p in sl_papers}),
        },
        "papers": sl_papers,
    }
    sl_path = os.path.join(shards_dir, "sl_all.js")
    with open(sl_path, "w", encoding="utf-8") as f:
        f.write("window.GWY_SHENLUN = ")
        json.dump(sl_payload, f, ensure_ascii=False, separators=(",", ":"))
        f.write(";\n")
    shard_sizes.append(f"sl_all.js={os.path.getsize(sl_path)/1024/1024:.2f}MB")
    shard_script_tags.append('  <script defer src="data/shards/sl_all.js"></script>')

    tpl_path = os.path.join(SRC_DIR, "template.html")
    css_path = os.path.join(SRC_DIR, "styles.css")
    sync_path = os.path.join(SRC_DIR, "disk-sync.js")
    md_path = os.path.join(SRC_DIR, "md-math.js")
    app_path = os.path.join(SRC_DIR, "app.js")
    if all(os.path.exists(p) for p in (tpl_path, css_path, md_path, app_path)):
        tpl = open(tpl_path, encoding="utf-8").read()
        css = open(css_path, encoding="utf-8").read()
        sync_js = open(sync_path, encoding="utf-8").read() if os.path.exists(sync_path) else ""
        md_js = open(md_path, encoding="utf-8").read()
        app_js = open(app_path, encoding="utf-8").read()
        html = (
            tpl.replace("/*__INLINE_CSS__*/", css)
               .replace("/*__DISK_SYNC_JS__*/", sync_js)
               .replace("<!--__SHARD_SCRIPTS__-->", "\n".join(shard_script_tags))
               .replace("/*__INLINE_JS__*/", md_js + "\n;\n" + app_js)
        )
        out_html = os.path.join(SCRIPT_DIR, "index.html")
        with open(out_html, "w", encoding="utf-8") as f:
            f.write(html)
        print(f"Built index.html: {os.path.getsize(out_html)/1024:.1f} KB")

    print(
        f"Data built OK! 考区: {regions_sorted} | 行测: {len(xc_papers)} 卷 / {len(all_questions)} 题 "
        f"(独立 {meta_payload['meta']['uniqueQuestions']} 题, {len(all_materials)} 材料, "
        f"{len(groups_list)} 专题, {meta_payload['meta']['topicCount']} 考点) | "
        f"申论: {len(sl_papers)} 卷 / {sl_payload['meta']['questionCount']} 题 | WebP synced: {copied_imgs}"
    )
    print("Shards (< 12MB SOP redline):", ", ".join(shard_sizes))


if __name__ == "__main__":
    build()
