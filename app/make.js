// Making albums and invitations. Never two of one, also when the signal goes
// after the server did it and before its answer is here. The same rules as in
// the iPhone app.
import * as server from "./server.js";

const { kept, keep } = server;
const NEW = "bumbs.new";
const SITE = "https://sayner.app";
const MINUTES = 60_000, HOUR = 60 * MINUTES;
export const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const lower = (text) => text?.toLowerCase();
export const isAlbum = (group) => group.metadata?.kind === "album";
const isGone = (group) => Boolean(group.metadata?.deleted_at);

/** Whether the server can have done it all the same. Not if it said no. */
export const mayHaveWorked = (error) => !(error instanceof server.Trouble) || error.kind === "offline"
  || (error.kind === "server" && /^5\d\d$/.test(error.code));

// MARK: - A new one

// What was asked for and isn't finished: { name, isAlbum, known, at, id }.
// It stays in the browser, in case the page is closed halfway.
const notes = () => kept(NEW) ?? [];
const without = (note) => notes().filter((one) => one.at !== note.at);
const write = (note) => keep(NEW, [...without(note), note]);
const drop = (note) => { const rest = without(note); keep(NEW, rest.length ? rest : null); };

const owned = () => server.every("archives", { select: "id,name,metadata,owner_id", owner_id: `eq.${server.me().id}`, order: "id.asc" });
const madeFor = (note, all) => all.find((one) => one.name === note.name && lower(one.owner_id) === server.me()?.id && !isGone(one) && !note.known.includes(one.id))?.id;

/** A collection, or an album of its own. Gives its id. */
export async function makeGroup(name, words, album) {
  const last = notes().find((one) => !one.id && one.name === name && one.isAlbum === album);
  // If looking doesn't work either, there's still no telling about the last one.
  const all = await owned().catch((error) => { error.isUnsure = Boolean(last); throw error; });
  const found = last && madeFor(last, all);
  if (last) drop(last);
  const note = { name, isAlbum: album, known: found ? last.known : all.map((one) => one.id), at: Date.now(), id: found };
  write(note);
  if (!note.id) {
    try {
      // The server still wants a type. Nobody is asked for one.
      note.id = await server.run("create_archive", { p_name: name, p_type: "other", p_description: words || null });
    } catch (error) {
      if (!mayHaveWorked(error)) { drop(note); throw error; }
      note.id = madeFor(note, await owned().catch(() => []));
      if (!note.id) { error.isUnsure = true; throw error; }
    }
  }
  if (!album) drop(note);
  else { write(note); mark(note).catch(() => {}); }
  return note.id;
}

/** Tells the server that it's an album, not a whole collection. */
async function mark(note) {
  await changeMetadata(note.id, (all) => ({ ...all, kind: "album" }));
  drop(note);
}

/** What was left halfway: finds it, and shows an album as an album even
    before the server knows. */
export function settle(all) {
  for (const note of notes()) {
    const isOld = Date.now() - note.at > HOUR;
    note.id ??= madeFor(note, all);
    const group = all.find((one) => one.id === note.id);
    if (!group) { if (isOld) drop(note); continue; }
    if (!note.isAlbum || isAlbum(group)) { drop(note); continue; }
    group.metadata = { ...group.metadata, kind: "album" };
    write(note);
    mark(note).catch(() => {});
  }
  return all;
}

/** Read just before writing: other things are kept in there too. */
async function changeMetadata(id, change) {
  const [row] = await server.rows("archives", { select: "metadata", id: `eq.${id}` });
  if (!row) throw new server.Trouble("refused");
  await save("archives", id, { metadata: change(row.metadata ?? {}) });
}

/** The server changes nothing for someone who may not, and still says "fine". */
export async function save(table, id, row) {
  if (!await server.change("PATCH", table, { id: `eq.${id}`, select: "id" }, row)) throw new server.Trouble("refused");
}

/** Takes it away for everyone, or brings it back. Nothing is erased. */
export const setDeleted = (id, isDeleted) => changeMetadata(id, ({ deleted_at, ...rest }) =>
  isDeleted ? { ...rest, deleted_at: new Date().toISOString().replace(/\.\d+/, "") } : rest);

// MARK: - An album in a collection

export const shelvesOf = (id) => server.every("buckets", { select: "*", archive_id: `eq.${id}`, order: "sort_order.asc.nullslast,name.asc,id.asc" });
const named = (shelves, name) => shelves.find((one) => one.name.localeCompare(name, undefined, { sensitivity: "accent" }) === 0);

/** A collection can't have two of the same name. One with other words is
    someone else's. */
export async function makeShelf(archive, name, words) {
  const note = words || null;
  const use = (one) => { if (note && one.note !== note) { const error = new Error("taken"); error.isTaken = true; throw error; } return one; };
  const there = named(await shelvesOf(archive), name);
  if (there) return use(there);
  try {
    await server.add("buckets", { archive_id: archive, name, created_by: server.me().id, ...(note ? { note } : {}) }, true);
  } catch (error) {
    const made = named(await shelvesOf(archive).catch(() => []), name);
    if (!made) throw error;
    return use(made);
  }
  const made = named(await shelvesOf(archive), name);
  if (!made) throw new server.Trouble("server");
  return made;
}

// MARK: - Invitations

/** 8 letters and numbers, without O, I, 0 and 1: people read them aloud. */
export const newCode = () => [...crypto.getRandomValues(new Uint8Array(8))].map((byte) => LETTERS[byte % LETTERS.length]).join("");
export const linkFor = (code) => `${SITE}/join/?c=${code}`;
export const hasEnded = (one) => (one.expires_at && Date.parse(one.expires_at) <= Date.now()) || (one.max_uses && one.use_count >= one.max_uses);

const INVITE = "id,code,role,expires_at,max_uses,use_count,created_by";
export const invitesOf = (archive) => server.every("invites", { select: INVITE, archive_id: `eq.${archive}`, order: "created_at.desc,id.asc" });

/** The last moment of the 30th day from now, as in the app. */
const inAMonth = () => { const day = new Date(); return new Date(day.getFullYear(), day.getMonth(), day.getDate() + 31); };

/** An invitation to all of it. A new link each time: an older one may be meant
    for someone else. `isBrief` is for a code to scan: anyone who photographs it
    could use it, so it ends after an hour, and it's the same one while half of
    that is left. */
export async function invitation(archive, role, isBrief) {
  if (isBrief) {
    const left = (one) => Date.parse(one.expires_at ?? "") - Date.now();
    const again = (await invitesOf(archive)).find((one) => one.role === role && !one.max_uses && left(one) > HOUR / 2 && left(one) <= HOUR);
    if (again) return again;
  }
  const ends = isBrief ? new Date(Date.now() + HOUR) : inAMonth();
  for (let left = 3; ; left--) {
    const row = { id: crypto.randomUUID(), archive_id: archive, code: newCode(), created_by: server.me().id, role, expires_at: ends.toISOString() };
    try {
      await server.add("invites", row, true);
      return row;
    } catch (error) {
      // 23505: someone else's has that code already.
      if (error.code !== "23505" && !mayHaveWorked(error)) throw error;
      const [made] = await server.rows("invites", { select: INVITE, id: `eq.${row.id}` }).catch(() => []);
      if (made) return made;
      if (error.code !== "23505" || left === 1) throw error;
    }
  }
}

/** The code in what someone typed or pasted: the code, the link, or the whole
    message. Empty for a link to something else. */
export function findCode(text) {
  const tidy = (some) => some.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const link = /\/join\/?\?(?:\S*&)?c=([\w-]+)/i.exec(text);
  if (link) return tidy(link[1]).slice(0, 8);
  let rest = text.replace(/\S*:\/\/\S*/g, " ");
  rest = /\bcode\b(.*[a-z].*)/is.exec(rest)?.[1] ?? rest;
  const words = rest.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  const whole = words.filter((word) => word.length === 8 && [...word].every((letter) => LETTERS.includes(letter)));
  // DECEMBER could be one as well, so rather one with a number in it.
  if (words.length > 1 && whole.length) return whole.find((word) => /\d/.test(word)) ?? whole[0];
  return words.join("");
}
