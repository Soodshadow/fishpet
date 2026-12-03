// ============================================================
//  系统 TTS（Windows SAPI）
//
//  用 PowerShell 调 System.Speech。文本走 Base64 传进去，
//  避免中文、引号、换行在命令行里被拆坏。
//
//  不排队：新的一句直接掐掉上一句，桌宠说话不宜叠着念。
// ============================================================
const { execFile } = require('child_process');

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

/**
 * @param {string} text
 * @param {number} rate  0.6 ~ 1.6
 */
function speak(text, rate, volume) {
  const s = String(text || '').trim();
  if (!s) return;
  const vol = Math.max(0, Math.min(100, Math.round((volume === undefined ? 1 : volume) * 100)));
  if (vol <= 0) return;      // 音量 0 就别起进程了

  if (process.platform !== 'win32') {
    // 其它平台先不处理，P5 之后再补
    return;
  }

  killCurrent();

  const b64 = Buffer.from(s, 'utf8').toString('base64');
  const r = toRate(rate);

  const ps = [
    'Add-Type -AssemblyName System.Speech;',
    '$sp = New-Object System.Speech.Synthesis.SpeechSynthesizer;',
    '$sp.Rate = ' + r + ';',
    '$sp.Volume = ' + vol + ';',
    // 优先挑中文声音，没有就用默认
    'try {',
    '  $cv = $sp.GetInstalledVoices() | Where-Object { $_.VoiceInfo.Culture.Name -like "zh*" } | Select-Object -First 1;',
    '  if ($cv) { $sp.SelectVoice($cv.VoiceInfo.Name) }',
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

module.exports = { speak, stop };
