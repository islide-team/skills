const RPC_METHODS = [
  { id: 'ui.inspect', params: '{}', description: 'Inspect open documents, view mode, canvas bounds, and UI state' },
  { id: 'ui.screenshot', params: '{scale?}', description: 'Capture a PNG screenshot of the visible window (requires foreground tab; prefer file.render for slide images)' },
];

const FORMAT_EXT = {
  pptx: 'pptx',
  deckcraft: 'deckcraft',
  pdf: 'pdf',
  png: 'png',
  jpg: 'jpg',
  jpeg: 'jpg',
  gif: 'gif',
  outline: 'txt',
  notes: 'pdf',
  handouts: 'pdf',
};

function probeGraphics() {
  const info = { webgpu: Boolean(navigator.gpu), dpr: window.devicePixelRatio || 1 };
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2') || probe.getContext('webgl');
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      info.webgl = gl instanceof WebGL2RenderingContext ? 'webgl2' : 'webgl1';
      info.renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    } else {
      info.webgl = 'none';
    }
  } catch {
    info.webgl = 'error';
  }
  return info;
}
const STALLED_FRAME_MS = 80;
const PUMP_INTERVAL_MS = 100;

function createFramePump() {
  const nativeRaf = window.requestAnimationFrame.bind(window);
  const nativeCancel = window.cancelAnimationFrame.bind(window);
  const pending = new Map();
  let nextId = 1;
  let active = 0;
  let timer = null;

  function pumpStalledFrames() {
    const now = performance.now();
    const due = [];
    for (const [id, entry] of pending) {
      if (now - entry.queuedAt >= STALLED_FRAME_MS) due.push([id, entry]);
    }
    for (const [id, entry] of due) {
      if (!pending.delete(id)) continue;
      nativeCancel(entry.nativeId);
      try {
        entry.callback(now);
      } catch (error) {
        queueMicrotask(() => { throw error; });
      }
    }
  }

  window.requestAnimationFrame = (callback) => {
    const id = nextId++;
    const nativeId = nativeRaf((timestamp) => {
      if (!pending.delete(id)) return;
      callback(timestamp);
    });
    pending.set(id, { nativeId, callback, queuedAt: performance.now() });
    return id;
  };

  window.cancelAnimationFrame = (id) => {
    const entry = pending.get(id);
    if (!entry) {
      nativeCancel(id);
      return;
    }
    pending.delete(id);
    nativeCancel(entry.nativeId);
  };

  return async function withFramePump(task) {
    active++;
    if (!timer) timer = setInterval(pumpStalledFrames, PUMP_INTERVAL_MS);
    try {
      return await task();
    } finally {
      active--;
      if (active === 0 && timer) {
        clearInterval(timer);
        timer = null;
      }
    }
  };
}

export function isLinkedHash(hash) {
  return /^craft-link=[^&\s]+$/.test(hash);
}

export function createAdapter(host) {
  const { text } = host;
  const withFramePump = createFramePump();
  const canvas = document.createElement('canvas');
  canvas.id = 'deckcraft_canvas';
  if (!host.linked) canvas.dataset.host = 'page';
  canvas.setAttribute('aria-label', text.canvasLabel);
  host.root.replaceChildren(canvas);

  canvas.addEventListener('deckcraft:dirty', (event) => {
    host.setDirty(event.detail?.dirty === true);
  });

  canvas.addEventListener('deckcraft:save', () => {
    if (host.isConnected()) host.showNotice(text.noticeSaveNotLocal);
  });

  function requireApi() {
    const api = window.deckcraft;
    if (!api) throw host.failure('editor_unavailable', 'Editor engine is not ready');
    return api;
  }

  async function waitForDocument(filename) {
    for (let attempt = 0; attempt < 120; attempt++) {
      try {
        const api = window.deckcraft;
        const doc = await api?.docInspect();
        if (doc?.path === filename) return { api, doc };
      } catch {
        // Wait until the presentation finishes opening.
      }
      await host.delay(150);
    }
    throw host.failure('document_unavailable');
  }

  function openDocument(filename, bytes) {
    canvas.dispatchEvent(new CustomEvent('deckcraft:open', { detail: { name: filename, bytes } }));
    return waitForDocument(filename);
  }

  async function fetchFallbackFont(onProgress) {
    try {
      const response = await host.request('/font/fallback');
      if (!response.ok) return null;
      return await host.readBytesWithProgress(response, onProgress);
    } catch {
      return null;
    }
  }

  async function hasChineseText(api) {
    const outline = await api.execute('file.saveBytes', { format: 'outline' }).catch(() => null);
    if (outline?.data && /\p{Script=Han}/u.test(new TextDecoder().decode(host.decodeBytes(outline.data)))) {
      return true;
    }
    const firstSlide = await api.execute('slide.inspect', { index: 0 }).catch(() => null);
    return Boolean(firstSlide && /\p{Script=Han}/u.test(JSON.stringify(firstSlide)));
  }

  async function installFallbackFont(api, fontPromise) {
    try {
      const font = fontPromise
        ? await fontPromise
        : await fetchFallbackFont((loaded, total) => {
          host.setBytes(loaded, total);
          host.setProgress(88 + (loaded / total) * 6);
        });
      host.setBytes(0, 0);
      if (!font?.byteLength) return 'unavailable';
      await api.execute('font.add', { data: host.encodeBytes(font) });
      return 'added';
    } catch {
      host.setBytes(0, 0);
      return 'unavailable';
    }
  }

  async function loadEngine() {
    const t0 = performance.now();
    host.log?.('client.graphics', probeGraphics());
    host.stage('init', text.stageInit, 2, 'engine');
    let engine;
    try {
      engine = await import('/engine.js');
    } catch {
      throw host.failure('engine_unavailable');
    }
    const response = await fetch(engine.wasmUrl, { redirect: 'error' });
    if (!response.ok) throw host.failure('engine_unavailable');
    const wasmBytes = await host.readBytesWithProgress(response, (loaded, size) => {
      host.setBytes(loaded, size);
      host.setProgress(2 + (loaded / size) * 56);
    });
    const tWasm = performance.now();
    host.setBytes(0, 0);
    host.stage('compile', text.stageCompile, 62, 'engine');
    try {
      await engine.startEngine(wasmBytes);
    } catch {
      throw host.failure('engine_failed');
    }
    host.log?.('client.engine_loaded', { wasm_kb: Math.round(wasmBytes.byteLength / 1024), fetch_ms: Math.round(tWasm - t0), start_ms: Math.round(performance.now() - tWasm) });
  }

  return {
    startLinked: () => withFramePump(async () => {
      const sentinel = document.createElement('div');
      sentinel.id = 'deckcraft_loading';
      sentinel.hidden = true;
      host.root.append(sentinel);

      let observer;
      const ready = new Promise((resolve, reject) => {
        observer = new MutationObserver(() => {
          if (!sentinel.isConnected) {
            resolve();
          } else if (sentinel.textContent?.trim()) {
            const code = /audience window is unavailable/i.test(sentinel.textContent)
              ? 'linked_unavailable'
              : 'engine_failed';
            reject(host.failure(code));
          }
        });
        observer.observe(host.root, { childList: true });
        observer.observe(sentinel, { childList: true, characterData: true, subtree: true });
      });
      ready.catch(() => {});

      try {
        await loadEngine();
        await ready;
        host.clearStartupTimer();
      } finally {
        observer.disconnect();
        sentinel.remove();
      }
    }),

    start: (documentPromise) => withFramePump(async () => {
      const engineReady = new Promise((resolve, reject) => {
        canvas.addEventListener('deckcraft:ready', () => resolve(), { once: true });
        canvas.addEventListener('deckcraft:failed', () => reject(host.failure('engine_failed')), { once: true });
      });
      engineReady.catch(() => {});

      // Preload the system Chinese fallback font in parallel with WASM startup for Chinese locales
      // so the document only needs to be parsed once.
      const preloadedFont = host.locale.startsWith('zh') ? fetchFallbackFont() : null;

      await loadEngine();
      await engineReady;
      host.clearStartupTimer();

      host.stage('read', text.stageRead, 65, 'document');
      const { filename, bytes } = await documentPromise;
      host.setBytes(0, 0);
      host.setFilename(filename);

      let fontStatus = 'not_needed';
      if (preloadedFont && window.deckcraft) {
        host.stage('font', text.stageFont, 74, 'document');
        fontStatus = await installFallbackFont(window.deckcraft, preloadedFont);
      }

      const tOpen = performance.now();
      host.stage('parse', text.stageParse, 82, 'document');
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      let opened = await openDocument(filename, bytes);
      host.log?.('client.document_opened', { size_kb: Math.round(bytes.byteLength / 1024), parse_ms: Math.round(performance.now() - tOpen), font: fontStatus });
      host.setProgress(90);

      if (!preloadedFont && await hasChineseText(opened.api)) {
        host.stage('font', text.stageFont, 88, 'document');
        fontStatus = await installFallbackFont(opened.api, null);
        if (fontStatus === 'added') {
          // Reopen the original bytes before the user can edit so cached thumbnails use the new font.
          host.stage('parse', text.stageParse, 94, 'document');
          await opened.api.execute('file.close');
          opened = await openDocument(filename, bytes);
        }
      }

      const info = await opened.api.execute('file.info', {}).catch(() => null);
      const title = info?.properties?.title?.trim() || opened.doc.title || filename.replace(/\.pptx$/i, '');
      return {
        title,
        notice: fontStatus === 'unavailable'
          ? { message: text.noticeFontUnavailable, options: { tone: 'warn' } }
          : null,
      };
    }),

    help: ({ filter, groups }) => withFramePump(async () => {
      const api = requireApi();
      const raw = await api.commands();
      const commands = Array.isArray(raw) ? raw : Array.isArray(raw?.commands) ? raw.commands : [];
      return host.filterCatalog({ rpcMethods: RPC_METHODS, commands, filter, groups });
    }),

    exec: ({ command, args, save }) => withFramePump(async () => {
      const api = requireApi();
      let result;
      if (command === 'document.inspect') result = await api.docInspect();
      else if (command === 'ui.inspect') result = await api.uiInspect();
      else if (command === 'ui.screenshot') result = await api.screenshot(args);
      else if (command === 'engine.commands') result = await api.commands();
      else result = await api.execute(command, args);

      if (typeof result?.png === 'string') {
        const bytes = host.decodeBytes(result.png);
        if (!bytes.byteLength) throw host.failure('save_failed', 'Image command returned empty PNG');
        const { png: _, ...meta } = result;
        return { binary: bytes, ext: 'png', meta };
      }

      if (typeof result?.data === 'string' && (command === 'file.saveBytes' || save)) {
        const bytes = host.decodeBytes(result.data);
        if (!bytes.byteLength || (Number.isInteger(result.bytes) && bytes.byteLength !== result.bytes)) {
          throw host.failure('save_failed', 'Binary export length mismatch');
        }
        const format = typeof args.format === 'string' ? args.format : 'pptx';
        if (format === 'outline' && !save && bytes.byteLength <= 256 * 1024) {
          return { data: { format, bytes: bytes.byteLength, text: new TextDecoder().decode(bytes) } };
        }
        return {
          binary: bytes,
          ext: FORMAT_EXT[format.toLowerCase()] ?? format,
          meta: { format },
        };
      }

      return { data: result ?? null };
    }),

    snapshot: () => withFramePump(async () => {
      const api = requireApi();
      const result = await api.execute('file.saveBytes', { format: 'pptx' });
      if (typeof result?.data !== 'string') return null;
      const bytes = host.decodeBytes(result.data);
      if (!bytes.byteLength || (Number.isInteger(result.bytes) && bytes.byteLength !== result.bytes)) return null;
      return bytes;
    }),

    slideCount: () => withFramePump(async () => {
      const api = requireApi();
      const doc = await api.docInspect();
      if (Array.isArray(doc?.slides)) return doc.slides.length;
      if (Number.isInteger(doc?.slides) && doc.slides >= 0) return doc.slides;
      return 0;
    }),

    renderSlide: (slide, { scale } = {}) => withFramePump(async () => {
      const api = requireApi();
      const result = await api.execute('file.render', {
        slide,
        ...(scale !== undefined ? { scale } : {}),
      });
      if (typeof result?.png !== 'string') {
        throw host.failure('save_failed', `Slide ${slide} did not return a PNG image`);
      }
      const bytes = host.decodeBytes(result.png);
      if (!bytes.byteLength) throw host.failure('save_failed', `Slide ${slide} returned an empty PNG`);
      const { png: _, ...meta } = result;
      return { binary: bytes, meta };
    }),
  };
}
