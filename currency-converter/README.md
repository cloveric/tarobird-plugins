# Currency Converter

Open [the released HTML](https://github.com/cloveric/tarobird-plugins/releases/tag/currency-converter-v1.4.0) in a browser. Select two currencies and enter an amount.
The rate source and observation date appear beside the result. **Refresh** retrieves the
latest complete European Central Bank table available from Frankfurter. If the
refresh fails, the current dated table stays usable. You can also enter a
manual rate and swap the currency pair to see the reciprocal.
An approximate sign marks a rounded display rate. Calculations still use
the unrounded ratio. Reference tables can be cached on the device. Amounts
and manual rates stay on the page.

[Frankfurter ECB data](https://frankfurter.dev/providers/ecb/)

Use Node.js 22 or later. From the repository root, run

```sh
node --test currency-converter/currency-converter.test.mjs
node currency-converter/build.mjs
```

The build writes the HTML, manifest, code licence and ECB data notice to
`currency-converter/dist/`.
