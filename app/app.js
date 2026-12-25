// Bumbs in the browser: sign in, make an album, invite, join, look, add
// photos. For everyone without an iPhone. Words and order as in the app.
import * as server from "./server.js";
import * as make from "./make.js";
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
function say(text) {
  said.textContent = text;
  // As a popover it's also seen above an open photo or question.
  if (said.matches(":popover-open")) said.hidePopover();
  said.showPopover();
  clearTimeout(quiet);
  quiet = setTimeout(() => { if (said.matches(":popover-open")) said.hidePopover(); }, 5000);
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

/** A question in its own window. Gives the chosen button's value, or null.
    Going back takes it away, unless it `stays`. */
function asked(title, text, buttons, extra, stays) {
  return new Promise((done) => {
    const box = h("dialog", { class: `box ${stays ? "stays" : ""}`, "aria-labelledby": "box-title" },
      h("form", { method: "dialog" },
        h("h2", { id: "box-title" }, title), text && h("p", {}, text), extra,
        h("div", { class: "choices" }, buttons.map(([label, value, look]) => h("button", { class: `button ${look ?? ""}`, value, formnovalidate: value === "", autofocus: value === "" && (buttons.length === 1 || (!extra && buttons.some((one) => one[2] === "danger"))) }, label)))));
    box.addEventListener("close", () => { box.remove(); done(box.returnValue || null); });
    box.addEventListener("click", (event) => { if (event.target === box) box.close(""); });
    document.body.append(box);
    box.showModal();
  });
}

/** Asks for a name and a few words, and stays until it's saved. A second tap
    does nothing, and what they typed is never lost to a bad connection. */
function nameForm({ title, example, footer, name = "", words = "", hasWords = true, go: label = "Create", save, late }) {
  return new Promise((done) => {
    let isWorking = false, slow, answer = null;
    const nameField = h("input", { name: "name", "aria-label": "Name", placeholder: example ? `Name, like ${example}` : "Name", autocomplete: "off", enterkeyhint: "done", maxlength: "200", required: true, autofocus: true, value: name });
    const wordsField = hasWords && h("input", { name: "words", "aria-label": "A few words", placeholder: "A few words (optional)", autocomplete: "off", enterkeyhint: "done", maxlength: "500", value: words });
    const status = h("p", { class: "small", role: "status" }), button = h("button", { class: "button" }, label), close = h("button", { class: "button second", type: "button", onclick: () => box.close() }, "Cancel");
    const box = h("dialog", { class: "box", "aria-labelledby": "box-title" }, h("form", { method: "dialog", onsubmit: async (event) => {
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
    h("h2", { id: "box-title" }, title), nameField, wordsField, footer && h("p", { class: "small" }, footer), status, h("div", { class: "choices" }, button, close)));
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
  if (!id) return albumsPage();
  // Old: photos were added while one was open large.
  const isOld = album?.id === id && album.isOld && !at.get("p");
  if (!album || album.id !== id || isOld) await openAlbum(id, isOld);
  // They may have gone elsewhere while it loaded.
  if (album?.id === id && at.get("p") && place().get("p") === at.get("p")) openViewer(at.get("p"));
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
  const [all, hidden] = await Promise.all([
    server.every("archives", { select: "id,name,description,metadata,owner_id,created_at", order: "created_at.desc,id.asc" }),
    server.every("blocks", { select: "blocked_id", order: "blocked_id.asc" }),
  ]);
  make.settle(all);
  blocked = new Set(hidden.map((one) => one.blocked_id.toLowerCase()));
  albums = all.filter((group) => !group.metadata?.deleted_at);
  deleted = all.filter((group) => group.metadata?.deleted_at && same(group.owner_id, me?.id));
  return albums;
}
const isBlocked = (id) => blocked.has(id?.toLowerCase());

/** The chosen photo, or the newest. */
async function coverOf(group) {
  const base = { select: "id,storage_path,media_type,added_by,width,height,sort_order,entry_id,entries!inner(archive_id,created_by,created_at)", "entries.archive_id": `eq.${group.id}`, "entries.deleted_at": "is.null", hidden_at: "is.null", media_type: "eq.photo" };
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
  ["New Collection", "Holds many albums", "stack", () => newGroup(false)],
  ["New Album", "Just one album", "photo", () => newGroup(true)],
  ["Join with a Code", "If someone invited you", "letter", () => enterCode()],
];

async function albumsPage() {
  album = null;
  document.body.classList.add("inside");
  if (!albums) waiting();
  const isElsewhere = () => !me || place().get("a");
  try { if (!albums) await loadAlbums(); } catch (error) { return isElsewhere() || failed(error, albumsPage); }
  if (isElsewhere()) return;
  const shelf = (title, groups) => groups.length > 0 && [h("h2", { class: "over-covers" }, title), h("ul", { class: "albums" }, groups.map(cover))];
  // The newest album first. Collections stay where they are.
  const collections = albums.filter((one) => !isAlbum(one)).reverse();
  show("Your Page",
    h("header", { class: "bar" }, h("a", { class: "brand", href: "/app/", "aria-label": "Bumbs" }, brand()),
      h("div", {}, albums.length > 0 && round("Add", "add", addMenu), h("button", { class: "round", "aria-label": "Your account", onclick: account }, "•••"))),
    h("div", { class: "wide" }, h("h1", { class: "unseen" }, "Your Page"),
      shelf("Collections", collections), shelf("Albums", albums.filter(isAlbum)),
      !albums.length && h("div", { class: "starts" }, START.map(([title, words, name, action]) =>
        h("button", { onclick: action }, icon(name), h("span", {}, h("strong", {}, title), h("span", { class: "small" }, words))))),
      deleted.length > 0 && h("button", { class: "quiet", onclick: showDeleted }, "Recently Deleted")));
}

async function addMenu() {
  const answer = await asked("Add", null, [...START.map(([title], i) => [title, String(i), "second"]), ["Cancel", "", "second"]]);
  if (answer) START[answer][3]();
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

function cover(group) {
  const link = h("a", { href: `/app/?a=${group.id}`, onclick: (event) => {
    if (event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    go({ a: group.id });
  } }, icon("photo"), h("span", { class: "name" }, group.name));
  coverOf(group).then((media) => {
    if (!media || !link.isConnected) return;
    const image = picture(media, "med");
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
      say("Saved.");
    } else if (answer === "out") {
      if (sending) return say("Your photos are still being added.");
      me = null;
      await server.signOut();
      leave();
    } else if (answer === "delete") {
      if (sending) return say("Your photos are still being added.");
      const sure = await asked("Delete your account?", `Photos you added stay in the albums, without your name. To take them out, delete them first.${albums?.some((one) => same(one.owner_id, me.id)) ? " In albums you own, nobody can remove people or turn off links afterwards." : ""} This can’t be undone.`, [["Delete Account", "yes", "danger"], ["Cancel", "", "second"]]);
      if (!sure) return;
      await server.removeMyPicture();
      await server.run("delete_account");
      me = null;
      await server.signOut();
      leave();
      say("Your account is deleted.");
    }
  } catch (error) { say(wordsFor(error)); }
}

function leave() {
  me = albums = album = null;
  deleted = [];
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
  + "entry_media(id,storage_path,media_type,width,height,hidden_at,captured_at,sort_order,added_by,created_at,users!added_by(display_name,is_deleted),media_buckets(bucket_id))";

const nameOf = (user) => user?.display_name || (user?.is_deleted ? "Former member" : "Someone");

/** `isQuiet`: it's on the screen already, and only what's new comes in. */
async function openAlbum(id, isQuiet) {
  document.body.classList.add("inside");
  const shelf = isQuiet && album?.id === id ? album.shelf : null;
  if (!isQuiet) { waiting(); scrollTo(0, 0); }
  try {
    if (!albums?.some((one) => one.id === id)) await loadAlbums();
    const group = albums.find((one) => one.id === id);
    if (!group) { await go(null, true); return say("You’re not in that album."); }
    const [members, hidden, shelves, all] = await Promise.all([
      server.every("archive_members", { select: "user_id,role,users(display_name,is_deleted)", archive_id: `eq.${id}`, order: "joined_at.asc,user_id.asc" }),
      server.every("blocks", { select: "blocked_id", order: "blocked_id.asc" }),
      isAlbum(group) ? [] : make.shelvesOf(id),
      server.every("entries", { select: ENTRY, archive_id: `eq.${id}`, deleted_at: "is.null", order: "created_at.desc,id.asc" }, 200),
    ]);
    if (!me || place().get("a") !== id) return;
    blocked = new Set(hidden.map((one) => one.blocked_id.toLowerCase()));
    // Newest post first, for the cover.
    const posts = all.filter((post) => !isBlocked(post.created_by)).map((post) =>
      post.entry_media.filter((media) => !media.hidden_at && !isBlocked(media.added_by))
        .map((media) => ({ ...media, post, date: new Date(media.captured_at ?? media.created_at) })).sort((a, b) => a.sort_order - b.sort_order)).filter((some) => some.length);
    const items = posts.flat().sort((a, b) => b.date - a.date || a.sort_order - b.sort_order);
    album = { id, group, members, shelves, posts, items, shelf: shelves.some((one) => one.id === shelf) ? shelf : null, hearts: isQuiet && album?.id === id ? album.hearts : new Map(), role: members.find((one) => same(one.user_id, me.id))?.role ?? "viewer" };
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
function peopleText() {
  const others = album.members.filter((one) => !same(one.user_id, me.id)).map((one) => nameOf(one.users)).sort((a, b) => a.localeCompare(b));
  if (!others.length) return "Only you so far";
  return others.length < 3 ? listed(["You", ...others]) : `You, ${others[0]} and ${others.length - 1} others`;
}

function drawAlbum() {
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
  const showShelf = (id) => () => { album.shelf = id; drawAlbum(); };
  show(shelf?.name ?? group.name,
    h("header", { class: "bar over" },
      h("button", { class: "round", "aria-label": "Your Page", onclick: () => go(null) }, "‹"),
      h("button", { class: "round", "aria-label": "More", onclick: more }, "•••")),
    h("div", { class: `top-photo ${chosen ? "" : "bare"}` }, chosen ? picture(chosen, "med") : icon("photo"),
      h("div", { class: "on-it" }, h("h1", {}, shelf?.name ?? group.name),
        h("div", { class: "under-name" }, h("p", {}, countText()),
          h("div", { class: "cover-buttons" }, round("People", "people", showPeople), mayAdd && round("Share", "share", () => share("Share")), mayAdd && round(isWhole ? "Add" : "Add Photos", "add", add))))),
    files,
    !isWhole && h("button", { class: "people", onclick: showPeople }, peopleText()),
    words && h("p", { class: "about" }, words),
    shelves.length > 0 && h("div", { class: "shelves", role: "group", "aria-label": "Albums" },
      [{ id: null, name: "All" }, ...shelves].map((one) => h("button", { "aria-pressed": String(album.shelf === one.id), onclick: showShelf(one.id) }, one.name))),
    list.length ? h("ul", { class: "grid" }, list.map((item) => h("li", {}, h("button", { "aria-label": label(item), onclick: () => go({ a: album.id, p: item.id }) },
      picture(item, "thumb"), item.media_type === "video" && h("span", { class: "video", "aria-hidden": "true" }, "▶")))))
      : mayAdd ? h("div", { class: "first-steps" },
        h("button", { class: "button", onclick: addPhotos }, icon("photo"), "Add Photos"),
        isWhole && h("button", { class: "button second", onclick: newShelf }, icon("stack"), "New Album"),
        h("button", { class: "button second", onclick: () => share("Invite People") }, icon("invite"), "Invite People"))
      : isWhole && h("p", { class: "empty" }, "No photos yet."));
  if (sending) showProgress();
}

/** An album in this collection. It opens at once. */
async function newShelf() {
  const into = album;
  // The server may not have room for the words yet.
  const hasWords = into.shelves.length ? "note" in into.shelves[0] : await server.rows("buckets", { select: "note", limit: 1 }).then(() => true, () => false);
  if (album !== into) return;
  const made = await nameForm({
    title: "New Album", example: "Fishing", footer: `Everyone in ${into.group.name} can see it.`, hasWords,
    save: (name, words) => make.makeShelf(into.id, name, words), late: () => { if (album === into) openAlbum(into.id, true); },
  });
  if (!made || album !== into) return;
  if (!into.shelves.some((one) => one.id === made.id)) into.shelves.push(made);
  into.shelf = made.id;
  scrollTo(0, 0);
  drawAlbum();
}

// MARK: - People

async function showPeople() {
  const { id, group, members, role } = album, isOwner = role === "owner";
  let links = [];
  if (isOwner) links = (await make.invitesOf(id).catch(() => [])).filter((one) => !make.hasEnded(one));
  if (album?.id !== id) return;
  const answer = await asked("People", null, [["Done", ""]], [
    h("ul", { class: "names" }, members.map((one) => h("li", {}, h("span", {}, nameOf(one.users), h("span", { class: "small" }, inWords(one.role))),
      isOwner && one.role !== "owner" && h("button", { class: "quiet", value: `remove ${one.user_id}`, "aria-label": `Remove ${nameOf(one.users)}` }, "Remove…")))),
    links.length > 0 && [h("h3", {}, "Links"), h("ul", { class: "names" }, links.map((one) => h("li", {}, h("span", {}, h("span", { class: "code" }, one.code), h("span", { class: "small" }, `${inWords(one.role)} · ${one.use_count === 0 ? "Not used yet" : one.use_count === 1 ? "Used once" : `Used ${one.use_count} times`}`)),
      h("button", { class: "quiet", value: `off ${one.id}`, "aria-label": `Turn off ${one.code}` }, "Turn Off…"))))],
  ].flat());
  const [what, which] = answer?.split(" ") ?? [];
  try {
    if (what === "remove") {
      const name = nameOf(members.find((one) => one.user_id === which).users);
      if (!await asked("Remove this person?", `${name} loses access to ${group.name}. What they shared stays.`, [["Remove", "yes", "danger"], ["Cancel", "", "second"]])) return;
      if (!await server.change("DELETE", "archive_members", { archive_id: `eq.${id}`, user_id: `eq.${which}`, select: "user_id" })) throw new server.Trouble("refused");
      say("Removed.");
      if (album?.id === id) await openAlbum(id, true);
    } else if (what === "off") {
      if (!await asked("Turn off this link?", "Nobody else can join with it. Members stay.", [["Turn Off", "yes", "danger"], ["Cancel", "", "second"]])) return;
      if (!await server.change("DELETE", "invites", { id: `eq.${which}`, select: "id" })) throw new server.Trouble("refused");
      say("Turned off.");
    }
  } catch (error) { say(wordsFor(error)); }
}
const inWords = (role) => role === "owner" ? "Owner" : role === "contributor" ? "Can add" : "Can only look";

// MARK: - Inviting

/** Always into the whole collection, also from one of its albums. */
async function share(title) {
  const { id, group } = album;
  const answer = await asked(title, `They’ll see everything in ${group.name}.`, [["Link to Add Photos", "contributor"], ["Link to Just Look", "viewer", "second"], ["QR Code", "scan", "second"], ["Cancel", "", "second"]]);
  if (!answer) return;
  const slow = setTimeout(() => say("One moment…"), 600);
  try {
    const invite = await make.invitation(id, answer === "viewer" ? "viewer" : "contributor", answer === "scan");
    clearTimeout(slow);
    hush("One moment…");
    if (album?.id !== id) return;
    if (answer === "scan") {
      const end = new Date(invite.expires_at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
      await asked("QR Code", null, [["Done", ""]], h("div", { class: "scan" }, drawCode(make.linkFor(invite.code)), h("p", {}, h("strong", {}, `Scan to join “${group.name}”.`)), h("p", { class: "small" }, `Anyone who scans it can see everything, add and invite, until ${end}.`)));
    } else await sendLink(invite, group);
  } catch (error) {
    clearTimeout(slow);
    if (error.kind !== "signed-out") say(wordsFor(error));
  }
}

async function sendLink(invite, group) {
  const link = make.linkFor(invite.code), mine = album.members.find((one) => same(one.user_id, me.id))?.users?.display_name?.trim().split(/\s+/)[0];
  const text = `Hi${mine ? `, it’s ${mine}` : ""}! You’re invited to “${group.name}” on Bumbs. It’s a private photo ${isAlbum(group) ? "album" : "collection"}${invite.role === "viewer" ? "" : ", and you can add your own photos"}.\n\nTap to join.\n\n${link}`;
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
  const answer = await asked(group.name, null, [isOwner && ["Edit…", "edit", "second"], ["People", "people", "second"], isOwner ? [`Delete ${what}…`, "delete", "danger"] : [`Leave ${what}…`, "leave", "danger"], ["Cancel", "", "second"]].filter(Boolean));
  if (answer === "people") return showPeople();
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
  const who = h("p", { class: "who" }), story = h("p", { class: "story" }), loved = h("p", { class: "small" });
  const box = h("dialog", { class: "viewer", "aria-label": "Photo" }, track,
    h("div", { class: "bar over" }, h("button", { class: "round", "aria-label": "Close", onclick: out }, "✕"),
      h("div", {}, heart, h("button", { class: "round", "aria-label": "More", onclick: photoMenu }, "•••"))),
    h("button", { class: "round side left", "aria-label": "Previous", onclick: () => move(-1) }, "‹"),
    h("button", { class: "round side right", "aria-label": "Next", onclick: () => move(1) }, "›"),
    h("div", { class: "under" }, who, story, loved));
  box.addEventListener("cancel", (event) => { event.preventDefault(); out(); });
  // Android's back button may close it without asking first.
  box.addEventListener("close", () => { if (viewer?.box === box) out(); });
  const urls = new Map();
  let at = start;

  async function load(i) {
    const frame = track.children[i], item = list[i];
    if (!frame || frame.childElementCount) return;
    const image = h("img", { alt: label(item) });
    frame.append(image);
    const large = innerWidth * devicePixelRatio > 1300 ? "full" : "med";
    for (const size of item.media_type === "video" ? ["thumb"] : ["thumb", large]) {
      try {
        const url = URL.createObjectURL(await server.photo(item, size));
        if (!image.isConnected) return URL.revokeObjectURL(url);
        urls.set(i, [...(urls.get(i) ?? []), url]);
        image.src = url;
      } catch (error) {
        if (size === "thumb" && item.media_type !== "video") continue;
        if (!image.getAttribute("src") && image.isConnected) frame.replaceChildren(h("p", {}, error.kind === "offline" ? "No connection." : "This photo can’t be shown."));
      }
    }
    if (item.media_type !== "video" || !frame.isConnected) return;
    try {
      const film = h("video", { controls: true, playsinline: true, preload: "none", src: await server.videoLink(item) });
      if (urls.get(i)) film.poster = urls.get(i)[0];
      if (frame.childElementCount) frame.replaceChildren(film);
    } catch { /* Its picture stays. */ }
  }

  function settle() {
    const item = list[at];
    for (let i = 0; i < list.length; i++) {
      if (Math.abs(i - at) <= 1) load(i);
      else if (Math.abs(i - at) > 3 && track.children[i].childElementCount) {
        track.children[i].replaceChildren();
        for (const url of urls.get(i) ?? []) URL.revokeObjectURL(url);
        urls.delete(i);
      }
    }
    for (const film of track.querySelectorAll("video")) if (film.parentElement !== track.children[at]) film.pause();
    const hearts = album.hearts.get(item.id) ?? [];
    const mine = hearts.includes(me.id);
    heart.textContent = mine ? "♥" : "♡";
    heart.setAttribute("aria-label", "Love");
    heart.setAttribute("aria-pressed", String(mine));
    who.textContent = `${nameOf(item.users)} · ${written(item.date)}`;
    const text = [item.post.title === album.group.name ? "" : item.post.title, item.post.story_text].filter(Boolean).join("\n");
    story.textContent = text;
    story.hidden = !text;
    const names = hearts.map((id) => id === me.id ? "You" : album.members.find((one) => same(one.user_id, id))).filter(Boolean).map((one) => one === "You" ? one : nameOf(one.users));
    loved.textContent = names.length ? `♥ ${names.join(", ")}` : "";
    loved.hidden = !names.length;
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
    const item = list[at], isMine = same(item.added_by, me.id);
    const answer = await asked(item.media_type === "video" ? "Video" : "Photo", null, [["Save", "save"], isMine ? ["Delete…", "delete", "danger"] : ["Report…", "report", "danger"], ["Cancel", "", "second"]]);
    try {
      if (answer === "save") await save(item);
      if (answer === "delete") await remove(item);
      if (answer === "report") await report(item);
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

async function save(item) {
  const isFilm = item.media_type === "video";
  const blob = await (isFilm ? server.video(item) : server.photo(item, "full"));
  const url = URL.createObjectURL(blob);
  const link = h("a", { href: url, download: `${album.group.name.replace(/[^\p{L}\p{N} -]/gu, "").trim() || "Bumbs"} ${plain(item.date)}.${isFilm ? "mp4" : "jpg"}` });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function remove(item) {
  // As in the iPhone app, a post doesn't stay without photos.
  const { post } = item, isLast = same(post.created_by, me.id) && album.items.filter((one) => one.post.id === post.id).length === 1;
  if (!await asked("Delete this photo?", `It’s gone for everyone${isLast && post.story_text ? ", with its story" : ""}. This can’t be undone.`, [["Delete", "yes", "danger"], ["Cancel", "", "second"]])) return;
  if (!await server.change("DELETE", "entry_media", { id: `eq.${item.id}`, added_by: `eq.${me.id}`, select: "id" })) throw new Error("not deleted");
  // The row decides. A file left behind can't be seen by anyone.
  server.removeFiles(item).catch(() => {});
  if (isLast) removeEmpty(post.id).catch(() => {});
  album.items = album.items.filter((one) => one.id !== item.id);
  album.posts = album.posts.map((some) => some.filter((one) => one.id !== item.id)).filter((some) => some.length);
  closeViewer();
  drawAlbum();
  leavePhoto();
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
