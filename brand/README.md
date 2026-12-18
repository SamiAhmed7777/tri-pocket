# Cryptographic Triangles original artwork

`triangles.png` is the unchanged 256×256 red triangle from the [classic TRI wallet](https://github.com/SamiAhmed7777/triangles_v5/blob/51ebf1b92c7e5fe6f3f469c20f493fcb2e3666e5/src/qt/res/icons/triangles.png).
Its Git blob is `f1a86f7a5523970e06570156c74afdb928420ac3`, identical to
TRI7 `src/gui/assets/icons/triangles.png` and the official website
`assets/logo-256.png`. Retained as project artwork; no new ownership claim.

Install icons are simple alpha-preserving Lanczos resizes of that original,
not a newly designed coin logo. Reproduce with Pillow 13.0.0 from the repository
root (not needed to build or run the wallet):

```python
from PIL import Image
image = Image.open("brand/triangles.png").convert("RGBA")
for n in (16,32,48,128,192,512):
    image.resize((n,n), Image.Resampling.LANCZOS).save(
        f"brand/icon-{n}.png", optimize=True)
```

Every Pocket build includes the original image or embeds its exact bytes.
