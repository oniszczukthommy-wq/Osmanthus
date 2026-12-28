# Osmanthus

**AI 音乐与 MV 创作工作台 · Open-source music and music-video workspace**

[项目展示与用户流程](https://github.com/oniszczukthommy-wq/ai-music-workbench-showcase) · [好友临时体验网关说明](music-workbench/tools/FRIEND_DEMO.md)

面向懂一些音乐、希望借助 AI 完成歌曲和编配的人。你可以复用、修改和二次开发本项目的原创代码，许可为 [MIT](LICENSE)；完整范围见 [LICENSE_SCOPE.md](LICENSE_SCOPE.md)。

## 第一次运行桂花

从 [下载 ZIP](https://github.com/oniszczukthommy-wq/Osmanthus/archive/refs/heads/main.zip) 完整解压，或运行下面两行。请放在有写入权限的目录。以下命令均在含 `README.md` 的仓库根目录执行。

```sh
git clone https://github.com/oniszczukthommy-wq/Osmanthus.git
cd Osmanthus
```

**先准备 Python 3.12 或 3.11、Node.js 22 及以上、FFmpeg 完整版（含 ffprobe、libx264、aac、libmp3lame）和 curl。** 安装后重新打开终端。首次安装需联网下载基础 Python 包。自检使用本地合成素材，无需登录、API 密钥、个人歌曲或模型权重。

| 系统 | 安装与启动 | 验证安装 | 停止 |
| --- | --- | --- | --- |
| Windows 10 / 11 | 按 [Windows 说明](docs/WINDOWS.md) 装好工具，双击 `Setup-Windows.cmd`，完成后双击 `Start-Osmanthus.cmd` | 双击 `Verify-Osmanthus.cmd` | 双击 `Stop-Osmanthus.cmd` |
| macOS | 在终端运行 `bash scripts/osmanthus.sh start --open`，也可双击根目录的 `启动Osmanthus.command` | `bash scripts/osmanthus.sh verify` | 双击 `停止Osmanthus.command` |
| Linux | `bash scripts/osmanthus.sh start` | `bash scripts/osmanthus.sh verify` | `bash scripts/osmanthus.sh stop` |

macOS / Linux 首次执行 `start` 或 `verify` 会在项目内创建 `.venv`，安装核心依赖，按需复制 `.env.example` 到 `.env`，保留已有配置。Linux 需安装对应 Python 的 venv 组件和中文字体。终端找不到命令时，先检查工具是否在 PATH 中。详见 [依赖、复现步骤与故障排查](docs/REPRODUCE.md)。

**启动成功后**，打开 [音乐工作台](http://127.0.0.1:8603/) 或 [MV 画布](http://127.0.0.1:8603/mv/)。首次没有历史工程是正常现象。在[修歌与短片](http://127.0.0.1:8603/refine)导入自己的 WAV，或在[分轨与音效](http://127.0.0.1:8603/soundtrack)中导入本地短片体验字幕校对。只想验证运行环境时可以直接运行自检，结尾显示 `OK` 即通过。

**[工作台使用说明](docs/RECORD-STUDIO.md)**　首页滑动唱片选曲风，可切换灵感写歌和自定义创作。点爱心收藏，点「选用风格」带到创作页。作品库可在列表与封面之间切换。

**[桂花助手](docs/ASSISTANTS.md)**　首页「创作搭档」可直接选择创作总监、音乐制作人、作品评审和 MV 导演。工作台左栏的「桂花助手」可切换角色。当前支持本地草稿、版本对听与镜头定位，在线问答和自动评审尚未接入。

**分享范围**　源码包含 P0 至 P3。可在本机完成编辑、混音和导出。云端生歌、AI 重唱、视频生成要使用自己的服务账号、权限与额度。分轨和离线识别需另装模型。仓库不含作者的密钥、余额、私人作品或模型权重。请勿分享自己的 `.env` 或运行过的工程目录。

## 新增的创作入口

[节拍 MV 和导演试排](mv-studio/GUIDED-MV.md)支持从作品库选歌或导入音频，自动找副歌、按节奏切镜、替换实拍片段、同步歌词并导出 MP4。打开 **我的作品 → 创作 MV**，或在运行桂花的机器上访问 `/visualizer/beat-mv.html`。本机出片无需云端视频服务。在 [导演组](mv-studio/GUIDED-MV.md#导演组) 中可逐镜试听、锁定、对比和撤销，配置文字模型后还可选择三角色联合提案。

[音频转谱](docs/staff.md)可将已有歌曲、本地录音或钢琴音频转成五线谱。点小节对照原曲和钢琴，导出 PDF、MusicXML 或 MIDI。打开首页的 **音频转谱** 或到 **我的作品 → 更多 → 转为五线谱**。

- 从[作品库](http://127.0.0.1:8603/?view=library)点歌曲旁的「更多 → 制作同款」，复用已有作品的风格描述、演唱设置与纯音乐开关。可恢复之前的设置，现有歌词与歌名保留。没有创作参数的外部作品可以手动选取相近风格。此操作只填入草稿，不上传音频或提交生成。
- 进入 Studio 的「片段编辑」，在波形上选中一段，定位后切分。可在轨道间拖动或填入目标轨和起点。添加音量点、双击移除、设置淡入淡出。同轨片段首尾重叠时可交叉淡化。目标轨的静音和音量也会作用于移入的声音，片段需放在原曲时长内。编辑会写入现有历史，支持撤销、重做及导出。
- 在「场景曲库」按用途与节奏试听配乐，首页可以带入风格创作。在[视频配乐](http://127.0.0.1:8603/video-scoring)中可以直接试配样曲，用「智能卡点与时长适配」制作试听版，然后进「分轨、音效与字幕」分别调节原声与配乐。参阅[卡点与片长](video-score/README.md)和[音轨交接说明](docs/soundtrack.md)。

## 创作流程

- [音轨分离](http://127.0.0.1:8603/?view=stems) 支持把本地歌曲拆成四轨，进入 Studio 混音，再导出 WAV、MP3 或将当前混音交给音乐可视化。需先安装分轨依赖和权重。
- [音乐可视化](http://127.0.0.1:8603/visualizer/) 可以选作品或上传音频，裁剪片段、导入时间轴歌词、调整模板及画幅，在浏览器中制作 MP4。导出时请保持页面打开。离线识别依赖本机模型。
- [视频配乐](http://127.0.0.1:8603/video-scoring) 支持导入视频和配乐、重音对齐、对白避让、多版本试听及 MP4 导出。场景和对白模型为可选项，详见[配乐服务说明](video-score/README.md)。[经典版](http://127.0.0.1:8603/video-scoring/classic)仍可使用。


[参考曲、局部改歌、歌词校时与副歌短片使用说明](docs/song-refine.md)

[哼唱、MIDI 编辑、单轨替换与歌手库使用说明](docs/workshop.md) · [编曲功能的研究与实测](docs/p1-research.md)

[视频配乐、独立音效与分轨动效使用说明](docs/soundtrack.md) · [声画同步与开源方案对照](docs/p2-research.md)

[字幕校对、离线转写与成片交付](docs/caption-delivery.md) · [字幕与本机模型实测](docs/p3-research.md)

想法 → 展示并编辑歌词 → 用户确认 → 生成两版歌曲 → 试听选择 → 分轨、对话与手动编辑 → 导出。

开启“纯音乐”后，跳过写词与歌词确认，直接生成两版器乐候选；不加载歌词对齐或演唱谱。高级模式允许自填歌词；确认歌词后，先返回音频流的一版会自动开始试听，另一版继续生成；手动暂停或换歌会取消自动试听。流传输不使用成品下载的低速超时限制。生成完成后直接用成品播放地址从当前位置接续，无需等待本机下载完；断流时继续等待同一首，避免误切其他歌曲。供应商未返回音频流时，需要等待可用音频。当前已实测在整曲完成前出声，但测试链路仍出现流速不足、缓冲与 TLS 超时；持续流式试听尚未通过稳定性验收，不保证固定首声延迟。歌曲封面并行生成。播放器使用随播放旋转的唱片，音频未就绪时显示加载状态；歌词核对与对照采用中型窗口。纯音乐样例已验证生成和播放，但时长仍由模型决定，尚不能保证每首都在 150–210 秒；接口未提供音频流时，需等成品音频就绪后试听。MV 保留自由画布、素材上传、分镜、剪辑字幕和 MP4 导出。

新创作采用第一首优先：先提交 A，收到第一首完整音频地址后再启动 B，同时继续第一首的试听和本地保存。新策略不重建或清理历史歌曲。界面使用加载动效，隐藏模型生成／写词过程文案，保留歌词确认、试听与错误提示。调度已通过隔离测试，首声等待缩短幅度尚未用新付费歌曲实测。

首页的灵感按钮调用 DeepSeek 生成可编辑的主题、配器和段落发展建议，不直接启动歌曲生成。歌曲详情与歌词面板跟随实际播放时钟滚动；未分轨成品可先基于完整音频准备歌词时间轴，已有工程使用对应的人声对齐。新歌首次同步需要准备时间，不使用平均分句模拟演唱时间。

## 当前可运行范围

| 内容 | 新电脑的要求 |
| --- | --- |
| MV 独立界面、画布、素材管理 | Node.js 22+；可先关闭模型启动。 |
| 本地剪辑、音频处理、MP4 导出 | 安装 FFmpeg 和 ffprobe。 |
| AI 图片、分镜、视频生成 | 配置自己的 DeepSeek / 阿里万相等账号与 Key，费用由使用者承担。 |
| 音乐工作台、歌曲生成 | 基础 Python 安装。默认使用[阿里百炼 HappyShrimp 2.0](docs/song-refine.md)，音潮可手动切换。首次可空白启动。新歌分轨另装 Demucs。 |
| [音频转谱与本机谱库](docs/staff.md) | 安装独立转谱环境后即可使用。支持主唱、单声部旋律、钢琴复音，无需歌词或生成密钥。 |
| 演唱谱、配器、换声、离线识别 | 需分别配置模型、音源和工具，遵守各自许可并验证效果。 |

本项目以本机浏览器原型为目标；没有注册、订阅计费或多租户隔离，不是开箱即用的公网 SaaS 部署方案。

音乐和 MV 文字调用有各自持久化的次数限额，失败或结果不确定的供应商请求也计次；金额预算仍独立保留。新限制只记录启用后的调用，不追溯已有账户支出。下载限制在登记工程的媒体目录内；损坏的历史生歌记录保留原文件并停止自动付费恢复，不影响其他正常歌曲。配置、重启和恢复注意事项见 [调用限额与安全恢复说明](docs/SAFETY_LIMITS.md)。

画布多标签冲突、音乐保存失败回滚、预览缓存回收、预算锁恢复、异步媒体处理、本机访问限制及主分支检查规则见 [可靠性与回归说明](docs/RELIABILITY.md)。

## Windows 本机运行

完整解压后，按 [Windows 安装说明](docs/WINDOWS.md) 安装 Python 3.12、Node.js 22+ 和 FFmpeg，运行 `Setup-Windows.cmd`；可先保持密钥为空，再双击 `Start-Osmanthus.cmd`。统一入口为 <http://127.0.0.1:8603/>。停止用 `Stop-Osmanthus.cmd`，依赖检查用 `Check-Windows.cmd`。

首次启动不需要原电脑的歌曲文件。基础包支持音乐与 MV 网页、云端生成接入、已有工程混音和本地导出；新歌分轨可另运行 `Install-Audio-Tools.cmd`。出谱、歌词对齐、换声及重编配仍需专用模型与音源，不能把启动通过等同于全部模型在 Windows 上已验收。

## 快速开始：独立 MV 工作台

安装 Node.js 22+、FFmpeg 和 ffprobe 后：

```sh
git clone https://github.com/oniszczukthommy-wq/Osmanthus.git
cd Osmanthus/mv-studio
export FFMPEG_BIN="$(command -v ffmpeg)"
export FFPROBE_BIN="$(command -v ffprobe)"
MV_DISABLE_MODELS=1 npm start
```

打开 http://127.0.0.1:8792/ 。上传你有权使用的本地音乐／图片／视频即可操作核心画布与剪辑流程。没有提供第三方歌曲或视频包。

模型调用为可选项：复制 `mv-studio/.env.example` 为 `.env`，填写你自己的 Key 并核对预算，使用 `node --env-file=.env server.mjs` 启动。`.env` 不会提交到 Git。详见 [MV 使用说明](mv-studio/README.md)。

## 完整音乐工作台

`music-workbench/` 包含原型源码。macOS / Linux 推荐从项目根目录执行 `bash scripts/osmanthus.sh start`，手动安装时用已装好依赖的 Python 运行 `music-workbench/tools/osmanthus_web.py start`，默认音乐端口 8603，MV 挂载在 `/mv/`。

新电脑安装 `music-workbench/requirements-core.txt` 后，可以用空白工作台启动，不要求已有歌曲工程。启动器读取根目录 `.env`，也兼容 `music-workbench/validation/.env.local`。支持从 PATH 或配置解析 FFmpeg，Windows / macOS 的虚拟环境路径分别处理。原电脑的歌曲、分轨 WAV、音色试听、缓存和 API Key 不在仓库中；高级本地模型和音源需按许可另行准备。

上传音频分轨提供标准模式（htdemucs）和可选精细模式（htdemucs_ft）。精细模式需要额外的约 337 MB 官方模型文件，分离通常更慢；效果因歌曲和声部而异。模型文件不包含在 GitHub 中，精细模式处理时不会自动联网下载。安装好本项目的分轨依赖后，可在项目根目录用项目 Python 手动执行：

```sh
python music-workbench/validation/track-edit-e2e-20261024/install_demucs_ft.py --download
```

该命令从 Demucs 官方源下载四个权重并按官方文件名中的 SHA-256 前缀校验，保存到被 Git 忽略的 `music-workbench/validation/track-edit-e2e-20261024/.local/models/htdemucs-ft/`。也可以将 `--download` 换成 `--source-dir <权重所在目录>` 安装已经下载的文件。已有不匹配文件不会被覆盖，需由使用者检查。模型许可及归属见 [Demucs 官方仓库](https://github.com/facebookresearch/demucs)。

## 目录

- `mv-studio/`：独立 MV 应用与测试。
- `music-workbench/`：音乐生成、编辑、乐谱、音源适配与测试源码。
- `licenses/`、`THIRD_PARTY_NOTICES.md`：第三方许可。
- `docs/PUBLIC-SOURCE-MANIFEST.json`：公开源码整理范围。

## 测试与贡献

[开发环境与扩展回归命令](docs/REPRODUCE.md#5-给二次开发者的扩展测试) 覆盖音乐、编配、MV 和打包。MV 测试使用隔离临时数据，完成基础安装后可在 `mv-studio/` 运行 `npm test`。额外本地模型的效果和云 API 听感仍需自行验收。

Windows / Linux CI 还执行音乐付费限额、歌词重试、批次恢复、媒体路径及 MV 文字调用/HTTP 回归；测试使用临时账本、合成媒体和假供应商，不使用你的真实余额。通过这些回归不代表已解决全部审查发现，也不替代完整的模型听感验收。

欢迎 Issue 和 Pull Request。请使用虚构测试输入，不要上传 Key、个人工程、受限音源、模型权重或未经许可的媒体。提交新模型适配时请说明许可、资源要求及实际测试边界。

## License

Original code: MIT. Dependencies, model weights, voice banks, media and external APIs keep their own terms. See [third-party notices](THIRD_PARTY_NOTICES.md).
