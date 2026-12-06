# Pilk

**Pepsi + milk, priced and located.** Pilk is a small web app that runs on your computer from the command line. It:

- **Prices your Pilk** at the Pepsi:milk ratio you choose: the average cost per serving across nearby stores, plus the cheapest and most expensive, and the typical price from U.S. government average retail prices.
- **Finds nearby stores with both in stock** and shows them on a map with each store's cheapest in-stock Pepsi and milk, stock level, sale tags and directions.
- **Names your blend.** Pick from 9 Pepsi types and 9 milk types and Pilk suggests names: regular Pepsi + whole milk is plain **Pilk**, Diet Pepsi + oat milk is **Doat**, Pepsi Zero Sugar + skim is **Skim Zilk**, and chocolate milk makes a **Chocopilk**. You can shuffle for more ideas or save your own name.

It has no dependencies beyond Node.js, so it runs anywhere Node 18.17+ runs (Windows, macOS, Linux).

## Install

You need [Node.js](https://nodejs.org) 18.17 or newer (`node --version` shows yours). On Windows: `winget install OpenJS.NodeJS.LTS`.

```sh
git clone <this repo> pilk
cd pilk
npm install -g .
```

That adds a `pilk` command. To try it without installing, run `node bin/pilk.js` instead.

To pass it to someone else, run `npm pack` and share the `pilk-1.0.0.tgz` file. They install it with `npm install -g pilk-1.0.0.tgz`.

## Use

```sh
pilk                      # start the app and open it in your browser (http://localhost:7455)
pilk --port 8080 --no-open
pilk price --zip 45202 --ratio 3:1 --pepsi diet --milk oat   # same numbers, printed in the terminal
pilk name --pepsi wild-cherry --milk chocolate              # name ideas
pilk types                # list the Pepsi and milk type ids
pilk config               # show saved settings and where they're stored
pilk config set ratio 2:1
pilk --help
```

Settings you change in the browser (blend, ratio, serving size, location, radius, custom names) are saved to `~/.pilk/config.json`. Set `PILK_HOME` to keep them somewhere else.

## Data sources

The **typical price** comes from the U.S. Bureau of Labor Statistics [Average Price Data](https://www.bls.gov/cpi/factsheets/average-prices.htm): the monthly average retail price of soft drinks (per 2 L), whole milk and low-fat/skim milk (per gallon). It's real, free and needs no key. Pilk uses your region's average (Northeast, Midwest, South or West, from your ZIP code) where BLS publishes one and the US average otherwise, checks for new figures at most once a day, and keeps a copy in its settings folder. BLS doesn't track Pepsi by name or chocolate, lactose-free or plant milks, so those blends have no typical price.

Pilk starts in **demo mode** for stores. The stores, prices and stock it shows are simulated (the same location always gives the same results), so everything works with no setup. In demo mode the price card leads with the typical price, since the store prices aren't real.

For **live prices and in-store stock**, connect the free [Kroger API](https://developer.kroger.com). It covers Kroger-family stores: Kroger, Ralphs, Fred Meyer, King Soopers, Fry's, Smith's, QFC, Harris Teeter, Dillons, Mariano's and others.

1. Create a developer account and register an application with the **Products** API (scope `product.compact`). The Location API is included. If the portal asks for an environment, pick **Production**: Pilk calls `api.kroger.com`, and certification-environment keys only work on Kroger's test server.
2. In Pilk, click **Data sources** (top right), paste the client ID and client secret, and click **Check and save**. Pilk signs in to Kroger to check them, saves them, and switches to live data straight away. The badge changes to **Live · Kroger**.

The same panel takes a [SerpApi](https://serpapi.com) key (free for 250 searches a month), which Pilk checks and saves now and will use for Walmart and Target prices in a future update.

Keys can also be set from the terminal (`pilk config set kroger.clientId <id>`, `kroger.clientSecret`, `serpapi.apiKey`; restart `pilk` afterwards) or with the `KROGER_CLIENT_ID`, `KROGER_CLIENT_SECRET` and `SERPAPI_API_KEY` environment variables, which take precedence and can't be changed from the app.

Use `--provider demo` or `--provider kroger` to force a data source. The default is `auto`.

### Sharing Pilk with someone

Your keys live in your settings folder (`~/.pilk/config.json`), not in the project, so `npm pack` and the git repository never include them. The person you share with gets the same out-of-the-box experience (real government averages and demo stores) and adds their own free keys under **Data sources**. Their keys are saved to their own `~/.pilk/config.json`, which survives reinstalling or upgrading Pilk.

When you search by ZIP code, Pilk looks up the ZIP's approximate coordinates with the free [zippopotam.us](https://zippopotam.us) service so it can measure store distances. The map loads Leaflet from unpkg.com and map tiles from OpenStreetMap. If you're offline, the store list still works and the map stays hidden.

## How the price is worked out

1. For each store, Pilk searches for the Pepsi and milk types you picked. It ignores look-alikes such as yogurt, creamer, Mtn Dew and variety packs.
2. It converts every package to a price per fluid ounce (12 × 12 fl oz cans, 2 L, ½ gal and so on) and keeps the **cheapest one in stock**. Sale prices are used when they're lower.
3. The cost of one serving at your ratio is `serving size × (Pepsi share × Pepsi ¢/oz + milk share × milk ¢/oz)`.
4. **Average price** is the mean of that serving cost across every nearby store that has both ingredients in stock.
5. **Typical price** is the same serving cost worked out from the BLS averages instead of store prices. With live store data, Pilk shows how far nearby stores are above or below it.

## Development

```sh
npm test                 # node --test, no dependencies
npm run dev              # start without opening a browser
npm run update-snapshot  # refresh the bundled BLS prices used offline on first run
```

```
bin/pilk.js            CLI entry point
src/cli.js             commands and options
src/server.js          local HTTP server and JSON API
src/stores.js          finds stores and each one's cheapest in-stock Pepsi and milk
src/averages.js        BLS average prices: fetch, daily cache, regional fallback
src/data/              bundled BLS snapshot for offline first runs
src/providers/         demo and Kroger data sources, SerpApi key check (add more here)
src/shared/            catalog, name generator, price math and typical price, used by both Node and the browser
scripts/               maintenance scripts (not shipped in the package)
src/units.js           package size parsing ("12 ct / 12 fl oz" -> 144 fl oz)
public/                the web UI (plain HTML/CSS/JS modules; styles.css holds the design tokens)
public/glass.js        the animated Pilk glass (slosh, fizz, colour fades)
test/                  node:test suites
```

To add another store chain, write a provider with `findStores({ zip, lat, lng, radiusMiles, limit })` and `searchProducts(storeId, term)` (see `src/providers/kroger.js`), then register it in `src/providers/index.js`.

The server only listens on `127.0.0.1` and refuses requests addressed to other hostnames. Changes must come from Pilk's own page (other websites can't post to it), and API keys can only be changed from the computer Pilk runs on, even when it's shared on a network with `--host`. Saved keys are never sent back to the browser; the Data sources panel only shows their last four characters.

## License

[MIT](LICENSE)
