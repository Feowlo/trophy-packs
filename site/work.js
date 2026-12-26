// SPDX-License-Identifier: GPL-3.0-or-later
// The small piece of work that a request which changes something carries, so that sending thousands costs a machine time:
// a number that makes SHA-256("tengu-market <what>\n<SHA-256 of the text>\n<number>") begin with so many zero bits. And what an edit
// code gives. The app does the same (headless/achievements/market_work.h); the server checks it with workOf.

export const BITS = { publish: 19, change: 19, claim: 18, report: 17 };
const LETTERS = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"; // no I, L, O and U

const hex = (bytes) => Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
const encode = (text) => new TextEncoder().encode(text);
export const sha256 = async (text) => hex(await crypto.subtle.digest("SHA-256", encode(text)));
export const headOf = async (what, text) => `tengu-market ${what}\n${await sha256(text)}\n`;

export async function isDone(what, text, number) {
  if (!/^\d{1,12}$/.test(number)) return false;
  const start = parseInt((await sha256((await headOf(what, text)) + number)).slice(0, 8), 16);
  return Math.clz32(start) >= BITS[what];
}

// A code of 100 random bits, "K7Q2-...": for one pack only, made anew for each.
export function newEditCode() {
  const letters = Array.from(crypto.getRandomValues(new Uint8Array(20)), (byte) => LETTERS[byte & 31]).join("");
  return letters.match(/.{4}/g).join("-");
}
// As it was meant, however it was typed; "": it is none.
export function editCode(typed) {
  const letters = typed.toUpperCase().replace(/[\s-]/g, "").replace(/O/g, "0").replace(/[IL]/g, "1");
  return letters.length === 20 && [...letters].every((letter) => LETTERS.includes(letter)) ? letters : "";
}
// What is sent in place of the code. It is slow to make, so the server need not be.
export async function editKey(code) {
  const key = await crypto.subtle.importKey("raw", encode(editCode(code)), "PBKDF2", false, ["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: encode("tengu-market edit 1"), iterations: 100000 }, key, 256));
}

// ---- the search for the number: SHA-256 without a promise for each try ----

const K = new Int32Array(64), START = new Int32Array(8);
for (let n = 2, i = 0; i < 64; ++n) {
  let prime = true;
  for (let d = 2; d * d <= n; ++d) if (n % d === 0) prime = false;
  if (!prime) continue;
  if (i < 8) START[i] = (Math.sqrt(n) % 1) * 0x100000000;
  K[i++] = (Math.cbrt(n) % 1) * 0x100000000;
}
const w = new Int32Array(64);
function block(state, view, at) {
  for (let i = 0; i < 16; ++i) w[i] = view.getInt32(at + 4 * i);
  for (let i = 16; i < 64; ++i) {
    const a = w[i - 15], b = w[i - 2];
    w[i] = (w[i - 16] + w[i - 7] + ((a >>> 7 | a << 25) ^ (a >>> 18 | a << 14) ^ a >>> 3) + ((b >>> 17 | b << 15) ^ (b >>> 19 | b << 13) ^ b >>> 10)) | 0;
  }
  let [a, b, c, d, e, f, g, h] = state;
  for (let i = 0; i < 64; ++i) {
    const one = (h + ((e >>> 6 | e << 26) ^ (e >>> 11 | e << 21) ^ (e >>> 25 | e << 7)) + (e & f ^ ~e & g) + K[i] + w[i]) | 0;
    const two = (((a >>> 2 | a << 30) ^ (a >>> 13 | a << 19) ^ (a >>> 22 | a << 10)) + (a & b ^ a & c ^ b & c)) | 0;
    h = g, g = f, f = e, e = (d + one) | 0, d = c, c = b, b = a, a = (one + two) | 0;
  }
  return Int32Array.of(state[0] + a, state[1] + b, state[2] + c, state[3] + d, state[4] + e, state[5] + f, state[6] + g, state[7] + h);
}

// The number, as text. told(tries) is called now and then; the page stays alive meanwhile.
export async function doWork(what, text, told = () => {}) {
  const head = encode(await headOf(what, text)); // (longer than one block, shorter than two)
  const bytes = new Uint8Array(128), view = new DataView(bytes.buffer);
  bytes.set(head);
  const first = block(START, view, 0);
  for (let number = 0; ; ++number) {
    const digits = String(number);
    for (let i = 0; i < digits.length; ++i) bytes[head.length + i] = digits.charCodeAt(i);
    const length = head.length + digits.length;
    bytes[length] = 0x80;
    view.setUint32(124, length * 8);
    if (Math.clz32(block(first, view, 64)[0]) >= BITS[what]) return digits;
    if (number % 20000 === 19999) told(number), await new Promise((go) => setTimeout(go));
  }
}
