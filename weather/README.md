# Weather

Download the released HTML file and open it in a browser. Search for a city by
name, such as `长沙`, and choose a match if several places are listed. Add a province
or country after a comma to narrow the search, for example `长沙，湖南省`.
The **今天** card follows the selected city's calendar. Its temperature line and rain
probability bars share the same 00:00–23:00 timeline. Select a point on the chart or
move the slider with the arrow keys to see that hour's readings. The four period tiles
show a representative condition and rounded temperature range. **逐小时天气** lists the
precise values. The next three days use a shared temperature scale for their range bars.
Temperatures are in Celsius and wind speed is in km/h. Gaps in the chart and dashes in
the readings indicate missing data.

Tap **常用** on a city's weather card to save it. The first saved city becomes the default
and is checked when you reopen Weather. Use the shortcuts below search to switch cities
without searching again. Open **管理** to change the default, turn off the automatic check,
or remove a city. Preferences use TaroBird's device storage in the installed plugin and
browser storage when opened as a standalone page.

Use **刷新** to reload the selected location. When a refresh fails or the service
returns an older record, the existing forecast and its timestamp stay visible.
After local midnight, the previous day's card prompts you to refresh.
Use **换地点** to reopen the results of a search with multiple matches.
A failed search keeps the previous forecast visible.

City searches and forecast requests use Open-Meteo. The public endpoint is for
non-commercial use. Geocoding data comes from GeoNames. Current conditions are
based on weather model data. [Open-Meteo forecast documentation](https://open-meteo.com/en/docs) ·
[Open-Meteo geocoding documentation](https://open-meteo.com/en/docs/geocoding-api) ·
[GeoNames](https://www.geonames.org/) · [Open-Meteo usage plans](https://open-meteo.com/en/pricing)

Enter a city and select **查询** to get the forecast. No API key is required.

## Build and test

Use Node.js 22 or later. From the root of the repository, run

```sh
node --test weather/weather.test.mjs
node weather/build.mjs
```

The build puts the self-contained HTML, release manifest and code licence in
`weather/dist/`. The interface was designed by MBP-Neon.
