# Dictionary

Open the released HTML file in a browser. In API settings, choose DeepSeek or
Gemini and enter that provider's API Key. Choose a definition language, then
look up a word or phrase. The result can include
pronunciation, part of speech, definitions, examples and example translations.

If you start a lookup without a key, the settings show where to get one.
Select **使用密钥并查词** to continue the same lookup.
Keys are kept separately in page memory for the current session. Lookups sent
to DeepSeek use `deepseek-flash`. Lookups sent to Gemini use
`gemini-3.5-flash-lite`. Each response is validated and rendered as text. Lookup
results stay in page memory.

[DeepSeek API documentation](https://api-docs.deepseek.com/api/create-chat-completion/) · [Gemini API documentation](https://aistudio.google.com/docs/models/gemini-3.5-flash-lite)

The release includes a manifest with the source revision, package size,
SHA-256, and declared capabilities. Marketplace availability follows
TaroBird's built-in catalog. The released HTML runs directly in a browser.

## Build and test

Use Node.js 22 or later. From the root of this repository, run

```sh
node --test dictionary/dictionary.test.mjs
node dictionary/build.mjs
```

The build writes the HTML, manifest and code licence to
`dictionary/dist/`.
