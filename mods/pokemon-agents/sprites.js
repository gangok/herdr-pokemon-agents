// Fetches and prepares the art. Nothing Pokémon ships with this mod: on first use it
// downloads sprite sheets from PMDCollab's SpriteCollab and menu icons from PokeAPI into
// ~/.config/herdr-app/data/pokemon-agents/, and cuts them into frame strips with ImageMagick.
import { exec, appHome } from "herdr";
import * as fs from "fs/promises";

export const DATA_REL = "data/pokemon-agents";
const DATA = `${appHome()}/${DATA_REL}`;
const PMD = "https://raw.githubusercontent.com/PMDCollab/SpriteCollab/master/sprite";
const ICONS = "https://raw.githubusercontent.com/PokeAPI/sprites/master/sprites/pokemon/versions/generation-vii/icons";
// Bump when the sprite recipe changes, so old caches are rebuilt.
const VERSION = 2;

// PMD sheets have one row per facing: 0 down, 1 down-right, 2 right, 3 up-right,
// 4 up, 5 up-left, 6 left, 7 down-left. Walk sideways, stand facing the viewer.
const CUTS = [
  ["walkR", "Walk", 2],
  ["walkL", "Walk", 6],
  ["idleR", "Idle", 1],
  ["idleL", "Idle", 7],
  ["sleep", "Sleep", 0],
];

const pad = (id) => String(id).padStart(4, "0");

// ImageMagick 7 is `magick`; 6 is `convert` + `identify`. Null when neither runs.
let tools = null;
export async function imageMagick() {
  if (tools) return tools;
  const ok = async (cmd, args) => (await exec(cmd, args).catch(() => null))?.code === 0;
  if (await ok("magick", ["-version"])) tools = { convert: ["magick"], identify: ["magick", "identify"], mogrify: ["magick", "mogrify"] };
  else if (await ok("convert", ["-version"])) tools = { convert: ["convert"], identify: ["identify"], mogrify: ["mogrify"] };
  else tools = false;
  return tools;
}

async function im(kind, args) {
  const t = await imageMagick();
  if (!t) throw new Error("ImageMagick not found");
  const [cmd, ...pre] = t[kind];
  const r = await exec(cmd, [...pre, ...args]);
  if (r.code !== 0) throw new Error(r.stderr.trim() || `${cmd} failed`);
  return r.stdout.trim();
}

async function curl(pairs) {
  const args = ["-sfL", "--retry", "2", "--connect-timeout", "10"];
  for (const [file, url] of pairs) args.push("-o", file, url);
  const r = await exec("curl", args);
  if (r.code !== 0) throw new Error(`download failed (curl ${r.code})`);
}

function parseAnims(xml) {
  const anims = {};
  for (const m of xml.matchAll(/<Anim>([\s\S]*?)<\/Anim>/g)) {
    const body = m[1];
    const get = (tag) => body.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1];
    const name = get("Name");
    if (!name) continue;
    anims[name] = {
      name,
      copyOf: get("CopyOf") ?? null,
      fw: Number(get("FrameWidth")),
      fh: Number(get("FrameHeight")),
      durations: [...body.matchAll(/<Duration>(\d+)<\/Duration>/g)].map((d) => Number(d[1])),
    };
  }
  return anims;
}

// Follows CopyOf ("Idle is the same as Walk") to the animation that owns a sheet.
function resolve(anims, name) {
  let a = anims[name];
  for (let hops = 0; a?.copyOf && hops < 4; hops++) a = anims[a.copyOf];
  return a && a.fw > 0 && a.fh > 0 ? a : null;
}

// One facing of one animation as a strip of its frames side by side, pixel-doubled with nearest
// neighbour. The strip steps through them itself: an animated image redraws the whole window on
// every display refresh. Returns one frame's size, how long each frame shows (ms) and the box
// their visible pixels fill (feet = box bottom).
// With `outline` (a color), each frame gets a 1-pixel ring of it in a 1-pixel margin, and no sizes.
async function cut(sheet, anim, row, scale, out, outline) {
  const [w, h] = (await im("identify", ["-format", "%w %h", sheet])).split(" ").map(Number);
  const rows = Math.max(1, Math.floor(h / anim.fh));
  const cols = Math.max(1, Math.floor(w / anim.fw));
  const y = Math.min(row, rows - 1) * anim.fh;
  const n = Math.min(cols, anim.durations.length || cols);
  // Durations are game frames (1/60 s); a missing one lasts as long as the last.
  const ms = (anim.durations.length ? anim.durations : [10]).slice(0, n).map((d) => Math.max(20, Math.round((d * 1000) / 60)));
  const frames = Array.from({ length: n }, (_, i) => ms[Math.min(i, ms.length - 1)]);
  const ring = outline
    ? ["-bordercolor", "none", "-border", "1", "-write", "mpr:frames",
       "-alpha", "extract", "-morphology", "Dilate", "Diamond:1", "-background", outline, "-alpha", "shape",
       "null:", "mpr:frames", "-layers", "composite"]
    : [];
  await im("convert", [
    sheet, "-crop", `${n * anim.fw}x${anim.fh}+0+${y}`, "+repage",
    "-crop", `${anim.fw}x${anim.fh}`, "+repage",
    ...ring,
    "-scale", `${scale * 100}%`,
    "+repage", "+append", out,
  ]);
  if (outline) return null;
  const fw = anim.fw * scale;
  const fh = anim.fh * scale;
  // Every frame laid over the first: the box holds the Pokémon in any of them.
  const box = await im("convert", [out, "-crop", `${fw}x${fh}`, "+repage", "-background", "none", "-flatten", "-format", "%@", "info:"]);
  const m = box.match(/(\d+)x(\d+)\+(-?\d+)\+(-?\d+)/);
  const bb = m ? { x: +m[3], y: +m[4], w: +m[1], h: +m[2] } : { x: 0, y: 0, w: fw, h: fh };
  return { w: fw, h: fh, frames, box: bb };
}

async function cachedMeta(file) {
  if (!(await fs.exists(file).catch(() => false))) return null;
  try {
    const meta = JSON.parse(await fs.readFile(file, "utf8"));
    return meta.version === VERSION ? meta : null;
  } catch {
    return null;
  }
}

// The animations a Pokémon's sprite set is cut from.
function picks(anims) {
  const walk = resolve(anims, "Walk");
  if (!walk) throw new Error("no walking animation");
  const pick = { Walk: walk, Idle: resolve(anims, "Idle") ?? walk };
  pick.Sleep = resolve(anims, "Sleep") ?? pick.Idle;
  return pick;
}

// Builds (once) and returns the sprite set for a Pokémon: { walkR, walkL, idleR, idleL, sleep },
// each { path, w, h, frames, box }: a strip of frames, each w x h and shown frames[i] ms.
// Cached on disk; meta.json is written last and marks it done.
export async function loadSprite(id) {
  const dir = `${DATA}/sprites/${pad(id)}`;
  const metaFile = `${dir}/meta.json`;
  const cached = await cachedMeta(metaFile);
  if (cached) return cached;
  await fs.mkdir(dir, { recursive: true });
  const base = `${PMD}/${pad(id)}`;
  await curl([[`${dir}/AnimData.xml`, `${base}/AnimData.xml`]]);
  const pick = picks(parseAnims(await fs.readFile(`${dir}/AnimData.xml`, "utf8")));
  const sheets = [...new Set(Object.values(pick).map((a) => a.name))];
  await curl(sheets.map((n) => [`${dir}/${n}.png`, `${base}/${n}-Anim.png`]));
  // Big Pokémon (Onix, Gyarados...) have big frames: draw those at 1x.
  const scale = pick.Walk.fh > 64 ? 1 : 2;
  const meta = { version: VERSION, id, scale };
  for (const [key, which, row] of CUTS) {
    const anim = pick[which];
    // Not `<key>.png`: on a case-insensitive disk `sleep.png` is the `Sleep.png` sheet.
    const file = `strip-${key}.png`;
    const size = await cut(`${dir}/${anim.name}.png`, anim, row, scale, `${dir}/${file}`);
    meta[key] = { path: `${DATA_REL}/sprites/${pad(id)}/${file}`, ...size };
  }
  await fs.writeFile(metaFile, JSON.stringify(meta));
  return meta;
}

// The same set with a ring of `color` (#rrggbb) around the Pokémon. Its boxes are the plain set's
// moved by the margin, so the two stand on the same spot. Cached per color.
export async function loadOutlined(id, color) {
  const hex = /^#([0-9a-f]{6}(?:[0-9a-f]{2})?)$/i.exec(color)?.[1].toLowerCase();
  if (!hex) throw new Error(`can't outline in ${color}`);
  const plain = await loadSprite(id);
  const dir = `${DATA}/sprites/${pad(id)}`;
  const metaFile = `${dir}/outline-${hex}.json`;
  const cached = await cachedMeta(metaFile);
  if (cached) return cached;
  const pick = picks(parseAnims(await fs.readFile(`${dir}/AnimData.xml`, "utf8")));
  const s = plain.scale;
  const meta = { version: VERSION, id, scale: s };
  for (const [key, which, row] of CUTS) {
    const anim = pick[which];
    const file = `strip-${key}-${hex}.png`;
    await cut(`${dir}/${anim.name}.png`, anim, row, s, `${dir}/${file}`, `#${hex}`);
    const p = plain[key];
    meta[key] = { path: `${DATA_REL}/sprites/${pad(id)}/${file}`, w: p.w + 2 * s, h: p.h + 2 * s, frames: p.frames, box: { ...p.box, x: p.box.x + s, y: p.box.y + s } };
  }
  await fs.writeFile(metaFile, JSON.stringify(meta));
  return meta;
}

// The picker's menu icons (40x30, doubled when ImageMagick is there). One download for the
// ones the picker shows that aren't on disk yet.
export const iconPath = (id) => `${DATA_REL}/icons/${id}.png`;

export async function ensureIcons(ids) {
  const dir = `${DATA}/icons`;
  await fs.mkdir(dir, { recursive: true });
  const pairs = [];
  for (const id of ids) {
    const file = `${dir}/${id}.png`;
    if (!(await fs.exists(file).catch(() => false))) pairs.push([file, `${ICONS}/${id}.png`]);
  }
  if (!pairs.length) return;
  const args = ["-sfL", "--retry", "2", "--connect-timeout", "10", "--parallel", "--parallel-max", "16"];
  for (const [file, url] of pairs) args.push("-o", file, url);
  const r = await exec("curl", args);
  if (r.code !== 0) throw new Error(`icon download failed (curl ${r.code})`);
  if (await imageMagick()) {
    await im("mogrify", ["-scale", "200%", ...pairs.map(([file]) => file)]).catch(() => null);
  }
}
