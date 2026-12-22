"""Midtown base map from the game's minimap texture and an in-game minimap screenshot (508x562, see README).
Usage: python render_base_map.py <screenshot.png>"""
from PIL import Image, ImageFilter; import numpy as np, sys
B='minimap/panorama/images/minimap/base/'
m=Image.open(B+'minimap_midtown_mid_psd.png')
S=Image.open(sys.argv[1]).convert('RGBA')
s=np.array(S).astype(float); H,W=s.shape[:2]; sc,ox,oy=0.49,4,30
# --- fit composite per channel on clean pixels at screenshot scale
n=int(round(1024*sc)); mm=np.array(m.resize((n,n),Image.LANCZOS)).astype(float)
c=np.zeros((H,W,4)); x0,y0=max(ox,0),max(oy,0); x1,y1=min(ox+n,W),min(oy+n,H)
c[y0:y1,x0:x1]=mm[y0-oy:y1-oy,x0-ox:x1-ox]
a=c[...,3]/255; sat=s[...,:3].max(2)-s[...,:3].min(2)
ok=(s[...,3]==255)&(sat<25)&(s[...,:3].mean(2)<60)
inner=np.array(S.split()[3].filter(ImageFilter.MinFilter(9)))>0
ok&=inner
coef=[]
for ch in range(3):
    X=np.stack([np.ones(ok.sum()),a[ok],a[ok]*c[...,ch][ok]],1)
    p,*_=np.linalg.lstsq(X,s[...,ch][ok],rcond=None); coef.append(p)
    pred=X@p; print('ch',ch,p,'rmse',np.sqrt(((pred-s[...,ch][ok])**2).mean()))
coef=np.array(coef)
# --- output at native map scale
k=1/sc; OW,OH=int(round(W*k)),int(round(H*k)); mx,my=int(round(ox*k)),int(round(oy*k))
print('out',OW,OH,'map at',mx,my)
L=np.zeros((OH,OW,4)); M=np.array(m).astype(float)
L[my:my+1024,mx:mx+1024]=M[:OH-my,:OW-mx]
A=L[...,3]/255
rgb=np.stack([coef[ch,0]+coef[ch,1]*A+coef[ch,2]*A*L[...,ch] for ch in range(3)],2)
# --- silhouette mask from screenshot alpha, upscaled & smoothed
al=S.split()[3].point(lambda v:255 if v>0 else 0).resize((OW,OH),Image.BICUBIC).filter(ImageFilter.GaussianBlur(2.5))
mk=np.clip((np.array(al).astype(float)-128)/40+0.5,0,1)  # AA edge
er=np.array(Image.fromarray((mk*255).astype(np.uint8)).filter(ImageFilter.MinFilter(9)).filter(ImageFilter.GaussianBlur(1.2))).astype(float)/255
rim=np.clip(mk-er,0,1)
rimc=np.array([67,75,96.])
rgb=rgb*(1-rim[...,None])+rimc*rim[...,None]
out=np.dstack([np.clip(rgb,0,255),mk*255]).astype(np.uint8)
# Canonical shipped asset: modules/dynamic-map/assets/midtown_base.png
Image.fromarray(out).save('midtown_base.png')
prev=Image.new('RGBA',(OW,OH),(20,20,20,255)); prev.alpha_composite(Image.fromarray(out)); prev.convert('RGB').save('preview.png')
