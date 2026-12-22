"""Tunnel overlays for the interactive map, on the same 1037x1147 canvas as the Midtown base map.
Usage: python render_tunnels.py <texture_dir> <midtown_base.png> <out_dir>
Canonical base asset: modules/dynamic-map/assets/midtown_base.png"""
from PIL import Image; import numpy as np, sys, os
tex_dir, base_path, out_dir = sys.argv[1:4]
base = Image.open(base_path).convert('RGBA'); OW, OH = base.size
MX, MY = 8, 61                                   # texture origin in the canvas (see README)
mask = np.array(base)[..., 3].astype(float) / 255
# The game textures are neutral grey-green; tint them to the base map's navy, keeping luminance.
tint = np.array([35, 39, 54.]) / np.mean([35, 39, 54.])
for name, tex in [('mid_tunnels', 'minimap_midtown_mid_tunnels_psd.png'),
                  ('rat_tunnels', 'minimap_midtown_rat_tunnels_psd.png')]:
    t = np.array(Image.open(os.path.join(tex_dir, tex))).astype(float)
    L = np.zeros((OH, OW, 4)); L[MY:MY+1024, MX:MX+1024] = t[:OH-MY, :OW-MX]
    lum = L[..., :3].mean(2, keepdims=True)
    rgb = np.clip(lum * tint, 0, 255)
    a = L[..., 3] * mask                          # keep the fog inside the map outline
    ov = Image.fromarray(np.dstack([rgb, a]).astype(np.uint8))
    ov.save(os.path.join(out_dir, f'midtown_{name}.png'))
    comp = base.copy(); comp.alpha_composite(ov)
    comp.save(os.path.join(out_dir, f'midtown_{name}_composite.png'))
    print(name, 'ok')
