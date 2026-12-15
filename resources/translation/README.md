# 英译简中本地模型

0.2.1 最终候选的最低声明为 Apple Silicon macOS 14.0，覆盖本地 NumPy 扩展的部署目标。完整功能实测系统为 macOS 26.6.2，macOS 14.x 尚待实机验证。

发行包含离线安装文件。在阅读选区点「翻译」，首次点「安装本地模型并翻译」，或从书库设置的「语言服务」安装、校验及移除。模型使用 CPU，模型与应用随版本升级。无账号、密钥和逐日调用配额。超长选区按段落、句子和实际分词切分，分句翻译可能丢失跨句指代。关闭翻译页或点取消会终止当前推理进程。

Argos English–Chinese 1.9 包内的权重说明指定原 OPUS-MT 模型为 CC BY 4.0，作者为 Jörg Tiedemann 和 Santhosh Thottingal。此处使用原模型、词表、简体目标标记和 SentencePiece 文件。源归档还包含 Stanza 资源，Folio 只提取清单列明的文件。CTranslate2 使用 MIT 许可，SentencePiece 使用 Apache 2.0。发行包另含 Python 运行时、依赖和随附许可。[模型索引](https://github.com/argosopentech/argospm-index) · [OPUS-MT](https://github.com/Helsinki-NLP/OPUS-MT-train) · [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

开发构建需要 Apple Silicon macOS 和 Python 3.13。用独立的虚拟环境安装本目录的 build-requirements.txt，再用该环境的 Python 运行以下命令。参数是从 model.json 中官方地址取得的归档；脚本校验 SHA-256、提取许可允许的模型文件并冻结推理进程。终端步骤只用于开发构建。

```sh
python scripts/translation-assets.py /path/to/translate-en_zh-1_9.argosmodel
npm run build
```

0.2.1 的 macOS arm64 候选构建使用 CPython 3.13.5、python-build-standalone 的 20250612 pgo+lto 完整发行。归档 SHA-256 为 `443ec9f295bdebafcaab863a8c71057d9b624be7e1187bf06c727e88a7d87394`。编译清单列出的许可来自同一份归档，随源码保存在 resources/licenses/inference/CPython。zlib 由 macOS 系统提供。构建脚本使冻结的 sysconfig 随运行目录解析，核对压缩模块中的本机路径，并为冻结程序和许可生成逐文件指纹。后续构建会验证该清单。[CPython 构建发行](https://github.com/astral-sh/python-build-standalone/releases/tag/20250612) · [CTranslate2 源码](https://github.com/OpenNMT/CTranslate2/tree/v4.6.2/third_party) · [SentencePiece 源码](https://github.com/google/sentencepiece/tree/v0.2.1/third_party) · [线程池](https://github.com/bshoshany/thread-pool)
