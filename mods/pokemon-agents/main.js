// Pokémon agents: every agent is a pixel-art Pokémon roaming a strip at the bottom of the window.
// Working ones walk around, idle ones stroll and nap, blocked ones stop and call for you.
// Ones left idle for days fade away. Click one to go to its agent; right-click to choose
// which it is: from your PokeTokenBar collection when there is one (collection.js), else
// from the first 151.
import { View, div, image } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { agents, spaces, theme, settings, run, props, shared, setShared, openOverlay, closeOverlay, nextCommand } from "herdr";
import { COUNT, nameOf, dexNo } from "./names.js";
import { loadSprite, loadOutlined, ensureIcons, iconPath, imageMagick } from "./sprites.js";
import { collection, collectionReady, refreshCollection, extraName } from "./collection.js";

const KEY = "pokemon-agents"; // shared state: { panes: { <pane id>: <dex number> } }
const SLOT = 128; // width of one Pokémon's column (sprite + name tag)
const LABEL_H = 18; // name tag under the feet
const FEET = 24; // ground line, px above the strip's bottom
const SPEED = { working: 70, idle: 32 }; // px per second
// How often walks and sprite frames move on (about 30 fps). Each step redraws the whole window,
// and a native transition or an animated image would ask for one on every display refresh.
const FRAME_MS = 33;
// Standing and sleeping Pokémon turn their frames on this grid: out of step with each other, they
// would otherwise redraw the strip on nearly every FRAME_MS while nobody walks.
const REST_FRAME_MS = 100;
const SLEEP_AFTER = 3 * 60 * 1000; // idle this long: fall asleep
const DAY = 86400000;
const FADE_FROM = 3 * DAY; // idle this long: start fading
const FADE_TO = 7 * DAY; // faintest from here on
const FADE_MIN = 0.08;

// ---- who is which Pokémon -------------------------------------------------------

const slotOf = (a) => a.pane || a.address;

function savedPicks() {
  const s = shared(KEY);
  return s && typeof s === "object" && s.panes && typeof s.panes === "object" ? s.panes : {};
}

function savePicks(update) {
  const next = { ...savedPicks(), ...update };
  const keys = Object.keys(next);
  for (let i = 0; i < keys.length - 300; i++) delete next[keys[i]]; // forget the oldest panes
  setShared(KEY, { panes: next });
}

function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

// The Pokémon an agent can be: your PokeTokenBar collection when there is one, else the first 151.
const FIRST_151 = Array.from({ length: COUNT }, (_, i) => i + 1);
const pool = () => collection() ?? FIRST_151;
const nameFor = (id) => (id >= 1 && id <= COUNT ? nameOf(id) : extraName(id) ?? dexNo(id));

// Saved picks first; a new agent gets a Pokémon nobody on screen has yet (stable per pane).
// A saved pick outside the pool is picked again. A small pool repeats Pokémon.
function assign(list) {
  const ids = {};
  const fresh = {};
  const choices = pool();
  const allowed = new Set(choices);
  const saved = savedPicks();
  const used = new Set();
  for (const a of list) {
    const id = saved[slotOf(a)];
    if (allowed.has(id)) { ids[a.address] = id; used.add(id); }
  }
  for (const a of list) {
    if (ids[a.address]) continue;
    const start = hash(slotOf(a)) % choices.length;
    let id = choices[start];
    for (let i = 1; i < choices.length && used.has(id); i++) id = choices[(start + i) % choices.length];
    ids[a.address] = id;
    if (a.pane) fresh[a.pane] = id; // only remember agents that have a pane (sub-agents don't)
    used.add(id);
  }
  return { ids, fresh };
}

function tabsById() {
  const out = {};
  for (const s of spaces()) for (const t of s.tabs) out[t.id] = { ...t, space_name: s.name, current: s.active && t.active };
  return out;
}

function tagOf(a, tabs) {
  const t = tabs[a.tab];
  if (t?.named) return t.name;
  return a.space_name || a.tab_name || a.address;
}

// What the Pokémon is doing: walks while working, strolls while idle, sleeps when idle long.
function moodOf(a, tabs, now) {
  if (a.status === "blocked") return "blocked";
  if (a.status === "done") return "done";
  if (a.status === "working") return "working";
  // changed_at is null when nothing in the tab changed since the app started: idle all along.
  const changed = tabs[a.tab]?.changed_at;
  return changed == null || now - changed > SLEEP_AFTER ? "sleep" : "idle";
}

// Dex numbers whose name contains the search, or whose number starts with it ("25", "#025").
function matches(query) {
  const f = query.trim().toLowerCase().replace(/^#/, "");
  const out = [];
  for (const id of pool()) {
    const name = nameFor(id).toLowerCase();
    if (!f || name.includes(f) || String(id) === f.replace(/^0+/, "") || String(id).padStart(3, "0").startsWith(f)) out.push(id);
  }
  return out;
}

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const rand = (lo, hi) => lo + Math.random() * (hi - lo);
const zoom = () => (Number(settings()?.zoom) > 0 ? Number(settings().zoom) : 1);

// Where a Pokémon is at `now`: a walk goes from `from` to `target` at an even pace.
const xAt = (m, now) => (m.moving ? m.from + (m.target - m.from) * clamp((now - m.start) / m.dur, 0, 1) : m.x);

// The time a Pokémon's sprite frames go by.
const spriteClock = (m, now) => (m.moving ? now : Math.floor(now / REST_FRAME_MS) * REST_FRAME_MS);

// The frame of a strip that shows at `now`, for an animation that started at `t0`.
function frameAt(frames, t0, now) {
  const total = frames.reduce((a, b) => a + b, 0);
  let t = (((now - t0) % total) + total) % total;
  for (let i = 0; i < frames.length; i++) {
    if (t < frames[i]) return i;
    t -= frames[i];
  }
  return frames.length - 1;
}

// ---- the view -------------------------------------------------------------------

export default class PokemonAgents extends View {
  init(_p, cx) {
    this.picker = !!props()?.picker;
    if (this.picker) return this.initPicker(cx);
    this.width = 900;
    this.height = 112;
    this.mons = {}; // address -> { x, from, target, dir, moving, start, dur, pauseUntil, mood, phase }
    this.shown = {}; // address -> what the last render drew: { x, s, t0, i }
    this.seen = null; // the last tick's look(): agents, their tabs and picks
    this.sprites = {}; // dex number -> meta | "loading" | { error }
    this.outlined = {}; // "<dex number>|<color>" -> the same, ringed, for the tab on screen
    this.hover = null;
    // Each agent's last state and when it changed (ms), kept across restarts: changed_at isn't.
    try { this.changed = JSON.parse(localStorage.getItem("changed") ?? "{}"); } catch { this.changed = {}; }
    if (!this.changed || typeof this.changed !== "object" || Array.isArray(this.changed)) this.changed = {};
    this.magick = null; // null: not checked yet
    cx.spawn(async (cx) => {
      this.magick = !!(await imageMagick());
      cx.notify();
    });
    cx.timer.every(250, (cx) => this.tick(cx));
    cx.timer.every(FRAME_MS, (cx) => this.frame(cx));
    // keys.json: "alt-shift-p": "pokemon-agents.pick" chooses the focused agent's Pokémon.
    cx.spawn(async () => {
      for (;;) {
        const c = await nextCommand();
        if (c !== "pick") continue;
        const list = agents();
        const a = list.find((x) => x.focused) ?? list[0];
        if (a) this.openPicker(a, assign(list).ids[a.address], tagOf(a, tabsById()));
      }
    });
  }

  // Loads one sprite set into `cache` in the background; a failed one retries after a minute.
  want(cache, key, load, cx) {
    const cur = cache[key];
    if (cur === "loading" || (cur && !cur.error)) return;
    if (cur?.error && Date.now() - cur.at < 60000) return;
    cache[key] = "loading";
    cx.spawn(async (cx) => {
      try {
        cache[key] = await load();
      } catch (e) {
        cache[key] = { error: String(e?.message ?? e), at: Date.now() };
      }
      cx.notify();
    });
  }

  // Stamps agents whose state changed. Done and idle count as one: looking at a
  // finished agent turns done into idle, and looking isn't the agent doing anything.
  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (!dirty) return false;
    // Gone and old: the list alone is empty right after a start.
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed)) if (!listed.has(k) && now - c.at > 30 * DAY) delete this.changed[k];
    localStorage.setItem("changed", JSON.stringify(this.changed));
    return true;
  }

  // 1 until an idle agent has been quiet FADE_FROM, then fainter each day down to FADE_MIN at FADE_TO.
  fadeOf(a, now) {
    if (a.status !== "idle") return 1;
    const quiet = now - (this.changed[a.address]?.at ?? now);
    const f = (quiet - FADE_FROM) / (FADE_TO - FADE_FROM);
    return f <= 0 ? 1 : Math.max(FADE_MIN, 1 - (1 - FADE_MIN) * f);
  }

  // What Herdr says about the agents and their tabs, and who is which Pokémon.
  look(list = agents()) {
    return { list, tabs: tabsById(), ...assign(list) };
  }

  tick(cx) {
    const now = Date.now();
    const list = agents();
    if (this.track(list, now)) cx.notify(); // a new stamp can bring a faded Pokémon back
    refreshCollection(); // at most once a minute; the next tick sees what it read
    if (!collectionReady()) return; // picking now would save picks from the wrong pool
    this.seen = this.look(list);
    const { tabs, ids, fresh } = this.seen;
    if (Object.keys(fresh).length) savePicks(fresh); // keeps new agents' Pokémon stable
    if (this.magick) {
      for (const id of new Set(Object.values(ids))) this.want(this.sprites, id, () => loadSprite(id), cx);
      const color = theme().foreground;
      for (const a of list) {
        const id = ids[a.address];
        if (tabs[a.tab]?.current && this.sprites[id]?.walkR) this.want(this.outlined, `${id}|${color}`, () => loadOutlined(id, color), cx);
      }
    }

    const lo = SLOT / 2;
    const hi = Math.max(lo, this.width - SLOT / 2);
    let changed = false;
    const poolKey = String(collection());
    if (poolKey !== this.poolKey) { this.poolKey = poolKey; changed = true; } // the collection changed
    const live = new Set();
    list.forEach((a, i) => {
      live.add(a.address);
      let m = this.mons[a.address];
      if (!m) {
        const x = clamp(((i + 0.5) / list.length) * this.width + rand(-20, 20), lo, hi);
        // `phase` keeps standing and sleeping Pokémon out of step with each other.
        m = this.mons[a.address] = { x, from: x, target: x, dir: Math.random() < 0.5 ? "l" : "r", moving: false, start: 0, dur: 0, pauseUntil: now + rand(300, 2500), mood: null, phase: rand(0, 60000) };
        changed = true;
      }
      const mood = moodOf(a, tabs, now);
      if (mood !== m.mood) { m.mood = mood; changed = true; }
      if (m.moving) {
        const f = clamp((now - m.start) / m.dur, 0, 1);
        if (m.target < lo || m.target > hi) {
          // The strip got narrower mid-walk: stop inside it instead of walking off the edge.
          m.x = m.target = clamp(m.from + (m.target - m.from) * f, lo, hi);
          m.moving = false;
          m.pauseUntil = now + rand(1000, 3000);
          changed = true;
        } else if (f >= 1) {
          m.moving = false;
          m.x = m.target;
          m.pauseUntil = now + (mood === "working" ? rand(300, 1800) : rand(4000, 12000));
          changed = true;
        } else if (mood !== "working" && mood !== "idle") {
          // Stop where it is: something needs the person, or it fell asleep.
          m.x = m.target = m.from + (m.target - m.from) * f;
          m.moving = false;
          changed = true;
        }
      } else if ((mood === "working" || mood === "idle") && now >= m.pauseUntil && hi > lo) {
        let target = rand(lo, hi);
        if (Math.abs(target - m.x) < 60) target = m.x + (target >= m.x ? 60 : -60);
        target = clamp(target, lo, hi);
        if (Math.abs(target - m.x) >= 8) {
          m.from = m.x;
          m.target = target;
          m.dir = target > m.x ? "r" : "l";
          m.start = now;
          m.dur = (Math.abs(target - m.x) / SPEED[mood]) * 1000;
          m.moving = true;
          changed = true;
        } else {
          m.pauseUntil = now + rand(1000, 3000);
        }
      }
      if (!m.moving && (m.x < lo || m.x > hi)) { m.x = m.target = clamp(m.x, lo, hi); changed = true; }
    });
    for (const k of Object.keys(this.mons)) if (!live.has(k)) { delete this.mons[k]; changed = true; }
    if (changed) cx.notify();
  }

  // Redraws only when a Pokémon would show differently: moved a pixel or reached its next frame.
  frame(cx) {
    const now = Date.now();
    for (const [address, d] of Object.entries(this.shown)) {
      const m = this.mons[address];
      if (!m) continue;
      if (Math.round(xAt(m, now)) !== d.x || (d.s && frameAt(d.s.frames, d.t0, spriteClock(m, now)) !== d.i)) {
        cx.notify();
        return;
      }
    }
  }

  openPicker(a, id, tag) {
    openOverlay({
      mod: "pokemon-agents",
      kind: "dialog",
      width: 640,
      height: 560,
      props: { picker: true, slot: slotOf(a), current: id, tag },
    });
  }

  render(cx) {
    return this.picker ? this.renderPicker(cx) : this.renderStrip(cx);
  }

  renderStrip(cx) {
    const t = theme();
    const configuredScale = props()?.scale;
    const scale = Number.isFinite(configuredScale) && configuredScale > 0 ? configuredScale : 1;
    const now = Date.now();
    // The redraws between ticks, about 30 a second while one walks, reuse what the last tick read.
    const { list, tabs, ids } = this.seen ?? this.look();
    const ground = this.height - FEET;
    this.shown = {};

    const root = div()
      .id("pokemon-strip")
      .relative()
      .size_full()
      .overflow_hidden()
      .bg(t.chrome)
      .on_size_change((size, cx) => {
        // The size comes in zoomed px, but everything here is drawn in unzoomed units.
        const width = size.width / zoom();
        const height = size.height / zoom();
        if (Math.abs(width - this.width) > 1 || Math.abs(height - this.height) > 1) {
          this.width = width;
          this.height = height;
          cx.notify();
        }
      })
      // the ground: a faint line the Pokémon stand on
      .child(div().absolute().left(0).right(0).top(ground + 4).h(1).bg(t.border));

    if (list.length === 0) {
      return root.child(
        div().absolute().inset_0().flex().items_center().justify_center()
          .text_size(12).text_color(t.dim)
          .child("No agents yet. Each agent you start shows up here as a Pokémon."),
      );
    }
    if (!collectionReady()) return root; // for the first moment, until the collection is read
    if (this.magick === false) {
      root.child(
        div().absolute().top(8).right(12).text_size(11).text_color(t.muted)
          .child("Install ImageMagick (magick) to see the Pokémon"),
      );
    }

    // The Pokémon of the tab on screen: drawn on top, its tag always shown with its name.
    const here = (a) => !!tabs[a.tab]?.current;
    const label = (a) => (this.hover === a.address || here(a) ? `${nameFor(ids[a.address])} · ${tagOf(a, tabs)}` : tagOf(a, tabs));
    // Hovered or on screen, a faded Pokémon shows in full.
    const alpha = (a) => (this.hover === a.address || here(a) ? 1 : this.fadeOf(a, now));
    // Faded ones are drawn under the others.
    const order = [...list].sort((a, b) => here(a) - here(b) || alpha(a) - alpha(b) || (this.mons[a.address]?.x ?? 0) - (this.mons[b.address]?.x ?? 0));
    // Name tags never overlap: the ones that matter most (hovered, needs you) win, and faded ones
    // come last. The pill of the tab on screen gives way only to a hovered tag and covers the
    // others instead of hiding them, so they don't blink as it walks by.
    const rank = (a) => (this.hover === a.address ? 0 : here(a) ? 1 : a.status === "blocked" ? 2 : a.status === "done" ? 3 : alpha(a) < 1 ? 5 : 4);
    const placed = [];
    const showTag = new Set();
    for (const a of [...list].sort((x, y) => rank(x) - rank(y) || alpha(y) - alpha(x))) {
      const m = this.mons[a.address];
      const cx0 = m ? xAt(m, now) : this.width / 2;
      const text = label(a);
      const half = Math.min(SLOT - 8, text.length * 6 + 18) / 2;
      if (placed.every(([l, r]) => cx0 + half + 6 < l || cx0 - half - 6 > r)) {
        if (!here(a)) placed.push([cx0 - half, cx0 + half]);
        showTag.add(a.address);
      }
    }
    for (const a of order) {
      const id = ids[a.address];
      const m = this.mons[a.address] ?? { x: this.width / 2, target: this.width / 2, dir: "r", moving: false, dur: 0 };
      const mood = m.mood ?? moodOf(a, tabs, now);
      const meta = this.sprites[id];
      const tag = tagOf(a, tabs);
      const hovered = this.hover === a.address;
      const current = here(a);
      const x = xAt(m, now);
      const shown = (this.shown[a.address] = { x: Math.round(x) });

      let body;
      let headY = ground - 40 * scale;
      if (meta && meta.walkR) {
        const ringed = current ? this.outlined[`${id}|${t.foreground}`] : null;
        const set = ringed?.walkR ? ringed : meta;
        const s = mood === "sleep" ? set.sleep
          : m.moving ? (m.dir === "r" ? set.walkR : set.walkL)
          : (m.dir === "r" ? set.idleR : set.idleL);
        // Stand the sprite's visible feet on the ground line, centered on its visible body.
        const left = SLOT / 2 - (s.box.x + s.box.w / 2) * scale;
        const top = ground - (s.box.y + s.box.h) * scale;
        headY = ground - s.box.h * scale;
        const shadowW = Math.max(14, Math.round(s.box.w * 0.7)) * scale;
        // A walk starts its steps from the first frame; standing and sleeping run on their own.
        const t0 = m.moving ? m.start : (m.phase ?? 0);
        const i = frameAt(s.frames, t0, spriteClock(m, now));
        Object.assign(shown, { s, t0, i });
        body = div()
          .child(div().absolute().left(SLOT / 2 - shadowW / 2).top(ground - 2 * scale).w(shadowW).h(6 * scale).rounded_full().bg("#00000030"))
          // One frame of the strip shows through a frame-sized window.
          .child(div().absolute().left(left).top(top).w(s.w * scale).h(s.h * scale).overflow_hidden()
            .child(image(s.path).absolute().left(-i * s.w * scale).top(0).w(s.w * s.frames.length * scale).h(s.h * scale)));
      } else {
        // Loading (or no ImageMagick): a little Poké Ball waits in its place.
        const r = 9 * scale;
        headY = ground - 2 * r;
        body = div()
          .absolute().left(SLOT / 2 - r).top(ground - 2 * r).size(2 * r)
          .rounded_full().overflow_hidden().border_1().border_color(t.foreground)
          .when(meta === "loading" || meta === undefined, (el) => el.loop("opacity", { from: 0.35, to: 1, period: 1200 }))
          .child(div().absolute().left(0).top(0).w(2 * r).h(r).bg("#e3350d"))
          .child(div().absolute().left(0).top(r).w(2 * r).h(r).bg("#f4f4f4"))
          .child(div().absolute().left(r - 3 * scale).top(r - 3 * scale).size(6 * scale).rounded_full().bg("#f4f4f4").border_1().border_color(t.foreground));
      }

      const bubble =
        mood === "blocked" ? div().px(6).rounded(7).bg(t.blocked).text_color("#ffffff").font_bold().child("!")
            .loop("opacity", { from: 0.7, to: 1, period: 900 })
        : mood === "done" ? div().px(6).rounded(7).bg(t.done).text_color("#ffffff").font_bold().child("✓")
        : mood === "sleep" ? div().text_color(t.muted).frames(["z", "zZ", "zZz", "zZ"], 700)
        : null;

      const name = label(a);
      root.child(
        div()
          .id(`mon-${a.address}`)
          .absolute()
          .top(0)
          .h_full()
          .w(SLOT)
          .left(x - SLOT / 2)
          .opacity(alpha(a))
          .cursor_pointer()
          .on_hover((h, cx) => {
            const next = h ? a.address : this.hover === a.address ? null : this.hover;
            if (next !== this.hover) { this.hover = next; cx.notify(); }
          })
          .on_click(() => (a.pane ? run("pane.focus", { pane: a.pane }) : run("agent.focus", { terminal: a.address })))
          .on_mouse_down("right", (_e, cx) => {
            cx.stop_propagation();
            this.openPicker(a, id, tag);
          })
          .child(body)
          .when(!!bubble, (el) =>
            el.child(h_flex().absolute().left(0).w(SLOT).top(Math.max(2, headY - 22)).justify_center().text_size(12.5).child(bubble)))
          .when(showTag.has(a.address), (el) => el.child(
            h_flex()
              .absolute().left(4).w(SLOT - 8).top(ground + 6).h(LABEL_H)
              .justify_center().items_center()
              .child(
                h_flex().min_w(0).max_w_full().h_full()
                  // the strip's color under the pill, so the tags it covers don't show through
                  .when(current, (el) => el.rounded(LABEL_H / 2).bg(t.chrome))
                  .child(
                    h_flex().min_w(0).max_w_full().h_full().items_center().gap(4)
                      .when(current, (el) => el.px(6).rounded(LABEL_H / 2).bg(t.selected).border_1().border_color(t.accent))
                      .child(div().flex_none().size(6).rounded_full().bg(t[a.status] ?? t.idle))
                      .child(
                        div().min_w(0).truncate().text_size(10.5)
                          .text_color(hovered || current ? t.foreground : t.muted)
                          .child(name),
                      ),
                  ),
              ),
          )),
      );
    }
    return root;
  }

  // ---- the picker (opened as a dialog with props { picker, slot, current, tag }) ----

  initPicker(cx) {
    this.filter = "";
    this.icons = "loading";
    this.input = InputState.new({ placeholder: "Search by name or number…" });
    this.input.on("change", (_e, cx) => { this.filter = this.input.value(); cx.notify(); });
    this.input.on("submit", () => {
      const shown = matches(this.input.value());
      if (shown.length === 1) this.choose(shown[0]);
    });
    this.input.focus();
    cx.timer.after(300, () => this.input.focus());
    cx.spawn(async (cx) => {
      try {
        await refreshCollection();
        cx.notify(); // the list may have changed to your collection
        await ensureIcons(pool());
        this.icons = "ready";
      } catch {
        this.icons = "failed";
      }
      cx.notify();
    });
  }

  choose(id) {
    const p = props();
    savePicks({ [p.slot]: id });
    closeOverlay(p.overlay);
  }

  renderPicker(cx) {
    const t = theme();
    const p = props() ?? {};
    const shown = matches(this.filter);
    return v_flex()
      .id("pokemon-picker")
      .size_full()
      .min_h(0)
      .p(18)
      .gap(12)
      .bg(t.popover)
      .child(
        h_flex().items_center().justify_between()
          .child(
            v_flex().min_w(0).gap(2)
              .child(div().text_size(15).font_semibold().text_color(t.foreground).child(collection() ? "Choose from your PokeTokenBar collection" : "Choose a Pokémon"))
              .child(div().text_size(11.5).text_color(t.muted).truncate().child(`for ${p.tag ?? "this agent"} · now ${nameFor(p.current)}`)),
          )
          .child(div().text_size(11).text_color(t.dim).child("Esc")),
      )
      .child(
        Input.new(this.input).h(34).flex_none().px(10).rounded(8).border_1().border_color(t.accent)
          .bg(t.background).text_size(12.5).text_color(t.foreground),
      )
      .when(this.icons === "failed", (el) =>
        el.child(div().text_size(11).text_color(t.muted).child("Couldn't download the icons; names only.")))
      .child(
        div().flex_1().min_h(0).overflow_y_scrollbar().child(
          h_flex().flex_wrap().gap(6).children(
            shown.map((id) => {
              const current = id === p.current;
              return v_flex()
                .id(`pick-${id}`)
                .w(92).h(96).flex_none()
                .items_center().justify_center().gap(2)
                .rounded(8).border_1()
                .border_color(current ? t.accent : "#00000000")
                .bg(current ? t.selected : "#00000000")
                .hover((s) => s.bg(t.hover))
                .cursor_pointer()
                .on_click(() => this.choose(id))
                .child(
                  this.icons === "ready"
                    ? image(iconPath(id)).w(80).h(60).flex_none()
                    : div().w(80).h(60).flex_none(),
                )
                .child(div().text_size(9.5).text_color(t.dim).child(dexNo(id)))
                .child(div().w_full().px(2).text_center().truncate().text_size(11).text_color(t.foreground).child(nameFor(id)));
            }),
          ),
        ),
      );
  }
}
