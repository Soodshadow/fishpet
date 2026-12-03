// ============================================================
//  屏幕捕获
//
//  用 desktopCapturer 取整屏缩略图（按物理分辨率），再按框选裁剪。
//  必须在显示框选遮罩「之前」截，否则会把遮罩自己拍进去。
// ============================================================
const { desktopCapturer, screen } = require('electron');

/** 抓指定显示器的完整画面，返回 NativeImage */
async function grabDisplay(display) {
  const d = display || screen.getPrimaryDisplay();
  const sf = d.scaleFactor || 1;
  const w = Math.max(1, Math.round(d.size.width * sf));
  const h = Math.max(1, Math.round(d.size.height * sf));

  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: w, height: h },
    fetchWindowIcons: false,
  });

  // 按 display_id 精确匹配。匹配不上宁可报错，
  // 也别静默拿 sources[0] —— 副屏框选会裁到主屏内容，出的错图比报错更难查。
  const src = sources.find(s => String(s.display_id) === String(d.id));
  if (!src) {
    throw new Error(`找不到显示器 ${d.id} 的画面（可用 ${sources.map(s => s.display_id).join(',')}）`);
  }

  return { image: src.thumbnail, display: d, scale: sf };
}

/**
 * 按 DIP 矩形裁剪。
 * @param {NativeImage} img
 * @param {{x:number,y:number,width:number,height:number}} rect 相对该显示器的 DIP 坐标
 * @param {number} scale scaleFactor
 */
function cropDip(img, rect, scale) {
  const s = scale || 1;
  const sz = img.getSize();
  let x = Math.round(rect.x * s);
  let y = Math.round(rect.y * s);
  let w = Math.round(rect.width * s);
  let h = Math.round(rect.height * s);

  // 夹在图像范围内
  x = Math.max(0, Math.min(sz.width - 1, x));
  y = Math.max(0, Math.min(sz.height - 1, y));
  w = Math.max(1, Math.min(sz.width - x, w));
  h = Math.max(1, Math.min(sz.height - y, h));

  return img.crop({ x, y, width: w, height: h });
}

module.exports = { grabDisplay, cropDip };
