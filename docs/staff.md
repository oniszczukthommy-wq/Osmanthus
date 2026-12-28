# 把音频转成五线谱

在创作首页选 **音频转谱**，窄屏时在右上角的导航菜单里。也可以在 **我的作品** 的歌曲菜单里点 **转为五线谱**。选一首作品或拖入文件，选声部后点 **生成五线谱**。不用输入歌词。

| 声部 | 适合素材 | 谱面 |
| --- | --- | --- |
| 主唱旋律 | 流行歌曲、清唱 | 优先用已有的独立人声，否则在本机分离人声后提取单旋律 |
| 单声部旋律 | 哼唱、笛子、单音吉他 | 从录音中追踪一条旋律 |
| 钢琴复音 | 独奏、钢琴和弦 | 保留同时按下的音，用高音谱表与低音谱表排版 |

支持 MP3、WAV、M4A、FLAC、AAC、OGG、Opus。文件上限 150 MB，音频长度 1 秒至 10 分钟。每次选一个文件，多个任务依次执行，关掉转谱面板后仍可在 **我的谱库** 查看进度。

速度留空时自动估算，也可填写 40–220 BPM。拍号默认 4/4，可选 3/4 和 6/8。速度框以四分音符计，6/8 谱面按附点四分音符标记演奏速度。移调范围为上下各 12 个半音。点 **调整** 重做会保留原谱，相同音源和模式可复用识别结果。

点击小节即可试听。切换原曲和钢琴时播放位置保持一致。钢琴播放的是转出的音符，原曲保留录音原调。打开 **跟谱** 可自动滚动翻页。导出 PDF 用来打印，MusicXML 可到制谱软件中修订，MIDI 可导入音乐制作软件。

音高、调性和节拍均为估算。变速、滑音、和声重叠或多乐器混音时可能有错音、漏音或时值误差。钢琴模式会根据音区和和弦间距分配两行谱表，无法推断实际指法，完整乐队混音也不会自动还原为每件乐器的分谱。需要逐字唱词时，原有的工程演唱谱入口仍可使用。

## 安装

先按仓库说明安装桂花与 FFmpeg，确认 FFmpeg 可以编码 libmp3lame。转谱使用独立的 Python 3.12 环境。在仓库根目录运行一次。Windows 可将 `python3.12` 换为 `py -3.12`。

```sh
python3.12 music-workbench/tools/setup_staff.py
python3.12 music-workbench/tools/setup_staff.py --check
```

安装会联网下载依赖与两个 ONNX 文件并校验模型 SHA-256。已准备好 `nmp.onnx` 和 `UVR-MDX-NET-Inst_HQ_3.onnx` 时，可在安装命令后加 `--from-dir <目录>`。`--models-only` 仅配置模型。第三方软件与模型的说明见 [THIRD_PARTY_NOTICES.md](../THIRD_PARTY_NOTICES.md)。

默认转谱解释器在 `music-workbench/.local/staff-env`，模型在 `music-workbench/.local/staff-models`。可以通过环境变量 `OSMANTHUS_STAFF_PYTHON` 和 `OSMANTHUS_STAFF_MODELS` 分别指定其他解释器路径和模型目录。若电脑缺少中文字体，可将 `MUSIC_SCORE_FONT` 指向本地中文字体文件。

## 数据与验证

安装完成后，转谱任务在运行桂花的机器上执行，不需要音乐生成 API。源音频副本、分析缓存、谱面和试听文件保存在 `music-workbench/validation/track-edit-e2e-20261024/.local/staff-jobs/`。此目录不进入 Git。原工程音频不变。本机工作台的谱库对同一工作台的访问者可见。

在工作台网址后加 `#staff` 可直达新建转谱，`#staff/library` 打开谱库，`#staff/<任务编号>` 打开本机已有的谱面。链接本身不会提交转谱。

在 `services/music` 中用主环境运行 `python -m unittest test_staff_jobs`，再到 `services/transcription` 用转谱环境运行 `python -m unittest test_staff_pipeline test_staff_harmonics test_staff_engrave`。测试使用本地合成音频，覆盖单声部音高、复音和弦、移调、谱面分页、小节定位、队列恢复、导出与路径检查。

## 识别与工程实现

主唱分离与音符识别复用 UVR 和 Basic Pitch 的预训练权重。仓库提供[音频分析和音符筛选](../services/transcription/staff_transcribe.py)、[节奏与时值处理](../services/transcription/staff_rhythm.py)、[记谱与排版](../services/transcription/staff_engrave.py)以及[任务管理与版本复用](../services/music/staff_jobs.py)。

输出是可试听、可修订的谱面初稿。混响、和声、密集伴奏、自由速度都会影响结果。单声部模式只取一条旋律，钢琴模式也无法保证还原复杂混音里的每件乐器。建议先检查节拍、连音与小节边界，再用 MusicXML 继续校订。
