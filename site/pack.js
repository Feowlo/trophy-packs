// SPDX-License-Identifier: GPL-3.0-or-later
// What a pack may be: for the server (src/server.js) and for the page beside this file. The app has the same rules
// (headless/achievements/market_pack.h), and all are tried on test/packs.json. A pack is data only: a name, short texts and
// rules that read a save. A key that is not named here is refused, so nothing gets to the app's rule engine that was
// not thought of, and nothing that a tool left in the file is published.

export const LONGEST = 128 << 10; // bytes of a pack
export const LICENCES = ["CC0-1.0", "GPL-3.0-or-later"];
const GAMES = 20, OF_GAME = 400, OF_PACK = 1000, FEWEST = 3, LOOKUPS = 20000;

const bytes = (text) => new TextEncoder().encode(text).length;
class Refused extends Error {}
const need = (ok, where, what) => {
  if (!ok) throw new Refused(`${where}: ${what}`);
};
const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

// ---- the kinds of value: check(value, where) throws; clean(value) gives it without what does not belong ----

const same = (v) => v;
const kind = (check, clean = same) => ({ check, clean });

const HIDDEN = /[\u0000-\u001f\u007f-\u00a0\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202f\u2060-\u206f\ufeff\ufff0-\uffff]|[\u{e0000}-\u{e0fff}]/u;
const LINK = /:\/\/|www\.|[a-z0-9-]\.[a-z]{2}|@[a-z0-9]/i;
const string = (least, most) => kind((v, where) => {
  need(typeof v === "string" && v.isWellFormed() && !HIDDEN.test(v), where, "not a plain text");
  need(bytes(v) >= least && bytes(v) <= most, where, `not ${least} to ${most} bytes long`);
});
// Shown to players: no link in it, no space at an end, no two together.
const shown = (least, most) => kind((v, where) => {
  string(least, most).check(v, where);
  need(!/^ | $| {2}/.test(v), where, "spaces that are too many");
  need(!LINK.test(v), where, "looks like a link or an address (put a space after a full stop)");
}, (v) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim() : v));
const like = (form, what = "not of the right form") => kind((v, where) => need(typeof v === "string" && form.test(v), where, what));
const flag = kind((v, where) => need(typeof v === "boolean", where, "not true or false"));
// Numbers that every reader of JSON writes the same way: whole, or with at most nine digits.
const number = (least, most, whole = false) => kind((v, where) => {
  need(typeof v === "number" && Number.isFinite(v) && v >= least && v <= most, where, `not a number from ${least} to ${most}`);
  need(Number.isInteger(v) || (!whole && Math.abs(v) >= 1e-4 && String(v).replace(/\D/g, "").replace(/^0+/, "").length <= 9), where, "too many digits");
});
const whole = (least, most) => number(least, most, true);
const either = (text, other) => kind((v, where) => (typeof v === "string" ? text : typeof v === "boolean" && other === scalar ? flag : other).check(v, where));
const scalar = number(-1e14, 1e14);
const list = (least, most, of) => kind((v, where) => {
  need(Array.isArray(v) && v.length >= least && v.length <= most, where, `not a list of ${least} to ${most}`);
  v.forEach((entry, i) => of.check(entry, `${where}[${i}]`));
}, (v) => (Array.isArray(v) ? v.map(of.clean) : v));
const map = (most, key, of) => kind((v, where) => {
  need(isObject(v) && Object.keys(v).length >= 1 && Object.keys(v).length <= most, where, `not 1 to ${most} entries`);
  for (const [name, entry] of Object.entries(v)) key.check(name, `${where} "${name.slice(0, 40)}"`), of.check(entry, `${where}.${name.slice(0, 40)}`);
}, (v) => (isObject(v) ? Object.fromEntries(Object.keys(v).sort().map((name) => [name, of.clean(v[name])])) : v));
// {name: kind}, in this order; one with ? may be left out.
const object = (kinds) => {
  const all = Object.entries(kinds).map(([name, kind]) => ({ name: name.replace("?", ""), kind, must: !name.endsWith("?") }));
  return kind((v, where) => {
    need(isObject(v), where, "not an object");
    for (const { name, must, kind } of all) {
      const has = Object.hasOwn(v, name);
      need(has || !must, where, `"${name}" is missing`);
      if (has) kind.check(v[name], `${where}.${name}`);
    }
    for (const name of Object.keys(v)) need(all.some((one) => one.name === name), where, `"${name.slice(0, 40)}" is not allowed in a pack`);
  }, (v) => (isObject(v) ? Object.fromEntries(all.filter(({ name }) => Object.hasOwn(v, name)).map(({ name, kind }) => [name, kind.clean(v[name])])) : v));
};

// ---- the pack ----

const HEX32 = /^0x[0-9a-fA-F]{1,8}$/;
const bits32 = either(like(HEX32), whole(0, 0xffffffff));
const size = kind((v, where) => need(v === 1 || v === 2 || v === 4, where, "not 1, 2 or 4"));
// A file of the save: inside of it, and at most two wildcards.
const file = kind((v, where) => {
  need(typeof v === "string" && /^[!-~][ -~]{0,119}$/.test(v), where, "not a file name of plain letters");
  need(!/^\/|\.\.|[\\:"]|\/\/|\*.*\*.*\*/.test(v), where, "not a file of the save");
});
const path = kind((v, where) => {
  string(1, 200).check(v, where);
  need(v.split("[*]").length <= 4, where, "more than three [*]");
});
const field = string(1, 120);
const SAVE_RULES = ["flag", "count", "sum"], SEVERAL = ["any", "all"];

const single = object({
  type: like(/^(flag|count|sum)$/),
  "name?": field, "hash?": like(HEX32), "names?": list(1, 1000, field),
  // (it is put through printf: this form and no other)
  "pattern?": like(/^[ -$&-~]{0,80}%(0?[1-9])?d[ -$&-~]{0,20}$/), "from?": whole(0, 99999), "to?": whole(0, 99999),
  "path?": path, "paths?": list(1, 64, path),
  "offset?": bits32, "offsets?": list(1, 256, bits32), "size?": size, "mask?": bits32, "masks?": list(1, 256, bits32), "bits?": flag,
  "equals?": either(string(0, 100), scalar), "each_min?": scalar, "each_below?": scalar, "diff?": flag,
  "requires?": list(1, 8, object({ path, "min?": scalar, "below?": scalar })),
  "needs?": object({ offset: bits32, "size?": size, "min?": number(0, 1e14) }),
  "file?": file, "max?": number(0, 1e14), "float?": flag,
  "target?": number(1e-4, 1e12), "divisor?": number(1e-4, 1e9), "show_progress?": flag,
});
const inner = kind((v, where) => {
  need(isObject(v), where, "not an object");
  need(SAVE_RULES.includes(v.type), where, "only rules that read the save are allowed (flag, count, sum; any and all of these)");
  single.check(v, where);
  need(["name", "hash", "names", "pattern", "path", "paths", "offset", "offsets"].some((name) => Object.hasOwn(v, name)), where, "it does not say what to read");
  if (v.pattern !== undefined) need(v.from !== undefined && v.to >= v.from && v.to - v.from <= 2000, where, `"pattern" needs "from" and "to", at most 2000 apart`);
}, single.clean);
const several = object({ type: like(/^(any|all)$/), rules: list(1, 16, inner), "show_progress?": flag });
const ruleKind = (v) => (isObject(v) && SEVERAL.includes(v.type) ? several : inner);
const rule = kind((v, where) => ruleKind(v).check(v, where), (v) => ruleKind(v).clean(v));
const lookups = (v) =>
  v.rules ? v.rules.reduce((sum, one) => sum + lookups(one), 0)
    : 1 + ["names", "paths", "offsets"].reduce((sum, name) => sum + (v[name]?.length ?? 0), 0) + (v.pattern !== undefined ? v.to - v.from + 1 : 0);

const NAMED = like(/^[ !#-.0-Z^-~]{1,80}$/);
const GAME = object({
  "name?": shown(1, 100), reader: like(/^[a-z0-9_]{2,24}$/, "no reader of saves"), save_files: list(1, 32, file),
  "magic?": string(1, 32), "file_size?": whole(1, 1 << 30), "endian?": like(/^big$/), "close_scan?": flag,
  "slots?": map(32, file, object({
    base: bits32, stride: bits32, "count?": whole(1, 256), "magic?": string(1, 32),
    "check?": object({ offset: bits32, "size?": size, "min?": number(0, 0xffffffff), "max?": number(0, 0xffffffff) }),
  })),
  "gamedata?": map(64, NAMED, like(/^(bool|int|uint|float|int64|uint64|text)(\[\])?( [!-~]{1,120})?$/)),
  "blackboard?": map(96, NAMED, like(/^(bool|int|float|cleared) [!-~]{1,80} [!-~]{1,120}$/)),
  achievements: list(1, OF_GAME, object({
    id: like(/^[A-Za-z0-9_.-]{1,40}$/), name: shown(1, 120), desc: shown(1, 400), points: whole(0, 100),
    "tier?": like(/^(bronze|silver|gold)$/), "hidden?": flag, "unit_seconds?": number(1e-4, 1e6), rule,
  })),
});
const PACK = object({
  format: kind((v, where) => need(v === 1, where, "not a format this server knows")),
  version: whole(1, 100000), name: shown(3, 60), about: shown(0, 600),
  licence: kind((v, where) => need(LICENCES.includes(v), where, `not one of ${LICENCES.join(", ")}`)),
  credits: shown(0, 300), games: map(GAMES, like(/^0[0-9A-F]{12}000$/, "not a game's ID"), GAME),
});

// {pack, trophies} or {why}, for the one who publishes it.
export function readPack(text) {
  try {
    need(bytes(text) <= LONGEST, "pack", `longer than ${LONGEST >> 10} KB`);
    let pack;
    try {
      pack = JSON.parse(text);
    } catch {}
    need(isObject(pack), "pack", "not JSON");
    PACK.check(pack, "pack");
    // One way to write it, so that every reader sees the same, and nothing tells which program wrote it.
    need(JSON.stringify(PACK.clean(pack)) === text, "pack", "not written the way the app and the page write it");
    let trophies = 0, asked = 0;
    for (const [title, game] of Object.entries(pack.games)) {
      need(!(game.gamedata && game.blackboard), title, `"gamedata" or "blackboard", not both`);
      const ids = new Set(game.achievements.map((one) => one.id));
      need(ids.size === game.achievements.length, title, "two achievements with one ID");
      trophies += ids.size;
      asked += game.achievements.reduce((sum, one) => sum + lookups(one.rule), 0);
    }
    need(trophies >= FEWEST && trophies <= OF_PACK, "pack", `not ${FEWEST} to ${OF_PACK} achievements`);
    need(asked <= LOOKUPS, "pack", "its rules look at too many values");
    return { pack, trophies };
  } catch (error) {
    if (error instanceof Refused || error instanceof RangeError) return { why: error.message.slice(0, 300) };
    throw error;
  }
}

// What a player's file becomes before it is published: {text, left}. Notes, unknown keys and the order they were in are gone;
// a trophy whose rule is of a kind that no pack may have is left out, and named in `left`. A list of the app's own form
// ("title_id" and "achievements" at the top) becomes a pack of one game. The result still goes through readPack.
export function cleanPack(text, version = 1) {
  let from;
  try {
    from = JSON.parse(text.replace(/^\ufeff/, ""));
  } catch {
    return { why: "pack: not JSON" };
  }
  if (!isObject(from)) return { why: "pack: not JSON" };
  if (from.title_id !== undefined && from.games === undefined) from = { name: "", games: { [String(from.title_id).toUpperCase()]: from } };
  const pack = { about: "", credits: "", licence: LICENCES[0], ...from, format: 1, version };
  const left = [];
  const fits = (v) => isObject(v) && (SAVE_RULES.includes(v.type) || (SEVERAL.includes(v.type) && Array.isArray(v.rules) && v.rules.every((one) => SAVE_RULES.includes(one?.type))));
  if (isObject(pack.games))
    pack.games = Object.fromEntries(Object.entries(pack.games).map(([title, game]) => {
      if (!isObject(game) || !Array.isArray(game.achievements)) return [title, game];
      const kept = game.achievements.filter((one) => fits(one?.rule) || (left.push(`${title} ${String(one?.id).slice(0, 40)}`), false));
      return [title, { ...game, achievements: kept }];
    }).filter(([, game]) => game?.achievements?.length !== 0));
  return { text: JSON.stringify(PACK.clean(pack)), left };
}

// ---- its rules ----

// FNV-1a, 64 bits, as achievements.cpp has it, in two halves.
export function fnv(text) {
  let high = 0x14650fb0, low = 0x739d0383; // 1469598103934665603
  for (const byte of new TextEncoder().encode(text)) {
    low = (low ^ byte) >>> 0;
    const product = low * 0x1b3; // times 0x100000001b3
    high = (Math.imul(high, 0x1b3) + Math.floor(product / 0x100000000) + (low << 8)) >>> 0;
    low = product >>> 0;
  }
  return (high.toString(16).padStart(8, "0") + low.toString(16).padStart(8, "0")).toUpperCase();
}

// {title: {id: hash}}: the app's hash of each rule. (JSON.stringify writes what a pack may have as cJSON does.)
export const rulesOf = (pack) =>
  Object.fromEntries(Object.entries(pack.games).map(([title, game]) =>
    [title, Object.fromEntries(game.achievements.map((one) => [one.id, fnv(JSON.stringify(one.rule))]))]));

const together = (rules) => [...new Set(Object.entries(rules).flatMap(([title, game]) => Object.values(game).map((hash) => title + hash)))];
// The 16 lowest of its rules' hashes: two packs with many rules in common have some of these in common too.
export const sketchOf = (rules) => together(rules).map(fnv).sort().slice(0, 16);
// How much of `mine` is in `theirs`, 0 to 1.
export function shareOf(mine, theirs) {
  const known = new Set(together(theirs)), all = together(mine);
  return all.filter((one) => known.has(one)).length / all.length;
}
