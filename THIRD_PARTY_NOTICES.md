# Third-party notices

The original application code is MIT; the following components retain their upstream terms.

| Component | Files / reference | License and notice |
| --- | --- | --- |
| JIZURA v0.14.2 and mp4-muxer v5.2.2 | apps/music-studio/jizura.html | MIT. Full notices in [jizura-LICENSE.txt](apps/music-studio/jizura-LICENSE.txt). [Upstream engine](https://github.com/852wa/JIZURA/tree/4e308abecd8d0fa0b85d0664218aea473aaed690) adapted for local fonts and the Osmanthus editor. |
| Mediabunny 1.66.8 | [Browser bundle](mv-studio/public/assets/vendor/mediabunny/README.md) | [MPL 2.0](mv-studio/public/assets/vendor/mediabunny/LICENSE). Copyright Vanilagy and contributors. [Source distribution](https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.8.tgz). |
| Three.js | mv-studio/public/assets/vendor/three/ | MIT; full LICENSE and PROVENANCE.json are preserved in that directory. |
| Lucide icons, v1.17.0 | apps/music-studio/studio-icons.js | ISC, including Feather icon attribution under MIT; full upstream notice: licenses/lucide-ISC.txt. Source: https://github.com/lucide-icons/lucide/tree/1.17.0 |
| chords-db guitar chord data | services/music/resources/chords-db/guitar.json | MIT, Copyright 2016 David Rubert; LICENSE and source-receipt.json are preserved beside the data. Source: https://github.com/tombatossals/chords-db |

## Demonstration media

See [the style preview credits](apps/music-studio/assets/style-previews/CREDITS.md) for recording-specific terms. The listening room and the demo video use [心跳的声音 by Adeline Yeo (HP)](https://freemusicarchive.org/music/adeline-yeo-hp/single/xintiaodeshengyin/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Excerpts were trimmed, level adjusted, faded and re-encoded. The radio version includes filtering. The video adds synchronized visuals. See [edit details](examples/README.md).

## Optional integrations, not redistributed models

Demucs, Basic Pitch, music21, Mido, FluidSynth, GeneralUser GS, MuseScore, Seed-VC, Amphion, DiffSinger and other optional tools/models are integrations or research references. Install only the tools needed for your use case; their code, checkpoints, voice banks, fonts and samples have separate terms. A framework's license does not automatically license its model weights or a singer voice bank. Seed-VC reference directories contain upstream license/documentation notices, not a bundled model.

MiniMax/YinChao/DeepSeek/Aliyun services require your own accounts, keys and quota. This repository does not provide access to those services or authorize reuse of their voice previews. No archived voice-preview library is included.

External preset and media catalogs are not distributed. Catalog modules remain empty
compatibility interfaces; the current core MV interface loads no preset catalogs.

The composition knowledge collection and book-reference archive used during private research are not included in this public snapshot. For optional upstream skills, evaluate the upstream license and exclusions yourself: https://github.com/jtydhr88/music-composition-skills .

## Portable runtime dependencies

The Windows/core installer uses NumPy (BSD-3-Clause), SoundFile (BSD-3-Clause; bundled libsndfile keeps its own LGPL terms), Pillow (HPND), psutil (BSD-3-Clause), and Portalocker (BSD-3-Clause on Windows). Their transitive dependencies retain their upstream licenses. The optional separation installer uses PyTorch / torchaudio (BSD-style) and Demucs (MIT); model weights remain subject to upstream terms and are not included in this repository.

## Optional local audio transcription

The score installer obtains the Basic Pitch 0.4.0 ONNX weights from the [basic-pitch wheel](https://pypi.org/project/basic-pitch/0.4.0/) and [UVR-MDX-NET-Inst_HQ_3.onnx](https://github.com/TRvlvr/model_repo/releases/tag/all_public_uvr_models) from its upstream release. This checkout does not redistribute the models. Review upstream terms for your use and distribution, including the terms for individual weights. The project license covers our integration code only.

The optional worker uses ONNX Runtime for inference, NumPy, SciPy and SoundFile for audio analysis, Mido for MIDI, Verovio for engraving, resvg-py and Pillow for rendering and an external FFmpeg installation for decoding and previews. Their own licenses and those of bundled dependencies apply. See [installer requirements](music-workbench/requirements-staff.txt).
