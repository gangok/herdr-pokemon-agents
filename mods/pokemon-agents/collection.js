// The Pokémon you own in PokeTokenBar (github.com/chattymin/PokeTokenBar), read from its save
// file. Owned follows PokeTokenBar's own Pokédex rule (CompanionState.ownsSpecies): every species
// in a Pokédex entry's evolution chain, plus the stages the Pokémon you are raising has reached.
// When the file can't be read, or holds no Pokémon yet, collection() is null and the mod uses the
// first 151 as before. Read-only: nothing is written to PokeTokenBar's folder.
import { home } from "herdr";
import * as fs from "fs/promises";
import { NAMES } from "./names.js";

const dir = () => `${home()}/Library/Application Support/PokeTokenBar`;
const MAX_ID = 1025; // the National Dex
const REFRESH_MS = 60 * 1000;

let owned = null; // dex numbers, sorted, or null
const names = {}; // dex number -> English name, for Pokémon past the first 151
let readAt = 0;
let pending = null;

const valid = (id) => Number.isInteger(id) && id >= 1 && id <= MAX_ID;

// Swift's JSONEncoder writes a dictionary with Int keys as [key, value, key, value, ...].
function entries(map) {
  if (Array.isArray(map)) {
    const out = [];
    for (let i = 0; i + 1 < map.length; i += 2) out.push([Number(map[i]), map[i + 1]]);
    return out;
  }
  return map && typeof map === "object" ? Object.entries(map).map(([k, v]) => [Number(k), v]) : [];
}

// "mr-mime" -> "Mr Mime": PokeTokenBar's cached detail names are PokeAPI slugs.
const fromSlug = (s) => s.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");

async function cachedName(id) {
  try {
    const d = JSON.parse(await fs.readFile(`${dir()}/pokemon-details-v1/${id}.json`, "utf8"));
    const slug = d?.details?.name;
    return typeof slug === "string" && slug ? fromSlug(slug) : null;
  } catch {
    return null;
  }
}

async function read() {
  const state = JSON.parse(await fs.readFile(`${dir()}/companion-state.json`, "utf8"));
  const ids = new Set();
  for (const e of Array.isArray(state?.dex) ? state.dex : []) {
    for (const id of Array.isArray(e?.chainOrder) ? e.chainOrder : []) if (valid(id)) ids.add(id);
    for (const [id, byLang] of entries(e?.names)) {
      if (valid(id) && typeof byLang?.en === "string" && byLang.en) names[id] ??= byLang.en;
    }
  }
  const a = state?.active;
  if (a && Array.isArray(a.pathIDs)) {
    const reached = Math.max(0, Number(a.stageIndex) || 0) + 1;
    for (const id of a.pathIDs.slice(0, reached)) if (valid(id)) ids.add(id);
  }
  for (const id of ids) {
    if (id > NAMES.length && !names[id]) {
      const n = await cachedName(id);
      if (n) names[id] = n;
    }
  }
  return ids.size ? [...ids].sort((x, y) => x - y) : null;
}

// Re-reads the save file at most once a minute. Resolves to what's owned (or null).
// A read that fails (say, mid-write) keeps what the last good read found.
export function refreshCollection() {
  if (pending) return pending;
  if (readAt && Date.now() - readAt < REFRESH_MS) return Promise.resolve(owned);
  pending = read()
    .then((ids) => { owned = ids; }, () => {})
    .then(() => {
      readAt = Date.now();
      pending = null;
      return owned;
    });
  return pending;
}

export const collection = () => owned;

// False until the first read is done: picks made before then would come from the wrong pool.
export const collectionReady = () => readAt > 0;

export const extraName = (id) => names[id] ?? null;
