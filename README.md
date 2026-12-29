# 桂花音乐 · Osmanthus

在同一首歌里写词、试编曲、对听两个版本，把选中的那一句剪进 MV。

[**看一次完整操作**](docs/SHOWCASE.md)　·　[**下载有声成片 ↗**](https://raw.githubusercontent.com/oniszczukthommy-wq/Osmanthus/main/examples/media/beat-mv.mp4)　·　[免密钥试听](examples/README.md)　·　[安装](#运行工作台)　·　[架构与源码](docs/ARCHITECTURE.md)　·　[跨平台测试](https://github.com/oniszczukthommy-wq/Osmanthus/actions/workflows/windows.yml)

[![桂花音乐创作首页，曲风唱片、歌曲想法和创作搭档](examples/media/studio.png)](docs/SHOWCASE.md)

## 想换一镜，留下其他七镜

把一首歌拖进 **节拍 MV**，桂花按节拍排出镜头。下图中，创作者保留了第 3 镜的起止时间，试听后把蓝色行星换成了霓虹隧道。右侧动图来自导出的成片。

| 第 3 镜 · 原画面与提案 | 应用后 · 节选 |
| --- | --- |
| [![导演组单镜对比](examples/media/director.png)](examples/media/director.png) | [![节拍 MV 实际导出的无声片段](examples/media/preview.gif)](https://raw.githubusercontent.com/oniszczukthommy-wq/Osmanthus/main/examples/media/beat-mv.mp4) |

**先听再安装**　[下载仓库 ZIP](https://github.com/oniszczukthommy-wq/Osmanthus/archive/refs/heads/main.zip)，完整解压，双击 `examples/index.html`。边听边切换原曲片段和收音机音色，或点「看成片」。无需账号、密钥或本地服务。

示例音乐为 Adeline Yeo (HP) 的 [《心跳的声音》](https://freemusicarchive.org/music/adeline-yeo-hp/single/xintiaodeshengyin/)，[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)，经节选、调音和配画。[素材与复现步骤](examples/README.md)

## 选好一句之后

| 想做什么 | 在桂花里怎么做 | 依赖 |
| --- | --- | --- |
| [写歌与编曲](docs/RECORD-STUDIO.md) | 从两句歌词试奏和弦、速度与乐器，采纳后写回草稿 | 本地试奏。生成整曲默认百炼 HappyShrimp 2.0，可手选音潮 |
| [比较两版副歌](docs/ASSISTANTS.md) | 分别定位起点、试听、测电平，把选段和听感交给制作人 | 本地听评。修订整曲需确认调用百炼 |
| [局部编辑与混音](docs/song-refine.md) | 导入音频，选段、改音量、撤销，导出 WAV 或 MP3 | 基础安装。分轨、换声与重唱另配依赖 |
| [音频转谱](docs/staff.md) | 提取主唱、单旋律或钢琴复音，逐小节核听，导出 PDF、MusicXML 或 MIDI | 另装本地转谱环境与权重 |
| [MV 工作室与审片](mv-studio/GUIDED-MV.md) | 在「序曲」和「画布」之间切换，逐镜选版、锁镜、合成，再按时间点核对审片建议 | 本地可编排导出。云端审片和生成需单独启用 |
| [视频配乐](docs/soundtrack.md) | 保留对白，分开调整音乐、音效和字幕 | 本地混音。在线配乐需配置服务 |

音乐侧四个角色共享草稿、版本和片段。**目前由人听完选版**，电平只描述信号强弱，四个角色尚未全部接入独立推理模型。[角色分工](agents/README.md) · [为什么把试听和采纳分开](docs/DECISIONS.md)

## 运行工作台

准备 Python 3.11 或 3.12、Node.js 22+、FFmpeg 和 ffprobe。首次安装需要联网，基础自检使用合成媒体。已有用户升级前请停止服务并备份本地工程，原数据目录保持不变。

```sh
git clone https://github.com/oniszczukthommy-wq/Osmanthus.git
cd Osmanthus
```

| 平台 | 安装与自检 | 启动 | 停止 |
| --- | --- | --- | --- |
| [Windows](docs/WINDOWS.md) | `Setup-Windows.cmd` → `Verify-Osmanthus.cmd` | `Start-Osmanthus.cmd` | `Stop-Osmanthus.cmd` |
| [macOS / Linux](docs/REPRODUCE.md) | `bash scripts/osmanthus.sh verify` | `bash scripts/osmanthus.sh start` | `bash scripts/osmanthus.sh stop` |

打开 [创作首页](http://127.0.0.1:8603/)，进入「听评 → 选歌对听」。空作品库可直接试听示例。要自己剪一版，打开 [节拍 MV](http://127.0.0.1:8603/visualizer/beat-mv.html)，导入 [仓库样曲](apps/music-studio/assets/style-previews/chinese-pop.mp3)。

**模型与数据**　[配置音乐服务](docs/song-refine.md) · [MV 工作台](mv-studio/README.md) · [可选模型与音源](docs/OPTIONAL-ASSETS.md) · [预算和失败恢复](docs/SAFETY_LIMITS.md)。密钥只放在本机配置，分享时请使用干净的源码副本。

## 从源码看一次创作

| 入口 | 关注点 |
| --- | --- |
| [apps/music-studio](apps/music-studio) · [agents/music](agents/music) | 表单、播放器、歌词特效、角色间交接 |
| [services/music](services/music) · [services/transcription](services/transcription) | 生成队列、非破坏编辑、独立转谱进程 |
| [节拍 MV](services/music/visualizer) · [mv-studio](mv-studio) · [video-score](video-score) | 音画时间轴、导演组、画布和配乐 |
| [tests](tests) · [evaluations](evaluations) | 跨服务回归、公开样例与验证边界 |

[全部文档](docs/README.md) · [参与开发](CONTRIBUTING.md) · [升级说明](docs/MIGRATION.md) · [MIT](LICENSE) · [许可范围](LICENSE_SCOPE.md) · [第三方署名](THIRD_PARTY_NOTICES.md)
