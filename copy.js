// SPDX-License-Identifier: GPL-3.0-or-later
// The mirror: everything that can be read at the marketplace, as plain files with the same addresses, for a host such as GitHub Pages.
//
//   node copy.js <the server's address> <the page's files> <folder> [<the mirror's address>]
//
// The folder is kept from one run to the next: only packs that are new or changed are asked for. If it was lost, it is filled again from
// the mirror as it stands. A pack goes only when the server says that this one was deleted or is hidden: a server that answers but has
// lost its packs takes nothing away here. When the server does not answer, nothing is changed and the program ends with 3.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const CODE = /^[2-9BCDFGHJKMNP-TV-XZ]{4}$/, TITLE = /^0[0-9A-F]{12}000$/, PAGE = 20, PAGES = 10, OF_GAME = 50, AT_ONCE = 4;

// What decides, from a server or a mirror.
export async function overview(ask) {
  const [notice, state, all, gone] = await Promise.all(["notice", "state", "all", "gone"].map((name) => ask(`/v1/${name}.json`)));
  const { packs } = JSON.parse(all), out = JSON.parse(gone);
  if (!Array.isArray(packs) || !packs.every((one) => CODE.test(one.code) && Number.isInteger(one.version) && one.games.every((title) => TITLE.test(title)))) throw new Error("the list of packs is not one");
  if (![out.gone, out.hidden].every((codes) => Array.isArray(codes) && codes.every((code) => CODE.test(code)))) throw new Error("the list of deleted packs is not one");
  return { notice, state: JSON.parse(state).packs, packs, gone: out.gone, hidden: out.hidden };
}
export const asker = (server, get) => async (path) => {
  const answer = await get(server + path, { signal: AbortSignal.timeout(20000) });
  if (!answer.ok) throw Object.assign(new Error(`${path}: ${answer.status}`), { status: answer.status });
  return answer.text();
};
export async function each(list, work) {
  const left = [...list];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (left.length) await work(left.shift());
  }));
}

export async function copy(server, pages, folder, { get = fetch, mirror = "" } = {}) {
  const ask = asker(server, get), at = (...path) => join(folder, "v1", ...path);
  const put = (text, ...path) => (mkdirSync(dirname(at(...path)), { recursive: true }), writeFileSync(at(...path), text));
  const had = (name, empty) => (existsSync(at(name)) ? JSON.parse(readFileSync(at(name), "utf8")) : empty);
  const { notice, state, packs, gone, hidden } = await overview(ask);

  if (mirror && !existsSync(at("kept.json"))) {
    const old = asker(mirror, get);
    let marks = null;
    try {
      marks = await old("/v1/kept.json");
    } catch (error) {
      if (error.status !== 404) throw error; // (404: there was none yet)
    }
    if (marks) {
      const names = Object.entries(JSON.parse(marks)).flatMap(([code, [version]]) => [`${version}.json`, "show.json", "confirmed.json"].map((name) => ["packs", code, name]));
      await each([["all.json"], ["state.json"], ...names], async (path) => put(await old(`/v1/${path.join("/")}`), ...path));
      put(marks, "kept.json");
    }
  }

  const kept = had("kept.json", {}), before = had("all.json", { packs: [] }).packs, out = new Set([...gone, ...hidden]), listed = new Set(packs.map((pack) => pack.code));
  const now = {}, there = [], stays = before.filter((pack) => !listed.has(pack.code) && !out.has(pack.code));
  if (stays.length) {
    const old = had("state.json", { packs: {} }).packs;
    for (const pack of stays) now[pack.code] = kept[pack.code], state[pack.code] = old[pack.code] ?? [pack.version, 0, 0], there.push(pack);
    console.log(`${stays.length} packs are missing at the server, but not as deleted: they stay`);
  }
  await each(packs, async (pack) => {
    const mark = [pack.version, state[pack.code]?.[1] ?? 0], home = at("packs", pack.code);
    if (kept[pack.code]?.join() !== mark.join() || !existsSync(home)) {
      try {
        const files = await Promise.all([`${pack.version}.json`, "show.json", "confirmed.json"].map(async (name) => [name, await ask(`/v1/packs/${pack.code}/${name}`)]));
        rmSync(home, { recursive: true, force: true });
        for (const [name, text] of files) put(text, "packs", pack.code, name);
      } catch (error) {
        if (error.status !== 404 && error.status !== 410) throw error;
        // (Changed or gone since the list was made: the next run has it right. Until then it is here as it was.)
        const old = before.find((one) => one.code === pack.code);
        if (old && existsSync(home)) now[pack.code] = kept[pack.code], there.push(old);
        return;
      }
    }
    now[pack.code] = mark, there.push(pack);
  });
  for (const code of existsSync(at("packs")) ? readdirSync(at("packs")) : []) if (!now[code]) rmSync(at("packs", code), { recursive: true });

  // The lists, in the server's order.
  const by = (key) => (a, b) => b[key] - a[key] || (a.code < b.code ? 1 : -1), list = (some) => JSON.stringify({ packs: some }) + "\n";
  for (const [name, key] of [["popular", "takes"], ["new", "since"]]) {
    const sorted = there.toSorted(by(key));
    for (let page = 1; page <= PAGES; ++page) put(list(sorted.slice((page - 1) * PAGE, page * PAGE)), name, `${page}.json`);
  }
  rmSync(at("game"), { recursive: true, force: true });
  const games = Map.groupBy(there.flatMap((pack) => pack.games.map((title) => ({ title, pack }))), (one) => one.title);
  for (const [title, some] of games) put(list(some.map((one) => one.pack).sort(by("takes")).slice(0, OF_GAME)), "game", `${title}.json`);
  put(list(there.toSorted(by("takes"))), "all.json");
  // What only this mirror still has, without a word that it was deleted: the page and the app look here for it.
  put(list(stays), "extra.json");
  put(notice, "notice.json"), put(JSON.stringify({ packs: state }) + "\n", "state.json"), put(JSON.stringify({ gone, hidden }) + "\n", "gone.json"), put(JSON.stringify(now), "kept.json");

  // The page. It asks the server first, as the server's own does.
  for (const name of readdirSync(pages)) if (!name.startsWith("_") && name !== "places.js") cpSync(join(pages, name), join(folder, name));
  // (Such a host sends no headers of ours: what the page may load is said in the page.)
  const rule = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; connect-src 'self' ${server}; base-uri 'none'; form-action 'none'">`;
  for (const name of ["index.html", "legal.html"]) writeFileSync(join(folder, name), readFileSync(join(folder, name), "utf8").replace('<meta charset="utf-8">', (one) => `${one}\n${rule}\n<meta name="robots" content="noindex">`));
  writeFileSync(join(folder, "places.js"), `export const SERVER = ${JSON.stringify(server)};\nexport const MIRROR = new URL(".", import.meta.url).href.slice(0, -1);\n`);
  writeFileSync(join(folder, ".nojekyll"), "");
  return there.length;
}

if (import.meta.main ?? process.argv[1]?.endsWith("copy.js")) {
  const [server, pages, folder, mirror] = process.argv.slice(2);
  try {
    console.log(`${await copy(server.replace(/\/$/, ""), pages, folder, { mirror })} packs`);
  } catch (error) {
    console.log(`Nothing changed: ${error.message}`);
    process.exitCode = 3;
  }
}
