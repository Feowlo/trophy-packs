// SPDX-License-Identifier: GPL-3.0-or-later
// The mirror: everything that can be read at the marketplace, as plain files with the same addresses, for a host such as GitHub Pages.
//
//   node copy.js <the server's address> <the page's files> <folder>
//
// The folder is kept from one run to the next: only packs that are new or changed are asked for. A pack that is gone or hidden at the
// server goes here too. When the server does not answer, nothing is changed and the program ends with 3: what is there stays up.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

const CODE = /^[2-9BCDFGHJKMNP-TV-XZ]{4}$/, TITLE = /^0[0-9A-F]{12}000$/, PAGE = 20, PAGES = 10, OF_GAME = 50, AT_ONCE = 4;

export async function copy(server, pages, folder, get = fetch) {
  const ask = async (path) => {
    const answer = await get(server + path, { signal: AbortSignal.timeout(20000) });
    if (!answer.ok) throw Object.assign(new Error(`${path}: ${answer.status}`), { status: answer.status });
    return answer.text();
  };
  // First what decides: without these three nothing is touched.
  const [noticeText, stateText, allText] = await Promise.all(["/v1/notice.json", "/v1/state.json", "/v1/all.json"].map(ask));
  const { packs } = JSON.parse(allText), state = JSON.parse(stateText).packs;
  if (!Array.isArray(packs) || !packs.every((one) => CODE.test(one.code) && Number.isInteger(one.version) && one.games.every((title) => TITLE.test(title)))) throw new Error("the list of packs is not one");

  const at = (...path) => join(folder, "v1", ...path);
  const put = (text, ...path) => (mkdirSync(dirname(at(...path)), { recursive: true }), writeFileSync(at(...path), text));
  const kept = existsSync(at("kept.json")) ? JSON.parse(readFileSync(at("kept.json"), "utf8")) : {}, now = {}, there = [];
  const wanted = [...packs];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let pack; (pack = wanted.shift()); ) {
      const mark = [pack.version, state[pack.code]?.[1] ?? 0], home = at("packs", pack.code);
      if (kept[pack.code]?.join() !== mark.join() || !existsSync(home)) {
        try {
          const files = await Promise.all([`${pack.version}.json`, "show.json", "confirmed.json"].map(async (name) => [name, await ask(`/v1/packs/${pack.code}/${name}`)]));
          rmSync(home, { recursive: true, force: true });
          for (const [name, text] of files) put(text, "packs", pack.code, name);
        } catch (error) {
          if (error.status !== 404 && error.status !== 410) throw error;
          continue; // (gone or changed since the list was made: the next run has it right)
        }
      }
      now[pack.code] = mark, there.push(pack);
    }
  }));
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
  put(noticeText, "notice.json"), put(stateText, "state.json"), put(JSON.stringify(now), "kept.json");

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
  const [server, pages, folder] = process.argv.slice(2);
  try {
    console.log(`${await copy(server.replace(/\/$/, ""), pages, folder)} packs`);
  } catch (error) {
    console.log(`Nothing changed: ${error.message}`);
    process.exitCode = 3;
  }
}
