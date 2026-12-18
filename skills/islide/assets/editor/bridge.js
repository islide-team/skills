const MESSAGES = {
  en: {
    canvasLabel: 'Presentation canvas',
    progressLabel: 'Loading progress',
    loadingTitle: 'Opening presentation',
    loadingLinkedTitle: 'Opening presenter view',
    stillLoading: 'Still loading…',
    loadFailedTitle: 'Unable to open presentation',
    stepEngine: 'Engine',
    stepDocument: 'Slides',
    stepReady: 'Ready',
    stageInit: 'Loading presentation engine…',
    stageCompile: 'Initializing canvas renderer…',
    stageRead: 'Reading presentation file…',
    stageParse: 'Parsing slides and media…',
    stageFont: 'Loading Chinese fallback font…',
    stageAttach: 'Connecting to editing session…',
    stageWaitTab: 'Waiting for the previous tab to release the session…',
    errIncompleteLink: 'Session link is incomplete. Reopen it from the Agent chat.',
    errLinkedUnavailable: 'Unable to connect to the main presentation window. Return to the editor tab and start presenting again.',
    errCanvas: 'Unable to start the editor. Confirm the built-in browser supports the required graphics engine, then ask the Agent to start a new session.',
    errTabInUse: 'This session is active in another tab. Return to that tab, or switch editing to this tab (unsaved changes in the other tab will not transfer).',
    errOpenFailed: 'Failed to read or parse the file. Confirm the original presentation opens normally, then ask the Agent to start a new session.',
    defaultFilename: 'presentation.pptx',
    noticeDisconnected: 'Connection lost. Your editor may still have unexported changes—keep this page open.',
    noticeFontUnavailable: 'System Chinese font could not be loaded; some characters may appear as boxes. Original file unchanged.',
    noticeSaveNotLocal: 'This action does not save to your local file. Ask the Agent to export instead.',
    noticeBeforeClose: 'Confirm whether your edited changes should be exported before closing. Even if you close this tab, the session and latest synced edits stay available until you ask the Agent to close the editor.',
    retry: 'Retry',
    takeover: 'Use this tab',
  },
  'zh-Hans': {
    canvasLabel: '演示文稿画布',
    progressLabel: '加载进度',
    loadingTitle: '正在打开演示文稿',
    loadingLinkedTitle: '正在打开演讲者视图',
    stillLoading: '仍在加载…',
    loadFailedTitle: '无法打开演示文稿',
    stepEngine: '渲染引擎',
    stepDocument: '解析文稿',
    stepReady: '连接就绪',
    stageInit: '正在加载渲染引擎…',
    stageCompile: '正在初始化画布渲染器…',
    stageRead: '正在读取演示文稿…',
    stageParse: '正在解析页面与媒体资源…',
    stageFont: '正在加载系统中文字体…',
    stageAttach: '正在连接编辑会话…',
    stageWaitTab: '正在等待原标签页释放会话…',
    errIncompleteLink: '会话链接不完整，请从 Agent 对话重新打开。',
    errLinkedUnavailable: '无法连接演示主窗口，请回到原编辑页面重新点击「演示」。',
    errCanvas: '无法启动编辑器。请确认内置浏览器满足渲染环境要求，再请 Agent 启动新会话。',
    errTabInUse: '此会话正在另一标签页中使用。可回到原标签页，或直接在此标签页接管（原标签页未导出的修改不会同步过来）。',
    errOpenFailed: '读取或解析文件失败。请确认原演示文稿能正常打开，再请 Agent 启动新会话。',
    defaultFilename: '演示文稿.pptx',
    noticeDisconnected: '连接已断开。当前页面可能仍有未导出的修改，请保留此页面。',
    noticeFontUnavailable: '系统中文字体未能加载，部分文字可能显示为方框。原稿未修改。',
    noticeSaveNotLocal: '此操作未保存到本机文件，请让 Agent 导出。',
    noticeBeforeClose: '关闭前请确认是否需要让 Agent 保存并导出已修订的内容。即使强制关闭此标签页，编辑会话与最近同步的修订状态仍会保留，直到您主动通知 Agent 关闭编辑器。',
    retry: '重试',
    takeover: '在此标签页接管',
  },
  'zh-Hant': {
    canvasLabel: '簡報畫布',
    progressLabel: '載入進度',
    loadingTitle: '正在開啟簡報',
    loadingLinkedTitle: '正在開啟簡報者檢視',
    stillLoading: '仍在載入…',
    loadFailedTitle: '無法開啟簡報',
    stepEngine: '渲染引擎',
    stepDocument: '解析簡報',
    stepReady: '連線就緒',
    stageInit: '正在載入渲染引擎…',
    stageCompile: '正在初始化畫布渲染器…',
    stageRead: '正在讀取簡報…',
    stageParse: '正在解析投影片與媒體資源…',
    stageFont: '正在載入系統中文字體…',
    stageAttach: '正在連線編輯工作階段…',
    stageWaitTab: '正在等待原分頁釋放工作階段…',
    errIncompleteLink: '工作階段連結不完整，請從 Agent 對話重新開啟。',
    errLinkedUnavailable: '無法連線至簡報主視窗，請返回原編輯頁面重新點擊「簡報」。',
    errCanvas: '無法啟動編輯器。請確認內建瀏覽器符合渲染環境需求，再請 Agent 啟動新工作階段。',
    errTabInUse: '此工作階段正在另一個分頁中使用。可回到原分頁，或直接在此分頁接管（原分頁未匯出的變更不會同步過來）。',
    errOpenFailed: '讀取或解析檔案失敗。請確認原簡報可正常開啟，再請 Agent 啟動新工作階段。',
    defaultFilename: '簡報.pptx',
    noticeDisconnected: '連線已中斷。目前頁面可能仍有未匯出的變更，請保留此頁面。',
    noticeFontUnavailable: '系統中文字體無法載入，部分文字可能顯示為方框。原檔未修改。',
    noticeSaveNotLocal: '此操作未儲存至本機檔案，請讓 Agent 匯出。',
    noticeBeforeClose: '關閉前請確認是否需要讓 Agent 儲存並匯出已修訂的內容。即使強制關閉此分頁，編輯工作階段與最近同步的修訂狀態仍會保留，直到您主動通知 Agent 關閉編輯器。',
    retry: '重試',
    takeover: '在此分頁接管',
  },
  ja: {
    canvasLabel: 'プレゼンテーションキャンバス',
    progressLabel: '読み込み状況',
    loadingTitle: 'プレゼンテーションを開いています',
    loadingLinkedTitle: '発表者ツールを開いています',
    stillLoading: '読み込みを続けています…',
    loadFailedTitle: 'プレゼンテーションを開けません',
    stepEngine: 'エンジン',
    stepDocument: 'スライド解析',
    stepReady: '準備完了',
    stageInit: 'レンダリングエンジンを読み込んでいます…',
    stageCompile: 'キャンバスを初期化しています…',
    stageRead: 'プレゼンテーションを読み込んでいます…',
    stageParse: 'スライドとメディアを解析しています…',
    stageFont: 'システムフォントを読み込んでいます…',
    stageAttach: '編集セッションに接続しています…',
    stageWaitTab: '元のタブがセッションを解放するのを待っています…',
    errIncompleteLink: 'セッションリンクが不完全です。Agent の会話から再度開いてください。',
    errLinkedUnavailable: 'メインのプレゼンテーションウィンドウに接続できません。元の編集タブに戻って再度「発表」をクリックしてください。',
    errCanvas: 'エディタを起動できません。内蔵ブラウザの描画環境を確認し、Agent に新しいセッションの開始を依頼してください。',
    errTabInUse: 'このセッションは別のタブで使用中です。元のタブに戻るか、このタブで引き継げます（元のタブの未エクスポートの変更は引き継がれません）。',
    errOpenFailed: 'ファイルの読み込みまたは解析に失敗しました。元のプレゼンテーションが正常に開けるか確認し、Agent に新しいセッションの開始を依頼してください。',
    defaultFilename: 'presentation.pptx',
    noticeDisconnected: '接続が切れました。ページに未エクスポートの変更が残っている可能性があるため、このページを開いたままにしてください。',
    noticeFontUnavailable: 'システムフォントを読み込めませんでした。一部の文字が四角で表示される場合があります。元のファイルは変更されていません。',
    noticeSaveNotLocal: 'この操作はローカルファイルに保存されません。Agent にエクスポートを依頼してください。',
    noticeBeforeClose: '閉じる前に、編集内容を Agent に保存・エクスポートさせるか確認してください。このタブを強制的に閉じても、Agent にエディタ終了を指示するまでセッションと最新の同期状態は保持されます。',
    retry: '再試行',
    takeover: 'このタブで引き継ぐ',
  },
  ko: {
    canvasLabel: '프레젠테이션 캔버스',
    progressLabel: '로딩 진행률',
    loadingTitle: '프레젠테이션을 여는 중',
    loadingLinkedTitle: '발표자 도구를 여는 중',
    stillLoading: '계속 불러오는 중…',
    loadFailedTitle: '프레젠테이션을 열 수 없습니다',
    stepEngine: '엔진',
    stepDocument: '슬라이드 분석',
    stepReady: '준비 완료',
    stageInit: '렌더링 엔진을 불러오는 중…',
    stageCompile: '캔버스 렌더러를 초기화하는 중…',
    stageRead: '프레젠테이션 파일을 읽는 중…',
    stageParse: '슬라이드와 미디어를 분석하는 중…',
    stageFont: '시스템 글꼴을 불러오는 중…',
    stageAttach: '편집 세션에 연결하는 중…',
    stageWaitTab: '이전 탭이 세션을 해제할 때까지 기다리는 중…',
    errIncompleteLink: '세션 링크가 올바르지 않습니다. Agent 대화에서 다시 열어 주세요.',
    errLinkedUnavailable: '기본 프레젠테이션 창에 연결할 수 없습니다. 원래 편집 탭으로 돌아가 다시 발표를 시작하세요.',
    errCanvas: '편집기를 시작할 수 없습니다. 내장 브라우저의 렌더링 환경을 확인한 뒤 Agent에게 새 세션을 요청하세요.',
    errTabInUse: '이 세션은 다른 탭에서 사용 중입니다. 해당 탭으로 돌아가거나 이 탭에서 이어받을 수 있습니다(다른 탭의 내보내지 않은 변경 사항은 유지되지 않습니다).',
    errOpenFailed: '파일을 읽거나 분석하지 못했습니다. 원본 프레젠테이션이 정상적으로 열리는지 확인한 뒤 Agent에게 새 세션을 요청하세요.',
    defaultFilename: 'presentation.pptx',
    noticeDisconnected: '연결이 끊어졌습니다. 페이지에 내보내지 않은 변경 사항이 있을 수 있으니 이 페이지를 열어 두세요.',
    noticeFontUnavailable: '시스템 글꼴을 불러오지 못해 일부 문자가 네모로 표시될 수 있습니다. 원본 파일은 변경되지 않았습니다.',
    noticeSaveNotLocal: '이 작업은 로컬 파일에 저장되지 않습니다. Agent에게 내보내기를 요청하세요.',
    noticeBeforeClose: '닫기 전에 수정한 내용을 Agent를 통해 저장·내보내기할지 확인하세요. 이 탭을 강제로 닫아도 Agent에게 편집기 종료를 요청하기 전까지 세션과 최근 동기화된 수정 상태는 유지됩니다.',
    retry: '다시 시도',
    takeover: '이 탭에서 이어받기',
  },
};

const JOB_TIMEOUT_MS = 25_000;
const SNAPSHOT_DEBOUNCE_MS = 10_000;
const INTERACTION_SNAPSHOT_MS = 10_000;
const POLL_RETRY_DELAYS_MS = [500, 1_000, 2_000, 4_000, 5_000, 5_000];
const SLOW_INTERACTION_MS = 120;
const SLOW_LOG_COOLDOWN_MS = 5_000;

function diagLog(event, detail, level = 'info') {
  if (typeof console?.info === 'function') {
    if (detail === undefined) console.info(`[islide-editor] ${event}`);
    else console.info(`[islide-editor] ${event}`, detail);
  }
  if (!token) return;
  request('/browser/log', {
    client,
    level,
    event,
    ...(detail !== undefined ? { detail } : {}),
  }).catch(() => {});
}
const READ_ONLY_COMMANDS = new Set([
  'document.inspect',
  'slide.inspect',
  'shape.inspect',
  'ui.inspect',
  'ui.screenshot',
  'file.render',
  'file.info',
  'file.saveBytes',
  'engine.commands',
]);

function detectLocale() {
  const candidates = navigator.languages?.length ? navigator.languages : [navigator.language];
  for (const raw of candidates) {
    if (typeof raw !== 'string') continue;
    const tag = raw.trim().toLowerCase().replaceAll('_', '-');
    if (!tag) continue;
    if (tag.startsWith('zh')) {
      return /(?:^|-)(?:hant|tw|hk|mo)(?:-|$)/.test(tag) ? 'zh-Hant' : 'zh-Hans';
    }
    if (tag.startsWith('ja')) return 'ja';
    if (tag.startsWith('ko')) return 'ko';
    if (tag.startsWith('en')) return 'en';
  }
  return 'en';
}

const locale = detectLocale();
const text = MESSAGES[locale];

const rawHash = location.hash.slice(1);
const sessionParam = new URLSearchParams(rawHash).get('session') ?? '';
const token = rawHash === `session=${sessionParam}` && /^[A-Za-z0-9_-]{43}$/.test(sessionParam)
  ? sessionParam
  : '';
const randomClientId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
let client;
try {
  client = sessionStorage.islideEditorClient ??= randomClientId();
} catch {
  client = randomClientId();
}

const root = document.querySelector('#editor-root');
const loading = document.querySelector('#loading');
const loadingTitle = document.querySelector('#loading-title');
const loadingPercent = document.querySelector('#loading-percent');
const loadingFile = document.querySelector('#loading-file');
const loadingDetail = document.querySelector('#loading-detail');
const loadingBytes = document.querySelector('#loading-bytes');
const loadingError = document.querySelector('#loading-error');
const loadActions = document.querySelector('#load-actions');
const retryButton = document.querySelector('#retry');
const takeoverButton = document.querySelector('#takeover');
const progress = document.querySelector('#progress');
const progressFill = document.querySelector('#progress-fill');
const notice = document.querySelector('#notice');
const steps = ['engine', 'document', 'ready'].map((key) => ({
  key,
  item: document.querySelector(`.step[data-step="${key}"]`),
}));

document.documentElement.lang = locale;
document.title = text.loadingTitle;
progress.setAttribute('aria-label', text.progressLabel);
loadingTitle.textContent = text.loadingTitle;
loadingDetail.textContent = text.stageInit;
document.querySelector('#step-engine').textContent = text.stepEngine;
document.querySelector('#step-document').textContent = text.stepDocument;
document.querySelector('#step-ready').textContent = text.stepReady;
retryButton.textContent = text.retry;
takeoverButton.textContent = text.takeover;

let adapter = null;
let readyContext = null;
let currentStage = 'init';
let maxPercent = 0;
let slowTimer;
let startupTimer;
let noticeTimer;
let connected = false;
let dirty = false;
let restoredUnexported = false;
let busy = false;
let pointerActive = false;
let snapshotting = false;
let snapshotQueued = false;
let snapshotTimer;
let exportEpoch = 0;
const documentRequest = new AbortController();

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const failure = (code, message) => Object.assign(new Error(message || code), { code });

function setStep(activeKey) {
  const activeIndex = steps.findIndex((entry) => entry.key === activeKey);
  steps.forEach((entry, index) => {
    const state = activeIndex < 0 || index < activeIndex ? 'done' : index === activeIndex ? 'active' : 'pending';
    entry.item.dataset.state = state;
  });
}

function formatBytes(bytes) {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

function setBytes(loaded, total) {
  if (!total) {
    loadingBytes.hidden = true;
    return;
  }
  loadingBytes.textContent = `${formatBytes(loaded)} / ${formatBytes(total)}`;
  loadingBytes.hidden = false;
}

function setProgress(percent) {
  if (percent === undefined) {
    progress.dataset.indeterminate = 'true';
    progress.removeAttribute('aria-valuenow');
    progressFill.style.width = '';
    loadingPercent.hidden = true;
    return;
  }
  const clamped = Math.max(maxPercent, Math.min(100, Math.round(percent)));
  maxPercent = clamped;
  progress.dataset.indeterminate = 'false';
  progress.setAttribute('aria-valuenow', String(clamped));
  progressFill.style.width = `${clamped}%`;
  loadingPercent.textContent = `${clamped}%`;
  loadingPercent.hidden = false;
}

function stage(kind, detail, percent, stepKey) {
  currentStage = kind;
  loadingDetail.textContent = detail;
  if (percent !== undefined) setProgress(percent);
  if (stepKey) setStep(stepKey);
}

function setFilename(filename) {
  if (!filename) return;
  loadingFile.textContent = filename;
  loadingFile.hidden = false;
}

function hideLoading() {
  setStep('done');
  setProgress(100);
  loading.dataset.state = 'ready';
  const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  if (reducedMotion) {
    loading.hidden = true;
  } else {
    setTimeout(() => { loading.hidden = true; }, 220);
  }
}

function loadingFailed(detail, { retryable = false } = {}) {
  clearTimeout(slowTimer);
  clearTimeout(startupTimer);
  documentRequest.abort();
  document.title = text.loadFailedTitle;
  loadingTitle.textContent = text.loadFailedTitle;
  loading.hidden = false;
  loading.dataset.state = 'error';
  loading.setAttribute('role', 'alert');
  loadingPercent.hidden = true;
  loadingBytes.hidden = true;
  loadingError.textContent = detail;
  loadingError.hidden = false;
  loadActions.hidden = !retryable;
}

function showNotice(message, { persistent = false, tone = 'info' } = {}) {
  clearTimeout(noticeTimer);
  notice.dataset.tone = tone;
  notice.textContent = message;
  notice.hidden = false;
  if (!persistent && connected) {
    noticeTimer = setTimeout(() => { notice.hidden = true; }, 5000);
  }
}

function decodeBytes(data) {
  return typeof Uint8Array.fromBase64 === 'function'
    ? Uint8Array.fromBase64(data)
    : Uint8Array.from(atob(data), (char) => char.charCodeAt(0));
}

function encodeBytes(bytes) {
  if (typeof bytes.toBase64 === 'function') return bytes.toBase64();
  let encoded = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    encoded += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(encoded);
}

function request(path, body, binaryHeaders, signal) {
  const headers = { Authorization: `Bearer ${token}`, ...binaryHeaders };
  if (body !== undefined && !binaryHeaders) headers['Content-Type'] = 'application/json';
  return fetch(path, {
    headers,
    method: body === undefined ? 'GET' : 'POST',
    body: binaryHeaders || body === undefined ? body : JSON.stringify(body),
    cache: 'no-store',
    redirect: 'error',
    signal,
  });
}

async function readBytesWithProgress(response, onProgress) {
  const length = Number(response.headers.get('Content-Length'));
  if (!length || !response.body) return new Uint8Array(await response.arrayBuffer());
  const bytes = new Uint8Array(length);
  const reader = response.body.getReader();
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.byteLength > length) throw failure('incomplete_document');
      bytes.set(value, offset);
      offset += value.byteLength;
      onProgress?.(offset, length);
    }
  } finally {
    reader.releaseLock();
  }
  if (offset !== length) throw failure('incomplete_document');
  return bytes;
}

function filterCatalog({ rpcMethods = [], commands = [], filter = '', groups = false }) {
  const query = filter.trim().toLowerCase();
  const matches = (item) => {
    if (!query) return true;
    return [item?.id, item?.label, item?.description, item?.params]
      .filter((part) => typeof part === 'string')
      .join(' ')
      .toLowerCase()
      .includes(query);
  };
  const rpc_methods = rpcMethods.filter(matches);
  const matched = commands.filter(matches);
  const counts = {};
  for (const command of matched) {
    const prefix = typeof command?.id === 'string' ? command.id.split('.', 1)[0] : '';
    if (prefix) counts[prefix] = (counts[prefix] || 0) + 1;
  }
  return groups
    ? { rpc_methods, groups: counts, total_commands: matched.length }
    : { rpc_methods, groups: counts, commands: matched };
}

async function run(job) {
  if (!adapter) throw failure('editor_unavailable', 'Editor adapter is not ready');
  if (job.action === 'help') {
    return { data: await adapter.help({ filter: job.filter || '', groups: Boolean(job.groups) }) };
  }
  if (job.action === 'batch') {
    const steps = Array.isArray(job.steps) ? job.steps : [];
    const results = [];
    let completed = 0;
    let failed = 0;
    let stoppedAt = null;
    let mutated = false;
    for (let index = 0; index < steps.length; index++) {
      const step = steps[index];
      try {
        const outcome = await adapter.exec({ command: step.command, args: step.args ?? {}, save: false });
        if (outcome?.binary) {
          throw failure('invalid_request', `Binary output command '${step.command}' must be run as a single exec command`);
        }
        results.push({ index, command: step.command, ok: true, result: outcome?.data ?? null });
        completed += 1;
        if (!READ_ONLY_COMMANDS.has(step.command)) mutated = true;
      } catch (error) {
        const code = typeof error?.code === 'string' ? error.code : 'editor_error';
        const message = typeof error?.message === 'string' ? error.message : String(error);
        results.push({ index, command: step.command, ok: false, error: code, message });
        failed += 1;
        if (!job.continue_on_error) {
          stoppedAt = index;
          break;
        }
      }
    }
    return {
      data: {
        total: steps.length,
        completed,
        failed,
        ...(stoppedAt !== null ? { stopped_at: stoppedAt } : {}),
        results,
      },
      mutated,
    };
  }
  if (job.action === 'render') {
    let slides = Array.isArray(job.slides) ? job.slides : null;
    if (!slides) {
      const total = await adapter.slideCount();
      if (!Number.isInteger(total) || total <= 0) {
        throw failure('editor_error', 'No slides available to render');
      }
      if (total > 100) {
        throw failure('invalid_input', `Presentation has ${total} slides; specify --slides in batches of at most 100`);
      }
      slides = Array.from({ length: total }, (_, index) => index);
    }
    for (const slide of slides) {
      const rendered = await adapter.renderSlide(slide, { scale: job.scale });
      const upload = await request('/browser/render-page', rendered.binary, {
        'Content-Type': 'application/octet-stream',
        'X-Editor-Client': client,
        'X-Editor-Job': job.id,
        'X-Editor-Slide': String(slide),
        ...(rendered.meta ? { 'X-Editor-Meta': encodeURIComponent(JSON.stringify(rendered.meta)) } : {}),
      });
      if (!upload.ok) {
        const body = await upload.json().catch(() => null);
        throw failure(body?.error || 'save_failed', body?.message || `Failed to save thumbnail for slide ${slide}`);
      }
    }
    return { data: { rendered: slides.length } };
  }
  if (job.action === 'exec') {
    return adapter.exec({ command: job.command, args: job.args ?? {}, save: Boolean(job.save) });
  }
  throw failure('invalid_request', `Unsupported editor action: ${job.action}`);
}

async function flushSnapshot() {
  cancelScheduledSnapshot();
  if (!connected || !adapter?.snapshot) return;
  if (busy || pointerActive || snapshotting) {
    snapshotQueued = true;
    return;
  }
  snapshotting = true;
  snapshotQueued = false;
  const epoch = exportEpoch;
  const t0 = performance.now();
  try {
    const bytes = await adapter.snapshot();
    const serializeMs = Math.round(performance.now() - t0);
    if (bytes?.byteLength && connected && epoch === exportEpoch) {
      const tUpload = performance.now();
      const res = await request('/browser/snapshot', bytes, {
        'Content-Type': 'application/octet-stream',
        'X-Editor-Client': client,
      });
      diagLog('snapshot.synced', {
        kb: Math.round(bytes.byteLength / 1024),
        serialize_ms: serializeMs,
        upload_ms: Math.round(performance.now() - tUpload),
        ok: res.ok,
      });
    }
  } catch (error) {
    diagLog('snapshot.failed', { reason: error?.message || 'unknown', elapsed_ms: Math.round(performance.now() - t0) });
    // Snapshot sync is best-effort and must not disrupt interactive editing.
  } finally {
    snapshotting = false;
    if (snapshotQueued && connected) scheduleSnapshot(300);
  }
}

function scheduleSnapshot(waitMs = SNAPSHOT_DEBOUNCE_MS) {
  if (!connected || !adapter?.snapshot) return;
  clearTimeout(snapshotTimer);
  snapshotTimer = setTimeout(() => { void flushSnapshot(); }, waitMs);
}

async function poll() {
  let failures = 0;
  for (;;) {
    try {
      const response = await request(`/browser/next?client=${client}`);
      if (response.status === 403 || response.status === 409) {
        throw failure('session_lost', 'session unavailable');
      }
      if (!response.ok) throw new Error('transient session error');
      if (failures > 0) {
        diagLog('poll.reconnected', { after_retries: failures });
        failures = 0;
        connected = true;
        notice.hidden = true;
      }
      const { job } = await response.json();
      if (job) {
        const isBatch = job.action === 'batch';
        const isPptxExport = job.action === 'exec'
          && job.command === 'file.saveBytes'
          && (job.args?.format ?? 'pptx').toLowerCase() === 'pptx';
        const jobTimeout = Number.isInteger(job.timeout_ms) && job.timeout_ms > 0 ? job.timeout_ms : JOB_TIMEOUT_MS;
        if (isPptxExport) {
          cancelScheduledSnapshot();
          snapshotQueued = false;
        }
        let outcome;
        let timer;
        busy = true;
        try {
          outcome = await Promise.race([
            run(job),
            new Promise((_, reject) => {
              timer = setTimeout(
                () => {
                  const hint = document.hidden ? ' (editor tab is in the background; bring it to the foreground and retry)' : '';
                  const label = isBatch ? 'batch' : (job.command || job.action);
                  reject(failure('browser_timeout', `Command '${label}' timed out in the browser${hint}`));
                },
                jobTimeout,
              );
            }),
          ]);
        } catch (error) {
          outcome = {
            error: typeof error?.code === 'string' ? error.code : 'editor_error',
            message: typeof error?.message === 'string' ? error.message : String(error),
          };
        } finally {
          clearTimeout(timer);
          busy = false;
        }
        const { mutated, ...payload } = outcome;
        const accepted = payload.binary
          ? await request('/browser/binary', payload.binary, {
            'Content-Type': 'application/octet-stream',
            'X-Editor-Client': client,
            'X-Editor-Job': job.id,
            'X-Editor-Ext': payload.ext || 'bin',
            ...(payload.meta ? { 'X-Editor-Meta': encodeURIComponent(JSON.stringify(payload.meta)) } : {}),
          })
          : await request('/browser/result', { client, id: job.id, ...payload });
        if (!accepted.ok && accepted.status !== 409) throw new Error('result not accepted');
        if (!payload.error && (job.action === 'exec' || isBatch)) {
          if (isPptxExport) {
            exportEpoch += 1;
            dirty = false;
            snapshotQueued = false;
          } else if (isBatch ? mutated : !READ_ONLY_COMMANDS.has(job.command)) {
            scheduleSnapshot(800);
          }
        } else if (snapshotQueued) {
          scheduleSnapshot(200);
        }
      }
    } catch (error) {
      const lost = error?.code === 'session_lost' || failures >= POLL_RETRY_DELAYS_MS.length;
      connected = false;
      cancelScheduledSnapshot();
      if (lost || failures === 0) showNotice(text.noticeDisconnected, { persistent: true, tone: 'warn' });
      if (lost) {
        diagLog('poll.disconnected', { reason: error?.code || error?.message || 'unreachable', retries: failures }, 'warn');
        return;
      }
      const waitMs = POLL_RETRY_DELAYS_MS[failures++];
      diagLog('poll.retry', { attempt: failures, wait_ms: waitMs, reason: error?.message || 'network' }, 'warn');
      await delay(waitMs);
      continue;
    }
    await delay(150);
  }
}

async function readDocument() {
  const response = await request('/document', undefined, undefined, documentRequest.signal);
  if (!response.ok) throw failure('document_unavailable');
  restoredUnexported = response.headers.get('X-Has-Unexported-Changes') === '1';
  const filename = decodeURIComponent(response.headers.get('X-Presentation-Name') || text.defaultFilename);
  setFilename(filename);
  const bytes = await readBytesWithProgress(response, (loaded, total) => {
    if (currentStage === 'read') {
      setBytes(loaded, total);
      setProgress(65 + (loaded / total) * 13);
    }
  });
  return { filename, bytes };
}

async function attach({ takeover = false } = {}) {
  const body = takeover ? { client, takeover: true } : { client };
  for (let attempt = 0; ; attempt++) {
    const response = await request('/browser/ready', body);
    if (response.ok || response.status !== 409 || takeover || attempt === 8) return response;
    stage('wait_tab', text.stageWaitTab, undefined, 'ready');
    await delay(500);
  }
}

async function finalizeAttach({ takeover = false } = {}) {
  if (!readyContext) return location.reload();
  retryButton.disabled = true;
  takeoverButton.disabled = true;
  loadingError.hidden = true;
  loadActions.hidden = true;
  loading.dataset.state = 'loading';
  loading.setAttribute('role', 'status');
  document.title = text.loadingTitle;
  loadingTitle.textContent = text.loadingTitle;
  stage('attach', text.stageAttach, 95, 'ready');
  try {
    const attached = await attach({ takeover });
    if (!attached.ok) throw failure(attached.status === 409 ? 'browser_not_ready' : 'attach_failed');
    const opened = readyContext;
    readyContext = null;
    connected = true;
    if (restoredUnexported) dirty = true;
    clearTimeout(slowTimer);
    document.title = opened.title;
    hideLoading();
    if (opened.notice) showNotice(opened.notice.message, opened.notice.options);
    poll();
  } catch (error) {
    const tabInUse = error.code === 'browser_not_ready';
    loadingFailed(tabInUse ? text.errTabInUse : text.errOpenFailed, { retryable: tabInUse });
  } finally {
    retryButton.disabled = false;
    takeoverButton.disabled = false;
  }
}

const host = {
  root,
  locale,
  text,
  linked: false,
  request,
  readBytesWithProgress,
  decodeBytes,
  encodeBytes,
  filterCatalog,
  failure,
  delay,
  isConnected: () => connected,
  clearStartupTimer: () => clearTimeout(startupTimer),
  stage,
  setFilename,
  setProgress,
  setBytes,
  setDirty: (value) => {
    const next = Boolean(value);
    const changed = next !== dirty;
    dirty = next;
    if (connected && changed) {
      request('/browser/dirty', { client, dirty }).catch(() => {});
    }
    if (dirty) scheduleSnapshot();
  },
  showNotice,
  log: diagLog,
};

window.addEventListener('beforeunload', (event) => {
  if (connected || dirty) {
    if (connected && dirty) void flushSnapshot();
    showNotice(text.noticeBeforeClose, { tone: 'warn' });
    event.preventDefault();
    event.returnValue = '';
  }
});

function cancelScheduledSnapshot() {
  clearTimeout(snapshotTimer);
  snapshotTimer = undefined;
}

let dragStartMs = 0;
let dragLastFrameMs = 0;
let dragWorstFrameMs = 0;
let dragFrameCount = 0;
let lastSlowLogMs = 0;

function sampleDragFrame(ts) {
  if (!pointerActive) return;
  if (dragLastFrameMs > 0) {
    const gap = ts - dragLastFrameMs;
    if (gap > dragWorstFrameMs) dragWorstFrameMs = gap;
  }
  dragLastFrameMs = ts;
  dragFrameCount += 1;
  requestAnimationFrame(sampleDragFrame);
}

root.addEventListener('pointerdown', () => {
  pointerActive = true;
  dragStartMs = performance.now();
  dragLastFrameMs = 0;
  dragWorstFrameMs = 0;
  dragFrameCount = 0;
  requestAnimationFrame(sampleDragFrame);
  cancelScheduledSnapshot();
});

const endPointerInteraction = () => {
  if (pointerActive && dragWorstFrameMs >= SLOW_INTERACTION_MS) {
    const nowMs = performance.now();
    if (nowMs - lastSlowLogMs >= SLOW_LOG_COOLDOWN_MS) {
      lastSlowLogMs = nowMs;
      diagLog('interaction.slow_drag', {
        duration_ms: Math.round(nowMs - dragStartMs),
        frames: dragFrameCount,
        worst_frame_ms: Math.round(dragWorstFrameMs),
      }, 'warn');
    }
  }
  pointerActive = false;
  if (connected && (dirty || snapshotQueued)) scheduleSnapshot(INTERACTION_SNAPSHOT_MS);
};

window.addEventListener('pointerup', endPointerInteraction);
window.addEventListener('pointercancel', endPointerInteraction);

root.addEventListener('keydown', () => {
  cancelScheduledSnapshot();
});

root.addEventListener('keyup', () => {
  if (connected && dirty) scheduleSnapshot(INTERACTION_SNAPSHOT_MS);
});

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden' && connected && dirty) {
    void flushSnapshot();
  }
});

window.addEventListener('pagehide', (event) => {
  if (event.persisted || !connected) return;
  fetch('/browser/leave', {
    method: 'POST',
    keepalive: true,
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ client }),
  }).catch(() => {});
});

retryButton.addEventListener('click', () => { void finalizeAttach({ takeover: false }); });
takeoverButton.addEventListener('click', () => { void finalizeAttach({ takeover: true }); });

async function boot() {
  if (!token) {
    if (!rawHash) {
      loadingFailed(text.errIncompleteLink);
      return;
    }
    let adapterModule;
    try {
      adapterModule = await import('/adapter.js');
    } catch {
      loadingFailed(text.errCanvas);
      return;
    }
    if (!adapterModule.isLinkedHash?.(rawHash)) {
      loadingFailed(text.errIncompleteLink);
      return;
    }
    host.linked = true;
    document.querySelector('.steps').hidden = true;
    document.title = text.loadingLinkedTitle;
    loadingTitle.textContent = text.loadingLinkedTitle;
    slowTimer = setTimeout(() => {
      loadingTitle.textContent = text.stillLoading;
    }, 5000);
    startupTimer = setTimeout(() => loadingFailed(text.errCanvas), 45_000);
    try {
      adapter = adapterModule.createAdapter(host);
      await adapter.startLinked();
      clearTimeout(startupTimer);
      clearTimeout(slowTimer);
      hideLoading();
    } catch (error) {
      loadingFailed(error?.code === 'linked_unavailable' ? text.errLinkedUnavailable : text.errCanvas);
    }
    return;
  }
  slowTimer = setTimeout(() => {
    loadingTitle.textContent = text.stillLoading;
  }, 5000);
  startupTimer = setTimeout(() => loadingFailed(text.errCanvas), 45_000);
  const pendingDocument = readDocument();
  pendingDocument.catch(() => {});
  try {
    const { createAdapter } = await import('/adapter.js');
    adapter = createAdapter(host);
    const opened = await adapter.start(pendingDocument);
    clearTimeout(startupTimer);
    readyContext = opened;
    await finalizeAttach();
  } catch (error) {
    const engineFailed = error?.code === 'engine_failed' || error?.code === 'engine_unavailable';
    loadingFailed(engineFailed ? text.errCanvas : text.errOpenFailed);
  }
}

if (document.prerendering) {
  document.addEventListener('prerenderingchange', () => { void boot(); }, { once: true });
} else {
  void boot();
}
