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

## Approved Pocket logo

`pocket-gray-outline.png` is the approved Pocket wallet logo, copied byte-for-byte
from the private Cryptographic Triangles branding kit at
`logos/pocket/pocket-gray-outline.png` (SHA-256
`062fe67f092edb0c35a39e6a9ab87a1a67f4945dd65ac84620f5c554541d0289`, 2169×725 RGB).
It is used unmodified as the header lockup in the preview and offline wallet; do not
redraw, recolor or stretch it. The red triangle and black background are part of the
approved artwork. The original TRI artwork above is still used for the install icons.
