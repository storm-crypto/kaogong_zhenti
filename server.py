#!/usr/bin/env python3
"""Local HTTP + Automatic Disk Persistence Server for 公考真题墙.

Serves ~/Documents/公考做题网站/ on http://127.0.0.1:8791 (independent of Kaoyan 8790)
and mirrors localStorage state atomically to Obsidian:
  公务员备考/学习数据/wall_store/<key>.json
with daily rolling backups in:
  公务员备考/学习数据/wall_store/backups/YYYY-MM-DD.json
pre-clear recovery snapshots in:
  公务员备考/学习数据/wall_store/backups/pre_clear_YYYY-MM-DD_HHMMSS.json
and daily markdown/json summaries in:
  公务员备考/学习数据/daily_summary/YYYY-MM-DD.{json,md}
"""
import datetime
import json
import os
import re
import sys
import tempfile
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

PORT = int(os.environ.get("GWY_PORT", "8791"))
SITE_ROOT = Path(os.environ.get("GWY_SITE_ROOT", str(Path.home() / "Documents/公考做题网站"))).resolve()
DEFAULT_OBS = Path.home() / "Library/Mobile Documents/iCloud~md~obsidian/Documents/second_brain/10_Projects/公务员备考"
OBS_ROOT = Path(os.environ.get("GWY_OBSIDIAN_ROOT", str(DEFAULT_OBS)))

STORE_DIR = OBS_ROOT / "学习数据/wall_store"
BACKUP_DIR = STORE_DIR / "backups"
SUMMARY_DIR = OBS_ROOT / "学习数据/daily_summary"
WRONGBOOK_DIR = OBS_ROOT / "学习数据/错题本"
WRONG_QUEUE_FILE = OBS_ROOT / "学习数据/wrong_queue.json"

ALLOWED_KEYS = {
    "gwy_wall_v1_state",
    "gwy_wall_theme",
}

LOCK = threading.Lock()


def ensure_dirs():
    STORE_DIR.mkdir(parents=True, exist_ok=True)
    BACKUP_DIR.mkdir(parents=True, exist_ok=True)
    SUMMARY_DIR.mkdir(parents=True, exist_ok=True)
    WRONGBOOK_DIR.mkdir(parents=True, exist_ok=True)


def safe_key(k: str) -> bool:
    return isinstance(k, str) and k in ALLOWED_KEYS and bool(re.match(r"^[a-zA-Z0-9_.-]+$", k))


def atomic_write_text(path: Path, text: str):
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=".tmp_", dir=str(path.parent))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text)
        os.replace(tmp_name, str(path))
    except Exception:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass
        raise


def read_all_store():
    ensure_dirs()
    keys = {}
    meta = {}
    total_bytes = 0
    for k in sorted(ALLOWED_KEYS):
        p = STORE_DIR / f"{k}.json"
        if not p.exists():
            continue
        try:
            obj = json.loads(p.read_text(encoding="utf-8"))
            val = obj.get("value")
            if isinstance(val, str):
                keys[k] = val
                b = len(val.encode("utf-8"))
                total_bytes += b
                meta[k] = {"updated_at": obj.get("updated_at", ""), "bytes": b}
        except Exception:
            continue
    return keys, meta, total_bytes


def build_v2_envelope(keys, meta, total_bytes, source):
    return {
        "schema": "gwy_wall_backup_v2",
        "exported_at": datetime.datetime.now().isoformat(timespec="seconds"),
        "source": source,
        "total_bytes": total_bytes,
        "sites": {
            k: {
                "storage_key": k,
                "updated_at": meta.get(k, {}).get("updated_at", ""),
                "raw": v,
            }
            for k, v in keys.items()
        },
    }


def write_daily_backup_if_needed(force: bool = False):
    today = datetime.date.today().isoformat()
    bp = BACKUP_DIR / f"{today}.json"
    if bp.exists() and not force:
        return
    keys, meta, total_bytes = read_all_store()
    if not keys:
        return
    env = build_v2_envelope(keys, meta, total_bytes, "local_disk_auto_snapshot")
    atomic_write_text(bp, json.dumps(env, ensure_ascii=False, indent=2))
    snaps = sorted(BACKUP_DIR.glob("20*.json"))
    if len(snaps) > 30:
        for old in snaps[:-30]:
            try:
                old.unlink()
            except OSError:
                pass


def save_key(key: str, value: str):
    if not safe_key(key):
        return False
    ensure_dirs()
    now_iso = datetime.datetime.now().isoformat(timespec="seconds")
    p = STORE_DIR / f"{key}.json"
    atomic_write_text(p, json.dumps({"key": key, "updated_at": now_iso, "value": value}, ensure_ascii=False))
    write_daily_backup_if_needed(force=False)
    return True


def read_wrong_queue():
    ensure_dirs()
    if not WRONG_QUEUE_FILE.exists():
        return []
    try:
        data = json.loads(WRONG_QUEUE_FILE.read_text(encoding="utf-8"))
        if isinstance(data, dict) and isinstance(data.get("items"), list):
            return data["items"]
        if isinstance(data, list):
            return data
    except Exception:
        pass
    return []


def write_wrong_queue(items):
    ensure_dirs()
    payload = {
        "updated_at": datetime.datetime.now().isoformat(timespec="seconds"),
        "count": len(items),
        "items": items,
    }
    atomic_write_text(WRONG_QUEUE_FILE, json.dumps(payload, ensure_ascii=False, indent=2))


class GwyHandler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(SITE_ROOT), **kwargs)

    def log_message(self, format, *args):
        if args and str(args[1]).startswith(("4", "5")):
            super().log_message(format, *args)

    def send_json(self, obj, status=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def read_json_body(self):
        length = int(self.headers.get("Content-Length", "0") or 0)
        if length <= 0 or length > 50 * 1024 * 1024:
            return None
        return json.loads(self.rfile.read(length).decode("utf-8"))

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/api/health":
            with LOCK:
                keys, _, total_bytes = read_all_store()
            self.send_json({
                "ok": True,
                "port": PORT,
                "store_dir": str(STORE_DIR),
                "summary_dir": str(SUMMARY_DIR),
                "keys_count": len(keys),
                "disk_bytes": total_bytes,
            })
            return
        if path == "/api/store/all":
            with LOCK:
                keys, meta, total_bytes = read_all_store()
            self.send_json({
                "ok": True,
                "store_dir": str(STORE_DIR),
                "disk_bytes": total_bytes,
                "keys": keys,
                "meta": meta,
            })
            return
        if path == "/api/queue/wrong":
            with LOCK:
                items = read_wrong_queue()
            self.send_json({
                "ok": True,
                "count": len(items),
                "items": items,
            })
            return
        super().do_GET()

    def do_POST(self):
        path = urlparse(self.path).path
        try:
            body = self.read_json_body()
        except Exception as e:
            self.send_json({"ok": False, "error": f"invalid json: {e}"}, status=400)
            return

        if path == "/api/store/set":
            if not isinstance(body, dict):
                self.send_json({"ok": False, "error": "body must be object"}, status=400)
                return
            k, v = body.get("key"), body.get("value")
            if not safe_key(k) or not isinstance(v, str):
                self.send_json({"ok": False, "error": "invalid key or value"}, status=400)
                return
            with LOCK:
                save_key(k, v)
                _, _, total_bytes = read_all_store()
            self.send_json({"ok": True, "key": k, "disk_bytes": total_bytes})
            return

        if path == "/api/store/bulk":
            if not isinstance(body, dict) or not isinstance(body.get("keys"), dict):
                self.send_json({"ok": False, "error": "keys map required"}, status=400)
                return
            saved = 0
            with LOCK:
                for k, v in body["keys"].items():
                    if safe_key(k) and isinstance(v, str):
                        save_key(k, v)
                        saved += 1
                if body.get("snapshot"):
                    write_daily_backup_if_needed(force=True)
                _, _, total_bytes = read_all_store()
            self.send_json({"ok": True, "saved": saved, "disk_bytes": total_bytes})
            return

        if path == "/api/store/clear":
            if not isinstance(body, dict) or not isinstance(body.get("keys"), list):
                self.send_json({"ok": False, "error": "keys list required"}, status=400)
                return
            with LOCK:
                ensure_dirs()
                keys_now, meta_now, bytes_now = read_all_store()
                snap_name = ""
                if keys_now:
                    ts_tag = datetime.datetime.now().strftime("%Y-%m-%d_%H%M%S")
                    snap_path = BACKUP_DIR / f"pre_clear_{ts_tag}.json"
                    env = build_v2_envelope(keys_now, meta_now, bytes_now, "pre_clear_auto_snapshot")
                    atomic_write_text(snap_path, json.dumps(env, ensure_ascii=False, indent=2))
                    snap_name = snap_path.name
                removed = 0
                for k in body["keys"]:
                    if safe_key(k):
                        p = STORE_DIR / f"{k}.json"
                        if p.exists():
                            try:
                                p.unlink()
                                removed += 1
                            except OSError:
                                pass
                _, _, total_bytes = read_all_store()
            self.send_json({"ok": True, "removed": removed, "snapshot": snap_name, "disk_bytes": total_bytes})
            return

        if path == "/api/summary/write":
            if not isinstance(body, dict):
                self.send_json({"ok": False, "error": "body must be object"}, status=400)
                return
            date_str = str(body.get("date") or datetime.date.today().isoformat())[:10]
            if not re.match(r"^\d{4}-\d{2}-\d{2}$", date_str):
                self.send_json({"ok": False, "error": "invalid date"}, status=400)
                return
            with LOCK:
                ensure_dirs()
                if isinstance(body.get("summary"), dict):
                    atomic_write_text(SUMMARY_DIR / f"{date_str}.json", json.dumps(body["summary"], ensure_ascii=False, indent=2))
                if isinstance(body.get("markdown"), str):
                    atomic_write_text(SUMMARY_DIR / f"{date_str}.md", body["markdown"])
            self.send_json({
                "ok": True,
                "json_path": str(SUMMARY_DIR / f"{date_str}.json"),
                "md_path": str(SUMMARY_DIR / f"{date_str}.md"),
            })
            return

        if path == "/api/wrongbook/save":
            if not isinstance(body, dict) or not isinstance(body.get("markdown"), str):
                self.send_json({"ok": False, "error": "markdown required"}, status=400)
                return
            raw_name = str(body.get("filename") or f"错题本-{datetime.date.today().isoformat()}.md").strip()
            safe_name = re.sub(r'[\\/:*?"<>|\r\n]+', "_", raw_name).strip(". ")
            if not safe_name:
                safe_name = f"错题本-{datetime.date.today().isoformat()}.md"
            if not safe_name.endswith(".md"):
                safe_name += ".md"
            safe_name = safe_name[:120]
            if not safe_name.endswith(".md"):
                safe_name = safe_name[:-3] + ".md"
            with LOCK:
                ensure_dirs()
                out_path = WRONGBOOK_DIR / safe_name
                atomic_write_text(out_path, body["markdown"])
            self.send_json({
                "ok": True,
                "filename": safe_name,
                "path": str(out_path),
            })
            return

        if path == "/api/queue/wrong":
            if not isinstance(body, dict) or not str(body.get("qid") or "").strip():
                self.send_json({"ok": False, "error": "qid required"}, status=400)
                return
            qid = str(body["qid"]).strip()
            item = {
                "qid": qid,
                "region": str(body.get("region") or ""),
                "year": body.get("year") or "",
                "ptype": str(body.get("ptype") or ""),
                "qnum": body.get("qnum") or "",
                "mod": str(body.get("mod") or ""),
                "module": str(body.get("module") or ""),
                "topic": str(body.get("topic") or ""),
                "ans": str(body.get("ans") or ""),
                "picked": str(body.get("picked") or ""),
                "sec": body.get("sec") or 0,
                "stem": str(body.get("stem") or "")[:4000],
                "options": str(body.get("options") or "")[:3000],
                "material": str(body.get("material") or "")[:4000],
                "note": str(body.get("note") or "")[:2000],
                "queued_at": datetime.datetime.now().isoformat(timespec="seconds"),
            }
            with LOCK:
                items = [x for x in read_wrong_queue() if str(x.get("qid") or "") != qid]
                items.insert(0, item)
                write_wrong_queue(items)
                count = len(items)
            self.send_json({"ok": True, "qid": qid, "count": count, "path": str(WRONG_QUEUE_FILE)})
            return

        if path == "/api/queue/wrong/remove":
            if not isinstance(body, dict):
                self.send_json({"ok": False, "error": "body must be object"}, status=400)
                return
            qids = set()
            if body.get("qid"):
                qids.add(str(body["qid"]).strip())
            if isinstance(body.get("qids"), list):
                qids.update(str(x).strip() for x in body["qids"] if str(x).strip())
            with LOCK:
                items = read_wrong_queue()
                if body.get("all"):
                    remaining = []
                else:
                    remaining = [x for x in items if str(x.get("qid") or "") not in qids]
                removed = len(items) - len(remaining)
                write_wrong_queue(remaining)
            self.send_json({"ok": True, "removed": removed, "remaining": len(remaining)})
            return

        self.send_json({"ok": False, "error": "not found"}, status=404)


def main():
    ensure_dirs()
    server = ThreadingHTTPServer(("127.0.0.1", PORT), GwyHandler)
    print(f"[GwyServer] Serving {SITE_ROOT} at http://127.0.0.1:{PORT}")
    print(f"[GwyServer] Auto-sync store -> {STORE_DIR}")
    print(f"[GwyServer] Daily summaries -> {SUMMARY_DIR}")
    sys.stdout.flush()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n[GwyServer] Stopped.")


if __name__ == "__main__":
    main()
