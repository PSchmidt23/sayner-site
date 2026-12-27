// Who's in a photo: finding the person while their name is typed, and one
// person for each account. The same rules as in the iPhone app.
import * as server from "./server.js";

const lower = (text) => text?.toLowerCase() ?? null;
const key = (name) => (name ?? "").trim().normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
export const isSame = (one, other) => key(one) !== "" && key(one) === key(other);

/** 0 for the very name, 1 if it starts like that, 2 if it's anywhere in it. */
function rank(name, typed) {
  const at = key(name).indexOf(key(typed));
  return at < 0 ? null : at > 0 ? 2 : key(name) === key(typed) ? 0 : 1;
}

const PERSON = "id,name,linked_user_id,users!linked_user_id(display_name,avatar_url,is_deleted)";

/** Their account's name, so a change there shows everywhere. `stored` is what
    they're called here: "Grandma" stays Grandma. */
function person(row) {
  const account = row.linked_user_id && row.users && !row.users.is_deleted ? row.users : null;
  return { id: lower(row.id), account: lower(row.linked_user_id), stored: row.name, name: account?.display_name?.trim() || row.name, picture: account?.avatar_url };
}

export const peopleOf = async (archive) => (await server.every("people", { select: PERSON, archive_id: `eq.${archive}`, order: "created_at.asc,id.asc" })).map(person);

/** The accounts to pick from: everyone they share a collection or an album
    with, members here first. Nobody they blocked, and no deleted account.
    `circle` is everyone in all of them, `names` what those are called. */
export function accountsFor(archive, circle, names, isBlocked, me) {
  const found = new Map();
  for (const { archive_id, user_id, users } of circle) {
    const id = lower(user_id);
    if ((archive_id !== archive && !names.has(archive_id)) || isBlocked(id) || users?.is_deleted || !key(users?.display_name)) continue;
    const one = found.get(id) ?? { id, name: users.display_name.trim(), picture: users.avatar_url, isMember: id === me, places: [] };
    one.isMember ||= archive_id === archive;
    if (names.has(archive_id)) one.places.push(names.get(archive_id));
    found.set(id, one);
  }
  return [...found.values()].map(({ places, ...one }) => ({ ...one, from: one.isMember ? null : places.sort((a, b) => a.localeCompare(b))[0] }))
    .sort((a, b) => b.isMember - a.isMember || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/** What the list shows. An account someone here is tied to already shows up
    as that person. */
export function matching(typed, people, accounts, me) {
  const tied = new Set(people.map((one) => one.account));
  const open = accounts.filter((one) => !tied.has(one.id));
  if (!key(typed)) return { people, accounts: open, isNew: false };
  const find = (all, names) => {
    const ranks = all.map((one) => Math.min(...names(one).map((name) => rank(name, typed) ?? 9)));
    return [0, 1, 2].flatMap((wanted) => all.filter((_, i) => ranks[i] === wanted));
  };
  const found = find(open, (one) => [one.name, ...(one.id === me ? ["You"] : [])]);
  return {
    people: find(people, (one) => [one.name, one.stored, ...(one.account === me ? ["You"] : [])]),
    accounts: [...found.filter((one) => one.isMember), ...found.filter((one) => !one.isMember)],
    // "You" is whoever is signed in, never someone's name.
    isNew: !isSame(typed, "You"),
  };
}

// A choice is { here: person }, { account, sameAs } or { name }.

const only = (some) => some.length === 1 ? some[0] : null;
const isCalled = (one, name) => isSame(one.name, name) || isSame(one.stored, name);

/** Someone here with that name may be the same person: worth one question.
    With two of them it wouldn't say which. */
export function question(choice, people) {
  if (choice.account) {
    const same = people.some((one) => one.account === choice.account.id) ? null : only(people.filter((one) => !one.account && isCalled(one, choice.account.name)));
    return same && { name: same.name, isHere: true, yes: { ...choice, sameAs: same }, no: choice };
  }
  if (!choice.name) return null;
  const exact = people.filter((one) => isSame(one.name, choice.name));
  const same = only(exact.length ? exact : people.filter((one) => isCalled(one, choice.name)));
  return same && { name: same.name, isHere: true, yes: { here: same }, no: choice };
}

/** What Return means: { pick }, { ask }, { isSeveral }, or null for nothing.
    Only a tap on someone's row says for sure who. */
export function answer(typed, people, accounts, me) {
  const name = typed.trim();
  if (!key(name)) return null;
  const asks = (choice) => { const ask = question(choice, people); return ask ? { ask } : { pick: choice }; };
  if (isSame(name, "You")) {
    const mine = people.find((one) => one.account === me), account = accounts.find((one) => one.id === me);
    return mine ? { pick: { here: mine } } : account ? asks({ account }) : null;
  }
  const tied = new Set(people.map((one) => one.account));
  const here = people.filter((one) => isCalled(one, name)), named = accounts.filter((one) => !tied.has(one.id) && isSame(one.name, name));
  if (here.length + named.length > 1) return { isSeveral: true };
  if (named.length) return { ask: { name: named[0].name, isHere: false, yes: { account: named[0] }, no: { name } } };
  return asks({ name });
}

/** With the same id on a second try, in case only the answer got lost. */
async function create(archive, choice) {
  choice.id ??= crypto.randomUUID();
  await server.add("people", { id: choice.id, archive_id: archive, name: choice.account?.name ?? choice.name, linked_user_id: choice.account?.id ?? null, created_by: server.me().id });
  return choice.id;
}

/** Turns a choice into the id of a person here. */
export async function personFor(archive, choice) {
  if (choice.here) return choice.here.id;
  if (choice.name) return create(archive, choice);
  // As it is now: someone else may just have added them.
  const { account, sameAs } = choice, now = await peopleOf(archive);
  const there = now.find((one) => one.account === account.id);
  if (there) return there.id;
  if (sameAs && now.some((one) => one.id === sameAs.id && !one.account)
    && await server.change("PATCH", "people", { id: `eq.${sameAs.id}`, linked_user_id: "is.null", select: "id" }, { linked_user_id: account.id })) return sameAs.id;
  const made = await create(archive, choice);
  // Two at the same moment: the first one stays.
  const first = (await peopleOf(archive).catch(() => [])).find((one) => one.account === account.id);
  if (!first || first.id === made) return made;
  await server.change("DELETE", "people", { id: `eq.${made}`, select: "id" }).catch(() => {});
  return first.id;
}

export const namedIn = async (media) => (await server.rows("media_people", { select: "person_id", media_id: `eq.${media}` })).map((one) => lower(one.person_id));

/** Puts names on a photo and takes others off. */
export async function setNames(media, on, off) {
  if (on.length) await server.pair("media_people", on.map((id) => ({ media_id: media, person_id: id })));
  if (!off.length) return;
  await server.change("DELETE", "media_people", { media_id: `eq.${media}`, person_id: `in.(${off.join(",")})`, select: "person_id" });
  // The server says "fine" also when it changed nothing.
  if ((await namedIn(media)).some((id) => off.includes(id))) throw new server.Trouble("refused");
}
