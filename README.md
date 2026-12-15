# Folio

**Folio 是一款 macOS 本地阅读器，适合读英文书和论文。**

[在线体验](https://chic-centaur-f6da2a.netlify.app/) · [备用入口](https://meisun1124.github.io/Folio-Demo/) · 无需安装或登录

一只海鸥进了厨房，为什么用 *barge into* 而不是 *walk into* ？

读英文书时，经常查完词还想跟 AI 聊聊这样的细节。以前要复制前后文、切换窗口，聊完回来还得找刚才读到哪一行。于是我做了 Folio，把查词、翻译和提问放在同一个阅读页里。

## 试试给一个短语换颜色

打开演示，点「试试高亮」，就能选中第一章的 *barge into*。
先点「生词」标黄，再点「易混词」改成蓝色。点书签图标打开「我的标记」，查看所有标记。

> 网页演示使用原创短篇《The Light Keeper》和预设的释义、译文与 AI 解读。

## 在桌面版里阅读

- **导入自己的书** 支持 EPUB、MOBI、PDF 等格式；读长段落时，可以打开逐行辅助线，调整颜色和遮罩深浅。
- **离线查词和翻译** 选中单词或短语并查看释义；安装随附的本地模型后，可将英文句段翻译成简体中文。
- **带着原文提问** 可以只引用选中的文字，也可以带上前后段落；发送前可以编辑问题，复制到常用的聊天工具；或通过已配置并授权的 API 在侧边栏发送。

## 版本与构建

桌面版面向 Apple Silicon Mac，最低系统版本设为 macOS 14.0。完整回归测试在 macOS 26.6.2 上完成，macOS 14.x 尚未实机验证。本仓库提供 Folio v0.2.1 候选版源码，暂未提供公开安装包。

<details>
<summary>从源码构建与测试</summary>

准备 Node.js 24 或更高版本、npm、Python 3.13 和 Xcode Command Line Tools。在仓库根目录执行以下命令；首次下载依赖、Electron 和翻译模型时需要联网。

```sh
npm ci
node scripts/runtime.mjs
python3.13 -m venv .work/build-python
.work/build-python/bin/pip install -r resources/translation/build-requirements.txt
curl -fL https://argos-net.com/v1/translate-en_zh-1_9.argosmodel -o .work/model.argosmodel
.work/build-python/bin/python scripts/translation-assets.py .work/model.argosmodel
npm run typecheck
npm test
npm run build
npm run e2e
npm run package
npm run e2e:packaged
.work/build-python/bin/python scripts/macos-deployment.py release/0.2.1/final/Folio-0.2.1-macOS-arm64.zip --require 14.0 --output native-targets.json
```

构建脚本会核对模型归档及权重文件的 SHA-256。测试使用临时书库和原创样本。打包产物位于 `release/0.2.1/final/`，采用本地 ad-hoc 签名，未经 Apple 公证。

</details>

[第三方声明](THIRD_PARTY_NOTICES.md) · [词典来源](resources/lexicon/ATTRIBUTION.md) · [翻译模型](resources/translation/README.md) · [测试样本](tests/fixtures/NOTICE.md)
