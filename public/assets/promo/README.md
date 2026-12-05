# Promo render assets

## `black-filler.webm`

The pure-black filler clip every dip-to-black junction in a `capture:promo`
edit references (AH-0MX8097QJ005LUUV).

`vidc` has no native fade-to-black with a hold, so `scripts/otio-write.mjs`
composes a dip-to-black from three clips on one video track:

```
[before] --fade 333 ms--> [pure black filler] --fade 333 ms--> [after]
```

The two fades overlap the filler by 10 frames each (30 fps), so the filler's
untouched middle — 8 frames, ≈ 266 ms — is what the viewer sees as the hold.
The filler is trimmed from this longer source so `vidc` applies explicit
`source_range` bounds instead of rendering the file untrimmed.

The file is **committed, not generated at render time**: this project owns no
FFmpeg/VP9/Opus logic (AH-0MWOUY9IK004QWCU), so `scripts/render-promo.mjs` only
*copies* it next to the document (the `.otio` resolves every `target_url`
against its own directory). The pipeline never encodes it.

| Property | Value |
|---|---|
| Duration | 10 s (300 frames at 30 fps) — the longest junction that can fit |
| Frame rate | 30 fps |
| Frame size | 640×360 (only black pixels; `vidc` scales it to the render geometry) |
| Codec | VP9, `yuv420p` |
| Audio | none — `vidc` renders silence across the clip, so the soundtrack dips with the picture |

### Regenerating

The committed file is deterministic input, so only replace it deliberately
(e.g. to change the maximum junction length). `BLACK_FILLER_SOURCE_SECONDS` in
`scripts/otio-write.mjs` must match the duration:

```bash
ffmpeg -y -hide_banner -loglevel error \
  -f lavfi -i "color=c=black:s=640x360:r=30:d=10" \
  -an -c:v libvpx-vp9 -b:v 0 -crf 50 -pix_fmt yuv420p \
  -f webm public/assets/promo/black-filler.webm
```

A junction that does not fit inside this source is rejected by
`dipToBlackGeometry` rather than emitting a clip that references frames the
media does not have.
