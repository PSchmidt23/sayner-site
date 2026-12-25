// Bumbs in the browser: sign in, join, look, add photos. For everyone
// without an iPhone.
import * as server from "./server.js";
import { prepare } from "./pictures.js";

const page = document.getElementById("page");
const said = document.getElementById("said");
const agent = navigator.userAgent;
const isPhone = /iPhone|iPad|iPod/.test(agent) || (/Macintosh/.test(agent) && navigator.maxTouchPoints > 1);
const isApple = isPhone || /Macintosh/.test(agent);
// Google doesn't let people sign in inside these.
const isInsideAnotherApp = /FBAN|FBAV|Instagram|Snapchat|musical_ly|TikTok|Line\/|MicroMessenger|; wv\)/.test(agent);
const CODE = /^[A-HJ-NP-Z2-9]{8}$/, BAD_CODE = "That code doesn’t work. Check it, or ask for a new one.";
const tidy = (code) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

let me = null, albums = null, album = null, viewer = null, sending = null;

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
const same = (a, b) => a?.toLowerCase() === b?.toLowerCase();
const dayOf = (text) => { const [y, m, d] = text.split("-").map(Number); return new Date(y, m - 1, d); };
const plain = (date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
const written = (date) => date.toLocaleDateString("en-US", { month: "long", day: "numeric", ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });

let quiet;
function say(text) {
  said.textContent = text;
  // As a popover it's also seen above an open photo or question.
  if (said.matches(":popover-open")) said.hidePopover();
  said.showPopover();
  clearTimeout(quiet);
  quiet = setTimeout(() => { if (said.matches(":popover-open")) said.hidePopover(); }, 5000);
}

function words(error) {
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
  show("", h("div", { class: "middle" }, h("p", {}, words(error)), h("button", { class: "button", onclick: again }, "Try Again")));
}

/** A question in its own window. Gives the chosen button's value, or null.
    Going back takes it away, unless it `stays`. */
function asked(title, text, buttons, extra, stays) {
  return new Promise((done) => {
    const box = h("dialog", { class: `box ${stays ? "stays" : ""}`, "aria-labelledby": "box-title" },
      h("form", { method: "dialog" },
        h("h2", { id: "box-title" }, title), text && h("p", {}, text), extra,
        h("div", { class: "choices" }, buttons.map(([label, value, look]) => h("button", { class: `button ${look ?? ""}`, value, formnovalidate: value === "", autofocus: value === "" && !extra && buttons.some((one) => one[2] === "danger") }, label)))));
    box.addEventListener("close", () => { box.remove(); done(box.returnValue || null); });
    box.addEventListener("click", (event) => { if (event.target === box) box.close(""); });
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
  // Photos were added while one was open large.
  if (album?.isOld && !at.get("p")) album = null;
  if (!id) return albumsPage();
  if (!album || album.id !== id) await openAlbum(id);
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

const refusal = (error) => /expired|limit/i.test(error.message) ? "This invitation has ended. Ask for a new one."
  : /invalid/i.test(error.message) ? BAD_CODE : words(error);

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
  const field = h("input", { name: "code", "aria-label": "Invitation code", autocomplete: "off", autocapitalize: "characters", spellcheck: "false", maxlength: "12", placeholder: "Code", required: true });
  const answer = await asked("Join an Album", "Enter the code from your invitation.", [["Join", "yes"], ["Cancel", "", "second"]], field);
  if (!answer) return;
  const code = tidy(field.value);
  if (!CODE.test(code)) return say(BAD_CODE);
  return join(code);
}

// MARK: - Your albums

const isAlbum = (group) => group.metadata?.kind === "album";

async function loadAlbums() {
  const all = await server.every("archives", { select: "id,name,metadata,owner_id,created_at", order: "created_at.desc,id.asc" });
  albums = all.filter((group) => !group.metadata?.deleted_at);
  return albums;
}

async function coverOf(group) {
  const base = { select: "id,storage_path,media_type,entries!inner(archive_id)", "entries.archive_id": `eq.${group.id}`, limit: 1 };
  const chosen = group.metadata?.about?.cover_media_id;
  const [cover] = chosen ? await server.rows("entry_media", { ...base, id: `eq.${chosen}` }) : [];
  return cover ?? (await server.rows("entry_media", { ...base, hidden_at: "is.null", order: "created_at.desc,id.asc" }))[0] ?? null;
}

async function albumsPage() {
  album = null;
  document.body.classList.add("inside");
  if (!albums) waiting();
  const isElsewhere = () => !me || place().get("a");
  try { if (!albums) await loadAlbums(); } catch (error) { return isElsewhere() || failed(error, albumsPage); }
  if (isElsewhere()) return;
  show("Albums",
    h("header", { class: "bar" }, h("a", { class: "brand", href: "/app/", "aria-label": "Bumbs" }, brand()),
      h("button", { class: "round", "aria-label": "Your account", onclick: account }, "•••")),
    h("div", { class: "wide" },
      h("div", { class: "line" }, h("h1", {}, "Albums"), h("button", { class: "quiet", onclick: enterCode }, "Join with a Code")),
      albums.length ? h("ul", { class: "albums" }, albums.map(cover)) : h("p", { class: "empty" }, "Open an invitation link, or join with a code.")));
}

function cover(group) {
  const link = h("a", { href: `/app/?a=${group.id}`, onclick: (event) => {
    if (event.metaKey || event.ctrlKey) return;
    event.preventDefault();
    go({ a: group.id });
  } }, h("span", { class: "name" }, group.name));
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
  try { name = (await server.rows("users", { select: "display_name", id: `eq.${me.id}` }))[0]?.display_name ?? ""; } catch (error) { return say(words(error)); }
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
      const sure = await asked("Delete your account?", "Photos you added stay in the albums, without your name. To take them out, delete them first. This can’t be undone.", [["Delete Account", "yes", "danger"], ["Cancel", "", "second"]]);
      if (!sure) return;
      await server.removeMyPicture();
      await server.run("delete_account");
      me = null;
      await server.signOut();
      leave();
      say("Your account is deleted.");
    }
  } catch (error) { say(words(error)); }
}

function leave() {
  me = albums = album = null;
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

async function openAlbum(id) {
  document.body.classList.add("inside");
  waiting();
  scrollTo(0, 0);
  try {
    if (!albums?.some((one) => one.id === id)) await loadAlbums();
    const group = albums.find((one) => one.id === id);
    if (!group) { await go(null, true); return say("You’re not in that album."); }
    const [members, blocked, shelves, posts] = await Promise.all([
      server.every("archive_members", { select: "user_id,role,users(display_name,is_deleted)", archive_id: `eq.${id}`, order: "joined_at.asc,user_id.asc" }),
      server.every("blocks", { select: "blocked_id", order: "blocked_id.asc" }),
      isAlbum(group) ? [] : server.every("buckets", { select: "id,name", archive_id: `eq.${id}`, order: "name.asc,id.asc" }),
      server.every("entries", { select: ENTRY, archive_id: `eq.${id}`, deleted_at: "is.null", order: "created_at.desc,id.asc" }, 200),
    ]);
    if (place().get("a") !== id) return;
    const hidden = new Set(blocked.map((one) => one.blocked_id.toLowerCase()));
    const items = posts.filter((post) => !hidden.has(post.created_by?.toLowerCase())).flatMap((post) =>
      post.entry_media.filter((media) => !media.hidden_at && !hidden.has(media.added_by?.toLowerCase()))
        .map((media) => ({ ...media, post, date: new Date(media.captured_at ?? media.created_at) })));
    items.sort((a, b) => b.date - a.date || a.sort_order - b.sort_order);
    album = { id, group, members, shelves, items, shelf: null, hearts: new Map(), role: members.find((one) => same(one.user_id, me.id))?.role ?? "viewer" };
    drawAlbum();
    loadHearts(album).catch(() => {});
  } catch (error) {
    if (!me || place().get("a") !== id) return;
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

function drawAlbum() {
  const { group, members, items, shelves, role } = album;
  const canAdd = role !== "viewer";
  const others = members.filter((one) => !same(one.user_id, me.id)).map((one) => nameOf(one.users));
  const people = others.length === 0 ? "Only you" : others.length < 3 ? `You${others.length === 1 ? " and " : ", "}${others.join(" and ")}` : `You, ${others[0]} and ${others.length - 1} others`;
  const chosen = items.find((one) => one.id === group.metadata?.about?.cover_media_id) ?? items[0];
  const files = h("input", { type: "file", accept: "image/*", multiple: true, hidden: true, onchange: () => { choose([...files.files]); files.value = ""; } });
  const list = shown();
  show(group.name,
    h("header", { class: "bar over" },
      h("button", { class: "round", "aria-label": "Albums", onclick: () => go(null) }, "‹"),
      h("button", { class: "round", "aria-label": "More", onclick: more }, "•••")),
    h("div", { class: `top-photo ${chosen ? "" : "bare"}` }, chosen && picture(chosen, "med"),
      h("div", { class: "on-it" }, h("h1", {}, group.name), h("p", {}, photosIn(items.length)))),
    h("div", { class: "actions" },
      h("button", { class: "people", onclick: showPeople }, people),
      canAdd && h("button", { class: "button", onclick: () => sending ? say("Your photos are still being added.") : files.click() }, "Add Photos"), files),
    shelves.length > 0 && h("div", { class: "shelves", role: "group", "aria-label": "Albums" },
      [{ id: null, name: "All" }, ...shelves].map((shelf) => h("button", { "aria-pressed": String(album.shelf === shelf.id), onclick: () => { album.shelf = shelf.id; drawAlbum(); } }, shelf.name))),
    list.length ? h("ul", { class: "grid" }, list.map((item) => h("li", {}, h("button", { "aria-label": label(item), onclick: () => go({ a: album.id, p: item.id }) },
      picture(item, "thumb"), item.media_type === "video" && h("span", { class: "video", "aria-hidden": "true" }, "▶")))))
      : h("p", { class: "empty" }, canAdd ? "No photos yet. Add the first." : "No photos yet."));
  if (sending) showProgress();
}

function showPeople() {
  asked("Members", null, [["Done", "", ""]], h("ul", { class: "names" }, album.members.map((one) =>
    h("li", {}, h("span", {}, nameOf(one.users)), h("span", { class: "small" }, one.role === "owner" ? "Owner" : one.role === "viewer" ? "Can only look" : "Can add")))));
}

async function more() {
  const { id, group, role } = album;
  if (role === "owner") return showPeople();
  const answer = await asked(group.name, null, [["Members", "people", "second"], ["Leave Album…", "leave", "danger"], ["Cancel", "", "second"]]);
  if (answer === "people") return showPeople();
  if (answer !== "leave") return;
  if (sending) return say("Your photos are still being added.");
  if (!await asked(`Leave ${group.name}?`, "Photos you added stay. To come back, you need a new invitation.", [["Leave", "yes", "danger"], ["Cancel", "", "second"]])) return;
  try {
    await server.change("DELETE", "archive_members", { archive_id: `eq.${id}`, user_id: `eq.${me.id}`, select: "user_id" });
    // The server answers "fine" either way, so ask what's left.
    if ((await loadAlbums()).some((one) => one.id === id)) throw new Error("still in");
    await go(null, true);
    say("You left the album.");
  } catch (error) { say(words(error)); }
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
      say(words(error));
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
    } catch (error) { say(words(error)); }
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
  const into = album, n = photos.length, others = into.members.length - 1;
  const answer = await asked(`Add ${photosIn(n)}?`, others > 0 ? `${counted(others, "other person", "other people")} will see ${n === 1 ? "it" : "them"}.` : null, [["Add", "yes"], ["Cancel", "", "second"]]);
  if (answer && me) send(photos, into);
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

async function send(files, into) {
  const person = me.id, postID = crypto.randomUUID();
  sending = { all: files.length, done: 0 };
  window.addEventListener("beforeunload", stayHere);
  showProgress();
  const rows = [], left = [];
  let unreadable = 0, twice = 0, trouble = null;
  try {
    // What's already there isn't sent again. If that can't be found out, all go.
    const known = new Set((await server.every("entry_media", { select: "id,content_hash,entries!inner(archive_id)", "entries.archive_id": `eq.${into.id}`, content_hash: "not.is.null", order: "id.asc" }).catch(() => [])).map((one) => one.content_hash));
    const queue = files.map((file, index) => ({ file, index }));
    const worker = async () => {
      for (let next; (next = queue.shift());) {
        const { file, index } = next;
        let ready;
        try { ready = await prepare(file); } catch { unreadable += 1; sending.done += 1; showProgress(); continue; }
        if (known.has(ready.hash)) { twice += 1; sending.done += 1; showProgress(); continue; }
        known.add(ready.hash);
        const id = crypto.randomUUID(), folder = `${into.id.toLowerCase()}/${postID}`;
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
  sending = null;
  window.removeEventListener("beforeunload", stayHere);
  showProgress();
  if (trouble?.kind === "signed-out") return;
  if (rows.length && album?.id === into.id && !viewer) await openAlbum(into.id);
  else if (rows.length && album?.id === into.id) album.isOld = true;
  const notes = [rows.length && `${photosIn(rows.length)} added.`, twice && `${twice === 1 ? "1 was" : `${twice} were`} already here.`, unreadable && `${photosIn(unreadable)} can’t be opened in this browser.`].filter(Boolean).join(" ");
  if (left.length) {
    const again = await asked(`${photosIn(left.length)} ${left.length === 1 ? "wasn’t" : "weren’t"} added`, `${notes} ${words(trouble)}`.trim(), [["Try Again", "yes"], ["Not Now", "", "second"]], null, true);
    if (again && me) return send(left, into);
  } else if (notes) say(notes);
}

// MARK: - Start

async function start() {
  // Inside a frame on someone else's page, a tap could be tricked.
  if (window.top !== window.self) return;
  const at = place();
  const invited = tidy(at.get("c") ?? "");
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
