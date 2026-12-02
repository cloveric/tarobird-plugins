# Currency Converter

Open the release HTML in a browser. Select two currencies and enter an amount.
The rate source and observation date appear beside the result. **Refresh** retrieves the
latest complete European Central Bank table available from Frankfurter. If the
refresh fails, the current dated table stays usable. You can also enter a
manual rate and swap the currency pair to see the reciprocal.
[Frankfurter ECB data](https://frankfurter.dev/providers/ecb/)

Use Node.js 22 or later. From the repository root, run

```sh
node --test currency-converter/currency-converter.test.mjs
node currency-converter/build.mjs
```

The build writes the HTML, manifest, code licence and ECB data notice to
`currency-converter/dist/`.
