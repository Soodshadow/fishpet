// ============================================================
//  打包成 Windows 便携版
//
//  不用 electron-builder：它要额外下载 winCodeSign / nsis，
//  这台机器到 GitHub 的下载经常超时。直接复用已装好的 electron dist，
//  把应用目录塞进 resources/app 即可，零网络依赖。
//
//  用法：
//    node build-portable.js                   干净包
//    node build-portable.js --with-settings   带上自己的配置（含 API Key，勿分发）
//
//  产物：D:\fishpet\release\小鱼桌宠\
// ============================================================
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const DIST = path.join(ROOT, 'desktop', 'node_modules', 'electron', 'dist');
const RELEASE = path.join(ROOT, 'release');
const OUT = path.join(RELEASE, '小鱼桌宠');
const STAGE = path.join(RELEASE, '.staging');     // 先建在临时目录，成功后再换
const EXE_NAME = '小鱼桌宠.exe';

// ★ 只在第一层跳过是不够的：递归时必须继续生效，
//   否则 shared/pet/node_modules 或子目录里的 settings.json 会被打进包（可能带 Key）。
const SKIP_DIRS = new Set(['node_modules', '.git', 'release', 'docs']);
const SKIP_FILES = new Set(['settings.json', 'package-lock.json', 'out.log', 'err.log']);

// 保留的 Chromium 语言包，其余删掉（省约 45MB）
const KEEP_LOCALES = new Set(['zh-CN.pak', 'zh-TW.pak', 'en-US.pak']);

// 明确删掉的大文件（用不到，删前已确认宠物只用 WebGL + 视频解码）
const DROP_FILES = new Set(['dxcompiler.dll']);

function rmrf(p) {
  if (fs.existsSync(p)) fs.rmSync(p, { recursive: true, force: true });
}

function copyDir(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  for (const name of fs.readdirSync(src)) {
    if (SKIP_DIRS.has(name)) continue;          // 任意层级都跳过
    const s = path.join(src, name);
    const d = path.join(dst, name);
    const st = fs.statSync(s);
    if (st.isDirectory()) copyDir(s, d);
    else if (!SKIP_FILES.has(name)) fs.copyFileSync(s, d);
  }
}

/**
 * 目标 exe 是否正被占用。
 * 不用 tasklist：中文进程名经 UTF-8 解码是乱码，includes 匹配不上（实测漏判）。
 * 改成直接试开 exe —— Windows 下运行中的 exe 无法以 r+ 打开。
 */
function isRunning() {
  const exe = path.join(OUT, EXE_NAME);
  if (!fs.existsSync(exe)) return false;
  try {
    const fd = fs.openSync(exe, 'r+');
    fs.closeSync(fd);
    return false;
  } catch (e) {
    return e.code === 'EPERM' || e.code === 'EBUSY' || e.code === 'EACCES';
  }
}

function main() {
  if (!fs.existsSync(DIST)) {
    console.error('找不到 electron 运行时:', DIST);
    console.error('先在 desktop/ 目录执行 npm install');
    process.exit(1);
  }

  // --force：确认进程已退出但 Windows 还没释放文件句柄时用（杀毒软件/延迟释放）
  if (!process.argv.includes('--force') && isRunning()) {
    console.error('');
    console.error('  「' + EXE_NAME + '」正在运行，先退出它再打包。');
    console.error('  直接覆盖运行中的目录会删坏正在用的那一个。');
    console.error('');
    process.exit(1);
  }

  console.log('清理临时目录…');
  rmrf(STAGE);
  fs.mkdirSync(STAGE, { recursive: true });

  console.log('复制 Electron 运行时…');
  copyDir(DIST, STAGE);

  console.log('精简体积…');
  const loc = path.join(STAGE, 'locales');
  if (fs.existsSync(loc)) {
    for (const f of fs.readdirSync(loc)) {
      if (!KEEP_LOCALES.has(f)) fs.rmSync(path.join(loc, f), { force: true });
    }
  }
  for (const f of DROP_FILES) {
    const p = path.join(STAGE, f);
    if (fs.existsSync(p)) fs.rmSync(p, { force: true });
  }

  console.log('组装应用…');
  const APP = path.join(STAGE, 'resources', 'app');
  fs.mkdirSync(APP, { recursive: true });
  copyDir(path.join(ROOT, 'desktop'), path.join(APP, 'desktop'));
  copyDir(path.join(ROOT, 'shared'), path.join(APP, 'shared'));

  const pkg = {
    name: 'fishpet',
    productName: '小鱼桌宠',
    version: require('./desktop/package.json').version || '0.1.0',
    description: '桌面宠物小鱼',
    main: 'desktop/main.js',
  };
  fs.writeFileSync(path.join(APP, 'package.json'), JSON.stringify(pkg, null, 2), 'utf8');

  const defApp = path.join(STAGE, 'resources', 'default_app.asar');
  if (fs.existsSync(defApp)) fs.rmSync(defApp, { force: true });

  const withSettings = process.argv.includes('--with-settings');
  if (withSettings) {
    const srcSettings = path.join(ROOT, 'desktop', 'settings.json');
    if (fs.existsSync(srcSettings)) {
      fs.copyFileSync(srcSettings, path.join(APP, 'desktop', 'settings.default.json'));
      console.log('');
      console.log('  ⚠ 已把你的配置（含 API Key）打进包内');
      console.log('    settings.default.json —— 这个包只能自己用，不要发给别人');
      console.log('');
    }
  }

  const srcExe = path.join(STAGE, 'electron.exe');
  if (fs.existsSync(srcExe)) fs.renameSync(srcExe, path.join(STAGE, EXE_NAME));

  // 原子替换：先备份旧的，成功了再删
  const backup = path.join(RELEASE, '.old-' + Date.now());
  if (fs.existsSync(OUT)) fs.renameSync(OUT, backup);
  fs.renameSync(STAGE, OUT);
  rmrf(backup);

  // 体积统计
  let files = 0, bytes = 0;
  (function walk(p) {
    for (const n of fs.readdirSync(p)) {
      const f = path.join(p, n);
      const st = fs.statSync(f);
      if (st.isDirectory()) walk(f);
      else { files++; bytes += st.size; }
    }
  })(OUT);

  console.log('');
  console.log('完成');
  console.log('  目录 :', OUT);
  console.log('  程序 :', path.join(OUT, EXE_NAME));
  console.log('  文件 :', files, '个体积约', (bytes / 1024 / 1024).toFixed(0), 'MB');
}

main();
