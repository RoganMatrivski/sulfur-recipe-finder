# SULFUR Recipe Finder

Paste a screenshot of your SULFUR inventory and see what you can cook.

The page finds the items in the screenshot by comparing them with the wiki icons, then shows:

- **Cook now**: recipes you have every ingredient for
- **One ingredient away**: recipes missing a single ingredient
- **Step-by-step**: chains where one dish is an ingredient of the next
- **Clear my bag**: the set of recipes that uses up the most of your inventory
- a Sankey chart of how your ingredients flow into dishes

Results can be sorted by healing per inventory cell, total healing, ingredients used, or number of steps.

Everything runs in your browser. Nothing is uploaded and no AI service is used.

> **Unofficial fan project.** Not affiliated with or endorsed by Perfect Random. *SULFUR* and all its names,
> icons and artwork belong to their respective owners. Recipe data and icons come from the community wiki at
> <https://sulfur.wiki.gg>.

## Use it

**Online:** <https://roganmatrivski.github.io/sulfur-recipe-finder/>

**Locally:** serve the repo root with any static file server, then open `/web/`:

```
miniserve .                  # or: python -m http.server
```

Open <http://127.0.0.1:8080/web/> (port 8000 for Python). Upload a screenshot, or press Ctrl+V to paste one.

- **Full screenshots work.** Every inventory grid on screen (your bag, storage, a trader) is read, and their items are pooled.
- **Any resolution.** The page measures the grid size from the screenshot, so display size and DPI don't matter.
- **Fix mistakes.** Every found item has a drop-down to correct it. Unclear boxes (scenery, clothes, tools) are tucked into a closed list per grid.
- **Clear my bag** plans which dishes to cook to leave the fewest items (or get the most healing). A quick search answers at once; for big bags an exact solver ([HiGHS](https://highs.dev/), 4 MB of WebAssembly, loaded only then) checks every combination and replaces it with the best possible plan. Tick *share cooked items between dishes* to plan recipe by recipe instead: cooked items (a bulk Mystery Meat, spare Bread) can then feed several dishes. Slower, solver only.

### Known limits

- Stack counts are not read: each item counts as one.
- Items covered by the player's hand or a tooltip may be missed.
- A few look-alike dishes (the omelette variants, some bowls) can be confused.

## Develop

```
node --test web/*.test.mjs   # recipe logic + recognition on real screenshots in web/fixtures/
python tools/scrape.py       # rebuild data/recipes.json from the wiki (Python 3.8+)
node tools/fetch-icons.js    # download the icons for the new data into web/icons/
```

```
web/index.html     the page
web/match.js       grid detection and icon matching
web/cook.js        recipe logic: cook now, plans, scores, clear my bag
web/bag.solve.js   exact clear my bag with HiGHS (bag.worker.js runs it off the page)
web/vendor/highs/  HiGHS solver, copied from the highs npm package (see VERSION.txt)
web/icons/         wiki item icons
web/fixtures/      test screenshots
data/recipes.json  recipes, groups, effects and item sizes, scraped from the wiki
tools/             scraper and icon downloader
```

## Credits and licences

- Started from [SULFUR Interactive Cookbook](https://github.com/SnailMango/sulfur-interactive-cookbook) by SnailMango (the scraper and recipe data).
- Code: [MIT](LICENSE).
- [HiGHS](https://highs.dev/) / [highs-js](https://github.com/ERGO-Code/highs-js): MIT, see `web/vendor/highs/LICENSE`.
- Recipe data, descriptions and icons: community wiki <https://sulfur.wiki.gg>. Check the licence in the wiki footer (usually CC BY-SA) and keep the attribution.
- *SULFUR* names, icons and images: © Perfect Random.
