# 桂花视频配乐

在 Windows 上使用 Python 3.11+，确保 FFmpeg（含 libx264、AAC）及 ffprobe 已加入 PATH。在本目录执行下列命令，使用主站已装好 NumPy 的虚拟环境时可以跳过安装。

```powershell
python -m pip install -r requirements.txt
python -B server.py
```

打开 http://127.0.0.1:8626/ 。启动前可用 `MUSIC_SCORE_PORT` 自定义配乐端口，用 `MUSIC_EDITOR_PORT` 指定主站端口（默认 8603）。服务只监听本机。

上传 4 至 60 秒的视频或一张静态图片，导入一首配乐即可调整音量、比较版本、对齐转场、替换片段和导出 MP4。没有样片或模型时仍可使用这些功能，草稿会根据画面节奏生成。可选样片文件名为 `sample.mp4`、`station.mp4`，本机官方样音为 `example-score.wav`，仓库不分发这些素材。

## 可选能力

- 场景识别与对白避让需要 ONNX Runtime。安装 `python -m pip install onnxruntime` 后执行 `python -B setup_scene_model.py`，脚本下载并校验 [CLIP](https://huggingface.co/Xenova/clip-vit-base-patch32) 与 [Silero VAD](https://github.com/snakers4/silero-vad/tree/v6.2) 文件。完成后重启服务并重新载入视频。
- 只有云端生成需要火山方舟凭据和可用模型权限。Windows 可执行 `python -B local_key.py` 在当前用户下加密保存凭据，也可由后台进程读取 `ARK_API_KEY`。确认生成会发送参考素材及描述，可能产生费用。不要提交任何凭据、运行环境、模型、用户媒体或测试产物。

## 离线回归

```powershell
python -B qa/check_p0.py --portable
python -B qa/check_p0.py
python -B qa/check_ark_local.py
```

脚本在本目录 qa 下合成测试文件，使用模拟生成结果，测试后清理。第一条强制禁用模型，第二条在安装了 VAD 时使用带 flite 滤镜的 FFmpeg 合成台词，第三条使用随机本机端口验证缓存、并发、防重复提交与下载恢复。测试不代表真实付费模型的生成质量。
