# Interactive map: base image (step 1)

The Midtown minimap base image (1037x1147, RGBA, transparent outside the map) has nothing drawn on it: no objectives, camps, Sinner's Sacrifice, buffs, shops or zip lines. The canonical asset lives at [`modules/dynamic-map/assets/midtown_base.png`](../../modules/dynamic-map/assets/midtown_base.png); the scripts below write or read a local copy when regenerating layers.

## Source
- Map layer: `panorama/images/minimap/base/minimap_midtown_mid_psd.vtex_c` from `citadel/pak01_dir.vpk`, 1024x1024. Extract it with [Source2Viewer-CLI](https://github.com/ValveResourceFormat/ValveResourceFormat).
- Background shape, colours and edge rim come from an in-game minimap screenshot (508x562) and are fitted in `render_base_map.py`.

## Calibration
- The 1024x1024 map texture sits at (8, 61) in the 1037x1147 image at scale 1, so texture pixel (u, v) is image pixel (u + 8, v + 61).
- The in-game 508x562 minimap is this image at scale 0.49: screenshot pixel = image pixel x 0.49.
- Background `#232736`, roads about `#0d101a`, rim `#434b60`.

## Tunnel layers
Built by `render_tunnels.py` from `minimap_midtown_mid_tunnels_psd.vtex_c` and `minimap_midtown_rat_tunnels_psd.vtex_c` (same folder and VPK as the base layer). Both use the same 1024 texture space as the base map, so they line up with it at offset (8, 61).

- `midtown_mid_tunnels.png`, `midtown_rat_tunnels.png`: transparent overlays on the same 1037x1147 canvas, to draw over the base map. Each is the game's soft fog over the tunnel area plus the passages, tinted navy and clipped to the map outline.
- `*_composite.png`: the base map with that overlay already applied.

```sh
python render_tunnels.py <texture_dir> ../../modules/dynamic-map/assets/midtown_base.png <out_dir>
```
