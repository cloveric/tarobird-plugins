# Calculator

Download the release HTML and open it in a browser. Enter an expression with the
keyboard or keypad, then press Enter or select **=**. Percentages, parentheses,
full-width digits and arithmetic operators are supported. Continuing from a
rounded answer uses the original exact value. The display labels rounded
results. Percentages represent division by 100. The result panel explains how
to apply a percentage increase or decrease. The result can be copied.

Use Node.js 22 or later. From the repository root, run

```sh
node --test calculator/calculator.test.mjs
node calculator/build.mjs
```

The build writes the HTML, manifest and code licence to `calculator/dist/`.
