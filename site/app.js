// SPDX-License-Identifier: GPL-3.0-or-later
// The marketplace's page. Plain files, no cookies; the browser keeps one number: the version of the notice that was agreed to. The same files are
// the mirror's page (mirror/copy.js); places.js says who is where.
import { cleanPack, readPack } from "./pack.js";
import { MIRROR, SERVER } from "./places.js";
import { doWork, editCode, editKey, newEditCode } from "./work.js";

const $ = (id) => document.getElementById(id);
const make = (tag, text = "", more = {}) => Object.assign(document.createElement(tag), { textContent: text, ...more });
const say = (id, text) => ($(id).textContent = text);
let notice = null, version = 1, changing = null; // changing: {code, secret} of the pack that is open

// The server's answer. down: it did not give one, so somebody else may be asked.
async function askAt(place, path, body) {
  let answer, said = null;
  try {
    answer = await fetch(place + path, { ...(body !== undefined && { method: "POST", body }), credentials: "omit", signal: AbortSignal.timeout(12000) });
    said = answer.headers.get("Content-Type")?.includes("json") ? await answer.json() : null;
  } catch {}
  if (answer?.ok && said) return said;
  const down = !answer || answer.status >= 500 || answer.status === 429 || !said;
  throw Object.assign(new Error(said?.text || (body === undefined ? "The packs could not be reached. Try again later." : "This is closed at the moment. Try again later.")), { down, status: answer?.status });
}
// Reading goes on at the mirror when the server is down; it has the same files, and one with all packs in place of the search.
let mirrored = 0, extra = null;
// What only the copy has: the server lost it, for nothing there says that it was deleted. (Asked once, beside the rest.)
const extras = () => (extra ??= (async () => {
  try {
    if (!MIRROR || mirrored > Date.now()) return [];
    const { packs } = await askAt(MIRROR, "/v1/extra.json");
    if (!packs.length) return [];
    const { gone, hidden } = await askAt(SERVER, "/v1/gone.json"), out = new Set([...gone, ...hidden]);
    return packs.filter((pack) => !out.has(pack.code)).map((pack) => ({ ...pack, copied: true }));
  } catch {
    return [];
  }
})());
const found = (packs, words) => packs.filter((pack) => words.every((word) => `${pack.name} ${pack.code} ${pack.about}`.toLowerCase().includes(word)));
const wordsIn = (path) => /^\/v1\/search\/(.*)\.json$/.exec(path)?.[1], partsOf = (words) => decodeURIComponent(words).toLowerCase().replace(/^#/, "").split(/\s+/);
// Those of them that belong into this list, at its end.
async function withExtras(path, said) {
  const [, kind, what] = /^\/v1\/(game|popular|new)\/(\w+)\.json$/.exec(path) ?? [], words = wordsIn(path);
  if (words === undefined && (!kind || (kind !== "game" && what !== "1"))) return said;
  const there = new Set(said.packs.map((pack) => pack.code)), more = (await extras()).filter((pack) => !there.has(pack.code) && (kind !== "game" || pack.games.includes(what)));
  return more.length ? { packs: [...said.packs, ...(words === undefined ? more : found(more, partsOf(words)))], full: said.packs.length === 20 } : said;
}
async function ask(path, body) {
  if (body !== undefined) return askAt(SERVER, path, body);
  if (Date.now() > mirrored) {
    try {
      return await withExtras(path, await askAt(SERVER, path));
    } catch (error) {
      const [, code] = /^\/v1\/packs\/(\w+)\//.exec(path) ?? [];
      if (code && error.status === 404 && !error.down && (await extras()).some((pack) => pack.code === code)) return askAt(MIRROR, path);
      if (!error.down || !MIRROR) throw error;
      mirrored = Date.now() + 300000;
    }
  }
  $("copy").hidden = false;
  const words = wordsIn(path);
  if (words !== undefined) return { packs: found((await askAt(MIRROR, "/v1/all.json")).packs, partsOf(words)).slice(0, 50) };
  try {
    return await askAt(MIRROR, path);
  } catch (error) {
    if (error.status === 404 && /^\/v1\/(game|popular|new)\//.test(path)) return { packs: [] };
    if (error.status === 404) error.message = "This is not in the copy. Perhaps it is on the site itself: try again when that answers.";
    throw error;
  }
}
// A button's work: once at a time, and what goes wrong is said.
const does = (button, said, work) => $(button).addEventListener("click", async () => {
  $(button).disabled = true;
  try {
    await work((text) => say(said, text));
  } catch (error) {
    say(said, error.message);
  }
  $(button).disabled = button === "publish" && !$("agree").checked;
});
function save(name, text) {
  const link = make("a", "", { href: URL.createObjectURL(new Blob([text])), download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}
const codeOf = (id) => $(id).value.trim().replace(/^#/, "").toUpperCase();

// ---- pages ----

function show(page) {
  for (const section of document.querySelectorAll("section")) section.hidden = section.id !== page;
  for (const button of document.querySelectorAll("nav button")) button.setAttribute("aria-current", button.dataset.page === page);
  scrollTo(0, 0);
}
for (const button of document.querySelectorAll("[data-page]")) button.addEventListener("click", () => show(button.dataset.page));

// The notice, before anything else and again when it changes. (Without storage: at each visit.)
const AGREED = "notice";
const agreedTo = () => {
  try {
    return Number(localStorage.getItem(AGREED));
  } catch {
    return 0;
  }
};
const FIRST = 1; // the version that index.html has
function readNotice() {
  if (!$("welcome").open) $("welcome").showModal();
}
$("welcome").addEventListener("cancel", (event) => agreedTo() || event.preventDefault());
$("understood").addEventListener("click", () => {
  try {
    localStorage.setItem(AGREED, notice?.version ?? FIRST);
  } catch {}
  $("welcome").close();
});
$("read-notice").addEventListener("click", readNotice);

// ---- browse ----

let next = null, asked = 0;
const many = (count, one, more) => `${count.toLocaleString("en")} ${count === 1 ? one : more}`;
const span = (text, className = "") => make("span", text, { className });
const medal = (tier = "") => {
  const icon = $("icon").content.firstElementChild.cloneNode(true);
  if (tier) icon.classList.add(tier);
  return icon;
};
function nothing(title, text) {
  $("empty").hidden = !title;
  say("empty-title", title), say("empty-text", text);
}
async function list(path, name, page = 1) {
  const mine = ++asked; // (an answer that comes after a newer question is not shown)
  if (page === 1) $("packs").replaceChildren(), nothing("", "");
  $("more").hidden = true;
  say("browse-said", "Loading…");
  try {
    const { packs, full = packs.length === 20 } = await ask(path(page));
    if (mine !== asked) return;
    say("browse-said", packs.length || page > 1 ? name : "");
    if (!packs.length && page === 1) name ? nothing("Nothing found", "Try another word, or be the first to make a pack for it.") : nothing("No packs yet", "Be the first to publish one.");
    $("packs").append(...packs.map(card));
    next = full && page < 10 ? () => list(path, name, page + 1) : null;
    $("more").hidden = !next;
  } catch (error) {
    if (mine === asked) say("browse-said", error.message);
  }
}
$("more").addEventListener("click", () => next?.());
const order = (which) => {
  for (const button of document.querySelectorAll("[data-list]")) button.setAttribute("aria-pressed", button.dataset.list === which);
};
function listed(which) {
  order(which);
  $("search").reset();
  return list((page) => `/v1/${which}/${page}.json`, "");
}
for (const button of document.querySelectorAll("[data-list]")) button.addEventListener("click", () => listed(button.dataset.list));
$("search").addEventListener("submit", (event) => {
  event.preventDefault();
  const words = event.target.elements.words.value.trim();
  if (!words) return void listed("popular");
  order("");
  event.target.elements.words.blur();
  list(/^0[0-9a-f]{15}$/i.test(words) ? () => `/v1/game/${words.toUpperCase()}.json` : () => `/v1/search/${encodeURIComponent(words)}.json`, `Found for "${words}"`);
});

const madeBy = (pack) => (pack.ours ? notice?.own_line ?? "" : notice?.line ?? "Made by a player, not by us. Not checked.");
function factsOf(pack) {
  const facts = make("span", "", { className: "facts" }), trophies = span(many(pack.trophies, "achievement", "achievements"));
  trophies.prepend(medal());
  facts.append(trophies);
  if (pack.games.length > 1) facts.append(span(many(pack.games.length, "game", "games")));
  if (pack.takes) facts.append(span(many(pack.takes, "download", "downloads")));
  return facts;
}
function card(pack) {
  const box = make("button", "", { className: "pack", type: "button" }), top = span("", "top");
  top.append(span(pack.name, "name"), span(`#${pack.code}`, "tag"));
  if (pack.copied) top.append(span("Only in the copy", "quiet"));
  box.append(top, span(pack.about, "words"), factsOf(pack));
  box.addEventListener("click", () => openPack(pack));
  return box;
}

// ---- one pack ----

$("pack-close").addEventListener("click", () => $("pack").close());
$("pack").addEventListener("click", (event) => event.target === $("pack") && $("pack").close());
function trophyRow(one) {
  const row = make("li"), words = make("div"), what = make("p", one.desc, { className: "quiet" });
  words.append(make("p", one.name), what);
  if (one.hidden) {
    const look = make("button", "Show", { type: "button" });
    what.textContent = "Hidden: it may give something away.";
    look.addEventListener("click", () => (what.textContent = one.desc, look.remove()));
    row.append(medal(one.tier ?? "none"), words, look);
  } else row.append(medal(one.tier ?? "none"), words, span(one.points ? `${one.points} points` : "", "tag"));
  return row;
}
async function openPack(pack) {
  const inside = $("pack-inside"), said = make("p", "", { className: "said" }), how = make("p", "", { className: "how" });
  const trophies = make("div"), wrong = make("details"), row = make("div", "", { className: "row" }), reason = make("select"), report = make("button", "Send", { type: "button", disabled: true });
  said.setAttribute("role", "status");
  for (const [value, text] of [["", "What is wrong?"], ["name", "Copies another pack's name"], ["offensive", "Offensive"], ["wrong", "Its achievements are wrong"], ["rights", "Not theirs to share"]]) reason.append(make("option", text, { value }));
  reason.setAttribute("aria-label", "Reason for a report");
  reason.addEventListener("change", () => (report.disabled = !reason.value));
  row.append(reason, report), wrong.append(make("summary", "Report this pack"), row);
  how.append("Get it in the app: Achievements, Get packs, then search for ", make("b", `#${pack.code}`), ".");
  inside.replaceChildren(make("h2", pack.name, { id: "pack-name" }), factsOf(pack), make("p", pack.about), how, make("p", `${madeBy(pack)} Version ${pack.version}, ${pack.licence}.`, { className: "quiet" }));
  if (pack.likes) inside.append(make("p", `Most of its rules are also in #${pack.likes}, which was there before.`, { className: "quiet" }));
  inside.append(said, trophies, wrong);
  $("pack").showModal();
  $("pack").scrollTop = 0;
  report.addEventListener("click", async () => {
    report.disabled = true;
    try {
      const body = JSON.stringify({ code: pack.code, reason: reason.value });
      await ask("/v1/report", `${await doWork("report", body)}\n${body}`);
      wrong.replaceWith(make("p", "Thank you. It is hidden when several people report it.", { className: "quiet" }));
    } catch (error) {
      said.textContent = error.message, report.disabled = false;
    }
  });
  try {
    const { credits, games } = await ask(`/v1/packs/${pack.code}/show.json`);
    if (credits) trophies.append(make("p", `Based on: ${credits}`, { className: "quiet" }));
    for (const game of games) {
      const rows = make("ul", "", { className: "trophies" });
      rows.append(...game.trophies.map(trophyRow));
      trophies.append(make("p", game.name || game.title, { className: "quiet" }), rows);
    }
  } catch (error) {
    said.textContent = error.message;
  }
}

// ---- make ----

const RULES = {
  "A value in a JSON save": { type: "flag", path: "player/coins", target: 100 },
  "A number at a place in the file": { type: "flag", offset: "0x10", size: 4, target: 1 },
  "Several names, so many of them set": { type: "count", names: ["FirstDoor", "SecondDoor"], target: 2 },
};
const input = (label, value, more = {}) => {
  const box = make("label", label + " "), field = make(more.rows ? "textarea" : "input", "", { value, ...more });
  if (!more.rows) field.type = more.type ?? "text";
  field.autocomplete = "off";
  box.append(field);
  return { box, field };
};
function trophyForm(one = { id: "", name: "", desc: "", points: 10, rule: RULES["A value in a JSON save"] }) {
  const box = make("div", "", { className: "card trophy" });
  const fields = { id: input("Short ID (letters, digits, _ . -)", one.id, { maxLength: 40 }), name: input("Name", one.name, { maxLength: 120 }), desc: input("What to do", one.desc, { maxLength: 400 }),
    points: input("Points (0 to 100)", one.points, { type: "number", min: 0, max: 100 }), rule: input("Rule", JSON.stringify(one.rule), { rows: 3, spellcheck: false }) };
  const example = make("select");
  example.append(make("option", "An example of a rule…", { value: "" }), ...Object.keys(RULES).map((name) => make("option", name, { value: name })));
  example.addEventListener("change", () => example.value && (fields.rule.field.value = JSON.stringify(RULES[example.value])));
  const out = make("button", "Remove this achievement", { type: "button" });
  out.addEventListener("click", () => box.remove());
  box.append(...Object.values(fields).map((one) => one.box), example, out);
  const { id, name, desc, points, rule, ...more } = one; // (what the form has no field for stays as it is)
  box.read = () => {
    let rule;
    try {
      rule = JSON.parse(fields.rule.field.value);
    } catch {
      throw new Error(`The rule of "${fields.name.field.value}" is not JSON.`);
    }
    return { ...more, id: fields.id.field.value.trim(), name: fields.name.field.value, desc: fields.desc.field.value, points: Number(fields.points.field.value), rule };
  };
  return box;
}
function gameForm(title = "", game = { reader: "json", save_files: [], achievements: [] }) {
  const box = make("div", "", { className: "card game" }), trophies = make("div");
  const id = input("The game's ID (16 digits)", title, { maxLength: 16 }), reader = input("How its save is read (json, binary_le, xml, …)", game.reader ?? "", { maxLength: 24 });
  const files = input("Files of the save, one a line", (game.save_files ?? []).join("\n"), { rows: 2, spellcheck: false });
  const add = make("button", "Add an achievement", { type: "button" }), out = make("button", "Remove this game", { type: "button" }), row = make("div", "", { className: "row" });
  add.addEventListener("click", () => trophies.append(trophyForm()));
  out.addEventListener("click", () => box.remove());
  trophies.append(...(game.achievements ?? []).map(trophyForm));
  if (!trophies.children.length) trophies.append(trophyForm());
  row.append(add, out);
  box.append(id.box, reader.box, files.box, trophies, row);
  box.read = () => [id.field.value.trim().toUpperCase(), { ...game, reader: reader.field.value.trim(), save_files: files.field.value.split("\n").map((line) => line.trim()).filter(Boolean),
    achievements: [...trophies.children].map((one) => one.read()) }];
  return box;
}
$("add-game").addEventListener("click", () => $("games").append(gameForm()));

function open(text) {
  const { text: cleaned, left, why } = cleanPack(text, version);
  if (why) throw new Error(why);
  const pack = JSON.parse(cleaned);
  for (const id of ["name", "about", "credits"]) $(id).value = pack[id] ?? "";
  $("licence").value = pack.licence;
  if (!$("licence").value) $("licence").selectedIndex = 0;
  $("games").replaceChildren(...Object.entries(pack.games ?? {}).map(([title, game]) => gameForm(title, game)));
  return left.length ? `Opened. These are left out, because a pack may only have rules that read the save:\n${left.join("\n")}` : "Opened.";
}
async function openFile(file) {
  try {
    if (!file) return;
    if (file.size > 2 << 20) throw new Error("This file is too long for a pack.");
    say("check-said", open(await file.text()));
    $("form").open = true;
  } catch (error) {
    say("check-said", error.message);
  }
  $("file").value = ""; // (the same file can be opened again)
}
$("file").addEventListener("change", () => openFile($("file").files[0]));
for (const [what, over] of [["dragover", true], ["dragleave", false], ["drop", false]])
  $("drop").addEventListener(what, (event) => {
    event.preventDefault();
    $("drop").classList.toggle("over", over);
    if (what === "drop") openFile(event.dataTransfer.files[0]);
  });
// The pack in the form, as it is published.
function packText() {
  const games = Object.fromEntries([...$("games").children].map((one) => one.read()));
  const { text, left, why } = cleanPack(JSON.stringify({ name: $("name").value, about: $("about").value, licence: $("licence").value, credits: $("credits").value, games }), version);
  if (why) throw new Error(why);
  if (left.length) throw new Error(`These have a rule that does not read the save, and cannot be in a pack:\n${left.join("\n")}`);
  const read = readPack(text);
  if (read.why) throw new Error(read.why);
  return { text, trophies: read.trophies };
}
does("check", "check-said", (told) => told(`In order: ${packText().trophies} achievements.`));
does("keep", "check-said", () => save("pack.json", packText().text));
$("agree").addEventListener("change", () => ($("publish").disabled = !$("agree").checked || !notice));

let secret = ""; // (one for this pack, also when it has to be sent again)
let sent = "";
does("publish", "publish-said", async (told) => {
  const { text } = packText();
  if (!changing && sent !== text) secret = newEditCode(), sent = text;
  told("Preparing. This takes a few seconds.");
  const key = await editKey(changing ? changing.secret : secret), what = changing ? "change" : "publish";
  const number = await doWork(what, text, (tries) => told(`Preparing… ${tries}`));
  told("Sending…");
  const said = await ask(changing ? `/v1/packs/${changing.code}/change` : "/v1/publish", `${key} ${notice.publish_version} ${number}\n${text}`);
  told(`Published as #${said.code}, version ${said.version}. It is in the lists in about ten minutes.` + (said.likes ? `\nMost of its rules are also in #${said.likes}: the lists say so.` : ""));
  if (changing) return void (version = said.version + 1);
  $("published").hidden = false;
  say("published-name", `${$("name").value} #${said.code}`), say("edit-code", secret);
  $("published").dataset.code = said.code;
  sent = "";
});
const codeText = () => `Achievement pack #${$("published").dataset.code}\nEdit code: ${$("edit-code").textContent}\n`;
does("copy-code", "publish-said", async (told) => (await navigator.clipboard.writeText(codeText()), told("Copied.")));
does("save-code", "publish-said", () => save(`edit-code-${$("published").dataset.code}.txt`, codeText()));

// ---- change, delete ----

// Asked once more; true for yes.
const sure = (title) => new Promise((done) => {
  say("sure-title", title);
  $("sure").showModal();
  let yes = false;
  $("sure-yes").onclick = () => (yes = true, $("sure").close());
  $("sure-no").onclick = () => $("sure").close();
  $("sure").onclose = () => done(yes);
});
const secretOf = () => editCode($("edit-secret").value) || (() => { throw new Error("This is not an edit code. It has 20 letters and digits."); })();
does("load", "edit-said", async (told) => {
  const code = codeOf("edit-pack"), typed = secretOf();
  const text = JSON.stringify(await ask(`/v1/packs/${encodeURIComponent(code)}/open`, await editKey(typed)));
  version = JSON.parse(text).version + 1, changing = { code, secret: typed };
  open(text);
  told("");
  $("form").open = true;
  say("make-title", `Change #${code}`), say("check-said", `Open. Change it, or open a file; then publish it as version ${version}.`);
  $("publish").textContent = `Publish version ${version} of #${code}`;
  show("make");
});
does("delete", "edit-said", async (told) => {
  const code = codeOf("edit-pack"), typed = secretOf();
  if (!(await sure(`Delete #${code}?`))) return;
  await ask(`/v1/packs/${encodeURIComponent(code)}/delete`, await editKey(typed));
  told("Deleted. The lists have it for up to an hour.");
});

// ---- rights holders ----

does("claim", "claim-said", async (told) => {
  const body = JSON.stringify({ code: codeOf("claim-pack"), reason: $("claim-reason").value, claim: $("claim-text").value, answer: $("claim-answer").value, right: $("claim-right").checked });
  told("Sending. This takes a few seconds.");
  const said = await ask("/v1/claim", `${await doWork("claim", body)}\n${body}`);
  told(`Received, number ${said.number}. ${said.hidden ? "The pack is hidden until we have looked at it." : "We will look at it."}`);
});

// ---- the start ----

$("games").append(gameForm());
// (Whoever comes to say that something is theirs need not agree to anything first.)
if (location.hash === "#rights") show("rights");
else if (agreedTo() < FIRST) readNotice();
ask("/v1/notice.json").then((said) => {
  notice = said;
  say("notice", said.text), say("statement", said.publish);
  $("publish").disabled = !$("agree").checked;
  if (location.hash !== "#rights" && agreedTo() < said.version) readNotice();
  return listed("popular");
}).catch((error) => say("browse-said", error.message));
