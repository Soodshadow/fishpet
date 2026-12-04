// ============================================================
//  系统 TTS（Windows SAPI）
//
//  用 PowerShell 调 System.Speech。文本走 Base64 传进去，
//  避免中文、引号、换行在命令行里被拆坏。
//
//  不排队：新的一句直接掐掉上一句，桌宠说话不宜叠着念。
//
//  音色：可指定 voiceName；留空则自动挑第一个中文语音。
// ============================================================
const { execFile, execFileSync } = require('child_process');

let current = null;   // 当前还在念的进程

function killCurrent() {
  if (current) {
    try { current.kill(); } catch (e) {}
    current = null;
  }
}

// SAPI 的 Rate 是 -10..10，界面上是 0.6..1.6，映射一下
function toRate(r) {
  const v = Number(r) || 1;
  return Math.max(-6, Math.min(6, Math.round((v - 1) * 10)));
}

// ------------------------------------------------------------
//  枚举系统已安装的语音
// ------------------------------------------------------------

const LIST_PS = [
  '[Console]::OutputEncoding = [Text.Encoding]::UTF8;',
  'Add-Type -AssemblyName System.Speech;',
  '$sp = New-Object System.Speech.Synthesis.SpeechSynthesizer;',
  '$sp.GetInstalledVoices() | ForEach-Object {',
  '  $i = $_.VoiceInfo;',
  '  Write-Output ($i.Name + "|" + $i.Culture.Name + "|" + $i.Gender);',
  '};',
  '$sp.Dispose();',
].join(' ');

let voicesCache = null;
let voicesAt = 0;

/**
 * 取系统语音列表。
 * @param {boolean} force 忽略缓存（用户装完语音包后刷新用）
 * @returns {Array<{name:string,culture:string,gender:string,label:string}>}
 */
function listVoices(force) {
  if (process.platform !== 'win32') return [];
  const now = Date.now();
  if (!force && voicesCache && now - voicesAt < 60000) return voicesCache;

  try {
    const out = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', LIST_PS],
      { windowsHide: true, timeout: 15000, encoding: 'utf8' }
    );
    const list = String(out || '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const [name, culture, gender] = l.split('|');
        const zh = /^zh/.test(culture || '');
        const g = gender === 'Female' ? '女' : gender === 'Male' ? '男' : '';
        return {
          name: name || '',
          culture: culture || '',
          gender: gender || '',
          label: [name, zh ? '中文' : culture, g].filter(Boolean).join(' · '),
        };
      })
      .filter((v) => v.name);

    // 中文排前面
    list.sort((a, b) => {
      const az = /^zh/.test(a.culture) ? 0 : 1;
      const bz = /^zh/.test(b.culture) ? 0 : 1;
      return az - bz || a.name.localeCompare(b.name);
    });

    voicesCache = list;
    voicesAt = now;
    return list;
  } catch (e) {
    console.error('[tts] 枚举语音失败:', e.message);
    return voicesCache || [];
  }
}

/**
 * @param {string} text
 * @param {number} rate    0.6 ~ 1.6
 * @param {number} volume  0 ~ 1
 * @param {string} voice   语音名（留空自动选中文）
 */
function speak(text, rate, volume, voice) {
  const s = String(text || '').trim();
  if (!s) return;
  const vol = Math.max(0, Math.min(100, Math.round((volume === undefined ? 1 : volume) * 100)));
  if (vol <= 0) return;      // 音量 0 就别起进程了

  if (process.platform !== 'win32') {
    // 其它平台先不处理
    return;
  }

  killCurrent();

  const b64 = Buffer.from(s, 'utf8').toString('base64');
  const r = toRate(rate);
  const wantVoice = String(voice || '').trim();

  // 单引号在 PowerShell 里要转义成两个单引号
  const voiceLit = wantVoice.replace(/'/g, "''");

  const ps = [
    'Add-Type -AssemblyName System.Speech;',
    '$sp = New-Object System.Speech.Synthesis.SpeechSynthesizer;',
    '$sp.Rate = ' + r + ';',
    '$sp.Volume = ' + vol + ';',
    'try {',
    wantVoice
      ? "  $sp.SelectVoice('" + voiceLit + "');"
      // 没指定就挑第一个中文
      : '  $cv = $sp.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like "zh*" } | Select-Object -First 1; if ($cv) { $sp.SelectVoice($cv.VoiceInfo.Name) };',
    '} catch {};',
    "$t = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('" + b64 + "'));",
    '$sp.Speak($t);',
    '$sp.Dispose();',
  ].join(' ');

  try {
    // 必须在回调里比对「是不是我自己」，否则连续两句时
    // 旧进程的回调会把新进程的引用清掉，之后再也杀不掉，声音会叠着念
    const proc = execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps],
      { windowsHide: true },
      (err) => {
        if (err && err.killed !== true && err.code !== null) {
          console.error('[tts]', String(err.message).slice(0, 120));
        }
        if (current === proc) current = null;
      }
    );
    current = proc;
  } catch (e) {
    console.error('[tts] 启动失败:', e.message);
  }
}

function stop() { killCurrent(); }

module.exports = { speak, stop, listVoices };
