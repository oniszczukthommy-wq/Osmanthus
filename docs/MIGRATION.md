# 目录升级与旧工程

更新前先用本机启动器停止桂花，备份工程、素材和配置。保留原有安装根目录更新时，已有数据无需搬迁。如果下载了另一份 ZIP，它会有自己的空白工作区。不要直接用新目录覆盖唯一一份旧工程。

| 原先的位置或操作 | 现在的位置或操作 |
| --- | --- |
| `music-workbench/validation/track-edit-e2e-20261024/` 下的网页、静态资源 | [apps/music-studio](../apps/music-studio) |
| 同目录的 `aec-ensemble.js` 和样式 | [agents/music](../agents/music) |
| 服务端及后台任务 | [services/music](../services/music) |
| `visualizer/` 的程序及网页 | [services/music/visualizer](../services/music/visualizer) |
| 五线谱分析、节奏处理和排版进程 | [services/transcription](../services/transcription) |
| `server.py`、`prepare.py`、`install_demucs_ft.py` 的旧命令 | 保留三个脚本转发入口。开发时直接使用新路径 |
| `data/`、`projects/`、`workflow/`、各类任务、导出、`visualizer/data/` | 仍在原工作区。升级脚本不会复制或清空它们 |
| 根目录启动脚本、`.env`、`music-workbench/validation/.env.local` | 仍然有效。密钥留在本机 |

[路径配置](../services/music/studio_paths.py)将只读代码和资源与可写数据分开。自定义 `MUSIC_WORKBENCH_ROOT` 时应指向完整、可写的工作区。可选引擎、模型和本机账本仍使用原先的安装位置。旧命令兼容范围为上表列出的脚本和正式启动器，自行编写的 Python 导入、测试脚本与书签中的源码链接需要更新。

升级后运行[自检](REPRODUCE.md)，再打开已有工程，核对音轨、版本和导出。跨平台回归会在临时目录建立合成工程，修改后重启并读取同一修订号。个人音乐库和第三方模型不参与自动测试。
