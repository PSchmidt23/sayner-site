// Bumbs in the browser: sign in, make an album, invite, join, look, add
// photos. For everyone without an iPhone. Words and order as in the app.
import * as server from "./server.js";
import * as make from "./make.js";
import * as people from "./people.js";
import { draw as drawCode } from "./qr.js";
import { prepare } from "./pictures.js";

const page = document.getElementById("page");
const said = document.getElementById("said");
const agent = navigator.userAgent;
const isPhone = /iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1);
const isApple = isPhone || /Macintosh/.test(agent);
// Google doesn't let people sign in inside these.
const isInsideAnotherApp = /FBAN|FBAV|Instagram|Snapchat|musical_ly|TikTok|Line\/|MicroMessenger|; wv\)/.test(agent);
const CODE = /^[A-HJ-NP-Z2-9]{8}$/, BAD_CODE = "That code isn’t right. Check it, or ask for a new one.";
const isAlbum = make.isAlbum;

let me = null, albums = null, deleted = [], blocked = new Set(), album = null, viewer = null, sending = null;
// Everyone in all of them, how this person is called, and whether a collection has albums.
let circle = [], myself = null, hasShelves = false, isFromAll = false;

// MARK: - Small helpers

/** Text only ever goes in as text, never as HTML: names and stories are
    written by other people. */
function h(tag, props = {}, ...children) {
  const made = document.createElement(tag);
  for (const [name, value] of Object.entries(props ?? {})) {
    if (value === null || value === undefined || value === false) continue;
    if (name.startsWith("on")) made.addEventListener(name.slice(2), value);
    else if (name === "class") made.className = value;
    else made.setAttribute(name, value === true ? "" : value);
  }
  made.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false));
  return made;
}

const counted = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
const photosIn = (n) => counted(n, "photo", "photos");
const listed = (names) => new Intl.ListFormat("en-US").format(names);
const same = (a, b) => a?.toLowerCase() === b?.toLowerCase();
const dayOf = (text) => { const [y, m, d] = text.split("-").map(Number); return new Date(y, m - 1, d); };
const plain = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const written = (date) => date.toLocaleDateString("en-US", { month: "long", day: "numeric", ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });

/** Small drawings for the buttons. */
const ICONS = {
  people: "M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M16 4.3a3.5 3.5 0 0 1 0 6.4M18 14.4c2.1.9 3.5 2.9 3.5 5.6",
  share: "M18 8.5a3 3 0 1 0 0-6 3 3 0 0 0 0 6M6 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6M18 21.500a3 3 0 1 0 0-6 3 3 0 0 0 0 6M8.700 10.600l6.600-3.700M8.700 13.400l6.600 3.700",
  add: "M12 4.500v15M4.500 12h15",
  photo: "M5.500 4h13A2.500 2.500 0 0 1 21 6.500v11a2.500 2.500 0 0 1-2.500 2.500h-13A2.500 2.500 0 0 1 3 17.500v-11A2.500 2.500 0 0 1 5.500 4M3.500 17l5-5 4 4 2.500-2.500 5.500 5M15.500 9.500h.01",
  stack: "M7 3.500h10M5.500 7h13M6 10.500h12a2.500 2.500 0 0 1 2.500 2.500v5a2.500 2.500 0 0 1-2.500 2.500H6A2.500 2.500 0 0 1 3.500 18v-5A2.500 2.500 0 0 1 6 10.500",
  invite: "M10 11a3.500 3.500 0 1 0 0-7 3.500 3.500 0 0 0 0 7M3 20c0-3.600 3-6 7-6 1.500 0 2.900.300 4 1M18.500 13.500v7M15 17h7",
  live: "M12 14.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5M12 18a6 6 0 1 0 0-12 6 6 0 0 0 0 12M12 21.500a9.500 9.500 0 1 0 0-19 9.500 9.500 0 0 0 0 19",
  letter: "M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2M3.500 7l8.500 6 8.500-6",
};
function icon(name) {
  const drawn = document.createElementNS("http://www.w3.org/2000/svg", "svg"), line = document.createElementNS("http://www.w3.org/2000/svg", "path");
  for (const [key, value] of Object.entries({ viewBox: "0 0 24 24", class: "icon", "aria-hidden": "true" })) drawn.setAttribute(key, value);
  line.setAttribute("d", ICONS[name]);
  drawn.append(line);
  return drawn;
}
const round = (title, name, onclick) => h("button", { class: "round", "aria-label": title, onclick }, icon(name));

let quiet;
/** `undo` takes back what was just done. */
function say(text, undo) {
  said.replaceChildren(text, ...(undo ? [h("button", { onclick: () => { said.hidePopover(); undo(); } }, "Undo")] : []));
  // As a popover it's also seen above an open photo or question.
  if (said.matches(":popover-open")) said.hidePopover();
  said.showPopover();
  clearTimeout(quiet);
  quiet = setTimeout(() => { if (said.matches(":popover-open")) said.hidePopover(); }, undo ? 15_000 : 5000);
}

/** Takes back what was only said while waiting. */
function hush(text) { if (said.textContent === text && said.matches(":popover-open")) said.hidePopover(); }

function wordsFor(error) {
  if (error?.kind === "offline") return "No connection. Try again.";
  if (error?.kind === "refused") return "You can’t do that here.";
  return "That didn’t work. Try again.";
}

function show(title, ...content) {
  document.title = title ? `${title} · Bumbs` : "Bumbs";
  watcher.disconnect();
  freePictures();
  page.replaceChildren(...content.filter(Boolean));
  for (const image of page.querySelectorAll("img")) if (image.picture) watcher.observe(image);
  page.removeAttribute("aria-busy");
}

const waiting = () => show("", h("p", { class: "middle small", role: "status" }, "One moment…"));

function failed(error, again) {
  if (error?.kind === "signed-out") return;
  console.error(error);
  show("", h("div", { class: "middle" }, h("p", {}, wordsFor(error)), h("button", { class: "button", onclick: again }, "Try Again")));
}

let windows = 0;
/** A question in its own window. Gives the chosen button's value, or null.
    Going back takes it away, unless it `stays`. */
function asked(title, text, buttons, extra, stays, below) {
  return new Promise((done) => {
    const box = h("dialog", { class: `box ${stays ? "stays" : ""}`, "aria-labelledby": `box-${++windows}` },
      h("form", { method: "dialog" },
        h("h2", { id: `box-${windows}` }, title), text && h("p", {}, text), extra,
        h("div", { class: "choices" }, buttons.map(([label, value, look]) => h("button", { class: `button ${look ?? ""}`, value, formnovalidate: value === "", autofocus: value === "" && (buttons.length === 1 || (!extra && buttons.some((one) => one[2] === "danger"))) }, label))), below));
    box.addEventListener("close", () => { box.remove(); done(box.returnValue || null); });
    box.addEventListener("click", (event) => { if (event.target === box) box.close(""); });
    document.body.append(box);
    box.showModal();
  });
}

/** Its own window with a list to change. Stays until it's saved, or until
    `save` says false: then there was something else to ask first. */
function sheet(title, content, save) {
  return new Promise((done) => {
    let isWorking = false, isSaved = false;
    const status = h("p", { class: "small", role: "status" }), button = h("button", { class: "button" }, "Save");
    const box = h("dialog", { class: "box", "aria-labelledby": `box-${++windows}` }, h("form", { method: "dialog", onsubmit: async (event) => {
      event.preventDefault();
      if (isWorking) return;
      isWorking = button.disabled = true;
      status.className = "small";
      status.textContent = "";
      try { if (await save() !== false) { isSaved = true; box.close(); } } catch (error) { status.className = "problem"; status.textContent = wordsFor(error); }
      isWorking = button.disabled = false;
    } }, h("h2", { id: `box-${windows}` }, title), content, status, h("div", { class: "choices" }, button, h("button", { class: "button second", type: "button", onclick: () => box.close() }, "Cancel"))));
    box.addEventListener("close", () => { box.remove(); done(isSaved); });
    document.body.append(box);
    box.showModal();
  });
}

/** One line to tick. */
const tick = (name, note, isOn, onchange, isFixed) => h("li", {}, h("label", { class: "tick" }, h("input", { type: "checkbox", checked: isOn, disabled: isFixed, onchange }), h("span", {}, name, note && h("span", { class: "small" }, note))));

/** Asks for a name and a few words, and stays until it's saved. A second tap
    does nothing, and what they typed is never lost to a bad connection. */
function nameForm({ title, example, footer, name = "", words = "", hasWords = true, go: label = "Create", save, late }) {
  return new Promise((done) => {
    let isWorking = false, slow, answer = null;
    const nameField = h("input", { name: "name", "aria-label": "Name", placeholder: example ? `Name, like ${example}` : "Name", autocomplete: "off", enterkeyhint: "done", maxlength: "200", required: true, autofocus: true, value: name });
    const wordsField = hasWords && h("input", { name: "words", "aria-label": "A few words", placeholder: "A few words (optional)", autocomplete: "off", enterkeyhint: "done", maxlength: "500", value: words });
    const status = h("p", { class: "small", role: "status" }), button = h("button", { class: "button" }, label), close = h("button", { class: "button second", type: "button", onclick: () => box.close() }, "Cancel");
    const box = h("dialog", { class: "box", "aria-labelledby": `box-${++windows}` }, h("form", { method: "dialog", onsubmit: async (event) => {
      event.preventDefault();
      const typed = nameField.value.trim();
      if (isWorking || !typed) return;
      isWorking = button.disabled = nameField.readOnly = true;
      if (wordsField) wordsField.readOnly = true;
      status.className = "small";
      status.textContent = "";
      slow = setTimeout(() => { status.textContent = "Still working…"; }, 6000);
      try {
        answer = await save(typed, wordsField ? wordsField.value.trim() : "");
        // They went on without it. Opening it now would interrupt them.
        if (box.open) box.close(); else late?.();
      } catch (error) {
        // It may be made all the same. Then another name would make a second.
        const isUnsure = error.isUnsure === true;
        nameField.readOnly = isUnsure;
        if (wordsField) wordsField.readOnly = isUnsure;
        button.textContent = isUnsure ? "Try Again" : label;
        close.textContent = isUnsure ? "Close" : "Cancel";
        status.className = "problem";
        status.textContent = error.isTaken ? "There’s already an album with that name." : wordsFor(error);
      }
      clearTimeout(slow);
      isWorking = button.disabled = false;
    } },
    h("h2", { id: `box-${windows}` }, title), nameField, wordsField, footer && h("p", { class: "small" }, footer), status, h("div", { class: "choices" }, button, close)));
    box.addEventListener("close", () => { clearTimeout(slow); box.remove(); done(answer); });
    document.body.append(box);
    box.showModal();
  });
}

// MARK: - Pictures on the page

const made = new Set();
function freePictures() {
  for (const url of made) URL.revokeObjectURL(url);
  made.clear();
}

async function fill(image) {
  const { media, size } = image.picture;
  try {
    const url = URL.createObjectURL(await server.photo(media, size));
    if (!image.isConnected) return URL.revokeObjectURL(url);
    made.add(url);
    image.src = url;
    image.classList.add("here");
  } catch (error) {
    if (error.kind !== "gone") setTimeout(() => { if (image.isConnected) watcher.observe(image); }, 4000);
  }
}

// Only what's on the screen, or about to be, is loaded.
const watcher = new IntersectionObserver((seen) => {
  for (const { target, isIntersecting } of seen) if (isIntersecting) { watcher.unobserve(target); fill(target); }
}, { rootMargin: "500px" });

/** Loads once it's on the page: `show` starts watching it. */
function picture(media, size, alt = "") {
  const image = h("img", { alt });
  image.picture = { media, size };
  return image;
}

/** Someone's picture in a circle, or their first letters until it's here. */
function face(user) {
  const name = user?.display_name?.trim() ?? "", circle = h("span", { class: "face", "aria-hidden": "true" }, name.split(/\s+/).slice(0, 2).map((word) => [...word][0] ?? "").join("").toUpperCase() || "?");
  if (user?.avatar_url && !user.is_deleted) server.face(user.avatar_url).then((blob) => {
    if (!circle.isConnected) return;
    const url = URL.createObjectURL(blob);
    made.add(url);
    circle.replaceChildren(h("img", { src: url, alt: "", class: "here" }));
  }).catch(() => {});
  return circle;
}

// MARK: - Where we are

const place = () => new URLSearchParams(location.search);
function go(query, replaces) {
  const to = "/app/" + (query ? `?${new URLSearchParams(query)}` : "");
  history[replaces ? "replaceState" : "pushState"]({ isInside: !replaces || history.state?.isInside }, "", to);
  return draw();
}
window.addEventListener("popstate", () => {
  for (const box of document.querySelectorAll(".box:not(.stays)")) box.close("");
  draw();
});

async function draw() {
  const at = place();
  if (!me) return signInPage();
  const id = at.get("a");
  if (viewer && (!at.get("p") || album?.id !== id)) closeViewer();
  if (!id) return at.has("all") ? allAlbumsPage() : albumsPage();
  // Old: photos were added while one was open large.
  const isOld = album?.id === id && album.isOld && !at.get("p");
  if (!album || album.id !== id || isOld) await openAlbum(id, isOld);
  // They may have gone elsewhere while it loaded.
  if (album?.id !== id) return;
  if (at.get("p") && place().get("p") === at.get("p")) openViewer(at.get("p"));
  else if (album.isChanged && !at.get("p")) drawAlbum();
}

// MARK: - Signing in

const brand = () => document.getElementById("brand").content.cloneNode(true);

function signInPage(invite = null, problem = null) {
  document.body.classList.remove("inside");
  const google = h("button", { class: `button ${isPhone ? "second" : ""}`, onclick: (event) => {
    event.currentTarget.disabled = true;
    server.signIn(invite).catch(() => { say("That didn’t work. Try again."); google.disabled = false; });
  } }, "Continue with Google");
  const outside = [
    h("p", {}, "Open this page in your browser to sign in."),
    h("button", { class: "button", onclick: async () => {
      try { await navigator.clipboard.writeText(location.origin + (invite ? `/app/?c=${invite}` : "/app/")); say("Copied. Paste it in your browser."); } catch { say("Choose “Open in browser” in this app’s menu."); }
    } }, "Copy Link"),
  ];
  show(invite ? "You’re invited" : "Sign in", h("div", { class: "middle start" },
    h("div", { class: "brand" }, brand()),
    h("h1", {}, invite ? "You’re invited" : "Shared photo albums."),
    h("p", {}, invite ? "To a private photo album." : "Private. Invite only."),
    problem === "stopped" && h("p", { class: "problem" }, "You stopped signing in. Try again when you’re ready."),
    problem === "failed" && h("p", { class: "problem" }, "Signing in didn’t work. Try again."),
    isPhone && h("a", { class: "button", href: invite ? `/join/?c=${invite}` : "https://apps.apple.com/app/id6789758298" }, "Get the App"),
    isInsideAnotherApp ? outside : google,
    isApple && h("p", { class: "small" }, "Have the Bumbs app? Use that. Signing in here can make a second account."),
    h("p", { class: "small" }, h("a", { href: "/privacy/" }, "Privacy")),
  ));
}

const refusal = (error) => /expired|limit/i.test(error.message) ? "That code has ended. Ask for a new one."
  : /invalid/i.test(error.message) ? BAD_CODE : wordsFor(error);

async function join(code) {
  waiting();
  try {
    // Already in it, and allowed to see its codes: nothing to use up.
    const [mine] = await server.rows("invites", { select: "archive_id", code: `eq.${code}`, limit: 1 });
    const id = mine?.archive_id ?? await server.run("redeem_invite", { p_code: code });
    albums = null;
    return go({ a: id }, true);
  } catch (error) {
    if (error.kind === "signed-out") return;
    await go(null, true);
    say(refusal(error));
  }
}

async function wantsToJoin(code) {
  const answer = await asked("You’re invited", "Join this private album? People in it see your name.", [["Join", "yes"], ["Not Now", "", "second"]]);
  return answer ? join(code) : go(null, true);
}

async function enterCode() {
  const field = h("input", { name: "code", "aria-label": "Code", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", placeholder: "ABCD2345", required: true });
  const answer = await asked("Join with a Code", "Paste the link, or type the code.", [["Join", "yes"], ["Cancel", "", "second"]], field);
  if (!answer) return;
  const code = make.findCode(field.value);
  if (!CODE.test(code)) return say(BAD_CODE);
  return join(code);
}

// MARK: - Your page

async function loadAlbums() {
  const [all, hidden, everyone, shelves, mine] = await Promise.all([
    server.every("archives", { select: "id,name,description,metadata,owner_id,created_at", order: "created_at.desc,id.asc" }),
    server.every("blocks", { select: "blocked_id", order: "blocked_id.asc" }),
    server.every("archive_members", { select: "archive_id,user_id,users(display_name,avatar_url,is_deleted)", order: "archive_id.asc,user_id.asc" }),
    server.rows("buckets", { select: "id", limit: 1 }),
    server.rows("users", { select: "display_name,avatar_url,is_deleted", id: `eq.${me.id}` }),
  ]);
  circle = everyone;
  hasShelves = shelves.length > 0;
  myself = mine[0] ?? null;
  make.settle(all);
  blocked = new Set(hidden.map((one) => one.blocked_id.toLowerCase()));
  albums = all.filter((group) => !group.metadata?.deleted_at);
  deleted = all.filter((group) => group.metadata?.deleted_at && same(group.owner_id, me?.id));
  return albums;
}
const isBlocked = (id) => blocked.has(id?.toLowerCase());

/** The chosen photo, or the newest. */
async function coverOf(group) {
  const base = { select: "id,storage_path,media_type,added_by,width,height,sort_order,entry_id,entries!inner(archive_id,created_by,created_at)", "entries.archive_id": `eq.${group.id}`, "entries.deleted_at": "is.null", "entries.hidden_at": "is.null", hidden_at: "is.null", media_type: "eq.photo" };
  const seen = (all) => all.filter((one) => !isBlocked(one.added_by) && !isBlocked(one.entries?.created_by));
  const chosen = group.metadata?.about?.cover_media_id;
  const [first] = chosen ? seen(await server.rows("entry_media", { ...base, id: `eq.${chosen}`, limit: 1 })) : [];
  if (first) return first;
  const newest = seen(await server.rows("entry_media", { ...base, order: "created_at.desc,id.asc", limit: isAlbum(group) && !blocked.size ? 1 : 60 }));
  if (isAlbum(group)) return newest[0] ?? null;
  const posts = [...newest.reduce((all, one) => all.set(one.entry_id, [...(all.get(one.entry_id) ?? []), one]), new Map()).values()].sort((a, b) => Date.parse(b[0].entries.created_at) - Date.parse(a[0].entries.created_at));
  return coverOfPosts(posts.map((some) => some.sort((a, b) => a.sort_order - b.sort_order))) ?? null;
}

/** A wide photo, and not from the newest post if there's another. */
function coverOfPosts(posts) {
  const best = (some) => some.find((one) => one.width / one.height >= 1.2) ?? some[0];
  const photos = posts.map((some) => some.filter((one) => one.media_type !== "video"));
  return best(photos.slice(1).flat()) ?? best(photos[0] ?? []);
}

const START = [
  ["New Collection", "stack", () => newGroup(false)],
  ["New Album", "photo", () => newGroup(true)],
  ["Join with a Code", "letter", () => enterCode()],
];

/** How many people they're here with. */
function withPeople() {
  const all = new Set(circle.filter((one) => !one.users?.is_deleted && !same(one.user_id, me.id) && !isBlocked(one.user_id)).map((one) => one.user_id.toLowerCase()));
  return all.size > 0 && h("span", { class: "small" }, counted(all.size, "person", "people"));
}

async function albumsPage() {
  album = null;
  isFromAll = false;
  document.body.classList.add("inside");
  if (!albums) waiting();
  const isElsewhere = () => !me || place().get("a");
  try { if (!albums) await loadAlbums(); } catch (error) { return isElsewhere() || failed(error, albumsPage); }
  if (isElsewhere()) return;
  const shelf = (heading, groups) => (groups.length > 0 || typeof heading !== "string") && [typeof heading === "string" ? h("h2", { class: "over-covers" }, heading) : heading, groups.length > 0 && h("ul", { class: "albums" }, groups.map(cover))];
  // The newest album first. Collections stay where they are.
  const collections = albums.filter((one) => !isAlbum(one)).reverse();
  const albumsHeading = hasShelves ? h("h2", { class: "over-covers" }, h("button", { class: "see-all", "aria-label": "Albums, see all", onclick: () => go({ all: 1 }) }, "Albums", h("span", { class: "small" }, "See All ›"))) : "Albums";
  const name = myself?.display_name?.trim();
  show("Your Page",
    h("header", { class: "bar" }, h("a", { class: "brand", href: "/app/", "aria-label": "Bumbs" }, brand()),
      h("div", {}, albums.length > 0 && round("Add", "add", addMenu), h("button", { class: "round", "aria-label": "Your account", onclick: account }, "•••"))),
    h("div", { class: "wide" }, h("div", { class: "you" }, face(myself), h("h1", {}, name || "Your Page"), withPeople()),
      shelf("Collections", collections), shelf(albumsHeading, albums.filter(isAlbum)),
      !albums.length && h("div", { class: "starts" }, START.map(([title, name, action]) => h("button", { onclick: action }, icon(name), h("strong", {}, title)))),
      !albums.length && !deleted.length && h("button", { class: "quiet middle-one", onclick: beenHere }, "Been Here Before?"),
      deleted.length > 0 && h("button", { class: "quiet", onclick: showDeleted }, "Recently Deleted")));
}

/** Someone who used Apple on an iPhone has another account there. */
async function beenHere() {
  if (await asked("Been here before?", "If you signed in with Apple in the app, your albums are in that account. To open them here: delete this empty account. Then, in the app, open Settings, Ways to Sign In, and add Google.", [["Delete This Account", "yes", "danger"], ["Cancel", "", "second"]])) await deleteAccount();
}

// MARK: - All albums

/** Every album of every collection, and those of one's own. The one something
    was last added to comes first. */
async function allAlbumsPage() {
  album = null;
  document.body.classList.add("inside");
  waiting();
  scrollTo(0, 0);
  let all;
  try {
    if (!albums) await loadAlbums();
    all = await everyAlbum();
  } catch (error) { return !me || !place().has("all") || failed(error, allAlbumsPage); }
  if (!me || !place().has("all")) return;
  const list = h("ul", { class: "albums" }), none = h("p", { class: "empty", role: "status" });
  const draw = () => {
    const words = search.value.trim().toLowerCase();
    let found = 0;
    for (const one of all) if (!(one.tile.hidden = !`${one.name}\n${one.place ?? ""}`.toLowerCase().includes(words))) found += 1;
    none.textContent = found ? "" : words ? "No results." : "No albums yet.";
  };
  const search = h("input", { type: "search", class: "search", placeholder: "Search albums", "aria-label": "Search albums", autocomplete: "off", oninput: draw });
  for (const one of all) one.tile = tile(one);
  list.append(...all.map((one) => one.tile));
  draw();
  show("Albums", h("header", { class: "bar" }, h("button", { class: "round", "aria-label": "Your Page", onclick: () => go(null) }, "‹")),
    h("div", { class: "wide" }, h("h1", { class: "over-covers" }, "Albums"), all.length > 0 && search, list, none));
}

async function everyAlbum() {
  const MEDIA = "id,storage_path,media_type,added_by,created_at,captured_at,entries!inner(created_by)";
  const [shelves, filed] = await Promise.all([
    server.every("buckets", { select: "*", order: "id.asc" }),
    server.every("media_buckets", { select: `bucket_id,entry_media!inner(${MEDIA})`, "entry_media.hidden_at": "is.null", "entry_media.entries.hidden_at": "is.null", "entry_media.entries.deleted_at": "is.null", order: "bucket_id.asc,media_id.asc" }),
  ]);
  const inside = new Map();
  for (const { bucket_id, entry_media: one } of filed) if (!isBlocked(one.added_by) && !isBlocked(one.entries.created_by)) inside.set(bucket_id, [...(inside.get(bucket_id) ?? []), one]);
  const homes = new Map(albums.map((one) => [one.id, one]));
  const latest = (some, made) => Math.max(...some.map((one) => Date.parse(one.created_at)), Date.parse(made ?? "") || 0);
  const all = shelves.filter((one) => homes.has(one.archive_id)).map((one) => {
    const some = (inside.get(one.id) ?? []).sort((a, b) => Date.parse(b.captured_at ?? b.created_at) - Date.parse(a.captured_at ?? a.created_at));
    const picture = some.find((media) => media.id === one.cover_media_id) ?? some.find((media) => media.media_type !== "video") ?? some[0];
    return { name: one.name, place: homes.get(one.archive_id).name, at: latest(some, one.created_at), query: { a: one.archive_id, s: one.id }, picture: async () => picture };
  });
  const own = await Promise.all(albums.filter(isAlbum).map(async (one) => ({ name: one.name, at: latest(await server.rows("entry_media", { select: "created_at,entries!inner(archive_id)", "entries.archive_id": `eq.${one.id}`, "entries.deleted_at": "is.null", "entries.hidden_at": "is.null", hidden_at: "is.null", order: "created_at.desc", limit: 1 }), one.created_at), query: { a: one.id }, picture: () => coverOf(one) })));
  return [...all, ...own].sort((a, b) => b.at - a.at || a.name.localeCompare(b.name));
}

async function addMenu() {
  const answer = await asked("Add", null, [...START.map(([title], i) => [title, String(i), "second"]), ["Cancel", "", "second"]]);
  if (answer) START[answer][2]();
}

async function newGroup(album) {
  const id = await nameForm({
    title: album ? "New Album" : "New Collection", example: album ? "Emma’s Birthday" : "Smith Family",
    footer: "Only you see it until you invite people.", save: (name, words) => make.makeGroup(name, words, album),
    late: () => { albums = null; if (me && !place().get("a")) albumsPage(); },
  });
  // Closed without knowing whether it was made: look again.
  albums = null;
  if (!me) return;
  if (id) return go({ a: id });
  if (!place().get("a")) albumsPage();
}

async function showDeleted() {
  const id = await asked("Recently Deleted", "Restoring one brings it back for everyone.", [["Done", ""]], h("ul", { class: "names" }, deleted.map((one) =>
    h("li", {}, h("span", {}, one.name), h("button", { class: "quiet", value: one.id, "aria-label": `Restore ${one.name}` }, "Restore")))));
  if (!id) return;
  try {
    await make.setDeleted(id, false);
    albums = null;
    await go({ a: id });
  } catch (error) { say(wordsFor(error)); }
}

const cover = (group) => tile({ name: group.name, query: { a: group.id }, picture: () => coverOf(group) });

function tile({ name, place, query, picture: find }) {
  const link = h("a", { href: `/app/?${new URLSearchParams(query)}`, onclick: (event) => {
    if (event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    isFromAll = new URLSearchParams(location.search).has("all");
    go(query);
  } }, icon("photo"), h("span", { class: "name" }, name, place && h("span", { class: "small" }, place)));
  find().then((media) => {
    if (!media || !link.isConnected) return;
    const image = picture(media, media.media_type === "video" ? "thumb" : "med");
    link.prepend(image);
    watcher.observe(image);
  }).catch(() => {});
  return h("li", {}, link);
}

async function account() {
  let name = "";
  try { name = (await server.rows("users", { select: "display_name", id: `eq.${me.id}` }))[0]?.display_name ?? ""; } catch (error) { return say(wordsFor(error)); }
  const field = h("input", { name: "name", value: name, maxlength: "80", autocomplete: "name" });
  const answer = await asked("Your Account", null, [["Save", "save"], ["Sign Out", "out", "second"], ["Delete Account…", "delete", "danger"], ["Cancel", "", "second"]],
    h("label", {}, "Name others see", field));
  try {
    if (answer === "save") {
      const next = field.value.trim();
      if (!next || next === name) return;
      if (!await server.change("PATCH", "users", { id: `eq.${me.id}`, select: "id" }, { display_name: next })) throw new Error("not saved");
      albums = null;
      say("Saved.");
      if (!place().toString()) await albumsPage();
    } else if (answer === "out") {
      if (sending) return say("Your photos are still being added.");
      me = null;
      await server.signOut();
      leave();
    } else if (answer === "delete") await deleteAccount();
  } catch (error) { say(wordsFor(error)); }
}

async function deleteAccount() {
  if (sending) return say("Your photos are still being added.");
  const isEmpty = albums && !albums.length && !deleted.length;
  if (!await asked("Delete your account?", `${isEmpty ? "" : `Photos you added stay in the albums, without your name. To take them out, delete them first.${albums?.some((one) => same(one.owner_id, me.id)) ? " In albums you own, nobody can remove people or turn off links afterwards." : ""} `}This can’t be undone.`, [["Delete Account", "yes", "danger"], ["Cancel", "", "second"]])) return;
  try {
    await server.removeMyPicture();
    await server.run("delete_account");
    me = null;
    await server.signOut();
    leave();
    say("Your account is deleted.");
  } catch (error) { say(wordsFor(error)); }
}

function leave() {
  me = albums = album = myself = null;
  deleted = [];
  circle = [];
  blocked = new Set();
  closeViewer();
  for (const box of document.querySelectorAll(".box")) box.close("");
  history.replaceState(null, "", "/app/");
  signInPage();
}
server.whenSignedOut(() => { if (!me) return; leave(); say("Sign in again."); });
// Signed out in another tab, or in as someone else.
window.addEventListener("storage", () => {
  const now = server.me();
  if (!me || same(now?.id, me.id)) return;
  if (now) location.reload(); else leave();
});

// MARK: - One album

const ENTRY = "id,title,story_text,entry_date,created_by,created_at,users!created_by(display_name,is_deleted),"
  + "entry_media(id,storage_path,media_type,width,height,hidden_at,captured_at,sort_order,added_by,created_at,users!added_by(display_name,is_deleted),media_buckets(bucket_id),media_people(person_id))";

const nameOf = (user) => user?.display_name || (user?.is_deleted ? "Former member" : "Someone");

/** `isQuiet`: it's on the screen already, and only what's new comes in. */
async function openAlbum(id, isQuiet) {
  document.body.classList.add("inside");
  const shelf = isQuiet && album?.id === id ? album.shelf : place().get("s");
  if (!isQuiet) { waiting(); scrollTo(0, 0); }
  try {
    if (!albums?.some((one) => one.id === id)) await loadAlbums();
    const group = albums.find((one) => one.id === id);
    if (!group) { await go(null, true); return say("You’re not in that album."); }
    const [members, hidden, shelves, all, named] = await Promise.all([
      server.every("archive_members", { select: "user_id,role,users(display_name,avatar_url,is_deleted)", archive_id: `eq.${id}`, order: "joined_at.asc,user_id.asc" }),
      server.every("blocks", { select: "blocked_id", order: "blocked_id.asc" }),
      isAlbum(group) ? [] : make.shelvesOf(id),
      server.every("entries", { select: ENTRY, archive_id: `eq.${id}`, deleted_at: "is.null", hidden_at: "is.null", order: "created_at.desc,id.asc" }, 200),
      isAlbum(group) ? [] : people.peopleOf(id),
    ]);
    if (!me || place().get("a") !== id) return;
    blocked = new Set(hidden.map((one) => one.blocked_id.toLowerCase()));
    // Newest post first, for the cover.
    const posts = all.filter((post) => !isBlocked(post.created_by)).map((post) =>
      post.entry_media.filter((media) => !media.hidden_at && !isBlocked(media.added_by))
        .map((media) => ({ ...media, post, date: new Date(media.captured_at ?? media.created_at) })).sort((a, b) => a.sort_order - b.sort_order)).filter((some) => some.length);
    const items = posts.flat().sort((a, b) => b.date - a.date || a.sort_order - b.sort_order);
    album = { id, group, members, shelves, posts, items, people: named, shelf: shelves.some((one) => one.id === shelf) ? shelf : null, hearts: isQuiet && album?.id === id ? album.hearts : new Map(), role: members.find((one) => same(one.user_id, me.id))?.role ?? "viewer" };
    drawAlbum();
    loadHearts(album).catch(() => {});
  } catch (error) {
    if (!me || place().get("a") !== id) return;
    // What's on the screen is better than nothing.
    if (isQuiet && album?.id === id) return;
    album = null;
    failed(error, () => openAlbum(id));
  }
}

/** Who loves which photo. By name, never counted. */
async function loadHearts(into) {
  const all = await server.every("media_favorites", { select: "user_id,media_id,entry_media!inner(entries!inner(archive_id))", "entry_media.entries.archive_id": `eq.${into.id}`, order: "media_id.asc,user_id.asc" });
  // Once each: they may have loved one while this was on its way.
  for (const { user_id, media_id } of all) into.hearts.set(media_id, [...new Set([...(into.hearts.get(media_id) ?? []), user_id.toLowerCase()])]);
  if (viewer && album === into) viewer.settle();
}

const shown = () => album.shelf ? album.items.filter((one) => one.media_buckets?.some((b) => b.bucket_id === album.shelf)) : album.items;
const label = (item) => `${item.media_type === "video" ? "Video" : "Photo"} by ${nameOf(item.users)}, ${written(item.date)}`;

const onShelf = () => album.shelves.find((one) => one.id === album.shelf);
const canAdd = () => album.role === "owner" || album.role === "contributor";

/** The chosen photo, for as long as it's here to be seen. Otherwise the newest
    in an album. In a collection a wide one, and not from the newest post if
    there's another. Never a film if there's a photo. */
function coverPhoto() {
  const { group, items, posts } = album, list = shown(), isPhoto = (one) => one.media_type !== "video";
  const chosen = album.shelf ? onShelf().cover_media_id : group.metadata?.about?.cover_media_id;
  const first = list.find((one) => one.id === chosen);
  if (first && (isPhoto(first) || isAlbum(group))) return first;
  if (album.shelf || isAlbum(group)) return list.find(isPhoto) ?? list[0];
  return coverOfPosts(posts) ?? items[0];
}

function countText() {
  const list = shown(), films = list.filter((one) => one.media_type === "video").length, photos = list.length - films;
  if (isAlbum(album.group) || album.shelf) return list.length ? [photos && counted(photos, "Photo", "Photos"), films && counted(films, "Video", "Videos")].filter(Boolean).join(", ") : "No Photos Yet";
  return list.length ? [photos ? photosIn(photos) : counted(films, "video", "videos"), counted(album.members.length, "person", "people")].join(" · ") : "";
}

/** "You, Ann, and Ben", or "You, Ann and 3 others". */
function peopleText(others) {
  if (!others.length) return "Only you so far";
  return others.length < 3 ? listed(["You", ...others]) : `You, ${others[0]} and ${others.length - 1} others`;
}

/** The faces of who's in here, and the way to the page about them. Whoever is
    looking first, then by name. */
function peopleRow() {
  const all = [...album.members].sort((a, b) => same(b.user_id, me.id) - same(a.user_id, me.id) || nameOf(a.users).localeCompare(nameOf(b.users)));
  const fit = all.length > 12 ? all.slice(0, 11) : all;
  return h("button", { class: "people", "aria-label": `People: ${peopleText(all.filter((one) => !same(one.user_id, me.id)).map((one) => nameOf(one.users)))}`, onclick: showPeople },
    h("span", { class: "faces" }, fit.map((one) => face(one.users)), all.length > fit.length && h("span", { class: "face" }, `+${all.length - fit.length}`)), h("span", { class: "small" }, "›"));
}

function drawAlbum() {
  album.isChanged = false;
  const { group, shelves } = album, shelf = onShelf(), mayAdd = canAdd(), chosen = coverPhoto(), list = shown();
  const files = h("input", { type: "file", accept: "image/*", multiple: true, hidden: true, onchange: () => { choose([...files.files]); files.value = ""; } });
  const addPhotos = () => sending ? say("Your photos are still being added.") : files.click();
  const isWhole = !isAlbum(group) && !shelf;
  const add = async () => {
    if (!isWhole) return addPhotos();
    const answer = await asked("Add", null, [["Add Photos", "photos", "second"], ["New Album", "album", "second"], ["Cancel", "", "second"]]);
    if (answer === "photos") addPhotos();
    if (answer === "album") newShelf();
  };
  const words = shelf ? shelf.note : group.description;
  const showShelf = (id) => () => { goShelf(id); drawAlbum(); };
  show(shelf?.name ?? group.name,
    h("header", { class: "bar over" },
      h("button", { class: "round", "aria-label": isFromAll ? "Albums" : "Your Page", onclick: () => go(isFromAll ? { all: 1 } : null) }, "‹"),
      h("button", { class: "round", "aria-label": "More", onclick: more }, "•••")),
    h("div", { class: `top-photo ${chosen ? "" : "bare"}` }, chosen ? picture(chosen, "med") : icon("photo"),
      h("div", { class: "on-it" }, h("h1", {}, shelf?.name ?? group.name),
        h("div", { class: "under-name" }, h("p", {}, countText()),
          h("div", { class: "cover-buttons" }, mayAdd && round("Invite People", "share", share), mayAdd && round(isWhole ? "Add" : "Add Photos", "add", add))))),
    files,
    peopleRow(),
    words && h("p", { class: "about" }, words),
    shelves.length > 0 && h("div", { class: "shelves", role: "group", "aria-label": "Albums" },
      [{ id: null, name: "All" }, ...shelves].map((one) => h("button", { "aria-pressed": String(album.shelf === one.id), onclick: showShelf(one.id) }, one.name))),
    list.length ? h("ul", { class: "grid" }, list.map((item) => h("li", {}, h("button", { "aria-label": label(item), onclick: () => go({ a: album.id, p: item.id }) },
      picture(item, "thumb"), item.media_type === "video" ? h("span", { class: "video", "aria-hidden": "true" }, "▶") : server.isLive(item) && h("span", { class: "video" }, icon("live"))))))
      : mayAdd ? h("div", { class: "first-steps" },
        h("button", { class: "button", onclick: addPhotos }, icon("photo"), "Add Photos"),
        isWhole && h("button", { class: "button second", onclick: newShelf }, icon("stack"), "New Album"),
        h("button", { class: "button second", onclick: share }, icon("invite"), "Invite People"))
      : h("p", { class: "empty" }, "No photos yet."));
  if (sending) showProgress();
}

/** Which album of the collection is open is in the address too. */
function goShelf(id) {
  album.shelf = id;
  history.replaceState(history.state, "", `/app/?${new URLSearchParams({ a: album.id, ...(id ? { s: id } : {}) })}`);
}

/** Asks for a new album in this collection, and gives it. */
async function makeShelf(into, late) {
  // The server may not have room for the words yet.
  const hasWords = into.shelves.length ? "note" in into.shelves[0] : await server.rows("buckets", { select: "note", limit: 1 }).then(() => true, () => false);
  if (album !== into) return null;
  const made = await nameForm({
    title: "New Album", example: "Fishing", footer: `Everyone in ${into.group.name} can see it.`, hasWords,
    save: (name, words) => make.makeShelf(into.id, name, words), late,
  });
  if (!made || album !== into) return null;
  if (!into.shelves.some((one) => one.id === made.id)) into.shelves.push(made);
  hasShelves = true;
  return made;
}

/** It opens at once. */
async function newShelf() {
  const into = album, made = await makeShelf(into, () => { if (album === into) openAlbum(into.id, true); });
  if (!made) return;
  goShelf(made.id);
  scrollTo(0, 0);
  drawAlbum();
}

// MARK: - People

async function showPeople() {
  const { id, group, members, role } = album, isOwner = role === "owner";
  const answer = await asked("People", null, [["Done", ""]],
    h("ul", { class: "names" }, members.map((one) => h("li", {}, face(one.users), h("span", {}, nameOf(one.users), h("span", { class: "small" }, inWords(one.role))),
      isOwner && one.role !== "owner" && h("button", { class: "quiet", value: one.user_id, "aria-label": `Remove ${nameOf(one.users)}` }, "Remove…")))));
  if (!answer) return;
  try {
    const name = nameOf(members.find((one) => one.user_id === answer).users);
    if (!await asked("Remove this person?", `${name} loses access to ${group.name}. What they shared stays. People who haven’t joined yet may need a new link.`, [["Remove", "yes", "danger"], ["Cancel", "", "second"]])) return;
    if (!await server.change("DELETE", "archive_members", { archive_id: `eq.${id}`, user_id: `eq.${answer}`, select: "user_id" })) throw new server.Trouble("refused");
    say("Removed.");
    if (album?.id === id) await openAlbum(id, true);
  } catch (error) { say(wordsFor(error)); }
}
const inWords = (role) => role === "owner" ? "Owner" : role === "contributor" ? "Can add" : "Can only look";

// MARK: - Inviting

/** What someone new will see. Without numbers if this person blocked someone:
    theirs would be missing here, and the others see those too. */
function whatTheySee() {
  const { group, items } = album, films = items.filter((one) => one.media_type === "video").length, photos = items.length - films;
  const counts = blocked.size ? [] : [photos && photosIn(photos), films && counted(films, "video", "videos")].filter(Boolean);
  return `${album.shelf ? `“${onShelf().name}” is part of ${group.name}. ` : ""}They’ll see everything in ${group.name}${counts.length ? `, including the ${counts.join(" and ")} already here` : ""}.`;
}

/** The one page to invite people. Always to the whole collection, also from
    one of its albums. */
async function share() {
  const into = album, { id, group } = into, isOwner = into.role === "owner";
  let invites = null, may = "contributor";
  while (album === into) {
    const note = h("p", { class: "small" }), others = h("div");
    const explain = () => { may = role.value; note.textContent = may === "viewer" ? "They can’t add or invite." : "They can also invite others."; };
    const role = h("select", { name: "role", "aria-label": "What they can do", onchange: explain }, h("option", { value: "contributor", selected: may !== "viewer" }, "They can add photos"), h("option", { value: "viewer", selected: may === "viewer" }, "They can only look"));
    explain();
    const list = () => others.replaceChildren(...(invites?.length ? [h("h3", {}, "Other Links"), h("ul", { class: "names" }, invites.map((one) => h("li", {},
      h("span", {}, h("span", { class: "code" }, one.code), h("span", { class: "small" }, `${inWords(one.role)} · ${one.use_count === 0 ? "Not used yet" : one.use_count === 1 ? "Used once" : `Used ${one.use_count} times`}`), one.expires_at && h("span", { class: "small" }, `Until ${until(one)}`)),
      h("span", { class: "two" }, h("button", { class: "quiet", value: `send ${one.id}`, "aria-label": `Share ${one.code}` }, "Share"), (isOwner || same(one.created_by, me.id)) && h("button", { class: "quiet", value: `off ${one.id}`, "aria-label": `Turn off ${one.code}` }, "Turn Off…")))))] : []));
    if (invites) list();
    make.invitesOf(id).then((all) => { invites = all.filter((one) => !make.hasEnded(one)); list(); }).catch(() => {});
    const answer = await asked("Invite People", whatTheySee(), [["Share Link", "link"], ["QR Code", "scan", "second"], ["Done", "", "second"]], [role, note, h("p", { class: "small" }, "Anyone with the link can join, for 30 days.")], false, others);
    if (!answer) return;
    const [what, which] = answer.split(" "), slow = setTimeout(() => say("One moment…"), 600);
    try {
      if (what === "off") {
        clearTimeout(slow);
        if (!await asked("Turn off this link?", "Nobody else can join with it. Members stay.", [["Turn Off", "yes", "danger"], ["Cancel", "", "second"]])) continue;
        if (!await server.change("DELETE", "invites", { id: `eq.${which}`, select: "id" })) throw new server.Trouble("refused");
        invites = invites.filter((one) => one.id !== which);
        // Once the window is back, or it would be behind it.
        setTimeout(say, 50, "Turned off.");
        continue;
      }
      const invite = what === "send" ? invites.find((one) => one.id === which) : await make.invitation(id, may, what === "scan");
      clearTimeout(slow);
      hush("One moment…");
      if (album !== into) return;
      if (what !== "scan") { await sendLink(invite, group); continue; }
      const end = new Date(invite.expires_at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
      await asked("QR Code", null, [["Done", ""]], h("div", { class: "scan" }, drawCode(make.linkFor(invite.code)), h("p", {}, h("strong", {}, `Scan to join “${group.name}”.`)), h("p", { class: "small" }, `Anyone who scans it can see everything${invite.role === "viewer" ? "" : ", add and invite"}, until ${end}.`)));
    } catch (error) {
      clearTimeout(slow);
      if (error.kind === "signed-out") return;
      setTimeout(say, 50, wordsFor(error));
    }
  }
}

/** The last day a link can be used on, or the hour if that's today. */
function until(invite) {
  const end = new Date(Date.parse(invite.expires_at) - 1);
  return plain(end) === plain(new Date()) ? end.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : written(end);
}

async function sendLink(invite, group) {
  const link = make.linkFor(invite.code), mine = album.members.find((one) => same(one.user_id, me.id))?.users?.display_name?.trim().split(/\s+/)[0];
  const text = `Hi${mine ? `, it’s ${mine}` : ""}! You’re invited to “${group.name}” on Bumbs. It’s a private photo ${isAlbum(group) ? "album" : "collection"}${invite.role === "viewer" ? "" : ", and you can add your own photos"}.\n\nTap to join${invite.expires_at ? ` by ${until(invite)}` : ""}.\n\n${link}`;
  // On a phone, the list of apps to send it with.
  if (navigator.share && /Android|iPhone|iPad|Mobile/.test(agent)) {
    try { return await navigator.share({ text }); } catch (error) { if (error.name === "AbortError") return; }
  }
  const field = h("input", { name: "link", readonly: true, value: link, "aria-label": "Link", onfocus: () => field.select() });
  const copy = h("button", { class: "button", type: "button", autofocus: true, onclick: async () => {
    try { await navigator.clipboard.writeText(link); copy.textContent = "Copied"; } catch { field.focus(); say("Copy the marked link."); }
  } }, "Copy Link");
  await asked("Send this link", `Anyone with it can ${invite.role === "viewer" ? "join and look" : "join, look, add and invite"}.`, [["Done", "", "second"]], [field, copy]);
}

// MARK: - The rest of it

async function more() {
  const { id, group, role } = album, isOwner = role === "owner", what = isAlbum(group) ? "Album" : "Collection";
  const answer = await asked(group.name, null, [isOwner && ["Edit…", "edit", "second"], canAdd() && ["Hidden Photos", "hidden", "second"], isOwner ? [`Delete ${what}…`, "delete", "danger"] : [`Leave ${what}…`, "leave", "danger"], ["Cancel", "", "second"]].filter(Boolean));
  if (answer === "hidden") return showHidden();
  if (answer === "edit") return edit();
  if (!answer) return;
  if (sending) return say("Your photos are still being added.");
  try {
    if (answer === "delete") {
      if (!await asked(`Delete “${group.name}”?`, "It’s gone for everyone. Nothing is erased. Bring it back on your page, under Recently Deleted.", [["Delete", "yes", "danger"], ["Cancel", "", "second"]])) return;
      await make.setDeleted(id, true);
      albums = null;
      await go(null, true);
      return say("Deleted.");
    }
    if (!await asked(`Leave “${group.name}”?`, "You won’t see it any more, and you’ll need an invitation to come back. What you added stays for the others.", [["Leave", "yes", "danger"], ["Cancel", "", "second"]])) return;
    await server.change("DELETE", "archive_members", { archive_id: `eq.${id}`, user_id: `eq.${me.id}`, select: "user_id" });
    // The server answers "fine" either way, so ask what's left.
    if ((await loadAlbums()).some((one) => one.id === id)) throw new Error("still in");
    await go(null, true);
    say(`You left the ${what.toLowerCase()}.`);
  } catch (error) { say(wordsFor(error)); }
}

/** What was put out of sight, for those who may bring it back: whoever posted,
    added or hid it, and the owner. */
async function showHidden() {
  const into = album, isOwner = into.role === "owner", mayBring = (...who) => isOwner || who.some((id) => same(id, me.id));
  const MEDIA = "id,storage_path,media_type,added_by,created_at,captured_at,hidden_at,users!added_by(display_name,is_deleted)";
  let photos, posts;
  try {
    [photos, posts] = await Promise.all([
      server.every("entry_media", { select: `${MEDIA},hidden_by,entries!inner(archive_id,created_by)`, "entries.archive_id": `eq.${into.id}`, "entries.deleted_at": "is.null", "entries.hidden_at": "is.null", hidden_at: "not.is.null", order: "hidden_at.desc,id.asc" }),
      server.every("entries", { select: `id,title,created_by,hidden_by,users!created_by(display_name,is_deleted),entry_media(${MEDIA})`, archive_id: `eq.${into.id}`, deleted_at: "is.null", hidden_at: "not.is.null", order: "hidden_at.desc,id.asc" }),
    ]);
  } catch (error) { return say(wordsFor(error)); }
  if (album !== into) return;
  photos = photos.filter((one) => mayBring(one.entries.created_by, one.added_by, one.hidden_by));
  posts = posts.filter((one) => mayBring(one.created_by, one.hidden_by));
  let isChanged = false;
  const by = (id) => { const name = same(id, me.id) ? "you" : into.members.find((one) => same(one.user_id, id))?.users?.display_name; return name ? `Hidden by ${name}` : null; };
  const list = h("ul", { class: "names" });
  const row = (media, title, day, hiddenBy, bring) => {
    const image = media && picture(media, "thumb"), button = h("button", { class: "quiet", type: "button", "aria-label": `Show again: ${title}`, onclick: async () => {
      button.disabled = true;
      try { await bring(); isChanged = true; line.remove(); if (!list.childElementCount) list.replaceChildren(h("li", {}, "No hidden photos.")); } catch (error) { button.disabled = false; button.textContent = error.kind === "offline" ? "No connection" : "Didn’t work"; }
    } }, "Show Again"), line = h("li", {}, h("span", { class: "hidden-one" }, image, h("span", {}, title, day && h("span", { class: "small" }, day), by(hiddenBy) && h("span", { class: "small" }, by(hiddenBy)))), button);
    if (image) watcher.observe(image);
    return line;
  };
  list.append(...posts.map((one) => row(one.entry_media[0], one.title || `Post by ${nameOf(one.users)}`, null, one.hidden_by, () => server.run("hide_post", { p_post: one.id, p_hidden: false }))),
    ...photos.map((one) => row(one, `By ${nameOf(one.users)}`, written(new Date(one.captured_at ?? one.created_at)), one.hidden_by, () => server.hide([one.id], false))));
  if (!list.childElementCount) list.append(h("li", {}, "No hidden photos."));
  await asked("Hidden Photos", null, [["Done", ""]], list);
  if (isChanged && album === into) await openAlbum(into.id, true);
}

async function edit() {
  const { group } = album, before = { name: group.name, words: group.description ?? "" };
  await nameForm({ title: "Edit", go: "Save", ...before, save: async (name, words) => {
    // Only what they changed: the rest may be newer on the server.
    const row = { ...(name === before.name ? {} : { name }), ...(words === before.words.trim() ? {} : { description: words || null }) };
    if (Object.keys(row).length) await make.save("archives", group.id, row);
    Object.assign(group, row);
    return true;
  } });
  if (album?.group === group && !viewer) drawAlbum();
}

// MARK: - One photo, large

/** Back where they came from, or to the album if they came by a link. */
const leavePhoto = () => history.state?.isInside ? history.back() : go({ a: album.id }, true);

function openViewer(id) {
  const list = shown();
  const start = list.findIndex((one) => one.id === id);
  if (start < 0) return go({ a: album.id }, true);
  if (viewer) return;
  const track = h("div", { class: "track", tabindex: "0", "aria-label": "Photos" }, list.map((item) => h("figure", { "aria-label": label(item), role: "group" })));
  // Twice "back" would leave the album too.
  let isLeaving = false;
  const out = () => { if (!isLeaving) { isLeaving = true; leavePhoto(); } };
  const heart = h("button", { class: "round", onclick: love });
  const day = h("strong"), count = h("span", { class: "small" }), who = h("p", { class: "who" }), names = h("p", {}), story = h("p", { class: "story" }), loved = h("p", { class: "small" });
  const box = h("dialog", { class: "viewer", "aria-label": "Photo" }, track,
    h("div", { class: "bar over" }, h("button", { class: "round", "aria-label": "Close", onclick: out }, "✕"),
      h("p", { class: "when" }, day, count), h("div", {}, heart, h("button", { class: "round", "aria-label": "More", onclick: photoMenu }, "•••"))),
    h("button", { class: "round side left", "aria-label": "Previous", onclick: () => move(-1) }, "‹"),
    h("button", { class: "round side right", "aria-label": "Next", onclick: () => move(1) }, "›"),
    h("div", { class: "under" }, names, story, loved, who));
  box.addEventListener("cancel", (event) => { event.preventDefault(); out(); });
  // Android's back button may close it without asking first.
  box.addEventListener("close", () => { if (viewer?.box === box) out(); });
  const urls = new Map();
  let at = start;

  /** The large one only of the photo they're looking at. The ones beside it
      wait as small ones: a computer would load three large ones for each. */
  async function load(i) {
    const frame = track.children[i], item = list[i], isFilm = item?.media_type === "video";
    if (!frame) return;
    if (!frame.childElementCount || frame.hasFailed) {
      frame.hasFailed = false;
      frame.replaceChildren();
      frame.image = h("img", { alt: label(item), draggable: "false" });
      frame.asked = new Set();
      frame.append(frame.image);
      if (server.isLive(item)) frame.stop = moves(frame, item);
    }
    const { image, asked } = frame, large = innerWidth * devicePixelRatio > 1300 ? "full" : "med";
    for (const size of isFilm ? ["thumb"] : large === "med" || i === at ? ["thumb", large] : ["thumb"]) {
      if (asked.has(size)) continue;
      asked.add(size);
      try {
        const url = URL.createObjectURL(await server.photo(item, size));
        // The large one may have been faster.
        if (!image.isConnected || (size === "thumb" && image.isLarge)) { URL.revokeObjectURL(url); continue; }
        urls.set(i, [...(urls.get(i) ?? []), url]);
        image.isLarge = size !== "thumb";
        image.src = url;
      } catch (error) {
        asked.delete(size);
        if (size === "thumb" && !isFilm) continue;
        if (image.getAttribute("src") || !image.isConnected) continue;
        frame.hasFailed = true;
        frame.replaceChildren(h("p", {}, error.kind === "offline" ? "No connection." : "This photo can’t be shown."));
      }
    }
    if (!isFilm || !image.isConnected || frame.isFilm) return;
    frame.isFilm = true;
    try {
      // Nothing of it is loaded before a tap.
      const film = h("video", { playsinline: true, preload: "none", src: await server.videoLink(item) }), start = h("button", { class: "round play", "aria-label": "Play", onclick: () => film.play().catch(() => {}) }, "▶");
      film.addEventListener("play", () => { start.hidden = film.controls = true; });
      film.addEventListener("ended", () => { film.currentTime = 0; start.hidden = film.controls = false; });
      if (urls.get(i)) film.poster = urls.get(i)[0];
      if (image.isConnected) frame.replaceChildren(film, start);
    } catch { /* Its picture stays. */ }
    frame.isFilm = false;
  }

  function settle() {
    const item = list[at];
    for (let i = 0; i < list.length; i++) {
      if (Math.abs(i - at) <= 1) load(i);
      else if (Math.abs(i - at) > 3 && track.children[i].childElementCount) {
        track.children[i].stop?.();
        track.children[i].replaceChildren();
        for (const url of urls.get(i) ?? []) URL.revokeObjectURL(url);
        urls.delete(i);
      }
    }
    for (const film of track.querySelectorAll("video")) if (film.parentElement !== track.children[at]) film.pause();
    for (const frame of track.children) if (frame !== track.children[at]) frame.stop?.();
    const hearts = album.hearts.get(item.id) ?? [];
    const mine = hearts.includes(me.id);
    heart.textContent = mine ? "♥" : "♡";
    heart.setAttribute("aria-label", "Love");
    heart.setAttribute("aria-pressed", String(mine));
    day.textContent = written(item.date);
    count.textContent = `${at + 1} of ${list.length}`;
    who.textContent = `Added by ${nameOf(item.users)}`;
    names.textContent = listed(peopleIn(item).map(calledHere));
    names.hidden = !names.textContent;
    const text = [item.post.title === album.group.name ? "" : item.post.title, item.post.story_text].filter(Boolean).join("\n");
    story.textContent = text;
    story.hidden = !text;
    const lovers = hearts.map((id) => id === me.id ? "You" : album.members.find((one) => same(one.user_id, id))).filter(Boolean).map((one) => one === "You" ? one : nameOf(one.users));
    loved.textContent = lovers.length ? `♥ ${lovers.join(", ")}` : "";
    loved.hidden = !lovers.length;
    box.querySelector(".left").hidden = at === 0;
    box.querySelector(".right").hidden = at === list.length - 1;
  }

  function move(by) {
    const to = Math.min(list.length - 1, Math.max(0, at + by));
    track.scrollTo({ left: to * track.clientWidth, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }
  track.addEventListener("scroll", () => {
    const now = Math.round(track.scrollLeft / track.clientWidth);
    if (now === at || !list[now]) return;
    at = now;
    history.replaceState(history.state, "", `/app/?${new URLSearchParams({ a: album.id, p: list[at].id })}`);
    settle();
  }, { passive: true });
  box.addEventListener("keydown", (event) => {
    if (event.target.closest("video")) return;
    if (event.key === "ArrowLeft") { event.preventDefault(); move(-1); }
    if (event.key === "ArrowRight") { event.preventDefault(); move(1); }
  });
  const stay = new ResizeObserver(() => { track.scrollLeft = at * track.clientWidth; });

  let isLoving = false;
  async function love() {
    if (isLoving) return;
    isLoving = true;
    const item = list[at], into = album, before = into.hearts.get(item.id) ?? [], mine = before.includes(me.id);
    into.hearts.set(item.id, mine ? before.filter((id) => id !== me.id) : [...before, me.id]);
    settle();
    try {
      if (mine) await server.change("DELETE", "media_favorites", { user_id: `eq.${me.id}`, media_id: `eq.${item.id}`, select: "media_id" });
      else await server.add("media_favorites", { user_id: me.id, media_id: item.id });
    } catch (error) {
      into.hearts.set(item.id, before);
      if (viewer) settle();
      say(wordsFor(error));
    }
    isLoving = false;
  }

  async function photoMenu() {
    const item = list[at], isMine = same(item.added_by, me.id), mayAdd = canAdd(), what = item.media_type === "video" ? "Video" : "Photo", isWhole = !isAlbum(album.group);
    const answer = await asked(what, null, [["Save", "save"],
      isWhole && mayAdd && ["Albums…", "albums", "second"],
      isWhole && (mayAdd || peopleIn(item).some((one) => one.account === me.id)) && ["Who’s in This?…", "people", "second"],
      mayAdd && [`Hide ${what}…`, "hide", "second"],
      !isMine && ["Report…", "report", "danger"],
      mayAdd && (isMine || album.role === "owner") && ["Delete…", "delete", "danger"], ["Cancel", "", "second"]].filter(Boolean));
    try {
      if (answer) await { save, albums: albumsOf, people: whoIsIn, hide: hidePhoto, report, delete: remove }[answer](item);
    } catch (error) { say(wordsFor(error)); }
  }

  viewer = { box, settle, close() { stay.disconnect(); for (const list of urls.values()) list.forEach((url) => URL.revokeObjectURL(url)); box.remove(); } };
  document.body.append(box);
  box.showModal();
  stay.observe(track);
  track.scrollLeft = at * track.clientWidth;
  settle();
  track.focus();
}

function closeViewer() {
  viewer?.close();
  viewer = null;
}

/** A Live Photo moves while it's held, with its sound, or once by its mark.
    Its film is only loaded then, and may be missing: then it's a photo. */
function moves(frame, item) {
  let film = null, timer;
  const stop = () => { clearTimeout(timer); film?.remove(); film = null; };
  const play = async () => {
    if (film) return;
    const mine = film = h("video", { class: "moving", playsinline: true, "aria-hidden": "true" });
    const isOver = () => { if (film === mine) stop(); };
    mine.addEventListener("ended", isOver);
    mine.addEventListener("error", isOver);
    try {
      const link = await server.filmLink(item);
      if (film !== mine) return;
      mine.src = link;
      frame.append(mine);
      // Some browsers only allow it without sound.
      await mine.play().catch((error) => { if (error.name !== "NotAllowedError") throw error; mine.muted = true; return mine.play(); });
    } catch { isOver(); }
  };
  const { image } = frame;
  image.addEventListener("pointerdown", (event) => { if (event.isPrimary && event.button === 0) timer = setTimeout(play, 300); });
  for (const end of ["pointerup", "pointercancel", "pointerleave"]) image.addEventListener(end, stop);
  image.addEventListener("contextmenu", (event) => event.preventDefault());
  frame.append(h("button", { class: "live", "aria-label": "Play Live Photo", onclick: play }, icon("live"), "LIVE"));
  return stop;
}

/** The people here who are named on a photo. */
const peopleIn = (item) => (item.media_people ?? []).map((one) => album.people.find((person) => same(person.id, one.person_id))).filter((one) => one && !isBlocked(one.account));
const calledHere = (person) => person.account === me.id ? "You" : person.name;

async function save(item) {
  const isFilm = item.media_type === "video";
  const blob = await (isFilm ? server.video(item) : server.photo(item, "full"));
  const url = URL.createObjectURL(blob);
  const link = h("a", { href: url, download: `${album.group.name.replace(/[^\p{L}\p{N} -]/gu, "").trim() || "Bumbs"} ${plain(item.date)}.${isFilm ? "mp4" : "jpg"}` });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Off the page, and back to the others. */
function takeOut(item) {
  album.items = album.items.filter((one) => one.id !== item.id);
  album.posts = album.posts.map((some) => some.filter((one) => one.id !== item.id)).filter((some) => some.length);
  closeViewer();
  drawAlbum();
  leavePhoto();
}

async function hidePhoto(item) {
  const into = album, what = item.media_type === "video" ? "Video" : "Photo";
  if (!await asked(`Hide this ${what.toLowerCase()}?`, `It’s hidden for everyone in ${into.group.name}, not deleted. Find it under •••, in Hidden Photos.`, [[`Hide ${what}`, "yes"], ["Cancel", "", "second"]])) return;
  await server.hide([item.id], true);
  if (album === into) takeOut(item);
  say("Hidden.", async () => {
    try {
      await server.hide([item.id], false);
      if (album?.id === into.id && !viewer) await openAlbum(into.id, true); else if (album?.id === into.id) album.isOld = true;
    } catch (error) { say(wordsFor(error)); }
  });
}

/** The albums a photo is in, to tick. */
async function albumsOf(item) {
  const into = album, before = new Set((item.media_buckets ?? []).map((one) => one.bucket_id)), now = new Set(before);
  const list = h("ul", { class: "names" }), fill = () => list.replaceChildren(...into.shelves.map((one) => tick(one.name, null, now.has(one.id), (event) => event.target.checked ? now.add(one.id) : now.delete(one.id))));
  fill();
  const isSaved = await sheet("Albums", [h("button", { class: "quiet", type: "button", onclick: async () => {
    const made = await makeShelf(into).catch((error) => say(wordsFor(error)));
    if (made) { now.add(made.id); fill(); }
  } }, "New Album"), list], async () => {
    await server.pair("media_buckets", [...now].filter((id) => !before.has(id)).map((id) => ({ media_id: item.id, bucket_id: id })));
    const off = [...before].filter((id) => !now.has(id));
    if (!off.length) return;
    const those = { media_id: `eq.${item.id}`, bucket_id: `in.(${off.join(",")})`, select: "bucket_id" };
    await server.change("DELETE", "media_buckets", those);
    // The server says "fine" also when it changed nothing.
    if ((await server.rows("media_buckets", those)).length) throw new server.Trouble("refused");
  });
  if (album !== into) return;
  if (isSaved) item.media_buckets = [...now].map((id) => ({ bucket_id: id }));
  into.isChanged = true;
}

/** Whom a photo shows: people here, and accounts from their other
    collections. Nobody new is made before Save. */
async function whoIsIn(item) {
  const into = album, mayAll = canAdd(), mine = me.id;
  const names = new Map((albums ?? []).map((one) => [one.id, one.name]));
  let here, before;
  [here, before] = await Promise.all([people.peopleOf(into.id), people.namedIn(item.id)]);
  if (album !== into) return;
  // Who may only look isn't choosing from anyone.
  here = here.filter((one) => !isBlocked(one.account) && (mayAll || before.includes(one.id)));
  // Someone hidden by a block is still named, and stays so.
  before = before.filter((id) => here.some((one) => one.id === id));
  const accounts = people.accountsFor(into.id, circle, names, isBlocked, mine), on = new Set(before);
  // Chosen, and not a person here yet.
  let waiting = [];
  const list = h("ul", { class: "names" }), note = h("p", { class: "small", role: "status" });
  const field = mayAll && h("input", { name: "who", "aria-label": "Name", placeholder: "Name", autocomplete: "off", enterkeyhint: "done", maxlength: "200", oninput: () => { note.textContent = ""; draw(); } });
  const isWaiting = (id) => waiting.some((one) => one.account?.id === id);

  function pick(choice) {
    if (choice.here) on.add(choice.here.id);
    else if (!(choice.account ? isWaiting(choice.account.id) : waiting.some((one) => people.isSame(one.name, choice.name) && !choice.isOther))) waiting.push(choice);
    field.value = "";
    draw();
  }
  /** Says no only to Cancel. */
  async function settleOne(ask) {
    const answer = await asked(`Is this the same ${ask.name}?`, `${ask.name} is ${ask.isHere ? "already in People" : "on Bumbs"}.`, [["Same Person", "yes"], ["Someone Else", "no", "second"], ["Cancel", "", "second"]]);
    if (!answer) return false;
    pick(answer === "yes" ? ask.yes : { ...ask.no, isOther: true });
    return true;
  }
  const choose = async (choice) => { const ask = people.question(choice, here); return ask ? settleOne(ask) : (pick(choice), true); };
  /** What's typed, as someone. */
  async function takeTyped() {
    const said = people.answer(field.value, here, accounts, mine);
    if (!said) { field.value = ""; draw(); return true; }
    if (said.isSeveral) { note.textContent = `Which ${field.value.trim()}? Tap one in the list.`; return false; }
    return said.ask ? settleOne(said.ask) : (pick(said.pick), true);
  }

  function draw() {
    const typed = field ? field.value : "", found = people.matching(typed, here, mayAll ? accounts : [], mine);
    const flip = (id) => (event) => { event.target.checked ? on.add(id) : on.delete(id); };
    // An account that was said to be someone here is on that person's row.
    const tiedNow = new Map(waiting.filter((one) => one.sameAs).map((one) => [one.sameAs.id, one]));
    const drop = (choice) => { waiting = waiting.filter((one) => one !== choice); draw(); };
    list.replaceChildren(
      ...waiting.filter((one) => one.name).map((one) => tick(one.name, null, true, () => drop(one))),
      ...found.people.map((one) => tiedNow.has(one.id) ? tick(one.name, null, true, () => drop(tiedNow.get(one.id)))
        : tick(calledHere(one), null, on.has(one.id), flip(one.id), !mayAll && !(one.account === mine && before.includes(one.id)))),
      ...found.accounts.filter((one) => !waiting.some((other) => other.sameAs && other.account.id === one.id)).map((one) => tick(one.id === mine ? "You" : one.name, one.from && `From ${one.from}`, isWaiting(one.id), async (event) => {
        if (!event.target.checked) return drop(waiting.find((other) => other.account?.id === one.id));
        if (!await choose({ account: one })) draw();
      })),
      ...(mayAll && found.isNew ? [h("li", {}, h("button", { class: "quiet", type: "button", onclick: () => choose({ name: typed.trim() }) }, `Add “${typed.trim()}”`))] : []));
    if (!list.childElementCount) list.append(h("li", {}, "No one named yet."));
  }
  draw();
  field && field.addEventListener("keydown", (event) => { if (event.key === "Enter" && field.value.trim()) { event.preventDefault(); takeTyped(); } });
  const isSaved = await sheet("Who’s in This?", [field, note, list, !mayAll && h("p", { class: "small" }, "You can only look. You can take your own name off.")], async () => {
    if (field && field.value.trim()) {
      const name = field.value.trim(), answer = await asked(`Add “${name}”?`, null, [["Add", "yes"], ["Don’t Add", "no", "second"], ["Cancel", "", "second"]]);
      if (!answer) return false;
      if (answer === "yes") { if (!await takeTyped()) return false; } else { field.value = ""; draw(); }
    }
    // One after the other: what worked isn't done again on the next try.
    while (waiting.length) { on.add(await people.personFor(into.id, waiting[0])); waiting.shift(); }
    await people.setNames(item.id, [...on].filter((id) => !before.includes(id)), before.filter((id) => !on.has(id)));
  });
  if (!isSaved) return;
  item.media_people = [...on].map((id) => ({ person_id: id }));
  into.people = await people.peopleOf(into.id).catch(() => into.people);
  if (viewer && album === into) viewer.settle();
}

async function remove(item) {
  // As in the iPhone app, a post doesn't stay without photos.
  const { post } = item, isOwner = album.role === "owner", isLast = (isOwner || same(post.created_by, me.id)) && album.items.filter((one) => one.post.id === post.id).length === 1;
  if (!await asked("Delete this photo?", `It’s gone for everyone${isLast && post.story_text ? ", with its story" : ""}. This can’t be undone.`, [["Delete", "yes", "danger"], ["Cancel", "", "second"]])) return;
  if (!await server.change("DELETE", "entry_media", { id: `eq.${item.id}`, ...(isOwner ? {} : { added_by: `eq.${me.id}` }), select: "id" })) throw new Error("not deleted");
  // The row decides. A file left behind can't be seen by anyone.
  server.removeFiles(item).catch(() => {});
  if (isLast) removeEmpty(post.id).catch(() => {});
  takeOut(item);
  say("Deleted.");
}

/** Takes a post away if the server says nothing is in it. Says if it was empty. */
async function removeEmpty(id) {
  const isEmpty = !(await server.rows("entry_media", { select: "id", entry_id: `eq.${id}`, limit: 1 })).length;
  if (isEmpty) await server.run("soft_delete_entry", { p_entry: id }).catch(() => {});
  return isEmpty;
}

async function report(item) {
  if (!await asked("Report this photo?", "We’ll look at it. Nobody in the album is told.", [["Report", "yes", "danger"], ["Cancel", "", "second"]])) return;
  await server.add("reports", { reporter_id: me.id, entry_id: item.post.id, reported_user_id: item.added_by ?? item.post.created_by, reason: `Photo ${item.id} (browser)` });
  say("Reported. Thank you.");
}

// MARK: - Adding photos

async function choose(files) {
  if (!files.length) return;
  const photos = files.filter((file) => !file.type.startsWith("video/"));
  if (!photos.length) return say("Only photos for now, no videos.");
  const into = album, shelf = onShelf(), n = photos.length, others = into.members.length - 1;
  const answer = await asked(shelf ? `Add ${photosIn(n)} to ${shelf.name}?` : `Add ${photosIn(n)}?`, others > 0 ? `${counted(others, "other person", "other people")} will see ${n === 1 ? "it" : "them"}.` : null, [["Add", "yes"], ["Cancel", "", "second"]]);
  if (answer && me) send(photos, into, shelf);
}

function showProgress() {
  let bar = document.getElementById("progress");
  if (!sending) return bar?.remove();
  if (!bar) {
    bar = h("div", { id: "progress" }, h("p", { role: "status" }), h("progress", { "aria-label": "Adding photos" }));
    document.body.append(bar);
  }
  bar.querySelector("p").textContent = `Adding ${photosIn(sending.all)}. Keep this page open.`;
  const meter = bar.querySelector("progress");
  meter.max = sending.all;
  meter.value = sending.done;
}

const stayHere = (event) => event.preventDefault();

async function tried(action, times = 3) {
  for (let n = 1; ; n++) {
    try { return await action(); } catch (error) {
      if (n >= times || ["signed-out", "refused"].includes(error.kind)) throw error;
      await new Promise((done) => setTimeout(done, 800 * n * n));
    }
  }
}

async function send(files, into, shelf) {
  const person = me.id, postID = crypto.randomUUID();
  sending = { all: files.length, done: 0 };
  window.addEventListener("beforeunload", stayHere);
  showProgress();
  const rows = [], left = [], here = [];
  let unreadable = 0, twice = 0, trouble = null;
  try {
    // What's already there isn't sent again. If that can't be found out, all go.
    const known = new Map((await server.every("entry_media", { select: "id,content_hash,entries!inner(archive_id)", "entries.archive_id": `eq.${into.id}`, content_hash: "not.is.null", order: "id.asc" }).catch(() => [])).map((one) => [one.content_hash, one.id])), before = new Set(known.values());
    const queue = files.map((file, index) => ({ file, index }));
    const worker = async () => {
      for (let next; (next = queue.shift());) {
        const { file, index } = next;
        let ready;
        try { ready = await prepare(file); } catch { unreadable += 1; sending.done += 1; showProgress(); continue; }
        if (known.has(ready.hash)) { twice += 1; if (before.has(known.get(ready.hash))) here.push(known.get(ready.hash)); sending.done += 1; showProgress(); continue; }
        const id = crypto.randomUUID(), folder = `${into.id.toLowerCase()}/${postID}`;
        known.set(ready.hash, id);
        try {
          await tried(() => server.upload(`${folder}/${id}.jpg`, ready.full));
          // The small ones only make it faster.
          await Promise.allSettled([server.upload(`${folder}/med_${id}.jpg`, ready.med), server.upload(`${folder}/thumb_${id}.jpg`, ready.thumb)]);
          rows.push({ id, entry_id: postID, storage_path: `${folder}/${id}.jpg`, media_type: "photo", width: ready.width, height: ready.height, content_hash: ready.hash, captured_at: ready.takenAt?.toISOString() ?? null, sort_order: index, added_by: person });
        } catch (error) { left.push(file); trouble = error; known.delete(ready.hash); }
        sending.done += 1;
        showProgress();
      }
    };
    await Promise.all([worker(), worker()]);
    if (rows.length) {
      if (server.me()?.id !== person) throw new server.Trouble("signed-out");
      const days = rows.map((row) => row.captured_at).filter(Boolean).map((text) => plain(new Date(text))).sort();
      const first = days[0] ?? plain(new Date()), last = days.at(-1) ?? first;
      try {
        await tried(() => server.add("entries", { id: postID, archive_id: into.id, title: isAlbum(into.group) ? into.group.name : null, entry_date: first, end_date: last === first ? null : last, created_by: person }));
        await tried(() => server.add("entry_media", rows.sort((a, b) => a.sort_order - b.sort_order)));
      } catch (error) {
        // Only the answer may have got lost. If nothing is there, no empty
        // post and no files stay behind. If that can't be found out, they do.
        const isEmpty = await removeEmpty(postID).catch(() => null);
        if (isEmpty) for (const row of rows) await server.removeFiles(row).catch(() => {});
        if (isEmpty !== false) throw error;
      }
    }
  } catch (error) {
    trouble = error;
    left.splice(0, left.length, ...files);
    rows.length = 0;
  }
  // Into the album, also those that were in the collection already. They're
  // safe by now, so trouble here doesn't take them back.
  const filed = shelf ? [...new Set([...rows.map((row) => row.id), ...here])] : [];
  let isFiled = true;
  if (filed.length) await tried(() => server.file(filed, shelf.id)).catch(() => { isFiled = false; });
  sending = null;
  window.removeEventListener("beforeunload", stayHere);
  showProgress();
  if (trouble?.kind === "signed-out") return;
  if ((rows.length || filed.length) && album?.id === into.id && !viewer) await openAlbum(into.id, true);
  else if ((rows.length || filed.length) && album?.id === into.id) album.isOld = true;
  const notes = [rows.length && `${photosIn(rows.length)} added.`, twice && `${twice === 1 ? "1 was" : `${twice} were`} already here.`, unreadable && `${photosIn(unreadable)} can’t be opened in this browser.`, !isFiled && `Not in ${shelf.name} yet. Add them there again.`].filter(Boolean).join(" ");
  if (left.length) {
    const again = await asked(`${photosIn(left.length)} ${left.length === 1 ? "wasn’t" : "weren’t"} added`, `${notes} ${wordsFor(trouble)}`.trim(), [["Try Again", "yes"], ["Not Now", "", "second"]], null, true);
    if (again && me) return send(left, into, shelf);
  } else if (notes) say(notes);
}

// MARK: - Start

async function start() {
  // Inside a frame on someone else's page, a tap could be tricked.
  if (window.top !== window.self) return;
  const at = place();
  const invited = (at.get("c") ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
  let invite = CODE.test(invited) ? invited : null, problem = null, isBack = false;
  if (invited && !invite) say(BAD_CODE);
  if (at.has("code") || at.has("error")) {
    waiting();
    history.replaceState(null, "", "/app/");
    try { ({ invite = null, problem = null } = await server.finishSignIn(at)); isBack = !problem; } catch { problem = "failed"; }
  } else if (at.has("c")) history.replaceState(null, "", "/app/");
  me = server.me();
  if (!me) return signInPage(invite, problem);
  if (invite) return isBack ? join(invite) : (await draw(), wantsToJoin(invite));
  return draw();
}
start();
