# What the MIT licence does not cover

The [LICENSE](LICENSE) covers the program's own code. These keep their own terms:

| What | Where | Terms |
|---|---|---|
| Quran text, Tanzil Project | `assets/quran`, `app/content` | CC BY 3.0, unchanged: [docs/Tanzil-notice.txt](docs/Tanzil-notice.txt) |
| Tafsir al-Muyassar, King Fahd Complex, from QuranEnc.com | `assets/quran` | Unchanged, with source and version: [docs/Tafsir-notice.txt](docs/Tafsir-notice.txt) |
| Adhkar from Hisn al-Muslim | `app/content` | Source named under each |
| Adhan recordings | `assets/sounds` | CC0 or public domain: [assets/sounds/CREDITS.txt](assets/sounds/CREDITS.txt) |
| Adhkar read aloud by Hamad Al-Duraihim | `assets/zikr`, except `ayah-100` to `ayah-124`, `dhikr-*`, `names` and `say` | Belong to their owners; marked Public Domain on archive.org by the uploader: [assets/zikr/CREDITS.txt](assets/zikr/CREDITS.txt) |
| Supplications from the Quran, recited by Mahmoud Khalil Al-Husary | `assets/zikr/ayah-100` to `ayah-124` | Belong to their owners; from EveryAyah.com, which states no licence: [assets/zikr/CREDITS.txt](assets/zikr/CREDITS.txt) |
| Other adhkar, the Names and the reminders | `assets/zikr/dhikr-*`, `assets/zikr/names`, `assets/zikr/say` | A generated voice, not a reciter |
| Amiri, IBM Plex Sans Arabic | `assets/fonts` | SIL OFL 1.1, beside the fonts |
| Blood UI library, with changes marked `AZKAR PATCH` | `pkg/ui` | MIT: [pkg/ui/LICENSE](pkg/ui/LICENSE) |
| DirectX headers | `pkg/ui/win` | MIT: `pkg/ui/win/DirectX-Headers.LICENSE` |
| Tilawa 3.1.0, which recognises a recitation | `tools/ear/tilawa` | MIT; its data and Quran text (Tanzil Uthmani, CC BY 3.0) as in [its notices](tools/ear/tilawa/NOTICE.md) |
| QuickJS, with changes marked `AZKAR PATCH` | `tools/ear/quickjs` | MIT, beside it |
| ONNX Runtime 1.24.4: headers here, the library in the releases | `tools/ear/ort` | MIT, beside it |
| Unicode data | `app/content` | [docs/Unicode-license.txt](docs/Unicode-license.txt) |

Recitations are not part of this repository or its releases. The app downloads them from EveryAyah.com when the user asks; the rights stay with their owners. Nor are the voice models: Tilawa's (MIT), which the app downloads from its GitHub release, and [HisnLabs Tajweed v2](https://huggingface.co/Hisnlabs/tajweed-v2) (Apache 2.0, made from tarteel-ai/whisper-base-ar-quran, Apache 2.0), which it downloads from Hugging Face, both when the user asks.
