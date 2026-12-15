# 样本来源

Folio Studio 为本项目创作 Notes on the Tide 和其余短文、版面及封面。允许使用、修改及再分发这些测试样本（CC0 1.0）。scripts/fixtures.mjs、format-fixtures.mjs、office-fixtures.py 可重建 EPUB/文本/PDF/Office。Calibre 9.19.0 的 ebook-convert 由本项目 EPUB 生成 Tide.mobi 和 Tide.azw3，命令依次为 ebook-convert "Tide Notes.epub" Tide.mobi、ebook-convert "Tide Notes.epub" Tide.azw3。样本不含个人文档。

Locked.pdf 由本项目原创 Columns.pdf 使用 qpdf 生成密码保护的测试副本，用于确认导入会显示加密提示。桌面测试还会在临时目录生成分页长文、带无害内嵌标记的 Markdown 及损坏文档。

0.1.1 新增的 navigation-fixtures.mjs 在临时目录生成四本含原创英文短文的导航回归样本，同样按 CC0 1.0 提供。个人书籍仅通过显式指定的本地书库测试副本检查。

0.2.1 的 language.json 含六句为本次回归创作的英文例句，按 CC0 1.0 提供。语义验收保留否定范围、短语动词、预期反转、助动词强调、完成进行时和从句关系。
