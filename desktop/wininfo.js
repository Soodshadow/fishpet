// ============================================================
//  前台窗口信息（Windows）
//
//  只取两样：进程名 + 窗口标题。用来给她一点「主人现在在干嘛」的上下文。
//  不读窗口内容、不截屏、不做 OCR。
//
//  ★ 两个坑：
//    1. PowerShell 脚本必须用 -EncodedCommand 传（Base64/UTF-16LE）。
//       脚本里含 C# here-string（@" ... "@），拼成一行会破坏语法。
//    2. Add-Type 每次新进程都要重新编译 C#，要 3~6 秒。
//       所以第一次编译成 DLL 缓存到临时目录，之后 -Path 加载，约 300~500ms。
// ============================================================
const { execFile } = require('child_process');
const os = require('os');
const path = require('path');

const CACHE_MS = 8000;
let cache = { at: 0, value: null };
let inflight = null;

const DLL = path.join(os.tmpdir(), 'fishpet-fginfo.dll').replace(/\\/g, '\\\\');

const PS_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [Text.Encoding]::UTF8

$src = @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class FGInfo {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetWindowText(IntPtr h, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
}
"@

$dll = "${DLL}"
if (-not (Test-Path $dll)) {
  try { Add-Type -TypeDefinition $src -OutputAssembly $dll | Out-Null } catch {}
}
try { Add-Type -Path $dll } catch { Add-Type -TypeDefinition $src }

$h = [FGInfo]::GetForegroundWindow()
if ($h -eq [IntPtr]::Zero) { Write-Output "NONE" ; return }

$sb = New-Object System.Text.StringBuilder 512
[void][FGInfo]::GetWindowText($h, $sb, 512)
$winTitle = $sb.ToString()

$procId = 0
[void][FGInfo]::GetWindowThreadProcessId($h, [ref]$procId)
$pn = ''
$p = Get-Process -Id $procId -ErrorAction SilentlyContinue
if ($p) { $pn = $p.ProcessName }

Write-Output ($pn + [char]9 + $winTitle)
`;

const ENCODED = Buffer.from(PS_SCRIPT, 'utf16le').toString('base64');

function query() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') { resolve(null); return; }
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', ENCODED],
      { windowsHide: true, timeout: 9000, encoding: 'utf8', maxBuffer: 1024 * 128 },
      (err, stdout) => {
        if (err) { resolve(null); return; }
        const line = String(stdout || '').replace(/\r/g, '').trim();
        if (!line || line === 'NONE') { resolve(null); return; }
        const i = line.indexOf('\t');
        const proc = i >= 0 ? line.slice(0, i) : '';
        const title = i >= 0 ? line.slice(i + 1) : line;
        resolve({ processName: proc.trim(), title: title.trim() });
      }
    );
  });
}

/**
 * 取前台窗口。会过滤掉桌宠自己的窗口（否则她只会看到「和小鱼说话」）。
 * @returns {Promise<{processName:string,title:string}|null>}
 */
async function getForeground() {
  const now = Date.now();
  if (now - cache.at < CACHE_MS) return cache.value;
  if (inflight) return inflight;

  inflight = (async () => {
    const r = await query();
    inflight = null;
    if (!r) { cache = { at: Date.now(), value: null }; return null; }
    // 只排除我们自己的三个窗口（标题都带「小鱼」）。
    // 别按进程名过滤 —— 用户的正经程序也可能是 electron，误伤过一次。
    const self = /小鱼|和小鱼说话/.test(r.title || '');
    const val = (self || !r.title) ? null : r;
    cache = { at: Date.now(), value: val };
    return val;
  })();

  return inflight;
}

/** 给 prompt 用的一句话描述 */
async function describe() {
  const fg = await getForeground();
  if (!fg) return '';
  const t = fg.title.length > 60 ? fg.title.slice(0, 60) + '…' : fg.title;
  return `${fg.processName}：${t}`;
}

module.exports = { getForeground, describe };
