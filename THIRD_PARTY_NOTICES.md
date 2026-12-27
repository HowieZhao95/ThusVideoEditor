# Third-party notices

The MIT license in this repository applies to the editor's source code. Dependency packages retain their own notices and license texts.

| Component | License and source |
| --- | --- |
| Mediabunny and its AAC and MP3 encoder extensions | [MPL-2.0](https://github.com/Vanilagy/mediabunny/blob/main/LICENSE). The source release imports the unmodified packages. |
| FFmpeg AAC-LC encoder in the optional browser worker | [LGPL v2.1 or later](https://ffmpeg.org/legal.html). The unmodified [@mediabunny/aac-encoder 1.45.0](https://www.npmjs.com/package/@mediabunny/aac-encoder/v/1.45.0) dependency includes the encoder as WebAssembly. [FFmpeg source](https://ffmpeg.org/download.html) and [build instructions](https://github.com/Vanilagy/mediabunny/tree/v1.45.0/packages/aac-encoder). |
| LAME, included in the MP3 encoder dependency | [GNU LGPL](https://lame.sourceforge.io/license.txt). [Upstream source and build instructions](https://github.com/Vanilagy/mediabunny/tree/main/packages/mp3-encoder). |
| Signalsmith Stretch | [MIT](https://github.com/Signalsmith-Audio/signalsmith-stretch). |
| Transformers.js and optional speech model | [Transformers.js](https://github.com/huggingface/transformers.js) and [Xenova/whisper-base](https://huggingface.co/Xenova/whisper-base/tree/64da57285918e20ea79ea5c88eed7197933abaa8) use Apache-2.0. The converted model is based on [OpenAI Whisper](https://github.com/openai/whisper), MIT. |
| ONNX Runtime Web | [MIT](https://github.com/microsoft/onnxruntime), delivered as WebAssembly for on-device recognition. |
| opencc-js | [MIT](https://github.com/nk2028/opencc-js) with OpenCC data under Apache-2.0 and additional notices in the bundled distribution. |
| Shared UI primitives adapted from the application's next-forge and shadcn/ui base | [next-forge](https://github.com/vercel/next-forge) and [shadcn/ui](https://github.com/shadcn-ui/ui) use MIT licenses. Their notices are retained below. |

The three small transition-preview images in `src/previews/` are project-generated previews. The standalone app uses media imported by the user.

## MIT notices for UI primitives

Copyright (c) 2025 Vercel

Copyright (c) 2023 shadcn

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
