# Folio 0.2.1 第三方声明

发行应用的完整许可位于 Contents/Resources/app/dist/resources/licenses，依赖目录、版本及 SPDX 标识见 INDEX.md。数据和字体各自保留上游许可。Folio 项目代码的公开许可由项目负责人决定。

| 发行内容 | 来源、修改与随附声明 |
| --- | --- |
| 数学标记与排版 | remark-math 6.0.0、rehype-katex 7.0.1 的 MIT 版权人为 Junyoung Choi。两个插件目录各含对应标签的完整许可证。KaTeX 代码为 MIT。数学字体保留 Design Science、Khan Academy 的版权及各字体保留名称，见 KaTeX-fonts.txt 和 OFL-1.1.txt。[remark-math 6.0.0](https://github.com/remarkjs/remark-math/blob/6.0.0/license) · [rehype-katex 7.0.1](https://github.com/remarkjs/remark-math/blob/rehype-katex%407.0.1/license) |
| 文档引擎与字体 | PDF.js 为 Apache-2.0。其 CMaps、WASM、ICC 与字体各有自己的许可，位于 dist/ui/pdf-assets 对应的子目录。Foxit 字体保留 PDFium 声明。随包的四款 Liberation Sans 字体未修改，版本 1.07.4，GPL v2 含 Liberation 字体例外。许可证和相应可编辑字体源码、构建脚本分别见 standard_fonts/LICENSE_LIBERATION 和 licenses/liberation-fonts-1.07.4.tar.gz。[字体上游](https://github.com/liberationfonts/liberation-1.7-fonts) · [对应源码归档](https://deb.debian.org/debian/pool/main/f/fonts-liberation/fonts-liberation_1.07.4.orig.tar.gz) |
| 书籍及 Office 引擎 | Foliate-js 固定至 78914aef，MIT。其 ZIP 与压缩代码另有 zip.js 与 fflate 的许可。Mammoth、CFB、vendored word-extractor 及传递依赖的许可见各组件目录。Lucide 图标保留 ISC 与 Feather MIT 声明。界面另使用操作系统提供的字体。 |
| 词典数据 | Open English WordNet 2025 按 CC BY 4.0，连同 Princeton WordNet 原许可。FreeDict/WikDict 英汉 2025.11.23 按 CC BY-SA 3.0。英语 Wiktionary 贡献者的条目经 Kaikki 提取，Folio 筛选并建立索引，按 CC BY-SA 4.0。分来源署名、变更说明及回链见 ATTRIBUTION.md、LICENSE-WordNet.md、WNDB_License.txt 与 LICENSE-FreeDict.txt。 |
| 离线翻译 | Argos English–Chinese 1.9 中选取的六件文件来自 OPUS-MT，CC BY 4.0，署名 Jörg Tiedemann 和 Santhosh Thottingal。OPUS-NOTICE、模型清单和安装说明记载来源及选择。CTranslate2 4.6.2 为 MIT，SentencePiece 0.2.1 为 Apache-2.0，运行时另含 Python、NumPy、PyYAML 与 PyInstaller 引导程序，见 translation-runtime 中的随附声明与例外。inference 目录保留 SentencePiece 的四组内嵌组件、CTranslate2 的 CPU 组件与绑定、CPython 发行归档内嵌库的许可。[模型索引](https://github.com/argosopentech/argospm-index) |
| 桌面运行时 | Electron 45.5.0 的 MIT、Chromium 及内置组件的汇编声明分别见 Electron-MIT.txt、Chromium-LICENSES.html。完整 npm 组件声明随应用提供。 |
| 示例与测试 | Notes on the Tide 和合成格式样本由 Folio Studio 创作，按 CC0 1.0 提供。仅示例 EPUB 进入应用。原创测试句出处在源码树的 tests/fixtures/NOTICE.md。 |
