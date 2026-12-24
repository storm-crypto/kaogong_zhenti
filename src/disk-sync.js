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
  const pendingPush = Object.create(null);
  const inFlight = Object.create(null);
  let serverOnline = false;
  let syncError = '';
  let diskBytes = 0;
  let storeDir = '';

  function countStateRichness(jsonStr) {
    try {
      const o = JSON.parse(jsonStr);
      if (!o || typeof o !== 'object') return { ts: 0, score: 0 };
      const ts = Number(o._updatedAt) || 0;
      const marks = o.marks ? Object.keys(o.marks).length : 0;
      const sessions = Array.isArray(o.sessions) ? o.sessions.length : 0;
      const notes = o.notes ? Object.keys(o.notes).length : 0;
      let logs = 0;
      if (o.logs && typeof o.logs === 'object') {
        for (const arr of Object.values(o.logs)) if (Array.isArray(arr)) logs += arr.length;
      }
      return { ts, score: marks * 10 + logs * 5 + sessions * 50 + notes * 20 };
    } catch {
      return { ts: 0, score: 0 };
    }
  }

  function hasPendingSync() {
    return Object.keys(pendingPush).length > 0 || Object.keys(inFlight).length > 0;
  }

  function emitSyncEvent() {
    window.dispatchEvent(new CustomEvent('gwy-disk-sync', {
      detail: {
        online: serverOnline,
        syncing: hasPendingSync(),
        syncError,
        diskBytes,
        storeDir,
      },
    }));
  }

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
            let localVal = null;
            try { localVal = rawGet.call(localStorage, k); } catch {}
            const hasDisk = typeof diskKeys[k] === 'string';
            const hasLocal = typeof localVal === 'string' && localVal.length > 0;

            if (hasDisk && hasLocal && k === 'gwy_wall_v1_state' && localVal !== diskKeys[k]) {
              const dInfo = countStateRichness(diskKeys[k]);
              const lInfo = countStateRichness(localVal);
              const localNewer = (lInfo.ts > dInfo.ts && lInfo.score >= dInfo.score) ||
                (dInfo.ts === 0 && lInfo.ts === 0 && lInfo.score > dInfo.score);
              if (localNewer) {
                memStore[k] = localVal;
                pushBack[k] = localVal;
                needPush = true;
                continue;
              }
            }

            if (hasDisk) {
              memStore[k] = diskKeys[k];
              try { rawSet.call(localStorage, k, diskKeys[k]); } catch {}
            } else if (hasLocal) {
              // First-time migration: browser has data not yet on disk -> push up!
              memStore[k] = localVal;
              pushBack[k] = localVal;
              needPush = true;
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

  function flushKeyQueue(k, retryCount) {
    if (!serverOnline || inFlight[k]) return;
    if (!Object.prototype.hasOwnProperty.call(pendingPush, k)) return;
    const val = pendingPush[k];
    delete pendingPush[k];
    inFlight[k] = val;
    syncError = '';
    emitSyncEvent();

    // Do NOT pass keepalive:true here — browsers enforce a strict 64 KiB total in-flight limit on keepalive fetches.
    fetch('/api/store/set', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key: k, value: String(val) }),
    }).then(r => {
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return r.json();
    }).then(d => {
      delete inFlight[k];
      if (d && d.ok && typeof d.disk_bytes === 'number') {
        diskBytes = d.disk_bytes;
      }
      syncError = '';
      if (Object.prototype.hasOwnProperty.call(pendingPush, k)) {
        flushKeyQueue(k, 0);
      } else {
        emitSyncEvent();
      }
    }).catch(err => {
      delete inFlight[k];
      // Preserve value unless superseded by a newer pending write
      if (!Object.prototype.hasOwnProperty.call(pendingPush, k)) {
        pendingPush[k] = val;
      }
      const nextRetry = (retryCount || 0) + 1;
      if (nextRetry <= 2) {
        setTimeout(() => flushKeyQueue(k, nextRetry), 300 * nextRetry);
      } else {
        syncError = String(err && err.message ? err.message : '落盘同步失败');
        emitSyncEvent();
      }
    });
  }

  function pushKeyAsync(k, v) {
    if (!serverOnline) return;
    pendingPush[k] = String(v);
    flushKeyQueue(k, 0);
  }

  function flushBeforeUnload() {
    if (!serverOnline) return;
    for (const k of Object.keys(pendingPush)) {
      const val = pendingPush[k];
      const payload = JSON.stringify({ key: k, value: String(val) });
      const byteLen = new Blob([payload]).size;
      delete pendingPush[k];
      try {
        if (byteLen < 60000 && typeof navigator !== 'undefined' && navigator.sendBeacon) {
          navigator.sendBeacon('/api/store/set', new Blob([payload], { type: 'application/json' }));
        } else {
          fetch('/api/store/set', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: payload,
            keepalive: byteLen < 60000,
          }).catch(() => {});
        }
      } catch {}
    }
  }

  window.addEventListener('pagehide', flushBeforeUnload);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushBeforeUnload();
  });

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
      delete pendingPush[k];
      delete memStore[k];
      try { rawRem.call(localStorage, k); } catch {}
    }
    syncError = '';
    emitSyncEvent();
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

  async function saveWrongbookToObsidian(filename, markdown) {
    if (!serverOnline) return { ok: false, offline: true };
    try {
      const resp = await fetch('/api/wrongbook/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename, markdown }),
      });
      if (!resp.ok) return { ok: false, status: resp.status };
      return await resp.json();
    } catch (e) {
      return { ok: false, error: String(e && e.message ? e.message : e) };
    }
  }

  async function enqueueWrongForCoach(item) {
    if (!serverOnline) return { ok: false, offline: true };
    try {
      const resp = await fetch('/api/queue/wrong', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(item || {}),
      });
      if (!resp.ok) return { ok: false, status: resp.status };
      return await resp.json();
    } catch (e) {
      return { ok: false, error: String(e && e.message ? e.message : e) };
    }
  }

  window.GWY_DISK = {
    get online() { return serverOnline; },
    get syncing() { return hasPendingSync(); },
    get syncError() { return syncError; },
    get diskBytes() { return diskBytes; },
    get storeDir() { return storeDir; },
    isFileProtocol: location.protocol === 'file:',
    clearKeysEverywhere,
    writeDailySummary,
    saveWrongbookToObsidian,
    enqueueWrongForCoach,
  };
})();
