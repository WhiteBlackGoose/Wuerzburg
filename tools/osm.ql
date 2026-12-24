[out:json][timeout:100][bbox:49.735,9.83,49.855,10.02];
(way[natural~"^(water|tree_row|wood|scrub|grassland)$"];relation[natural~"^(water|wood)$"];node[natural=tree];way[waterway];way[man_made~"^(bridge|pier)$"];way[bridge][highway];way[bridge][railway];way[highway];way[railway~"^(rail|tram)$"];way[landuse];relation[landuse];way[leisure];way[barrier~"^(wall|city_wall|hedge)$"];node[highway=street_lamp];way[historic];way[building~"^(church|cathedral|chapel|castle|tower|palace)$"];way[tourism=attraction];);
out geom;
