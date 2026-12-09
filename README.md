# herdr-pokemon-agents

> **This fork works with [PokeTokenBar](https://github.com/chattymin/PokeTokenBar).**
> The agents become the Pokémon you raise and collect there, instead of random
> ones from the first 151, so your PokeTokenBar collection shows up in Herdr too.
> See [Your PokeTokenBar collection](#your-poketokenbar-collection). The original
> mod is [mathieucroset/herdr-pokemon-agents](https://github.com/mathieucroset/herdr-pokemon-agents).

A [Herdr](https://herdr.dev) mod: every agent is a pixel-art Pokémon (the first
151) roaming a strip at the bottom of the window. Working agents walk, idle ones
stroll and nap, blocked ones stop and call for you, and ones left idle for days
fade away. The Pokémon of the tab
you're looking at has an outline and its name on its tag. Click a Pokémon to
jump to its agent, right-click to choose which Pokémon it is.

![Pokémon agents](preview.png)

## Install

Ask your agent: *"add the Herdr mod at github.com/mathieucroset/herdr-pokemon-agents"*.
Or by hand:

```sh
cp -r mods/pokemon-agents ~/.config/herdr-app/mods/
herdr-app check ~/.config/herdr-app/mods/pokemon-agents
```

Then put a `{ "type": "block", "content": { "mod": "pokemon-agents" }, "size": { "px": 112 } }`
at the bottom of your layout's main column (see [RECIPE.md](RECIPE.md)).
Optional key: merge [keys.json](keys.json) (`alt-shift-p` opens the picker).

Set `content.props.scale` to a positive number to resize the Pokémon relative
to their current size (`1` by default, `0.5` for half size, `2` for double):

```json
{
  "type": "block",
  "content": { "mod": "pokemon-agents", "props": { "scale": 1.5 } },
  "size": { "px": 160 }
}
```

Shadows and loading Poké Balls scale with the sprites; name tags and picker
icons keep their size. Missing or invalid scales fall back to `1`. Increase
the block height when enlarging Pokémon to leave room above their heads.

Needs `curl` and [ImageMagick](https://imagemagick.org) on PATH.

## Your PokeTokenBar collection

If you use [PokeTokenBar](https://github.com/chattymin/PokeTokenBar) on macOS,
the agents are the Pokémon you own there: the stages the Pokémon you are
raising has reached, and every species in your Pokédex (the rule PokeTokenBar's
own Pokédex uses). New agents get one of them, and the picker lists only them.
A small collection repeats Pokémon. Without PokeTokenBar, or before it has a
Pokémon, it's the first 151 as before. The collection is read again once a
minute.

## What it reaches

On first use the mod downloads sprites and icons from raw.githubusercontent.com
into `~/.config/herdr-app/data/pokemon-agents/` and cuts them into frame strips with
ImageMagick. It reads PokeTokenBar's save file
(`~/Library/Application Support/PokeTokenBar/companion-state.json`) and its
cached Pokémon names (`pokemon-details-v1/`), without writing to them. It
doesn't read anything else and sends nothing anywhere.

## Credits

- Sprites: [PMD SpriteCollab](https://github.com/PMDCollab/SpriteCollab) by the
  PMDCollab artists, CC BY-NC 4.0 (per-sprite credits in their repo). They are
  downloaded at run time, not shipped here.
- Menu icons: [PokeAPI/sprites](https://github.com/PokeAPI/sprites).
- Pokémon and all related names are trademarks of Nintendo, Creatures and
  GAME FREAK. This is an unofficial fan mod, not affiliated with them.
- `preview.png` is a mock-up drawn by `tools/make-preview.py`; agent names in it are made up.

Code: MIT.
