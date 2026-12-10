128 SEAMLESS PIXEL TEXTURES — procedural, tileable pixel-art textures for game devs
========================================================================
8 categories x 16 variations = 128 textures, every one at TWO native resolutions:
  32px/<category>/<name>.png          32x32 native pixel art
  64px/<category>/<name>.png          64x64 native pixel art (same design, more detail — not an upscale)
  preview_4x/<32px|64px>/...          4x nearest-neighbour upscales (128x128 / 256x256) for previews & mockups
  atlas/atlas_32px_16x8.png, atlas_64px_16x8.png   all textures in one sheet (rows = categories, 16 columns)

Categories: stone, brick, wood, grass, dirt, sand, water, metal
Every tile wraps seamlessly on both axes (verified in code: each texture re-rendered with a shifted sampling grid
equals the pixel-exact wrap of the original). 4-10 colours per texture, ordered-dither shading, no anti-aliasing.

Engine tips: set texture filtering to Point / Nearest (Unity: Filter Mode = Point, Compression = None;
Godot 4: Texture Filter = Nearest; GameMaker: disable interpolation), wrap mode = Repeat.
See LICENSE.txt. Contact: onehex@mail.grokbot.com
