// Everything that talks to the server: signing in, reading and writing rows,
// and the photo files. Same tables and functions as the iPhone app.
import { SERVER, KEY, MEDIA } from "./config.js";

const HERE = location.origin + "/app/";
const SESSION = "bumbs.session", STARTED = "bumbs.start", CACHE = "bumbs-photos";
// What was just made here: see make.js. Goes with the sign-in.
const NOTES = ["bumbs.new"];

/** kind: "offline", "signed-out", "refused", "gone" or "server". */
export class Trouble extends Error {
  constructor(kind, message = "", code = "") { super(message || kind); this.kind = kind; this.code = code; }
}

// MARK: - The session

const read = (key) => { try { return JSON.parse(localStorage.getItem(key)); } catch { return null; } };
const write = (key, value) => value ? localStorage.setItem(key, JSON.stringify(value)) : localStorage.removeItem(key);

export { read as kept, write as keep };

export const me = () => read(SESSION)?.user ?? null;
let onSignedOut = () => {};
export const whenSignedOut = (action) => { onSignedOut = action; };

async function ask(url, options) {
  try { return await fetch(url, options); } catch { throw new Trouble("offline"); }
}

const base64 = (bytes) => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");

/** Off to Google. The invitation waits here, and so does the photo of a link:
    `wanted`. Google always asks which account: on a shared computer the last
    one would be taken without a word. */
export async function signIn(invite, wanted) {
  const verifier = base64(crypto.getRandomValues(new Uint8Array(48)));
  const challenge = base64(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier))));
  write(STARTED, { verifier, invite, wanted, at: Date.now() });
  location.assign(`${SERVER}/auth/v1/authorize?` + new URLSearchParams({
    provider: "google", redirect_to: HERE, code_challenge: challenge, code_challenge_method: "s256", prompt: "select_account",
  }));
}

const isFresh = (started) => started && Date.now() - started.at < 30 * 60_000;
// Someone stopped at Google and never came back.
if (read(STARTED) && !isFresh(read(STARTED))) write(STARTED, null);

/** Back from Google. Gives the invitation that was waiting, if any. */
export async function finishSignIn(params) {
  const started = read(STARTED), fresh = isFresh(started);
  write(STARTED, null);
  if (params.has("error")) return { problem: params.get("error") === "access_denied" ? "stopped" : "failed", invite: fresh ? started.invite : null, wanted: fresh ? started.wanted : null };
  if (!fresh) return { problem: "failed", invite: null };
  try {
    const answer = await ask(`${SERVER}/auth/v1/token?grant_type=pkce`, {
      method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ auth_code: params.get("code"), code_verifier: started.verifier }),
    });
    if (!answer.ok) throw new Trouble("server");
    keep(await answer.json());
  } catch { return { problem: "failed", invite: started.invite, wanted: started.wanted }; }
  return { invite: started.invite, wanted: started.wanted };
}

function keep(answer) {
  write(SESSION, {
    access: answer.access_token, refresh: answer.refresh_token,
    until: Date.now() + (answer.expires_in ?? 3600) * 1000,
    user: { id: answer.user.id.toLowerCase() },
  });
}

/** A key that still works. Two tabs mustn't renew it at the same time. */
async function access(refused) {
  const good = (s) => s && s.access !== refused && s.until - Date.now() > 60_000;
  let session = read(SESSION);
  // Signed out in another tab.
  if (!session) { onSignedOut(); throw new Trouble("signed-out"); }
  if (good(session)) return session.access;
  const renew = async () => {
    session = read(SESSION);
    if (!session) throw new Trouble("signed-out");
    if (good(session)) return session.access;
    const answer = await ask(`${SERVER}/auth/v1/token?grant_type=refresh_token`, {
      method: "POST", headers: { apikey: KEY, "Content-Type": "application/json" },
      body: JSON.stringify({ refresh_token: session.refresh }),
    });
    if (answer.status >= 500 || answer.status === 429) throw new Trouble("server");
    // Signed out while it was on its way: stay signed out.
    if (read(SESSION)?.refresh !== session.refresh) throw new Trouble("signed-out");
    if (!answer.ok) { await forget(); onSignedOut(); throw new Trouble("signed-out"); }
    const fresh = await answer.json();
    if (read(SESSION)?.refresh !== session.refresh) throw new Trouble("signed-out");
    keep(fresh);
    return fresh.access_token;
  };
  return navigator.locks ? navigator.locks.request("bumbs-session", renew) : renew();
}

async function forget() {
  for (const key of [SESSION, STARTED, ...NOTES]) write(key, null);
  links.clear();
  faces.clear();
  try { await caches.delete(CACHE); } catch { /* No saved photos on this browser. */ }
}

/** `isEverywhere`: other browsers and phones too, once their key runs out,
    within about an hour. Throws if the server didn't say it's done. */
export async function signOut(isEverywhere) {
  if (isEverywhere) await call(`${SERVER}/auth/v1/logout?scope=global`, { method: "POST" });
  const session = read(SESSION);
  await forget();
  // Only this browser. If it can't be reached, the key runs out by itself.
  if (session && !isEverywhere) fetch(`${SERVER}/auth/v1/logout?scope=local`, { method: "POST", headers: { apikey: KEY, Authorization: `Bearer ${session.access}` } }).catch(() => {});
}

// MARK: - Rows

async function call(url, options = {}) {
  const ours = url.startsWith(SERVER) ? { apikey: KEY } : {};
  const send = async (key) => {
    const answer = await ask(url, { ...options, headers: { ...ours, Authorization: `Bearer ${key}`, ...options.headers } });
    if (answer.ok) return { answer };
    let said = {};
    try { said = await answer.json() ?? {}; } catch { /* Not every answer is one of ours. */ }
    return { answer, said };
  };
  const key = await access();
  let { answer, said } = await send(key);
  // The photo storage answers 400 to everything, and says in words what it was.
  if (answer.status === 401 || (!answer.ok && /jwt expired|"exp" claim/i.test(said.message))) ({ answer, said } = await send(await access(key)));
  if (answer.ok) return answer;
  const code = String(said.code ?? said.statusCode ?? answer.status);
  const is = (...codes) => codes.includes(String(answer.status)) || codes.includes(code) || codes.includes(String(said.statusCode));
  throw new Trouble(is("401", "403", "42501") ? "refused" : is("404") ? "gone" : "server", said.message ?? said.error, code);
}

/** rows("entries", { archive_id: `eq.${id}`, select: "id" }) */
export async function rows(table, query) {
  return (await call(`${SERVER}/rest/v1/${table}?${new URLSearchParams(query)}`)).json();
}

/** All of them: the server gives at most 1000 at a time. */
export async function every(table, query, page = 1000) {
  const all = [];
  for (let offset = 0; ; offset += page) {
    const some = await rows(table, { ...query, limit: page, offset });
    all.push(...some);
    if (some.length < page) return all;
  }
}

const json = { "Content-Type": "application/json" };

/** `isStrict`: something that's there already is trouble too. */
export async function add(table, row, isStrict) {
  try {
    await call(`${SERVER}/rest/v1/${table}`, { method: "POST", headers: { ...json, Prefer: "return=minimal" }, body: JSON.stringify(row) });
  } catch (error) {
    // Already there, from a try whose answer got lost.
    if (isStrict || error.code !== "23505") throw error;
  }
}

/** Rows that only tie two things together. Those that are there already are fine. */
export async function pair(table, all) {
  for (let i = 0; i < all.length; i += 100) {
    await call(`${SERVER}/rest/v1/${table}?on_conflict=${Object.keys(all[0])}`, {
      method: "POST", headers: { ...json, Prefer: "return=minimal,resolution=ignore-duplicates" }, body: JSON.stringify(all.slice(i, i + 100)),
    });
  }
}

/** Puts photos in an album. */
export const file = (photos, album) => pair("media_buckets", photos.map((id) => ({ media_id: id, bucket_id: album })));

/** Out of sight for everyone in the collection, or back. The server leaves out
    those they may not change, and gives the ids of the others. */
export async function hide(photos, isHidden) {
  const done = [];
  for (let i = 0; i < photos.length; i += 100) done.push(...await run("hide_photos", { p_photos: photos.slice(i, i + 100), p_hidden: isHidden }));
  if (!done.length) throw new Trouble("refused");
  return done;
}

/** Changes or removes, and says how many rows it was: none means not allowed. */
export async function change(method, table, query, row) {
  const answer = await call(`${SERVER}/rest/v1/${table}?${new URLSearchParams(query)}`, {
    method, headers: { ...json, Prefer: "return=representation" }, body: row && JSON.stringify(row),
  });
  return (await answer.json()).length;
}

export async function run(name, params = {}) {
  const answer = await call(`${SERVER}/rest/v1/rpc/${name}`, { method: "POST", headers: json, body: JSON.stringify(params) });
  const text = await answer.text();
  return text ? JSON.parse(text) : null;
}

// MARK: - Photo files

const inPath = (path) => path.split("/").map(encodeURIComponent).join("/");
const small = (path, size) => path.replace(/([^/]+)\.\w+$/, `${size}_$1.jpg`);

export async function upload(path, blob) {
  const to = MEDIA ? `${MEDIA}/v1/o/media/${inPath(path)}` : `${SERVER}/storage/v1/object/media/${inPath(path)}`;
  try {
    await call(to, { method: MEDIA ? "PUT" : "POST", headers: { "Content-Type": blob.type }, body: blob });
  } catch (error) {
    if (!/already exists/i.test(error.message)) throw error;
  }
}

export const photoSizes = ["thumb", "med", "full"];
const pathFor = (media, size) => size === "full" ? media.storage_path : small(media.storage_path, size);

// Links are asked for together: a screen of photos is one question.
const links = new Map();
let wanted = null;

function link(path, bucket = "media") {
  const known = links.get(`${bucket}/${path}`);
  if (known && known.until > Date.now()) return Promise.resolve(known.url);
  if (!wanted) {
    wanted = {};
    setTimeout(() => { const all = wanted; wanted = null; for (const [bucket, paths] of Object.entries(all)) sign(bucket, paths); }, 25);
  }
  return new Promise((done, fail) => {
    const paths = wanted[bucket] ??= new Map(), list = paths.get(path) ?? [];
    list.push({ done, fail });
    paths.set(path, list);
  });
}

async function sign(bucket, all) {
  const paths = [...all.keys()];
  // Cloudflare looks at 40 albums at once, and every path can be from another.
  const most = MEDIA ? 40 : 100;
  for (let i = 0; i < paths.length; i += most) {
    const some = paths.slice(i, i + most);
    try {
      const until = Date.now() + 50 * 60_000;
      const found = new Map();
      if (MEDIA) {
        const answer = await (await call(`${MEDIA}/v1/sign`, { method: "POST", headers: json, body: JSON.stringify({ bucket, paths: some }) })).json();
        for (const [path, url] of Object.entries(answer.urls)) found.set(path, new URL(url, MEDIA).href);
      } else {
        const answer = await (await call(`${SERVER}/storage/v1/object/sign/${bucket}`, { method: "POST", headers: json, body: JSON.stringify({ expiresIn: 3600, paths: some }) })).json();
        for (const one of answer) if (one.signedURL) found.set(one.path, `${SERVER}/storage/v1${one.signedURL}`);
      }
      for (const path of some) {
        const url = found.get(path);
        if (url) links.set(`${bucket}/${path}`, { url, until });
        for (const { done, fail } of all.get(path)) url ? done(url) : fail(new Trouble("gone"));
      }
    } catch (error) {
      for (const path of some) for (const { fail } of all.get(path)) fail(error);
    }
  }
}

export const videoLink = (media) => link(media.storage_path);

/** A Live Photo has a short film beside it, and only its name says so. */
export const isLive = (media) => media.media_type !== "video" && media.storage_path.endsWith("_live.jpg");
export const filmLink = (media) => link(media.storage_path.replace(/jpg$/, "mp4"));

// Someone's own picture. A new one has the same name, so it's never kept for
// longer than this page is open.
const faces = new Map();
export function face(path) {
  if (!faces.has(path)) faces.set(path, link(path, "avatars").then(ask).then((answer) => { if (!answer.ok) throw new Trouble("gone"); return answer.blob(); }).catch((error) => { faces.delete(path); throw error; }));
  return faces.get(path);
}
export const video = (media) => fetched(media.storage_path, false);

/** The file itself. Small copies are kept in the browser until signing out,
    so looking again costs nothing. Old photos may lack a small copy: then the
    large one is kept in its place. */
export async function photo(media, size) {
  const order = media.media_type === "video" ? ["thumb"] : photoSizes.slice(photoSizes.indexOf(size));
  let last;
  for (const one of order) {
    try { return await fetched(pathFor(media, one), size !== "full"); } catch (error) {
      last = error;
      if (error.kind !== "gone") throw error;
    }
  }
  throw last;
}

async function fetched(path, keepIt) {
  if (!me()) throw new Trouble("signed-out");
  const saved = keepIt && "caches" in window ? await caches.open(CACHE).catch(() => null) : null;
  const name = `${location.origin}/app/photo/${inPath(path)}`;
  const hit = await saved?.match(name);
  if (hit) return hit.blob();
  const answer = await ask(await link(path));
  if (!answer.ok) { links.delete(path); throw new Trouble([400, 404].includes(answer.status) ? "gone" : "server"); }
  const blob = await answer.blob();
  // Not for someone who signed out while it was on its way.
  if (me()) saved?.put(name, new Response(blob, { headers: { "Content-Type": "image/jpeg" } })).catch(() => {});
  return blob;
}

/** One's own profile picture, from the app. Before the account goes: later nobody may. */
export async function removeMyPicture() {
  const path = `${me().id}/avatar.jpg`;
  if (MEDIA) await call(`${MEDIA}/v1/o/avatars/${path}`, { method: "DELETE" });
  else await call(`${SERVER}/storage/v1/object/avatars`, { method: "DELETE", headers: json, body: JSON.stringify({ prefixes: [path] }) });
}

/** With the small ones, what older versions kept, and a Live Photo's film. */
export async function removeFiles(media) {
  const [, name, ending] = /^(.*?)(?:_live)?\.(\w+)$/.exec(media.storage_path);
  const photos = ending === "jpg" ? [`${name}.jpg`, `${name}_live.jpg`] : [media.storage_path];
  const full = small(`${name}.jpg`, "full").replace(/jpg$/, "");
  const paths = [...photos.flatMap((path) => [path, small(path, "thumb"), small(path, "med")]), ...(ending === "jpg" ? [`${name}_live.mp4`] : []), full + "heic", full + "jpg", full + "png"];
  if (MEDIA) await Promise.all(paths.map((path) => call(`${MEDIA}/v1/o/media/${inPath(path)}`, { method: "DELETE" })));
  else await call(`${SERVER}/storage/v1/object/media`, { method: "DELETE", headers: json, body: JSON.stringify({ prefixes: paths }) });
}
