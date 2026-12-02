# Weather

Download the released HTML file and open it in a browser. Search for a city by
name and choose a match if several places are listed. Add a province or country
after a comma to narrow the search, for example `上海，浙江`. The results show current
conditions and the next three local calendar days. Temperatures are in Celsius
and wind speed is in km/h. The forecast shows each day's highest hourly
precipitation probability. A dash indicates missing data.

Use **刷新** to reload the selected location. When a refresh fails or the service
returns an older record, the existing forecast and its timestamp stay visible.
Use **换地点** to reopen the results of a search with multiple matches.
A failed search keeps the previous forecast visible.

City searches and forecast requests use Open-Meteo. The public endpoint is for
non-commercial use. Geocoding data comes from GeoNames. Current conditions are
based on weather model data. [Open-Meteo forecast documentation](https://open-meteo.com/en/docs) ·
[Open-Meteo geocoding documentation](https://open-meteo.com/en/docs/geocoding-api) ·
[GeoNames](https://www.geonames.org/) · [Open-Meteo usage plans](https://open-meteo.com/en/pricing)

Weather lookup works without an API key. To generate a Chinese summary, enter
your DeepSeek API Key and select **生成摘要**. Only that action sends the
displayed weather and forecast data to DeepSeek. The city name and coordinates
stay out of the DeepSeek request. The key stays in the page and is cleared when
you leave or reload. [DeepSeek API documentation](https://api-docs.deepseek.com/api/create-chat-completion/)

## Build and test

Use Node.js 22 or later. From the root of the repository, run

```sh
node --test weather/weather.test.mjs
node weather/build.mjs
```

The build puts the self-contained HTML, release manifest and code licence in
`weather/dist/`. The interface was designed by MBP-Neon.
