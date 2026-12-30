/**
 * PulseLedger Storage — Seamless IndexedDB + Optional Local Server Sync + File Backup
 * Relaxes local storage friction:
 * - Stores full ledger, reviews, goals, and preferences in browser IndexedDB (hundreds of MB capacity)
 * - Automatically detects optional localhost sync server (`python3 scripts/ledger_cli.py serve`)
 * - Automatically merges newer CLI/AI `data/bundle.js` snapshots without losing browser edits
 * - Supports File System Access API (when available) and full JSON backup/restore
 */
(function (global) {
  const DB_NAME = "PulseLedgerDB";
  const DB_VERSION = 1;
  const STORE_NAME = "workspace";
  const RECORD_KEY = "primary";

  function openDb() {
    return new Promise((resolve, reject) => {
      if (!("indexedDB" in global)) {
        reject(new Error("IndexedDB unavailable"));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbGet() {
    try {
      const db = await openDb();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readonly");
        const req = tx.objectStore(STORE_NAME).get(RECORD_KEY);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => reject(req.error);
      });
    } catch (_) {
      return null;
    }
  }

  async function idbPut(snapshot) {
    try {
      const db = await openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).put(snapshot, RECORD_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      return true;
    } catch (_) {
      return false;
    }
  }

  async function idbClear() {
    try {
      const db = await openDb();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).delete(RECORD_KEY);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      return true;
    } catch (_) {
      return false;
    }
  }

  // Optional localhost sync server detection (only when served over http://127.0.0.1 or localhost)
  async function tryFetchLocalServer() {
    if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(global.location.origin || "")) {
      return null;
    }
    try {
      const res = await fetch("/api/data", { method: "GET", cache: "no-store" });
      if (!res.ok) return null;
      const data = await res.json();
      if (data && Array.isArray(data.transactions)) return data;
    } catch (_) {}
    return null;
  }

  async function tryPushLocalServer(snapshot) {
    if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(global.location.origin || "")) {
      return false;
    }
    try {
      const res = await fetch("/api/data", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(snapshot),
      });
      return res.ok;
    } catch (_) {
      return false;
    }
  }

  // Native File System Access API helper (falls back to standard download)
  async function saveFileNativeOrDownload(filename, content, mime, desc) {
    if (typeof global.showSaveFilePicker === "function") {
      try {
        const ext = "." + filename.split(".").pop();
        const handle = await global.showSaveFilePicker({
          suggestedName: filename,
          types: [{ description: desc || filename, accept: { [mime.split(";")[0]]: [ext] } }],
        });
        const writable = await handle.createWritable();
        await writable.write(content);
        await writable.close();
        return "native";
      } catch (err) {
        if (err && err.name === "AbortError") return "cancelled";
      }
    }
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return "download";
  }

  global.PulseStorage = {
    idbGet,
    idbPut,
    idbClear,
    tryFetchLocalServer,
    tryPushLocalServer,
    saveFileNativeOrDownload,
  };
})(window);
