// Getting chosen photos ready: when they were taken, and three upright JPEGs.
// Drawing it anew leaves the place and every other detail behind. Same sizes
// as the iPhone app.

const SIZES = [["full", 2048, .8], ["med", 1300, .75], ["thumb", 640, .7]];

export async function prepare(file) {
  const picture = await open(file);
  try {
    const made = {};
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

/** When the camera says it was taken. Null if it doesn't: the file's date is
    often just the day it was copied, and then someone has to be asked. */
export async function takenAt(file) {
  // In a HEIC file the note can be anywhere.
  const isAnywhere = /hei[cf]/i.test(file.type + file.name);
  try { return readDate(new DataView(await (isAnywhere ? file : file.slice(0, 256 * 1024)).arrayBuffer())); } catch { return null; }
}

export function readDate(view) {
  const start = view.getUint16(0) === 0xffd8 ? inJPEG(view) : inOther(view);
  return start === null ? null : dateIn(view, start);
}

const isNote = (view, at) => at + 8 < view.byteLength && [0x49492a00, 0x4d4d002a].includes(view.getUint32(at));

function inJPEG(view) {
  let at = 2;
  while (at + 4 < view.byteLength) {
    const mark = view.getUint16(at), length = view.getUint16(at + 2);
    if (mark === 0xffe1 && view.getUint32(at + 4) === 0x45786966) return at + 10;
    if ((mark & 0xff00) !== 0xff00 || mark === 0xffda) return null;
    at += 2 + length;
  }
  return null;
}

/** PNG and HEIC: after "eXIf", or "Exif" and two zeros. */
function inOther(view) {
  for (let at = 0; at + 12 < view.byteLength; at++) {
    if (view.getUint8(at) === 0x65 && view.getUint32(at) === 0x65584966 && isNote(view, at + 4)) return at + 4;
    if (view.getUint8(at) === 0x45 && view.getUint32(at) === 0x45786966 && view.getUint16(at + 4) === 0 && isNote(view, at + 6)) return at + 6;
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
  // Only the camera's own date (0x9003). The other one is the day of a scan,
  // or of the last change.
  const more = find(start + long(start + 4), 0x8769), entry = more && find(start + long(more + 8), 0x9003);
  const parts = entry && /^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)$/.exec(text(entry));
  if (!parts || +parts[1] < 1800) return null;
  const [, year, month, day, hour, minute, second] = parts.map(Number);
  const date = new Date(year, month - 1, day, hour, minute, second);
  return date.getMonth() === month - 1 && date <= new Date(Date.now() + 86_400_000) ? date : null;
}

// MARK: - Which photos go in one post

export const plain = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** Chosen photos as posts of at most 500, in the order they were taken: the
    server hands out no more than 1,000 photos of one post. `photos` are
    { file, taken }, `day` is for those without a date. They show under the
    first day of their post, so it has to be theirs. */
export function inPosts(photos, day, most = 500) {
  const dated = photos.filter((one) => one.taken).sort((a, b) => a.taken - b.taken), rest = photos.filter((one) => !one.taken);
  const isOne = photos.length <= most && dated.length > 0 && plain(dated[0].taken) === day;
  const posts = [];
  for (const some of isOne ? [[...dated, ...rest]] : [dated, rest]) {
    for (let i = 0; i < some.length; i += most) posts.push({ photos: some.slice(i, i + most), day });
  }
  return posts;
}

/** The first and last day of a post with these photos in it. */
export function daysOf(photos, day) {
  const all = photos.map((one) => one.taken ? plain(one.taken) : day).sort();
  return { entry_date: all[0], end_date: all.at(-1) === all[0] ? null : all.at(-1) };
}
