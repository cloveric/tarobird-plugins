# Dictionary

Open the [released HTML file](https://github.com/cloveric/tarobird-plugins/releases/tag/dictionary-v1.7.0) in a browser and select a lookup source next to the lookup button.

| Source | Response | Setup |
| --- | --- | --- |
| [Free Dictionary API](https://dictionaryapi.dev/) | English definitions, pronunciation, and an example when the entry provides one | No personal key |
| [Microsoft Azure Translator](https://learn.microsoft.com/en-us/azure/ai-services/translator/text-translation/reference/v3/dictionary-lookup) | English–Simplified Chinese dictionary translations in either direction | Azure Translator key and the region shown in the Azure portal. A global Translator resource can leave the region blank. |
| [DeepSeek](https://api-docs.deepseek.com/api/create-chat-completion) | Quick definitions, examples, phrases, and contextual meaning on demand | DeepSeek API key |
| [Google Gemini](https://ai.google.dev/gemini-api/docs) | Quick definitions, examples, phrases, and contextual meaning on demand | Gemini API key |

Press Escape in the search field or use its clear button to cancel a lookup.
Changing sources cancels any pending request. Submit the query again to use
the new source. Copying a public entry includes available source and licence links.

All four sources use the network. Submit a lookup to send the word or phrase to the selected source. Model lookups send the original sentence only when using **原句释义**. The app caches successful results within the current page and clears keys and cache on reload. Keys for different services remain separate in page memory. Public dictionary entries show the Wiktionary source and license when returned by the service.

DeepSeek uses `deepseek-flash`. Gemini uses `gemini-3.5-flash-lite`. A quick model lookup requests pronunciation and up to two common definitions. Use **例句和搭配** for a separate request and **原句释义** to interpret a word in a specific sentence.

The release includes a manifest with the source revision, package size, SHA-256, and declared capabilities. Marketplace availability follows TaroBird's built-in catalog. The released HTML runs directly in a browser.

## Build and test

Use Node.js 22 or later. From the root of this repository, run

```sh
node --test dictionary/dictionary.test.mjs
node dictionary/build.mjs
npm run test:browser -- --grep dictionary
```

The build writes the HTML, manifest, and code licence to `dictionary/dist/`.
