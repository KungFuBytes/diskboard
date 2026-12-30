/**
 * 由 assets/icon.svg 和 assets/icon-small.svg 生成 Windows 多分辨率图标 assets/AppIcon.ico。
 * 用无头 Chrome/Edge 渲染 16..256px 透明 PNG，再按标准 PNG-in-ICO 二进制结构直接打包。
 * 用法：bun run icon
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { withChrome } from "./lib/chrome";

const root = join(import.meta.dir, "..");
const svg = (name: string) => "data:image/svg+xml;base64," + readFileSync(join(root, "assets", name)).toString("base64");
const big = svg("icon.svg");
const small = svg("icon-small.svg");

const SIZES = [16, 24, 32, 48, 64, 128, 256];

function encodeIco(frames: Array<{ size: number; png: Buffer }>): Buffer {
  const count = frames.length;
  const headerSize = 6 + count * 16;
  const totalSize = headerSize + frames.reduce((s, f) => s + f.png.length, 0);
  const out = Buffer.alloc(totalSize);

  // ICONDIR (6 bytes)
  out.writeUInt16LE(0, 0); // reserved
  out.writeUInt16LE(1, 2); // type = 1 (ICO)
  out.writeUInt16LE(count, 4);

  let offset = headerSize;
  frames.forEach((f, i) => {
    const entry = 6 + i * 16;
    out.writeUInt8(f.size >= 256 ? 0 : f.size, entry + 0); // width (0 = 256)
    out.writeUInt8(f.size >= 256 ? 0 : f.size, entry + 1); // height (0 = 256)
    out.writeUInt8(0, entry + 2); // palette count
    out.writeUInt8(0, entry + 3); // reserved
    out.writeUInt16LE(1, entry + 4); // color planes
    out.writeUInt16LE(32, entry + 6); // bits per pixel
    out.writeUInt32LE(f.png.length, entry + 8); // bytes in resource
    out.writeUInt32LE(offset, entry + 12); // image offset
    f.png.copy(out, offset);
    offset += f.png.length;
  });

  return out;
}

const frames: Array<{ size: number; png: Buffer }> = [];

await withChrome(async (send) => {
  await send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
  for (const px of SIZES) {
    const html = `<html><body style="margin:0;background:transparent"><img src="${px <= 32 ? small : big}" width="${px}" height="${px}" style="display:block"></body></html>`;
    await send("Emulation.setDeviceMetricsOverride", { width: px, height: px, deviceScaleFactor: 1, mobile: false });
    await send("Page.navigate", { url: "data:text/html;base64," + Buffer.from(html).toString("base64") });
    await Bun.sleep(250);
    const { data } = await send("Page.captureScreenshot", { format: "png" });
    frames.push({ size: px, png: Buffer.from(data, "base64") });
  }
});

const out = join(root, "assets", "AppIcon.ico");
writeFileSync(out, encodeIco(frames));
console.log(`已生成 ${out}（含 ${SIZES.join("/")}px）`);
