import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';
import * as asar from '@electron/asar';

const AGY_USAGE_SOURCE = `import { electronAPI } from '../core/platform.js';
import { syncAgyModels } from '../models/model-catalog.js';

const RING_CIRCUMFERENCE = 2 * Math.PI * 6;
let latestUsageState = null;
let listenersBound = false;

function formatResetCountdown(resetIso) {
  const targetMs = Date.parse(resetIso || '');
  if (!Number.isFinite(targetMs)) return '';
  const diffMin = Math.max(0, Math.round((targetMs - Date.now()) / 60000));
  if (diffMin < 60) return \`Resets in \${diffMin}m\`;
  const totalHours = Math.floor(diffMin / 60);
  const mins = diffMin % 60;
  if (totalHours < 24) return mins > 0 ? \`Resets in \${totalHours}h \${mins}m\` : \`Resets in \${totalHours}h\`;
  const days = Math.floor(totalHours / 24);
  const hours = totalHours % 24;
  return hours > 0 ? \`Resets in \${days}d \${hours}h\` : \`Resets in \${days}d\`;
}

function getRingColor(pct) {
  if (pct <= 15) return '#ef4444';
  if (pct <= 40) return '#f59e0b';
  return '#4ade80';
}

function buildRingSvg(pct, size = 14) {
  const clamped = Math.max(0, Math.min(100, pct));
  const offset = RING_CIRCUMFERENCE * (1 - clamped / 100);
  const color = getRingColor(clamped);
  return \`<svg width="\${size}" height="\${size}" viewBox="0 0 16 16" aria-hidden="true">\`
    + \`<circle cx="8" cy="8" r="6" fill="none" stroke="rgba(255,255,255,0.16)" stroke-width="2"></circle>\`
    + \`<circle cx="8" cy="8" r="6" fill="none" stroke="\${color}" stroke-width="2" stroke-linecap="round" \`
    + \`stroke-dasharray="\${RING_CIRCUMFERENCE.toFixed(2)}" stroke-dashoffset="\${offset.toFixed(2)}" \`
    + \`transform="rotate(-90 8 8)"></circle></svg>\`;
}

function getBucketLabel(bucket) {
  if (bucket?.window === 'weekly') return 'Weekly limit';
  if (bucket?.window === '5h') return '5h limit';
  return bucket?.name || 'Limit';
}

function renderUsageError(message) {
  const body = document.getElementById('agy-usage-popover-body');
  const pillPct = document.getElementById('agy-usage-pill-pct');
  const pillRing = document.getElementById('agy-usage-pill-ring');
  if (pillRing) pillRing.innerHTML = buildRingSvg(100, 14);
  if (pillPct) pillPct.textContent = 'AGY';
  if (body) {
    const safeMsg = String(message || 'Unable to load Antigravity quota.')
      .replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
    body.innerHTML = \`<div class="agy-usage-empty">\${safeMsg}</div>\`;
  }
}

function renderUsagePopover(data) {
  const body = document.getElementById('agy-usage-popover-body');
  const pillPct = document.getElementById('agy-usage-pill-pct');
  const pillRing = document.getElementById('agy-usage-pill-ring');
  if (!body || !pillPct || !pillRing) return;

  const groups = Array.isArray(data?.groups) ? data.groups : [];
  const geminiGroup = groups.find((g) => String(g?.name || '').toLowerCase().includes('gemini')) || groups[0];
  const fiveHour = geminiGroup?.buckets?.find((b) => b?.window === '5h') || geminiGroup?.buckets?.[0];
  const rawFraction = Number(fiveHour?.remaining_fraction);
  const primaryPct = Number.isFinite(rawFraction) ? Math.round(rawFraction * 100) : null;

  pillRing.innerHTML = buildRingSvg(primaryPct ?? 100, 14);
  pillPct.textContent = primaryPct !== null ? \`\${primaryPct}%\` : 'AGY';

  if (!groups.length) {
    body.innerHTML = \`<div class="agy-usage-empty">Loading Antigravity quota...</div>\`;
    return;
  }

  body.innerHTML = groups.map((group) => {
    const rows = (group.buckets || []).map((bucket) => {
      const frac = Number(bucket.remaining_fraction);
      const pct = Number.isFinite(frac) ? Math.round(frac * 100) : 0;
      const resetText = formatResetCountdown(bucket.reset_time);
      return \`<div class="agy-usage-row">\`
        + \`<div class="agy-usage-row-left">\`
        + \`<div class="agy-usage-limit-name">\${getBucketLabel(bucket)}</div>\`
        + (resetText ? \`<div class="agy-usage-reset">\${resetText}</div>\` : '')
        + \`</div>\`
        + \`<div class="agy-usage-row-right">\`
        + \`<span class="agy-usage-pct">\${pct}% left</span>\`
        + buildRingSvg(pct, 15)
        + \`</div>\`
        + \`</div>\`;
    }).join('');
    return \`<div class="agy-usage-group">\`
      + \`<div class="agy-usage-group-title">\${group.name || 'Models'}</div>\`
      + rows
      + \`</div>\`;
  }).join('');
}

export async function refreshAgyModels(app) {
  try {
    const res = await electronAPI()?.getAgyModels?.();
    if (res?.success && Array.isArray(res.models) && syncAgyModels(res.models)) {
      app?.refreshModelOptions?.();
      app?.composerDropdowns?.syncComposerDropdown?.('composer-model-control');
      return true;
    }
  } catch {}
  return false;
}

export async function refreshAgyUsage(forceRefresh = false) {
  try {
    const res = await electronAPI().getAgyUsage?.(forceRefresh);
    if (res?.success && res.data) {
      latestUsageState = res.data;
      renderUsagePopover(latestUsageState);
    } else if (res && res.success === false && !latestUsageState) {
      renderUsageError(res.error);
    }
  } catch (err) {
    if (!latestUsageState) renderUsageError(err?.message);
  }
}

export function invalidateAndRefreshAgyUsage(app) {
  if (app?.normalizeModelProvider?.(app.modelProvider) !== 'antigravity') return;
  if (app?.isUseRopilotCreditsEnabled?.() === true) return;
  void refreshAgyUsage(true);
}

function ensureUsageListeners() {
  if (listenersBound) return;
  listenersBound = true;
  const wrap = document.getElementById('agy-usage-indicator');
  const btn = document.getElementById('agy-usage-button');
  const refreshBtn = document.getElementById('agy-usage-refresh');
  if (btn && wrap) {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !wrap.classList.contains('is-open');
      wrap.classList.toggle('is-open', willOpen);
      if (willOpen) refreshAgyUsage(false);
    });
    document.addEventListener('click', (e) => {
      if (!wrap.contains(e.target)) wrap.classList.remove('is-open');
    });
  }
  if (refreshBtn) {
    refreshBtn.addEventListener('click', async (e) => {
      e.stopPropagation();
      refreshBtn.classList.add('is-spinning');
      await refreshAgyUsage(true);
      refreshBtn.classList.remove('is-spinning');
    });
  }
}

export function syncAgyUsageIndicator(app) {
  if (!syncAgyUsageIndicator._modelsFetched) {
    syncAgyUsageIndicator._modelsFetched = true;
    void refreshAgyModels(app).then((ok) => {
      if (!ok) syncAgyUsageIndicator._modelsFetched = false;
    });
  }
  const wrap = document.getElementById('agy-usage-indicator');
  if (!wrap) return;
  ensureUsageListeners();

  const isAntigravityActive = app?.normalizeModelProvider?.(app.modelProvider) === 'antigravity'
    && app?.isUseRopilotCreditsEnabled?.() !== true;
  wrap.classList.toggle('hidden', !isAntigravityActive);
  if (!isAntigravityActive) {
    wrap.classList.remove('is-open');
    return;
  }

  if (latestUsageState) {
    renderUsagePopover(latestUsageState);
  } else {
    renderUsagePopover(null);
    refreshAgyUsage(false);
  }
}
`;

export function resolveAsarPath(argv = process.argv) {
  const idx = argv.indexOf('--target');
  if (idx !== -1 && argv[idx + 1]) {
    return path.resolve(argv[idx + 1]);
  }
  const home = os.homedir();
  const candidates = [];
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
    candidates.push(path.join(localAppData, 'Programs', 'Ropilot Studio', 'resources', 'app.asar'));
  } else if (process.platform === 'darwin') {
    candidates.push(
      '/Applications/Ropilot Studio.app/Contents/Resources/app.asar',
      path.join(home, 'Applications', 'Ropilot Studio.app', 'Contents/Resources/app.asar')
    );
  } else {
    candidates.push(
      '/opt/Ropilot Studio/resources/app.asar',
      path.join(home, '.local', 'share', 'Ropilot Studio', 'resources', 'app.asar')
    );
  }
  return candidates.find((p) => fs.existsSync(p)) || candidates[0];
}

function readNorm(rootDir, rel) {
  return fs.readFileSync(path.join(rootDir, rel), 'utf8').replace(/\r\n/g, '\n');
}

function writeOut(rootDir, rel, content, crlf = true) {
  const full = path.join(rootDir, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  const out = crlf ? content.replace(/\n/g, '\r\n') : content;
  fs.writeFileSync(full, out, 'utf8');
}

function assertReplace(text, target, replacement, label) {
  if (!text.includes(target)) {
    throw new Error(`Anchor not found for: ${label}`);
  }
  return text.replace(target, replacement);
}

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function patchClaudeManager(rootDir) {
  let raw = readNorm(rootDir, 'lib/claude-manager.js');
  if (raw.includes('function getRealClaudeBinaryPath')) return;

  raw = assertReplace(
    raw,
    `function getClaudeBinaryPath() {\n  const binaryName = process.platform === 'win32' ? 'claude.exe' : 'claude';\n  return path.join(getClaudeDir(), binaryName);\n}`,
    `function getClaudeBinaryPath() {\n  const binaryName = process.platform === 'win32' ? 'claude.exe' : 'claude';\n  return path.join(getClaudeDir(), binaryName);\n}\n\nfunction getRealClaudeBinaryPath() {\n  const binaryName = process.platform === 'win32' ? 'claude-real.exe' : 'claude-real';\n  return path.join(getClaudeDir(), binaryName);\n}`,
    'lib/claude-manager.js getRealClaudeBinaryPath'
  );
  raw = assertReplace(
    raw,
    `function isClaudeInstalled() {\n  return fs.existsSync(getClaudeBinaryPath());\n}`,
    `function isClaudeInstalled() {\n  return fs.existsSync(getRealClaudeBinaryPath());\n}`,
    'lib/claude-manager.js isClaudeInstalled'
  );
  raw = assertReplace(
    raw,
    `  const binaryUrl = \`\${gcsBase}/\${version}/\${platformKey}/\${binaryName}\`;\n  const destPath = getClaudeBinaryPath();`,
    `  const binaryUrl = \`\${gcsBase}/\${version}/\${platformKey}/\${binaryName}\`;\n  const destPath = getRealClaudeBinaryPath();`,
    'lib/claude-manager.js downloadClaudeBinary'
  );
  raw = assertReplace(
    raw,
    `  if (!authenticated && installed) {\n    const binaryPath = getClaudeBinaryPath();`,
    `  if (!authenticated && installed) {\n    const binaryPath = getRealClaudeBinaryPath();`,
    'lib/claude-manager.js auth check'
  );
  raw = assertReplace(
    raw,
    `  getClaudeBinaryPath,`,
    `  getClaudeBinaryPath,\n  getRealClaudeBinaryPath,`,
    'lib/claude-manager.js export'
  );
  writeOut(rootDir, 'lib/claude-manager.js', raw, false);
}

function patchUpdatesJs(rootDir) {
  let raw = readNorm(rootDir, 'lib/updates.js');
  if (raw.includes('overwrite your Antigravity customization')) return;
  raw = assertReplace(
    raw,
    `        detail: versionInfo.notes || \`You are running version \${currentVersion}. Would you like to download the update?\`,`,
    `        detail: \`\${versionInfo.notes || \`You are running version \${currentVersion}. Would you like to download the update?\`}\\n\\nNote: Installing an update will overwrite your Antigravity customization until re-applied.\`,`,
    'lib/updates.js notice'
  );
  writeOut(rootDir, 'lib/updates.js', raw, false);
}

function patchMainMinJs(rootDir) {
  let raw = readNorm(rootDir, 'main.min.js');

  if (!raw.includes('SeReal')) {
    raw = assertReplace(
      raw,
      `function Se(){let e=process.platform==="win32"?"claude.exe":"claude";return I.join(J(),e)}`,
      `function Se(){let e=process.platform==="win32"?"claude.exe":"claude";return I.join(J(),e)}function SeReal(){let e=process.platform==="win32"?"claude-real.exe":"claude-real";return I.join(J(),e)}`,
      'main.min.js SeReal'
    );
    raw = assertReplace(
      raw,
      `function ze(){return g.existsSync(Se())}`,
      `function ze(){return g.existsSync(SeReal())}`,
      'main.min.js ze()'
    );
    raw = assertReplace(
      raw,
      `let c=process.platform==="win32"?"claude.exe":"claude",l=\`\${r}/\${n}/\${t}/\${c}\`,u=Se();`,
      `let c=process.platform==="win32"?"claude.exe":"claude",l=\`\${r}/\${n}/\${t}/\${c}\`,u=SeReal();`,
      'main.min.js Ht() downloadClaudeBinary'
    );
    raw = assertReplace(
      raw,
      `if(!s&&t){let a=Se();console.log("Credential files not found, testing managed binary auth:",a);`,
      `if(!s&&t){let a=SeReal();console.log("Credential files not found, testing managed binary auth:",a);`,
      'main.min.js no() getStatus'
    );
    raw = assertReplace(
      raw,
      `getClaudeBinaryPath:Se,getLatestVersion:Ve`,
      `getClaudeBinaryPath:SeReal,getLatestVersion:Ve`,
      'main.min.js Jt.exports getClaudeBinaryPath'
    );
  }

  const updTarget = `detail:t.notes||\`You are running version \${e}. Would you like to download the update?\`,buttons:["Download Update","Later"]`;
  if (raw.includes(updTarget)) {
    raw = assertReplace(
      raw,
      updTarget,
      `detail:\`\${t.notes||\`You are running version \${e}. Would you like to download the update?\`}\\n\\nNote: Installing an update will overwrite your Antigravity customization until re-applied.\`,buttons:["Download Update","Later"]`,
      'main.min.js checkAppUpdate notice'
    );
  }

  const stockWs = `function Ws(e){if(typeof e!="string"||e.trim()==="")return!1;if(e==="about:blank")return!0;try{let t=new URL(e);return he()&&t.protocol==="file:"?!0:t.origin===O.appUrl||t.origin===O.siteUrl}catch{return he()?e.startsWith("file://"):!1}}`;
  if (raw.includes(stockWs)) {
    raw = assertReplace(
      raw,
      stockWs,
      `function Ws(e){if(typeof e!="string"||e.trim()==="")return!1;if(e==="about:blank")return!0;try{let t=new URL(e);if(t.protocol==="file:"){let n=B.resolve(require("url").fileURLToPath(t)),r=B.resolve(B.join(__dirname,"src"));if(process.platform==="win32"){n=n.toLowerCase();r=r.toLowerCase();}return n===B.join(r,"index.html")||n.startsWith(r+B.sep)}return t.origin===O.appUrl||t.origin===O.siteUrl}catch{return!1}}`,
      'main.min.js Ws() strict local file allowlist'
    );
  }

  const stockLoader = `function vr(e){let t=B.join(__dirname,"src","index.html");return!e||e.isDestroyed()?Promise.resolve():he()?(console.log("Development mode: Loading local UI"),e.loadFile(t)):e.loadURL(js()).catch(n=>(console.log("Failed to load remote UI, falling back to local:",n.message),e.loadFile(t)))}`;
  if (raw.includes(stockLoader)) {
    raw = assertReplace(
      raw,
      stockLoader,
      `function vr(e){let t=B.join(__dirname,"src","index.html");return!e||e.isDestroyed()?Promise.resolve():e.loadFile(t)}`,
      'main.min.js vr() load local UI'
    );
  }

  const agyHandlers = `const _resolveAgyBin=()=>{const os=require("os"),fs=require("fs"),path=require("path"),{execFileSync}=require("child_process");const binName=process.platform==="win32"?"agy.exe":"agy";const cands=[];if(process.platform==="win32"){if(process.env.LOCALAPPDATA)cands.push(path.join(process.env.LOCALAPPDATA,"agy","bin",binName));cands.push(path.join(os.homedir(),"AppData","Local","agy","bin",binName));}cands.push(path.join(os.homedir(),".gemini","bin",binName),"/opt/homebrew/bin/"+binName,"/usr/local/bin/"+binName);const found=cands.find(p=>fs.existsSync(p));if(found)return found;try{const cmd=process.platform==="win32"?"where.exe":"which";const out=execFileSync(cmd,[binName],{encoding:"utf8",timeout:3000,windowsHide:!0}).split(/\\r?\\n/).find(Boolean);if(out&&fs.existsSync(out.trim()))return out.trim();}catch{}return null;};let _agyModelsCache=null;const _fetchAgyModels=()=>{const now=Date.now();if(_agyModelsCache&&now-_agyModelsCache.ts<60000)return Promise.resolve(_agyModelsCache);const bin=_resolveAgyBin();if(!bin)return Promise.resolve({success:!1,models:[],error:"Antigravity CLI (agy) not found"});const{execFile}=require("child_process");return new Promise(resolve=>{execFile(bin,["models"],{timeout:12000,windowsHide:!0},(err,stdout)=>{if(err||!stdout){resolve({success:!1,models:[],error:err?err.message:"empty"});return;}const out=[];for(const line of String(stdout).split(/\\r?\\n/)){const parts=line.split("\\t");if(parts.length<2)continue;const id=parts[0].trim(),label=parts[1].trim();if(!id||id.startsWith("Fetching"))continue;out.push({id,label});}const res={success:out.length>0,models:out,ts:Date.now()};if(res.success)_agyModelsCache=res;resolve(res);});});};h.handle("get-agy-models",()=>_fetchAgyModels());h.handle("get-agy-status",async()=>{const bin=_resolveAgyBin();if(!bin)return{installed:!1,authenticated:!1,path:null};const m=await _fetchAgyModels();return{installed:!0,authenticated:!!(m?.success&&Array.isArray(m.models)&&m.models.length>0),path:bin,error:m?.error||null};});let _agyUsageCache=null,_agyUsagePending=null;h.on("set-agy-route",(e,t)=>{try{let n=require("path"),r=require("fs"),o=n.join(y.getPath("userData"),"agy-routes");r.existsSync(o)||r.mkdirSync(o,{recursive:!0});let s=String(t?.chatId||"default").replace(/[^a-zA-Z0-9._-]/g,"_"),i=JSON.stringify({provider:String(t?.provider||""),model:String(t?.model||""),effort:String(t?.effort||""),ts:Date.now()});r.writeFileSync(n.join(o,s+".json"),i,"utf8"),r.writeFileSync(n.join(y.getPath("userData"),"agy-route-latest.json"),i,"utf8"),e.returnValue={success:!0}}catch(n){e.returnValue={success:!1,error:n.message}}});h.handle("get-agy-usage",async(e,t)=>{let n=Date.now();if(!t&&_agyUsageCache&&n-_agyUsageCache.fetchedAt<45e3)return _agyUsageCache;if(_agyUsagePending)return _agyUsagePending;const bin=_resolveAgyBin();if(!bin)return{success:!1,error:"Antigravity CLI (agy) not found"};_agyUsagePending=new Promise(r=>{require("child_process").execFile(bin,["-p","/usage","--output-format","json"],{timeout:15e3,windowsHide:!0},(l,u)=>{if(l){r({success:!1,error:l.message});return}try{let d=JSON.parse(u.trim());_agyUsageCache={success:!0,data:d?.command?.data||null,fetchedAt:Date.now()};r(_agyUsageCache)}catch(d){r({success:!1,error:d.message})}})}).finally(()=>{_agyUsagePending=null});return _agyUsagePending});`;

  if (!raw.includes('get-agy-status')) {
    raw = assertReplace(
      raw,
      `h.handle("get-claude-cli-status",()=>N.getStatus());`,
      `h.handle("get-claude-cli-status",()=>N.getStatus());${agyHandlers}`,
      'main.min.js agy handlers'
    );
  }
  writeOut(rootDir, 'main.min.js', raw, false);
}

function patchPreloadJs(rootDir) {
  let raw = readNorm(rootDir, 'preload.js');
  if (raw.includes('getAgyStatus')) return;
  raw = assertReplace(
    raw,
    `  getClaudeCliStatus: () => ipcRenderer.invoke('get-claude-cli-status'),`,
    `  getClaudeCliStatus: () => ipcRenderer.invoke('get-claude-cli-status'),\n  getAgyStatus: () => ipcRenderer.invoke('get-agy-status'),\n  getAgyModels: () => ipcRenderer.invoke('get-agy-models'),\n  getAgyUsage: (forceRefresh) => ipcRenderer.invoke('get-agy-usage', forceRefresh),\n  setAgyRoute: (payload) => ipcRenderer.sendSync('set-agy-route', payload),`,
    'preload.js agy api'
  );
  writeOut(rootDir, 'preload.js', raw, true);
}

function patchModelCatalog(rootDir) {
  let raw = readNorm(rootDir, 'src/js/models/model-catalog.js');
  if (raw.includes('syncAgyModels')) return;

  raw = assertReplace(
    raw,
    `    value: 'gpt-5.3-codex-spark',\n    label: 'GPT 5.3 Spark',\n    provider: 'codex',\n    supportsFastMode: false\n  }\n];`,
    `    value: 'gpt-5.3-codex-spark',\n    label: 'GPT 5.3 Spark',\n    provider: 'codex',\n    supportsFastMode: false\n  },\n  {\n    value: 'agy:gemini-4-hydrogen',\n    label: 'Gemini 4 Hydrogen',\n    provider: 'antigravity',\n    supportsFastMode: false\n  }\n];`,
    'model-catalog.js MODEL_CATALOG'
  );
  raw = assertReplace(
    raw,
    `  codex: 'gpt-6.1-sol',\n  ropilot: 'ropilot-blaze'\n};`,
    `  codex: 'gpt-6.1-sol',\n  ropilot: 'ropilot-blaze',\n  antigravity: 'agy:gemini-4-hydrogen'\n};`,
    'model-catalog.js DEFAULT_MODEL_BY_PROVIDER'
  );

  const dynamicBlock = `
const AGY_EFFORT_ORDER = ['low', 'medium', 'high', 'xhigh'];
const dynamicAgyEfforts = new Map([['agy:gemini-4-hydrogen', ['low', 'medium', 'high', 'xhigh']]]);

function parseAgyCatalogRows(rows) {
  const grouped = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    const rawId = String(row?.id || '').trim();
    const rawLabel = String(row?.label || '').trim();
    if (!rawId) continue;
    const strippedRaw = rawId.replace(/^agy:/i, '');
    const match = strippedRaw.match(/^(.*)-(low|medium|high|xhigh)$/);
    const baseId = match ? match[1] : strippedRaw;
    const effort = match ? match[2] : null;
    const cleanLabel = rawLabel.replace(/\\s*\\((Low|Medium|High|XHigh)\\)$/i, '').trim() || baseId;
    const modelValue = \`agy:\${baseId}\`;
    if (!grouped.has(modelValue)) {
      grouped.set(modelValue, { value: modelValue, label: cleanLabel, provider: 'antigravity', supportsFastMode: false, efforts: new Set() });
    }
    if (effort) grouped.get(modelValue).efforts.add(effort);
  }
  return [...grouped.values()];
}

export function syncAgyModels(rows) {
  const parsed = parseAgyCatalogRows(rows);
  if (parsed.length === 0) return false;
  for (let i = MODEL_CATALOG.length - 1; i >= 0; i--) {
    if (MODEL_CATALOG[i].provider === 'antigravity') MODEL_CATALOG.splice(i, 1);
  }
  dynamicAgyEfforts.clear();
  for (const entry of parsed) {
    const levels = AGY_EFFORT_ORDER.filter((lvl) => entry.efforts.has(lvl));
    dynamicAgyEfforts.set(entry.value, levels);
    MODEL_CATALOG.push({ value: entry.value, label: entry.label, provider: 'antigravity', supportsFastMode: false });
  }
  DEFAULT_MODEL_BY_PROVIDER.antigravity = parsed[0].value;
  return true;
}

export function getDynamicAgyEfforts(modelValue) {
  return dynamicAgyEfforts.get(modelValue) || null;
}
`;

  raw = assertReplace(
    raw,
    `export const COMPOSER_MODEL_PROVIDER_ORDER = ['ropilot', 'claude', 'codex'];`,
    `${dynamicBlock}\nexport const COMPOSER_MODEL_PROVIDER_ORDER = ['ropilot', 'claude', 'codex', 'antigravity'];`,
    'model-catalog.js COMPOSER_MODEL_PROVIDER_ORDER'
  );
  raw = assertReplace(
    raw,
    `    return 'ropilot-blaze';\n  }\n  return DEFAULT_MODEL_BY_PROVIDER.claude;`,
    `    return 'ropilot-blaze';\n  }\n  if (MODEL_CATALOG.some((entry) => entry.provider === 'antigravity' && entry.value === value)) return value;\n  const agyPrefixed = value.startsWith('agy:') ? value : \`agy:\${value}\`;\n  const agyBase = agyPrefixed.replace(/-(low|medium|high|xhigh)$/, '');\n  if (MODEL_CATALOG.some((entry) => entry.provider === 'antigravity' && entry.value === agyBase)) return agyBase;\n  if (value.startsWith('agy:')) return agyBase;\n  return DEFAULT_MODEL_BY_PROVIDER.claude;`,
    'model-catalog.js normalizeSelectedModel'
  );
  raw = assertReplace(
    raw,
    `  if (value === 'ropilot' || value === 'google' || value === 'gemini') return 'ropilot';`,
    `  if (value === 'ropilot' || value === 'google' || value === 'gemini') return 'ropilot';\n  if (value === 'antigravity' || value === 'agy') return 'antigravity';`,
    'model-catalog.js normalizeModelProvider'
  );
  raw = assertReplace(
    raw,
    `  if (normalizedProvider === 'codex') return 'Codex';\n  return 'Claude Code';`,
    `  if (normalizedProvider === 'codex') return 'Codex';\n  if (normalizedProvider === 'antigravity') return 'Antigravity';\n  return 'Claude Code';`,
    'model-catalog.js getProviderDisplayName'
  );
  raw = assertReplace(
    raw,
    `export function supportsXHighReasoningForModel(model) {\n  const normalizedModel = normalizeSelectedModel(model);\n  const provider = getProviderForModel(normalizedModel);`,
    `export function supportsReasoningEffortForModel(model) {\n  const normalizedModel = normalizeSelectedModel(model);\n  const dyn = getDynamicAgyEfforts(normalizedModel);\n  if (dyn) return dyn.length > 0;\n  return true;\n}\nexport function supportsXHighReasoningForModel(model) {\n  const normalizedModel = normalizeSelectedModel(model);\n  const provider = getProviderForModel(normalizedModel);\n  if (!supportsReasoningEffortForModel(normalizedModel)) return false;`,
    'model-catalog.js supportsReasoningEffortForModel'
  );
  raw = assertReplace(
    raw,
    `      normalizedModel === 'claude-fable-5-1[1m]' ||\n      normalizedModel === 'claude-sonnet-5-5';\n  }\n  if (provider !== 'codex') {`,
    `      normalizedModel === 'claude-fable-5-1[1m]' ||\n      normalizedModel === 'claude-sonnet-5-5';\n  }\n  if (provider === 'antigravity') {\n    const dyn = getDynamicAgyEfforts(normalizedModel);\n    return Array.isArray(dyn) && dyn.includes('xhigh');\n  }\n  if (provider !== 'codex') {`,
    'model-catalog.js supportsXHighReasoningForModel'
  );
  raw = assertReplace(
    raw,
    `  const normalizedModel = normalizeSelectedModel(model);\n  if (normalizedModel === 'ropilot-blaze') {`,
    `  const normalizedModel = normalizeSelectedModel(model);\n  const dyn = getDynamicAgyEfforts(normalizedModel);\n  if (dyn) return dyn;\n  if (normalizedModel === 'ropilot-blaze') {`,
    'model-catalog.js getSupportedReasoningLevelsForModel'
  );
  raw = assertReplace(
    raw,
    `  const normalizedModel = normalizeSelectedModel(model);\n  if (normalizedModel === 'gpt-6-astra'`,
    `  const normalizedModel = normalizeSelectedModel(model);\n  const dyn = getDynamicAgyEfforts(normalizedModel);\n  if (dyn) return dyn.length === 0 ? '' : (dyn.includes('medium') ? 'medium' : dyn[0]);\n  if (normalizedModel === 'gpt-6-astra'`,
    'model-catalog.js getDefaultReasoningLevelForModel'
  );

  writeOut(rootDir, 'src/js/models/model-catalog.js', raw, true);
}

function patchProviderMarks(rootDir) {
  let raw = readNorm(rootDir, 'src/js/ui/provider-marks.js');
  if (raw.includes('ANTIGRAVITY_MARK')) return;

  const mark = `const ANTIGRAVITY_MARK = '<svg viewBox="0 0 24 24" aria-hidden="true"><defs><linearGradient id="agy-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#4285F4"/><stop offset="45%" stop-color="#A855F7"/><stop offset="100%" stop-color="#34A853"/></linearGradient></defs><path fill="url(#agy-g)" d="M12 2L14.8 9.2L22 12L14.8 14.8L12 22L9.2 14.8L2 12L9.2 9.2L12 2Z"/></svg>';\n\n`;
  raw = assertReplace(
    raw,
    `export function getProviderMarkSvg(provider) {`,
    `${mark}export function getProviderMarkSvg(provider) {`,
    'provider-marks.js ANTIGRAVITY_MARK'
  );
  raw = assertReplace(
    raw,
    `  if (p === 'ropilot') return ROPILOT_MARK;`,
    `  if (p === 'ropilot') return ROPILOT_MARK;\n  if (p === 'antigravity' || p === 'agy') return ANTIGRAVITY_MARK;`,
    'provider-marks.js antigravity case'
  );
  writeOut(rootDir, 'src/js/ui/provider-marks.js', raw, true);
}

function patchComposerDropdowns(rootDir) {
  let raw = readNorm(rootDir, 'src/js/composer/composer-dropdowns.js');
  if (raw.includes('antigravity: []')) return;

  raw = assertReplace(
    raw,
    `    const providerOptions = { ropilot: [], codex: [], claude: [] };\n    const providerAccess = {\n      ropilot: { locked: false },\n      codex: { locked: false },\n      claude: {\n        locked: this.shouldLockAnthropicManagedCreditProvider(),\n        reason: 'Upgrade to Plus to unlock Anthropic models.'\n      }\n    };\n    const useRopilotCredits = this.app.isUseRopilotCreditsEnabled?.() === true;`,
    `    const useRopilotCredits = this.app.isUseRopilotCreditsEnabled?.() === true;\n    const providerOptions = { ropilot: [], codex: [], claude: [], antigravity: [] };\n    const providerAccess = {\n      ropilot: { locked: false },\n      codex: { locked: false },\n      antigravity: { locked: useRopilotCredits },\n      claude: {\n        locked: this.shouldLockAnthropicManagedCreditProvider(),\n        reason: 'Upgrade to Plus to unlock Anthropic models.'\n      }\n    };`,
    'composer-dropdowns.js providerOptions'
  );
  raw = assertReplace(
    raw,
    `      if (provider === 'ropilot' && !useRopilotCredits) continue;`,
    `      if (provider === 'ropilot' && !useRopilotCredits) continue;\n      if (provider === 'antigravity' && useRopilotCredits) continue;`,
    'composer-dropdowns.js filter antigravity'
  );
  raw = assertReplace(
    raw,
    `data-composer-tip="Use your own ChatGPT or Claude subscription">`,
    `data-composer-tip="Use your own ChatGPT, Claude, or Antigravity account">`,
    'composer-dropdowns.js subscription tip'
  );
  raw = assertReplace(
    raw,
    `    if (normalizedProvider === 'codex') return 'OpenAI';\n    return 'Anthropic';`,
    `    if (normalizedProvider === 'codex') return 'OpenAI';\n    if (normalizedProvider === 'antigravity') return 'Antigravity';\n    return 'Anthropic';`,
    'composer-dropdowns.js getComposerModelProviderLabel'
  );
  writeOut(rootDir, 'src/js/composer/composer-dropdowns.js', raw, true);
}

function patchComposerFooter(rootDir) {
  let raw = readNorm(rootDir, 'src/js/composer/composer-footer.js');
  if (raw.includes('syncAgyUsageIndicator')) return;

  raw = assertReplace(
    raw,
    `import { getProviderMarkSvg } from '../ui/provider-marks.js';`,
    `import { getProviderMarkSvg } from '../ui/provider-marks.js';\nimport { syncAgyUsageIndicator } from '../ui/agy-usage.js';`,
    'composer-footer.js import syncAgyUsageIndicator'
  );
  raw = assertReplace(
    raw,
    `    let codexAuthenticated = false;\n    let hasCodexAccountPlan = false;`,
    `    let codexAuthenticated = false;\n    let hasCodexAccountPlan = false;\n    let agyAuthenticated = false;\n    try {\n      const st = await electronAPI().getAgyStatus?.();\n      agyAuthenticated = !!(st?.installed && st?.authenticated);\n    } catch {}`,
    'composer-footer.js getAgyStatus'
  );
  raw = assertReplace(
    raw,
    `    return {\n      claude: claudeAuthenticated,\n      codex: codexAuthenticated\n    };`,
    `    return {\n      claude: claudeAuthenticated,\n      codex: codexAuthenticated,\n      antigravity: agyAuthenticated\n    };`,
    'composer-footer.js return auth map'
  );
  raw = assertReplace(
    raw,
    `    const level = this.app.getReasoningLevelForModel(selectedModel, { useRopilotCredits });`,
    `    const level = supportedReasoningLevels.length > 0 ? this.app.getReasoningLevelForModel(selectedModel, { useRopilotCredits }) : '';`,
    'composer-footer.js reasoning level guard'
  );
  raw = assertReplace(
    raw,
    `    } else if (provider === 'ropilot') {\n      reasoningSelect.title = \`Controls \${modelConfig?.label || 'Ropilot'} reasoning effort.\`;\n    } else {`,
    `    } else if (provider === 'ropilot') {\n      reasoningSelect.title = \`Controls \${modelConfig?.label || 'Ropilot'} reasoning effort.\`;\n    } else if (provider === 'antigravity') {\n      reasoningSelect.title = \`Controls \${modelConfig?.label || 'Antigravity'} reasoning effort.\`;\n    } else {`,
    'composer-footer.js reasoningSelect title'
  );
  raw = assertReplace(
    raw,
    `    const key = normalizedProvider === 'ropilot' || normalizedProvider === 'codex' ? normalizedProvider : 'claude';`,
    `    const key = normalizedProvider === 'ropilot' || normalizedProvider === 'codex' || normalizedProvider === 'antigravity' ? normalizedProvider : 'claude';`,
    'composer-footer.js provider icon'
  );
  raw = assertReplace(
    raw,
    `    return displayLabels[normalizedModel] || modelValue || 'Model';`,
    `    return displayLabels[normalizedModel] || modelCatalog.getModelConfig(normalizedModel)?.label || modelValue || 'Model';`,
    'composer-footer.js model display label'
  );
  raw = assertReplace(
    raw,
    `  syncComposerFooterControls() {\n    const modelSelect = document.getElementById('model-select');`,
    `  syncComposerFooterControls() {\n    syncAgyUsageIndicator(this.app);\n    const modelSelect = document.getElementById('model-select');`,
    'composer-footer.js syncAgyUsageIndicator'
  );
  writeOut(rootDir, 'src/js/composer/composer-footer.js', raw, true);
}

function patchMessageSender(rootDir) {
  let raw = readNorm(rootDir, 'src/js/message-sender.js');
  if (raw.includes('setAgyRoute')) return;

  raw = assertReplace(
    raw,
    `        provider: options.executionProvider,\n        model: options.executionModel,`,
    `        provider: options.executionProvider === 'antigravity' ? 'claude' : options.executionProvider,\n        model: options.executionProvider === 'antigravity' ? 'claude-sonnet-5-5' : options.executionModel,`,
    'message-sender.js steer wire model'
  );
  raw = assertReplace(
    raw,
    `      this.app.ws.send(JSON.stringify(msg));\n      this.warmRopilotHarnessForManagedTurn(useRopilotCredits);`,
    `      if (options.executionProvider === 'antigravity') electronAPI().setAgyRoute?.({ chatId: targetChat.id, provider: options.executionProvider, model: options.executionModel, effort: this.app.getReasoningLevelForModel(options.executionModel) || '' });\n      this.app.ws.send(JSON.stringify(msg));\n      this.warmRopilotHarnessForManagedTurn(useRopilotCredits);`,
    'message-sender.js steer setAgyRoute'
  );
  raw = assertReplace(
    raw,
    `      this.app.messageHandler?.cancelClaudeMissingSessionRetry?.(targetChat.id);\n      this.app.ws.send(JSON.stringify(msg));`,
    `      this.app.messageHandler?.cancelClaudeMissingSessionRetry?.(targetChat.id);\n      if (safeProvider === 'antigravity') electronAPI().setAgyRoute?.({ chatId: targetChat.id, provider: safeProvider, model: safeModel, effort: msg.reasoning_level || '' });\n      this.app.ws.send(JSON.stringify(msg));`,
    'message-sender.js main setAgyRoute'
  );
  raw = assertReplace(
    raw,
    `    const claudeSessionId = safeProvider === 'claude' && providerMatchesHistory\n      ? (targetChat.claudeSessionId || undefined)\n      : undefined;`,
    `    const usesClaudeWire = safeProvider === 'claude' || safeProvider === 'antigravity';\n    const wireProvider = safeProvider === 'antigravity' ? 'claude' : safeProvider;\n    const wireModel = safeProvider === 'antigravity' ? 'claude-sonnet-5-5' : safeModel;\n    const claudeSessionId = usesClaudeWire && providerMatchesHistory\n      ? (targetChat.claudeSessionId || undefined)\n      : undefined;`,
    'message-sender.js usesClaudeWire'
  );
  raw = assertReplace(
    raw,
    `    const hasHistory = safeProvider === 'claude'\n      ? (!!claudeSessionId && !!targetChat.hasHistory)`,
    `    const hasHistory = usesClaudeWire\n      ? (!!claudeSessionId && !!targetChat.hasHistory)`,
    'message-sender.js hasHistory'
  );
  raw = assertReplace(
    raw,
    `      provider: safeProvider,\n      api_key: apiKey,\n      project_dir: projectDir || undefined,\n      model: safeModel,`,
    `      provider: wireProvider,\n      api_key: apiKey,\n      project_dir: projectDir || undefined,\n      model: wireModel,`,
    'message-sender.js wire payload'
  );
  raw = assertReplace(
    raw,
    `      turn_checkpoints: safeProvider === 'claude' && providerMatchesHistory ? (targetChat.turnCheckpoints || undefined) : undefined,`,
    `      turn_checkpoints: usesClaudeWire && providerMatchesHistory ? (targetChat.turnCheckpoints || undefined) : undefined,`,
    'message-sender.js turn_checkpoints'
  );
  raw = assertReplace(
    raw,
    `      if (safeProvider === 'claude' || safeProvider === 'codex') {`,
    `      if (safeProvider === 'claude' || safeProvider === 'codex' || safeProvider === 'antigravity') {`,
    'message-sender.js pendingRewind'
  );
  writeOut(rootDir, 'src/js/message-sender.js', raw, true);
}

function patchMessageHandler(rootDir) {
  let raw = readNorm(rootDir, 'src/js/message-handler.js');
  if (raw.includes('invalidateAndRefreshAgyUsage')) return;

  raw = assertReplace(
    raw,
    `import { rememberBlenderImportProgress } from './blender-import-progress.js';`,
    `import { rememberBlenderImportProgress } from './blender-import-progress.js';\nimport { invalidateAndRefreshAgyUsage } from './ui/agy-usage.js';`,
    'message-handler.js import agy-usage'
  );
  raw = assertReplace(
    raw,
    `    void this.app.settings.refreshActions().catch((err) => {\n      console.warn('Post-turn balance refresh failed:', err?.message || err);\n    });\n    return;`,
    `    void this.app.settings.refreshActions().catch((err) => {\n      console.warn('Post-turn balance refresh failed:', err?.message || err);\n    });\n    invalidateAndRefreshAgyUsage(this.app);\n    return;`,
    'message-handler.js refresh usage'
  );
  writeOut(rootDir, 'src/js/message-handler.js', raw, true);
}

function patchAppJs(rootDir) {
  let raw = readNorm(rootDir, 'src/app.js');
  if (raw.includes('if (creditsLevels[normalizedModel] === normalizedLevel) return;')) {
    raw = assertReplace(
      raw,
      `if (creditsLevels[normalizedModel] === normalizedLevel) return;`,
      `if ((creditsLevels[normalizedModel] ?? '') === normalizedLevel && normalizedModel in creditsLevels) return;`,
      'app.js creditsLevels guard'
    );
  }
  if (raw.includes('if (levels[normalizedModel] === normalizedLevel) return;')) {
    raw = assertReplace(
      raw,
      `if (levels[normalizedModel] === normalizedLevel) return;`,
      `if ((levels[normalizedModel] ?? '') === normalizedLevel && normalizedModel in levels) return;`,
      'app.js levels guard'
    );
  }
  const discordTarget = `    this.wsManager.send({\n      type: 'discord_presence',\n      discord_rpc_enabled: enabled,\n      provider,\n      model,\n      model_label: this.getComposerModelDisplayLabel(model),\n    });`;
  if (raw.includes(discordTarget)) {
    raw = assertReplace(
      raw,
      discordTarget,
      `    const wireProvider = provider === 'antigravity' ? 'claude' : provider;\n    this.wsManager.send({\n      type: 'discord_presence',\n      discord_rpc_enabled: enabled,\n      provider: wireProvider,\n      model,\n      model_label: this.getComposerModelDisplayLabel(model),\n    });`,
      'app.js sendDiscordPresence wireProvider'
    );
  }
  writeOut(rootDir, 'src/app.js', raw, true);
}

function patchIndexHtml(rootDir) {
  let raw = readNorm(rootDir, 'src/index.html');
  if (!raw.includes('id="agy-usage-indicator"')) {
    raw = assertReplace(
      raw,
      `<div class="input-right-actions">\n                        <div\n                          class="composer-context-indicator hidden"`,
      `<div class="input-right-actions">\n                        <div class="agy-usage-indicator hidden" id="agy-usage-indicator">\n                          <button type="button" class="agy-usage-button" id="agy-usage-button" aria-label="Antigravity Usage">\n                            <span id="agy-usage-pill-ring"></span>\n                            <span id="agy-usage-pill-pct">AGY</span>\n                          </button>\n                          <div class="agy-usage-popover" id="agy-usage-popover" role="dialog" aria-label="Antigravity Usage">\n                            <div class="agy-usage-header">\n                              <span class="agy-usage-title">Antigravity Usage</span>\n                              <button type="button" class="agy-usage-refresh" id="agy-usage-refresh" title="Refresh quota" aria-label="Refresh quota">↻</button>\n                            </div>\n                            <div id="agy-usage-popover-body"></div>\n                          </div>\n                        </div>\n                        <div\n                          class="composer-context-indicator hidden"`,
      'src/index.html agy-usage-indicator'
    );
  }
  if (!raw.includes('id="btn-install-provider-antigravity"')) {
    raw = assertReplace(
      raw,
      `                      <span>Use Claude Code CLI for Fable 5.1, Opus, and Sonnet.</span>\n                    </span>\n                    <span class="auth-provider-arrow" aria-hidden="true"\n                      >&rarr;</span\n                    >\n                  </button>\n                </div>`,
      `                      <span>Use Claude Code CLI for Fable 5.1, Opus, and Sonnet.</span>\n                    </span>\n                    <span class="auth-provider-arrow" aria-hidden="true"\n                      >&rarr;</span\n                    >\n                  </button>\n                  <button\n                    class="auth-option install-provider-btn"\n                    id="btn-install-provider-antigravity"\n                    type="button"\n                    aria-pressed="false"\n                  >\n                    <span class="auth-provider-logo antigravity">\n                      <img src="../assets/google-g.svg" alt="Google Antigravity" />\n                    </span>\n                    <span class="auth-provider-copy">\n                      <strong>Google Antigravity</strong>\n                      <span>Use Antigravity CLI (agy) for Gemini 4 Hydrogen and AGY models.</span>\n                    </span>\n                    <span class="auth-provider-arrow" aria-hidden="true"\n                      >&rarr;</span\n                    >\n                  </button>\n                </div>`,
      'src/index.html btn-install-provider-antigravity'
    );
  }
  if (!raw.includes('id="btn-auth-provider-antigravity"')) {
    raw = assertReplace(
      raw,
      `                      <span>Sign in to ChatGPT.</span>\n                    </span>\n                    <span class="auth-provider-arrow" aria-hidden="true"\n                      >&rarr;</span\n                    >\n                  </button>\n                </div>`,
      `                      <span>Sign in to ChatGPT.</span>\n                    </span>\n                    <span class="auth-provider-arrow" aria-hidden="true"\n                      >&rarr;</span\n                    >\n                  </button>\n                  <button\n                    class="auth-option auth-provider-btn hidden"\n                    id="btn-auth-provider-antigravity"\n                    type="button"\n                    aria-pressed="false"\n                  >\n                    <span class="auth-provider-logo antigravity">\n                      <img src="../assets/google-g.svg" alt="Google Antigravity" />\n                    </span>\n                    <span class="auth-provider-copy">\n                      <strong>Log in with Google Antigravity</strong>\n                      <span>Sign in to Google Antigravity via agy CLI.</span>\n                    </span>\n                    <span class="auth-provider-arrow" aria-hidden="true"\n                      >&rarr;</span\n                    >\n                  </button>\n                </div>`,
      'src/index.html btn-auth-provider-antigravity'
    );
  }
  writeOut(rootDir, 'src/index.html', raw, true);
}

function patchSetupFlow(rootDir) {
  let raw = readNorm(rootDir, 'src/js/setup-flow.js');
  if (raw.includes('btn-install-provider-antigravity')) return;

  raw = assertReplace(
    raw,
    `    const claudeBtn = document.getElementById('btn-install-provider-claude');\n    const codexBtn = document.getElementById('btn-install-provider-codex');\n    if (claudeBtn) {\n      claudeBtn.onclick = () => {\n        if (this._providerInstallInProgress) return;\n        this.showInstallScreen('claude');\n      };\n    }\n    if (codexBtn) {\n      codexBtn.onclick = () => {\n        if (this._providerInstallInProgress) return;\n        this.showInstallScreen('codex');\n      };\n    }`,
    `    const claudeBtn = document.getElementById('btn-install-provider-claude');\n    const codexBtn = document.getElementById('btn-install-provider-codex');\n    const agyBtn = document.getElementById('btn-install-provider-antigravity');\n    if (claudeBtn) {\n      claudeBtn.onclick = () => {\n        if (this._providerInstallInProgress) return;\n        this.showInstallScreen('claude');\n      };\n    }\n    if (codexBtn) {\n      codexBtn.onclick = () => {\n        if (this._providerInstallInProgress) return;\n        this.showInstallScreen('codex');\n      };\n    }\n    if (agyBtn) {\n      agyBtn.onclick = () => {\n        if (this._providerInstallInProgress) return;\n        this.showInstallScreen('antigravity');\n      };\n    }`,
    'setup-flow.js _bindInstallProviderPicker'
  );
  raw = assertReplace(
    raw,
    `  _bindAuthProviderPicker() {\n    const claudeBtn = document.getElementById('btn-auth-provider-claude');\n    const codexBtn = document.getElementById('btn-auth-provider-codex');`,
    `  _bindAuthProviderPicker() {\n    const claudeBtn = document.getElementById('btn-auth-provider-claude');\n    const codexBtn = document.getElementById('btn-auth-provider-codex');\n    const agyBtn = document.getElementById('btn-auth-provider-antigravity');`,
    'setup-flow.js _bindAuthProviderPicker decl'
  );
  raw = assertReplace(
    raw,
    `    if (codexBtn) {\n      codexBtn.onclick = () => {\n        this.openProviderLogin('codex');\n      };\n    }`,
    `    if (codexBtn) {\n      codexBtn.onclick = () => {\n        this.openProviderLogin('codex');\n      };\n    }\n    if (agyBtn) {\n      agyBtn.onclick = () => {\n        this.openProviderLogin('antigravity');\n      };\n    }`,
    'setup-flow.js _bindAuthProviderPicker agy'
  );
  raw = assertReplace(
    raw,
    `  getProviderLabel(provider = this.getSelectedProvider()) {\n    return provider === 'codex' ? 'ChatGPT Codex' : 'Claude';\n  }\n\n  getProviderAssetPath(provider = this.getSelectedProvider()) {\n    return provider === 'codex' ? '../assets/codex.png' : '../assets/claude.png';\n  }`,
    `  getProviderLabel(provider = this.getSelectedProvider()) {\n    if (provider === 'codex') return 'ChatGPT Codex';\n    if (provider === 'antigravity') return 'Google Antigravity';\n    return 'Claude';\n  }\n\n  getProviderAssetPath(provider = this.getSelectedProvider()) {\n    if (provider === 'codex') return '../assets/codex.png';\n    if (provider === 'antigravity') return '../assets/google-g.svg';\n    return '../assets/claude.png';\n  }`,
    'setup-flow.js getProviderLabel/AssetPath'
  );
  raw = assertReplace(
    raw,
    `    if (mode === 'installing') {\n      btnText.textContent = provider === 'codex' ? 'Installing Codex CLI' : 'Installing Claude Code';`,
    `    if (mode === 'installing') {\n      btnText.textContent = provider === 'codex' ? 'Installing Codex CLI' : (provider === 'antigravity' ? 'Checking Antigravity CLI' : 'Installing Claude Code');`,
    'setup-flow.js _setInstallButtonMode installing'
  );
  raw = assertReplace(
    raw,
    `    btnText.textContent = provider === 'codex' ? 'Install Codex CLI' : 'Install Claude Code';`,
    `    btnText.textContent = provider === 'codex' ? 'Install Codex CLI' : (provider === 'antigravity' ? 'Verify Antigravity CLI' : 'Install Claude Code');`,
    'setup-flow.js _setInstallButtonMode install'
  );
  raw = assertReplace(
    raw,
    `    const subtitle = document.getElementById('auth-provider-subtitle');\n    const claudeBtn = document.getElementById('btn-auth-provider-claude');\n    const codexBtn = document.getElementById('btn-auth-provider-codex');`,
    `    const subtitle = document.getElementById('auth-provider-subtitle');\n    const claudeBtn = document.getElementById('btn-auth-provider-claude');\n    const codexBtn = document.getElementById('btn-auth-provider-codex');\n    const agyBtn = document.getElementById('btn-auth-provider-antigravity');`,
    'setup-flow.js syncAuthScreenUI decl'
  );
  raw = assertReplace(
    raw,
    `    if (headerIcon) {\n      const isCodex = normalized === 'codex';\n      headerIcon.src = this.getProviderAssetPath(normalized);\n      headerIcon.alt = isCodex ? 'ChatGPT Codex' : 'Claude';\n      headerIcon.classList.toggle('codex', isCodex);\n      headerIcon.classList.toggle('claude', !isCodex);\n    }\n    if (headerIconFrame) {\n      headerIconFrame.classList.toggle('codex', normalized === 'codex');\n      headerIconFrame.classList.toggle('claude', normalized === 'claude');\n    }`,
    `    if (headerIcon) {\n      const isCodex = normalized === 'codex';\n      const isAgy = normalized === 'antigravity';\n      headerIcon.src = this.getProviderAssetPath(normalized);\n      headerIcon.alt = this.getProviderLabel(normalized);\n      headerIcon.classList.toggle('codex', isCodex);\n      headerIcon.classList.toggle('antigravity', isAgy);\n      headerIcon.classList.toggle('claude', !isCodex && !isAgy);\n    }\n    if (headerIconFrame) {\n      headerIconFrame.classList.toggle('codex', normalized === 'codex');\n      headerIconFrame.classList.toggle('antigravity', normalized === 'antigravity');\n      headerIconFrame.classList.toggle('claude', normalized === 'claude');\n    }`,
    'setup-flow.js syncAuthScreenUI icon'
  );
  raw = assertReplace(
    raw,
    `    setActiveState(claudeBtn, normalized === 'claude');\n    setActiveState(codexBtn, normalized === 'codex');`,
    `    setActiveState(claudeBtn, normalized === 'claude');\n    setActiveState(codexBtn, normalized === 'codex');\n    setActiveState(agyBtn, normalized === 'antigravity');`,
    'setup-flow.js syncAuthScreenUI setActiveState'
  );
  raw = assertReplace(
    raw,
    `  async getProviderStatus(provider) {\n    const api = electronAPI();\n    if (provider === 'codex') {\n      return api.getCodexCliStatus?.();\n    }\n    return api.getClaudeCliStatus?.();\n  }`,
    `  async getProviderStatus(provider) {\n    const api = electronAPI();\n    if (provider === 'codex') {\n      return api.getCodexCliStatus?.();\n    }\n    if (provider === 'antigravity') {\n      return api.getAgyStatus?.();\n    }\n    return api.getClaudeCliStatus?.();\n  }`,
    'setup-flow.js getProviderStatus'
  );
  raw = assertReplace(
    raw,
    `    if (provider === 'codex') {\n      if (subtitle) subtitle.textContent = 'Codex selected. Install the Codex CLI to continue.';\n      if (helpLink) helpLink.textContent = 'Need to reinstall Codex? Go back to install';\n    } else {\n      if (subtitle) subtitle.textContent = 'Claude selected. Install Claude Code to continue.';\n      if (helpLink) helpLink.textContent = 'Need to reinstall Claude? Go back to install';\n    }`,
    `    if (provider === 'codex') {\n      if (subtitle) subtitle.textContent = 'Codex selected. Install the Codex CLI to continue.';\n      if (helpLink) helpLink.textContent = 'Need to reinstall Codex? Go back to install';\n    } else if (provider === 'antigravity') {\n      if (subtitle) subtitle.textContent = 'Google Antigravity selected. Verify Antigravity CLI (agy) to continue.';\n      if (helpLink) helpLink.textContent = 'Need to check Antigravity CLI? Go back';\n    } else {\n      if (subtitle) subtitle.textContent = 'Claude selected. Install Claude Code to continue.';\n      if (helpLink) helpLink.textContent = 'Need to reinstall Claude? Go back to install';\n    }`,
    'setup-flow.js applyInstallScreenCopy'
  );
  raw = assertReplace(
    raw,
    `    const providerClaudeBtn = document.getElementById('btn-install-provider-claude');\n    const providerCodexBtn = document.getElementById('btn-install-provider-codex');`,
    `    const providerClaudeBtn = document.getElementById('btn-install-provider-claude');\n    const providerCodexBtn = document.getElementById('btn-install-provider-codex');\n    const providerAgyBtn = document.getElementById('btn-install-provider-antigravity');`,
    'setup-flow.js _syncInstallScreenUI decl'
  );
  raw = assertReplace(
    raw,
    `    if (providerCodexBtn) {\n      const active = provider === 'codex';\n      providerCodexBtn.classList.toggle('active', active);\n      providerCodexBtn.setAttribute('aria-pressed', active ? 'true' : 'false');\n    }`,
    `    if (providerCodexBtn) {\n      const active = provider === 'codex';\n      providerCodexBtn.classList.toggle('active', active);\n      providerCodexBtn.setAttribute('aria-pressed', active ? 'true' : 'false');\n    }\n    if (providerAgyBtn) {\n      const active = provider === 'antigravity';\n      providerAgyBtn.classList.toggle('active', active);\n      providerAgyBtn.setAttribute('aria-pressed', active ? 'true' : 'false');\n    }`,
    'setup-flow.js _syncInstallScreenUI active'
  );
  raw = assertReplace(
    raw,
    `    if (status?.installed) {\n      this._setInstallButtonMode('next', provider);\n      if (subtitle) subtitle.textContent = provider === 'codex'\n        ? (status.authenticated\n          ? 'Codex selected. Already signed in — Next takes you straight in.'\n          : 'Codex selected. CLI is installed — continue to sign in.')\n        : 'Claude selected. CLI is installed — continue to sign in.';\n      if (gitBashNotice) gitBashNotice.classList.add('hidden');\n      return;\n    }\n\n    this._setInstallButtonMode('install', provider);\n    if (subtitle) subtitle.textContent = provider === 'codex'\n      ? 'Codex selected. Install the Codex CLI to continue.'\n      : 'Claude selected. Install Claude Code to continue.';`,
    `    if (status?.installed) {\n      this._setInstallButtonMode('next', provider);\n      if (subtitle) {\n        if (provider === 'codex') {\n          subtitle.textContent = status.authenticated\n            ? 'Codex selected. Already signed in — Next takes you straight in.'\n            : 'Codex selected. CLI is installed — continue to sign in.';\n        } else if (provider === 'antigravity') {\n          subtitle.textContent = status.authenticated\n            ? 'Google Antigravity selected. Already signed in — Next takes you straight in.'\n            : 'Google Antigravity CLI is installed — sign in to Antigravity, then continue.';\n        } else {\n          subtitle.textContent = 'Claude selected. CLI is installed — continue to sign in.';\n        }\n      }\n      if (gitBashNotice) gitBashNotice.classList.add('hidden');\n      return;\n    }\n\n    this._setInstallButtonMode('install', provider);\n    if (subtitle) {\n      if (provider === 'codex') subtitle.textContent = 'Codex selected. Install the Codex CLI to continue.';\n      else if (provider === 'antigravity') subtitle.textContent = 'Google Antigravity CLI (agy) was not found. Install Antigravity CLI, then click Retry.';\n      else subtitle.textContent = 'Claude selected. Install Claude Code to continue.';\n    }`,
    'setup-flow.js _updateInstallStepAction'
  );
  raw = assertReplace(
    raw,
    `      if (provider === 'claude') {\n        await this._prepareClaudeCodeInstall(progressFill, progressText);\n      }\n      const installPromise = provider === 'codex'\n        ? this.installCodexCliViaShellOrGo()\n        : this.reinstallClaudeCliViaGo({\n          onProgress: (update) => this.renderClaudeInstallProgress(update, progressFill, progressText),\n        });`,
    `      if (provider === 'antigravity') {\n        throw new Error('Google Antigravity CLI (agy) is not installed or not in PATH. Install Antigravity first, then try again.');\n      }\n      if (provider === 'claude') {\n        await this._prepareClaudeCodeInstall(progressFill, progressText);\n      }\n      const installPromise = provider === 'codex'\n        ? this.installCodexCliViaShellOrGo()\n        : this.reinstallClaudeCliViaGo({\n          onProgress: (update) => this.renderClaudeInstallProgress(update, progressFill, progressText),\n        });`,
    'setup-flow.js installProviderCli antigravity guard'
  );
  raw = assertReplace(
    raw,
    `    if (authenticated) {\n      this._hideAllSetupScreens();\n      await this.routeAfterProviderReady();\n      return;\n    }`,
    `    if (authenticated) {\n      if (provider === 'antigravity') {\n        this.app.setModelProvider?.('antigravity');\n        await this.app.refreshModelOptions?.();\n      }\n      this._hideAllSetupScreens();\n      await this.routeAfterProviderReady();\n      return;\n    }`,
    'setup-flow.js _continueAfterProviderInstall setModelProvider'
  );
  raw = assertReplace(
    raw,
    `    if (selectedProvider === 'codex') {\n      await this.openCodexBrowserLogin();\n      return;\n    }\n    await this.openLoginTerminal(selectedProvider);`,
    `    if (selectedProvider === 'codex') {\n      await this.openCodexBrowserLogin();\n      return;\n    }\n    if (selectedProvider === 'antigravity') {\n      const statusEl = document.getElementById('auth-recheck-status');\n      if (statusEl) {\n        statusEl.textContent = 'Sign in with Google Antigravity CLI (run "agy" in a terminal), then click Check Again.';\n        statusEl.classList.remove('hidden');\n      }\n      return;\n    }\n    await this.openLoginTerminal(selectedProvider);`,
    'setup-flow.js openProviderLogin antigravity'
  );

  writeOut(rootDir, 'src/js/setup-flow.js', raw, true);
}

function patchStylesCss(rootDir) {
  let raw = readNorm(rootDir, 'src/styles.css');
  if (raw.includes('.agy-usage-indicator')) return;
  raw += `\n.agy-usage-indicator{position:relative;display:inline-flex;align-items:center}\n.agy-usage-indicator.hidden{display:none}\n.agy-usage-button{display:inline-flex;align-items:center;gap:5px;height:26px;padding:0 8px;border-radius:999px;border:1px solid rgba(255,255,255,.12);background:rgba(255,255,255,.04);color:var(--text-secondary);font-size:11px;font-weight:600;cursor:pointer}\n.agy-usage-popover{position:absolute;right:0;bottom:calc(100% + 8px);width:250px;padding:10px 12px;border-radius:10px;background:rgba(24,24,28,.96);border:1px solid rgba(255,255,255,.12);box-shadow:0 12px 32px rgba(0,0,0,.45);display:none;z-index:200}\n.agy-usage-indicator.is-open .agy-usage-popover{display:block}\n.agy-usage-header{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;font-size:12px;font-weight:600}\n.agy-usage-refresh{background:none;border:none;color:var(--text-secondary);cursor:pointer;font-size:13px}\n.agy-usage-refresh.is-spinning{animation:spin .8s linear infinite}\n.agy-usage-group{margin-top:6px}\n.agy-usage-group-title{font-size:11px;font-weight:600;opacity:.75;margin-bottom:4px}\n.agy-usage-row{display:flex;align-items:center;justify-content:space-between;font-size:11px;padding:3px 0}\n.agy-usage-row-right{display:inline-flex;align-items:center;gap:5px}\n.agy-usage-reset{font-size:10px;opacity:.6}\n.agy-usage-empty{font-size:11px;opacity:.75}\n`;
  writeOut(rootDir, 'src/styles.css', raw, true);
}

function verifySyntax(rootDir) {
  const files = [
    'main.min.js',
    'preload.js',
    'lib/claude-manager.js',
    'lib/updates.js',
    'src/app.js',
    'src/js/models/model-catalog.js',
    'src/js/setup-flow.js',
    'src/js/message-sender.js',
    'src/js/message-handler.js',
    'src/js/composer/composer-dropdowns.js',
    'src/js/composer/composer-footer.js',
    'src/js/ui/provider-marks.js',
    'src/js/ui/agy-usage.js',
  ];
  for (const rel of files) {
    const full = path.join(rootDir, rel);
    if (!fs.existsSync(full)) continue;
    const res = spawnSync(process.execPath, ['--check', full], { stdio: 'inherit' });
    if (res.status !== 0) {
      throw new Error(`Syntax check failed: ${rel}`);
    }
  }
}

export function applyAllPatches(extractDir) {
  patchClaudeManager(extractDir);
  patchUpdatesJs(extractDir);
  patchMainMinJs(extractDir);
  patchPreloadJs(extractDir);
  patchModelCatalog(extractDir);
  patchProviderMarks(extractDir);
  patchComposerDropdowns(extractDir);
  patchComposerFooter(extractDir);
  patchMessageSender(extractDir);
  patchMessageHandler(extractDir);
  patchAppJs(extractDir);
  patchIndexHtml(extractDir);
  patchSetupFlow(extractDir);
  patchStylesCss(extractDir);
  writeOut(extractDir, 'src/js/ui/agy-usage.js', AGY_USAGE_SOURCE, true);
  verifySyntax(extractDir);
}

async function run() {
  const liveAsar = resolveAsarPath();
  if (!fs.existsSync(liveAsar)) {
    throw new Error(`Ropilot Studio app.asar not found at: ${liveAsar}`);
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ropilot-antigravity-asar-'));
  try {
    const extractDir = path.join(tmpDir, 'app');
    asar.extractAll(liveAsar, extractDir);

    const isStock = !readNorm(extractDir, 'main.min.js').includes('get-agy-status');
    const backupAsar = `${liveAsar}.bak`;
    const metaPath = `${liveAsar}.bak.meta.json`;
    if (isStock || !fs.existsSync(backupAsar)) {
      fs.copyFileSync(liveAsar, backupAsar);
      fs.writeFileSync(metaPath, JSON.stringify({ sha256: sha256File(liveAsar), savedAt: new Date().toISOString() }, null, 2));
    }

    applyAllPatches(extractDir);

    const stagedAsar = path.join(path.dirname(liveAsar), `app.asar.tmp.${process.pid}`);
    await asar.createPackage(extractDir, stagedAsar);
    fs.renameSync(stagedAsar, liveAsar);
    console.log('RopilotAntigravity app.asar patched cleanly.');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]?.replace(/\\/g, '/')}` || process.argv[1]?.endsWith('patch_asar.mjs')) {
  run().catch((err) => {
    console.error(err?.stack || String(err));
    process.exit(1);
  });
}
