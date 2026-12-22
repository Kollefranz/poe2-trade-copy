# PoE2 Trade - Copy Item

A userscript that adds a **Copy** button to every result on the
[Path of Exile 2 trade site](https://www.pathofexile.com/trade2). It copies the item in the game's
advanced text format, ready to paste into Path of Building 2.

## Install

Needs [Violentmonkey](https://violentmonkey.github.io/). Open its dashboard, choose **+ → New**, paste
in `poe2-trade-copy.user.js` and save.

## Good to know

- English trade site only.
- Mod tags (`— Damage, Physical, Attack`) are left out, because the site doesn't show them. PoB2
  doesn't need them.
- When two mods add up to one line, the site only shows the total. The script splits it within each
  mod's range: the total is exact, the individual rolls are an estimate.
- Sanctified items, and items with catalysts or mods that boost other mods, are copied without roll
  ranges. The site's values already include the bonus, and PoB2 would otherwise add it twice.
