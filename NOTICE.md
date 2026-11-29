# 来源说明

开发初期参考了 [chaolucky18/xuexitongScript](https://github.com/chaolucky18/xuexitongScript) 的视频与导航行为，以及其中控制台版展示的学习通页面结构。感谢作者公开这些参考资料。

0.5.2 为公开发布重新实现了存在来源疑问的章节题块与选项识别、框架遍历、按钮定位和题目就绪检测。此版本的 Chrome 扩展、后台模型通信、本地 OCR、编辑器同步和核对报告等源码由本项目维护，并按仓库 LICENSE 发布。

0.5.5 适配独立作业页时查阅了 [chaoxing-qa](https://github.com/ArtLjn/chaoxing-qa) 的作业入口记录和 [chaoxing-skill](https://github.com/mel0nyrame/chaoxing-skill) 的页面结构说明。作业适配在本项目内独立实现。

本地识字通过 Windows 的 `Windows.Media.Ocr` 系统组件完成。浏览器通信使用 Chrome Extensions API。DeepSeek 模型与可选检索由用户自己的 API 账号提供。

本项目是由 ArchErathy 维护的第三方扩展。学习通、超星、Chrome、Windows 和 DeepSeek 等名称用于说明适配对象及技术依赖。
