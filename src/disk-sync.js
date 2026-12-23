/* SOP §5.3: Transparent localStorage <-> server.py (127.0.0.1:8791) Disk Sync Proxy
 * Loaded in <head> BEFORE app.js (Iron Rule 1) so synchronous bootDiskSync hydrates
 * latest Obsidian disk state before app.js reads localStorage.
 */
(function () {
  'use strict';
  const TRACKED_KEYS = new Set(['gwy_wall_v1_state', 'gwy_wall_theme']);
  const IS_HTTP_LOCAL = (location.protocol === 'http:' || location.protocol === 'https:') &&
    (location.hostname === '127.0.0.1' || location.hostname === 'localhost');

  const rawGet = Storage.prototype.getItem;
  const rawSet = Storage.prototype.setItem;
  const rawRem = Storage.prototype.removeItem;

  const memStore = Object.create(null);
  let serverOnline = false;
  let diskBytes = 0;
  let storeDir = '';

  function syncBootFromDisk() {
    if (!IS_HTTP_LOCAL) return;
    try {
      const xhr = new XMLHttpRequest();
      xhr.open('GET', '/api/store/all', false);
      xhr.send(null);
      if (xhr.status === 200) {
        const res = JSON.parse(xhr.responseText);
        if (res && res.ok) {
          serverOnline = true;
          diskBytes = res.disk_bytes || 0;
          storeDir = res.store_dir || '';
          const diskKeys = res.keys || {};
          const pushBack = {};
          let needPush = false;
          for (const k of TRACKED_KEYS) {
            if (typeof diskKeys[k] === 'string') {
              memStore[k] = diskKeys[k];
              try { rawSet.call(localStorage, k, diskKeys[k]); } catch {}
            } else {
              // First-time migration: browser has data not yet on disk -> push up!
              let localVal = null;
              try { localVal = rawGet.call(localStorage, k); } catch {}
              if (typeof localVal === 'string' && localVal.length > 0) {
                memStore[k] = localVal;
                pushBack[k] = localVal;
                needPush = true;
              }
            }
          }
          if (needPush) {
            try {
              const px = new XMLHttpRequest();
              px.open('POST', '/api/store/bulk', false);
              px.setRequestHeader('Content-Type', 'application/json');
              px.send(JSON.stringify({ keys: pushBack, snapshot: true }));
              if (px.status === 200) {
                const pr = JSON.parse(px.responseText);
                if (pr && pr.disk_bytes) diskBytes = pr.disk_bytes;
              }
            } catch {}
          }
        }
      }
    } catch {}
  }

  function pushKeyAsync(k, v) {
    if (!serverOnline) return;
    try {
      fetch('/api/store/set', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ key: k, value: String(v) }),
        keepalive: true,
      }).then(r => r.json()).then(d => {
        if (d && d.ok && typeof d.disk_bytes === 'number') {
          diskBytes = d.disk_bytes;
          window.dispatchEvent(new CustomEvent('gwy-disk-sync', { detail: { online: true, diskBytes, storeDir } }));
        }
      }).catch(() => {});
    } catch {}
  }

  syncBootFromDisk();

  // Transparently proxy tracked localStorage keys
  Storage.prototype.getItem = function (k) {
    if (this === localStorage && TRACKED_KEYS.has(k)) {
      if (Object.prototype.hasOwnProperty.call(memStore, k)) return memStore[k];
    }
    return rawGet.call(this, k);
  };

  Storage.prototype.setItem = function (k, v) {
    const str = String(v);
    if (this === localStorage && TRACKED_KEYS.has(k)) {
      memStore[k] = str;
      try { rawSet.call(this, k, str); } catch {}
      pushKeyAsync(k, str);
      return;
    }
    rawSet.call(this, k, str);
  };

  Storage.prototype.removeItem = function (k) {
    if (this === localStorage && TRACKED_KEYS.has(k)) {
      delete memStore[k];
    }
    try { rawRem.call(this, k); } catch {}
  };

  async function clearKeysEverywhere(keys) {
    const list = (keys || Array.from(TRACKED_KEYS)).filter(k => TRACKED_KEYS.has(k));
    let snapshot = '';
    if (serverOnline) {
      const resp = await fetch('/api/store/clear', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ keys: list }),
      });
      const data = await resp.json();
      if (!data || !data.ok) throw new Error('服务端清空失败');
      snapshot = data.snapshot || '';
      diskBytes = data.disk_bytes || 0;
    }
    for (const k of list) {
      delete memStore[k];
      try { rawRem.call(localStorage, k); } catch {}
    }
    window.dispatchEvent(new CustomEvent('gwy-disk-sync', { detail: { online: serverOnline, diskBytes, storeDir } }));
    return { ok: true, snapshot, online: serverOnline };
  }

  async function writeDailySummary(dateStr, summaryObj, markdown) {
    if (!serverOnline) return { ok: false, offline: true };
    const resp = await fetch('/api/summary/write', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ date: dateStr, summary: summaryObj, markdown }),
    });
    return resp.json();
  }

  window.GWY_DISK = {
    get online() { return serverOnline; },
    get diskBytes() { return diskBytes; },
    get storeDir() { return storeDir; },
    isFileProtocol: location.protocol === 'file:',
    clearKeysEverywhere,
    writeDailySummary,
  };
})();
