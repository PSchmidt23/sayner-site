// Getting a chosen photo ready: when it was taken, and three upright JPEGs.
// Drawing it anew leaves the place and every other detail behind. Same sizes
// as the iPhone app.

const SIZES = [["full", 2048, .8], ["med", 1300, .75], ["thumb", 640, .7]];

export async function prepare(file) {
  const picture = await open(file);
  try {
    const made = { takenAt: await takenAt(file) };
    for (const [name, longest, quality] of SIZES) {
      const scale = Math.min(1, longest / Math.max(picture.width, picture.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(picture.width * scale));
      canvas.height = Math.max(1, Math.round(picture.height * scale));
      const pen = canvas.getContext("2d");
      // See-through pictures would turn black.
      pen.fillStyle = "#fff";
      pen.fillRect(0, 0, canvas.width, canvas.height);
      pen.imageSmoothingQuality = "high";
      pen.drawImage(picture, 0, 0, canvas.width, canvas.height);
      made[name] = await new Promise((done, fail) => canvas.toBlob((blob) => blob ? done(blob) : fail(new Error("no picture")), "image/jpeg", quality));
      if (name === "full") { made.width = canvas.width; made.height = canvas.height; }
      canvas.width = canvas.height = 0;
    }
    const print = new Uint8Array(await crypto.subtle.digest("SHA-256", await made.full.arrayBuffer()));
    made.hash = [...print].map((byte) => byte.toString(16).padStart(2, "0")).join("");
    return made;
  } finally { picture.close?.(); }
}

/** Throws if this browser can't show it, as with many HEIC files. */
async function open(file) {
  try { return await createImageBitmap(file, { imageOrientation: "from-image" }); } catch { /* Some only manage it as a picture. */ }
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally { URL.revokeObjectURL(url); }
}

/** From the camera's own note in a JPEG. Null if there's none: the file's
    date is often just the day it was copied. */
export async function takenAt(file) {
  try { return readDate(new DataView(await file.slice(0, 256 * 1024).arrayBuffer())); } catch { return null; }
}

export function readDate(view) {
  if (view.getUint16(0) !== 0xffd8) return null;
  let at = 2;
  while (at + 4 < view.byteLength) {
    const mark = view.getUint16(at), length = view.getUint16(at + 2);
    if (mark === 0xffe1 && view.getUint32(at + 4) === 0x45786966) return dateIn(view, at + 10);
    if ((mark & 0xff00) !== 0xff00 || mark === 0xffda) return null;
    at += 2 + length;
  }
  return null;
}

function dateIn(view, start) {
  const little = view.getUint16(start) === 0x4949;
  const short = (at) => view.getUint16(at, little), long = (at) => view.getUint32(at, little);
  const find = (table, tag) => {
    for (let i = 0, count = short(table); i < count; i++) if (short(table + 2 + i * 12) === tag) return table + 2 + i * 12;
    return null;
  };
  const text = (entry) => {
    const at = start + long(entry + 8);
    return Array.from({ length: 19 }, (_, i) => String.fromCharCode(view.getUint8(at + i))).join("");
  };
  const first = start + long(start + 4);
  const more = find(first, 0x8769);
  const entry = (more && find(start + long(more + 8), 0x9003)) ?? find(first, 0x0132);
  const parts = entry && /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)$/.exec(text(entry));
  if (!parts || +parts[1] < 1800) return null;
  const [, year, month, day, hour, minute, second] = parts.map(Number);
  const date = new Date(year, month - 1, day, hour, minute, second);
  return date.getMonth() === month - 1 && date <= new Date(Date.now() + 86_400_000) ? date : null;
}
