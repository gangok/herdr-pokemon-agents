# Changelog

## Unreleased (fork)

### Added
- With [PokeTokenBar](https://github.com/chattymin/PokeTokenBar), agents are
  the Pokémon you own there (the stages your current Pokémon has reached and
  every species in your Pokédex), and the picker lists only them. Pokémon past
  the first 151 work too. Without PokeTokenBar it's the first 151 as before.
- The Pokémon of the tab on screen stands out: it wears an outline in the
  theme's text color, is drawn above the others, and its tag reads
  `<Pokémon> · <tab>` on a pill. Its outlined sprites are cut the first time
  it's on screen.
- A Pokémon whose agent has been idle for 3 days starts to fade, down to 8 %
  at 7 days. It shows in full while hovered or on the shown tab, is drawn
  under the others, and its tag comes last when tags collide. Each agent's
  last state change is kept in the mod's `localStorage`, since Herdr's
  `changed_at` starts empty at every launch.

### Changed
- The picker downloads only the icons it shows that aren't on disk yet,
  instead of all 151 at once.
- The tag of the tab on screen is drawn over the tags it meets instead of
  hiding them, so they don't blink as it walks by. Only a hovered tag hides it.
- Walks and sprite frames are stepped by the mod, about 30 times a second at
  most, instead of by a `left` transition and animated GIFs that each redraw
  Herdr's whole window on every display refresh. Sprites are cut into frame
  strips (cut again once), and they keep moving while Herdr isn't focused.

## v0.2.0 (2026-11-07)

### Added
- A `scale` prop resizes the Pokémon: set `content.props.scale` on the strip
  block (`1` by default, `0.5` for half size, `2` for double). Shadows and
  loading Poké Balls scale with the sprites, while name tags and picker icons
  keep their size. Give the block more height when you enlarge the Pokémon so
  their heads fit ([#2](https://github.com/mathieucroset/herdr-pokemon-agents/pull/2)).

Thanks to [@gymynnym](https://github.com/gymynnym) for the feature.

## v0.1.2 (2026-11-05)

### Fixed
- Idle agents fall asleep again when nothing has happened in their tab since
  Herdr started. Herdr reports no change time for those tabs, and the strip
  read that as "awake", so long-idle Pokémon never slept.

## v0.1.1 (2026-11-04)

### Fixed
- With Herdr's zoom set to anything other than 1, Pokémon no longer walk out of
  the window, and the name tags show again. The strip now converts its reported
  size by the zoom ([#1](https://github.com/mathieucroset/herdr-pokemon-agents/issues/1)).
- If the window gets narrower while a Pokémon is walking, it stops inside the
  strip instead of walking past the new edge ([#1](https://github.com/mathieucroset/herdr-pokemon-agents/issues/1)).

Thanks to [@Blasg2](https://github.com/Blasg2) for the report and the fixes.

## v0.1.0 (2026-11-04)

First release. Every agent is a pixel-art Pokémon (from the first 151) roaming a
strip at the bottom of the window: working agents walk, idle ones stroll and
nap, blocked ones stop and call for you. Click a Pokémon to jump to its agent;
right-click it (or press `alt-shift-p`) to choose which Pokémon it is.
