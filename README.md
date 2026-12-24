# Würzburg flyover

Fly, walk, drive or motor-paraglide through the real Würzburg in the browser: https://wuerzburg.wbg.gg

**Real:** 1 m terrain, aerial photos (11 August 2025, 20 cm in the centre), about 70,000 LoD2 buildings with dormers, chimneys and towers taken from the
20 cm surface model, about 640,000 trees and 48,000 parked cars where the survey saw them, street lamps, bridges.
**Generated:** facades, windows, tree shapes, car models and close-up ground texture.

The `gh-pages` branch is the site itself. This branch holds the page source (`web/`) and the data pipeline (`tools/`).

## Controls

Starts with the motor paraglider: `W` climb, `S` descend, `A`/`D` turn, `Space` brake to land. `V` drive, `F` walk or free flight, `P` paraglider, `C` pilot, driver or chase view, `1`-`4` weather, `G` graphics quality, `M` sound, `H` hide display. The keys for each mode are shown on the right. Phones get touch controls.

## Rebuild the data

Needs Python with rasterio, numpy, pillow, scipy, shapely, mapbox-earcut, lxml and numba, about 9 GB of downloads and 12 GB of free RAM.

    cd tools; WORK=/some/folder; mkdir -p $WORK/raw $WORK/data
    python -I download.py $WORK/raw
    python -I far.py $WORK
    curl --data-urlencode data@osm.ql https://overpass-api.de/api/interpreter -o $WORK/osm.json
    python -I terrain.py $WORK $WORK/data all
    python -I buildings.py $WORK/raw $WORK/osm.json $WORK/data/b
    python -I materials.py $WORK/data wuerzburg
    python -I pack.py $WORK/data ../web/data        # compact copy, under the 1 GB limit of GitHub Pages
    cd ../web && python -m http.server 8000

## Sources

- Terrain, surface model, aerial photos, buildings: Bayerische Vermessungsverwaltung, www.geodaten.bayern.de, CC BY 4.0, modified
- Streets, water, land use, lamps: © OpenStreetMap contributors, ODbL
- Surroundings: Copernicus DEM GLO-30 (© DLR e.V. 2010-2014 and © Airbus Defence and Space GmbH 2014-2018, provided under COPERNICUS by the European Union and ESA); contains modified Copernicus Sentinel data 2025
- Material scans: Poly Haven, CC0
- three.js, MIT
