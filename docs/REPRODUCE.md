# 在一台新电脑上运行桂花

本说明适用于本机音乐工作台、MV 工作台和视频配乐。拿到仓库链接后可以点击 Code → Download ZIP，完整解压到可写目录。也可按 [首页](../README.md) 的命令克隆。需要与他人复现**完全相同的代码**时，请记录对方的提交号，下载对应提交的 ZIP，或在新克隆中执行 `git switch --detach 提交号`。不要复制别人的虚拟环境或密钥。

## 1. 准备系统工具

- Windows 10 / 11 64 位按 [Windows 安装说明](WINDOWS.md) 安装。基础包用 Python 3.12 或 3.11，推荐 3.12。
- macOS 已有 Homebrew 时可用 `brew install python@3.12 node ffmpeg`。如果使用其他渠道，确保 `python3.12` 或 `python3.11`、`node`、`ffmpeg`、`ffprobe` 和 `curl` 在终端可用。窗口双击受限时可直接使用下方终端命令。
- Ubuntu 24.04 可执行 `sudo apt install python3.12 python3.12-venv libsndfile1 ffmpeg curl fonts-noto-cjk`，并单独安装 [Node.js](https://nodejs.org/) 22 或更新版本。其他 Linux 发行版请按对应包管理器安装。中文烧录需要可用的中文字体。
- 检查 `node --version`、`ffmpeg -version`、`ffprobe -version`。基础版不需要安装 npm 依赖、GPU、Docker 或任何生成模型。

## 2. 先验证，再启动

**Windows** 依次双击根目录的 `Setup-Windows.cmd`、`Verify-Osmanthus.cmd`、`Start-Osmanthus.cmd`。停止使用 `Stop-Osmanthus.cmd`。依赖诊断使用 `Check-Windows.cmd`。

**macOS / Linux** 在解压后的仓库根目录执行以下命令。第一条会自动完成初次安装。

```sh
bash scripts/osmanthus.sh verify
bash scripts/osmanthus.sh start
bash scripts/osmanthus.sh status
```

自检结束应显示 `OK`。启动后状态应显示 `music_ready` 、`mv_ready` 和 `score_ready` 均为 `true`。访问 <http://127.0.0.1:8603/>，MV 页面位于 <http://127.0.0.1:8603/mv/>。完成后执行 `bash scripts/osmanthus.sh stop`。诊断依赖用 `bash scripts/osmanthus.sh doctor`，重新安装基础依赖用 `bash scripts/osmanthus.sh setup`。关闭网页不会自动停止服务。

| 自检项目 | 如何验证 |
| --- | --- |
| 基础服务 | 在临时目录启动音乐与 MV，检查空白工程、跨进程锁、WAV / MP3 导出、重启恢复及停止 |
| P0 局部修歌 | 合成 WAV，导入歌词时间、选段、创建本地候选并读取音频 |
| P1 哼唱 | 从合成旋律检测音符，核对 MIDI 导出再导入后的音高与时值 |
| P2 混音 | 验证原声、配乐、独立音效、局部变更及峰值控制 |
| P3 字幕交付 | 实际编码两版 MP4，解码核对字幕出现帧、音频和分轨 ZIP 中的字幕文件 |

自检不使用私人作品，不提交付费任务。它验证上述合成样例。云端服务、真实人声质量、特殊字体和设备性能仍需按实际使用环境检查。若验证报错，请保留失败用例名称和结尾错误信息，分享前遮掉密钥与个人路径。

## 3. 需要哪些额外资源

| 需要使用 | 需要准备 |
| --- | --- |
| [导入与局部编辑](song-refine.md)、[哼唱与 MIDI](workshop.md)、[配乐和混音](soundtrack.md)、[字幕导入与导出](caption-delivery.md) | 基础安装，自备有授权的音频或视频 |
| 歌词、灵感与歌曲生成 | 百炼使用 `BAILIAN_MUSIC_API_KEY` 和 `BAILIAN_MUSIC_WORKSPACE_ID`。音潮备用填写 `YINCHAO_API_KEY`。独立写词与灵感使用 `DEEPSEEK_API_KEY`。详见[音乐配置](song-refine.md) |
| Mureka 局部重唱 | 按 [修歌说明](song-refine.md) 选择站点与对应密钥，确认接口权限和费用。默认提交上限为 0 |
| MV 生成及云端辅助 | 按 [MV 说明](../mv-studio/README.md) 与 [配乐说明](soundtrack.md) 配置自己的服务。默认关闭生成，先检查[预算与调用限制](SAFETY_LIMITS.md) |
| 分轨、语音识别、换声、音源 | [分轨依赖](../music-workbench/requirements-separation.txt)、[离线转写环境及模型校验](caption-delivery.md)，其他模型和素材按各自许可单独准备 |

修改配置后停止并重新启动。只在本机编辑 `.env`，不要把它发给别人，避免把密钥放进前端代码。原有音乐和工程需要独立备份。无需向联机服务上传素材即可完成自检。

## 4. 常见问题

- **端口冲突**　关闭之前启动的那一份，或在根目录 `.env` 修改 `MUSIC_EDITOR_PORT` 、`MUSIC_MV_PORT` 和 `MUSIC_SCORE_PORT`（配乐默认 8626），使用三个不同的空闲端口。以启动器打印的访问地址为准。
- **启动报缺包**　确保没有从另一台机器拷贝 `.venv`。使用新的完整解压目录重新安装。安装依赖需要能访问 Python 包源。
- **音视频无法编码**　使用完整的 FFmpeg，检查包含 libmp3lame、libx264 和 aac，并让 ffmpeg 与 ffprobe 都在 PATH 中。系统工具可通过依赖诊断检查。
- **中文缺字**　为修歌和配乐设置 `OSMANTHUS_LYRIC_FONT`，为 MV 设置 `MV_SUBTITLE_FONT`，填本机支持中文的字体文件绝对路径。
- **查看日志**　启动器日志在 `music-workbench/.local/osmanthus-web/`。只在本机回环地址使用。不要将此开发工作台直接暴露到公网。

## 5. 给二次开发者的扩展测试

日常使用运行第 2 节的自检即可。需要运行乐谱、编配和 MV 的扩展回归时，建议使用一个全新目录和 Python 3.12。扩展测试依赖包含 music21 和 TextGrid，不在基础安装中。请在没有个人素材、密钥或云服务配置的副本中执行。

macOS / Linux 在仓库根目录运行以下命令。

```sh
bash scripts/osmanthus.sh setup
.venv/bin/python -m pip install -r music-workbench/requirements-test.txt
.venv/bin/python -m pip check
.venv/bin/python -X utf8 -m unittest discover -s services/music -p 'test_*.py'
python3 evaluations/check_public.py
node --test tests/*.test.mjs music-workbench/tools/test_osmanthus_share_gateway.mjs
(cd apps/music-studio && node --test test*.mjs ../../services/music/visualizer/test*.mjs)
(cd mv-studio && node --test --test-concurrency=1 test/*.test.mjs)
```

Windows 可在运行 `Setup-Windows.cmd` 后用 `.venv\Scripts\python.exe` 替代 `.venv/bin/python`。执行最后两项时请分别进入括号内的目录，再运行对应的 Node 命令。仓库的 [跨平台检查](https://github.com/oniszczukthommy-wq/Osmanthus/actions/workflows/windows.yml) 在 Windows 和 Linux 上执行自检与选定的回归用例。

真实语音、视觉模型和未公开样本的测试需要额外资源，缺少资源时会明确显示跳过。测试通过只覆盖已运行的用例。用真实编配或打谱功能还需自行准备音源和专用程序，例如 MuseScore、FluidSynth 和 Poppler 的 `pdftoppm`。可用 `PDFTOPPM_BIN` 指定后者的可执行文件。
