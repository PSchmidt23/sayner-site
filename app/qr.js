// A QR code for an invitation link, drawn here: nothing is sent anywhere.
// One size is enough (version 3, medium correction): 29 squares across, for
// up to 42 letters.
const SIZE = 29, DATA = 44, CHECK = 26;

/** Multiplying in the numbers QR codes calculate with. */
function times(a, b) {
  let sum = 0;
  for (let bit = 7; bit >= 0; bit--) sum = (sum << 1) ^ ((sum >> 7) * 0x11d) ^ (((b >> bit) & 1) * a);
  return sum;
}

/** The text with what a camera needs to put it right if a part can't be read. */
export function codewords(text) {
  const bytes = [...new TextEncoder().encode(text)];
  if (bytes.length > 42) throw new Error("too long for this code");
  const bits = [];
  const put = (value, count) => { for (let i = count - 1; i >= 0; i--) bits.push((value >> i) & 1); };
  put(4, 4);
  put(bytes.length, 8);
  for (const byte of bytes) put(byte, 8);
  put(0, Math.min(4, DATA * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let pad = 0xec; data.length < DATA; pad ^= 0xec ^ 0x11) data.push(pad);

  const divisor = new Array(CHECK - 1).fill(0).concat(1);
  for (let i = 0, root = 1; i < CHECK; i++, root = times(root, 2)) {
    for (let j = 0; j < CHECK; j++) divisor[j] = times(divisor[j], root) ^ (divisor[j + 1] ?? 0);
  }
  const check = new Array(CHECK).fill(0);
  for (const byte of data) {
    const factor = byte ^ check.shift();
    check.push(0);
    for (let i = 0; i < CHECK; i++) check[i] ^= times(divisor[i], factor);
  }
  return [...data, ...check];
}

const MASKS = [
  (x, y) => (x + y) % 2, (x, y) => y % 2, (x) => x % 3, (x, y) => (x + y) % 3,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2, (x, y) => (x * y) % 2 + (x * y) % 3,
  (x, y) => ((x * y) % 2 + (x * y) % 3) % 2, (x, y) => ((x + y) % 2 + (x * y) % 3) % 2,
];

/** Rows of true (dark) and false. */
export function squares(text) {
  const words = codewords(text);
  const grid = Array.from({ length: SIZE }, () => new Array(SIZE).fill(false));
  const fixed = Array.from({ length: SIZE }, () => new Array(SIZE).fill(false));
  const set = (x, y, dark) => { if (grid[y]?.[x] !== undefined) { grid[y][x] = dark; fixed[y][x] = true; } };

  for (let i = 0; i < SIZE; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  for (const [cx, cy] of [[3, 3], [SIZE - 4, 3], [3, SIZE - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const ring = Math.max(Math.abs(dx), Math.abs(dy));
      set(cx + dx, cy + dy, ring !== 2 && ring !== 4);
    }
  }
  for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(22 + dx, 22 + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);

  const format = (mask) => {
    let rest = mask;
    for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >> 9) * 0x537);
    const bits = ((mask << 10) | rest) ^ 0x5412, bit = (i) => ((bits >> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(SIZE - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, SIZE - 15 + i, bit(i));
    set(8, SIZE - 8, true);
  };
  format(0);

  // Up and down in pairs of columns, from the right.
  let at = 0;
  for (let right = SIZE - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < SIZE; step++) for (const x of [right, right - 1]) {
      const y = ((right + 1) & 2) === 0 ? SIZE - 1 - step : step;
      if (fixed[y][x]) continue;
      grid[y][x] = at < words.length * 8 && ((words[at >> 3] >> (7 - (at & 7))) & 1) === 1;
      at += 1;
    }
  }

  const flip = (mask) => { for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) if (!fixed[y][x] && MASKS[mask](x, y) === 0) grid[y][x] = !grid[y][x]; };
  let best = 0, least = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    flip(mask); format(mask);
    const now = trouble(grid);
    if (now < least) { best = mask; least = now; }
    flip(mask);
  }
  flip(best); format(best);
  return grid;
}

/** How hard it is to read: long runs, blocks, what looks like a corner, and
    too much of one color. */
function trouble(grid) {
  let sum = 0, dark = 0;
  const lines = [...grid, ...grid.map((_, x) => grid.map((row) => row[x]))].map((line) => line.map((one) => one ? "1" : "0").join(""));
  for (const line of lines) {
    for (const run of line.match(/0{5,}|1{5,}/g) ?? []) sum += run.length - 2;
    for (let i = 0; i + 11 <= line.length; i++) if (["10111010000", "00001011101"].includes(line.slice(i, i + 11))) sum += 40;
  }
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    if (grid[y][x]) dark += 1;
    if (y && x && grid[y][x] === grid[y - 1][x] && grid[y][x] === grid[y][x - 1] && grid[y][x] === grid[y - 1][x - 1]) sum += 3;
  }
  return sum + Math.floor(Math.abs(dark / (SIZE * SIZE) - .5) * 20) * 10;
}

/** Black on white in dark mode too, or many cameras can't read it. */
export function draw(text) {
  const made = (tag, props) => { const one = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const [name, value] of Object.entries(props)) one.setAttribute(name, value); return one; };
  const all = SIZE + 8;
  const picture = made("svg", { viewBox: `0 0 ${all} ${all}`, class: "qr", role: "img", "aria-label": "QR code", "shape-rendering": "crispEdges" });
  const path = squares(text).flatMap((row, y) => row.map((dark, x) => dark ? `M${x + 4} ${y + 4}h1v1h-1z` : "")).join("");
  picture.append(made("rect", { width: all, height: all, fill: "#fff" }), made("path", { d: path, fill: "#000" }));
  return picture;
}
