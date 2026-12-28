# 局部编配核心

[编配模块](../../services/music/arrangement_authoring.py) 产生音符、指型与声部素材。试听、采纳、混音和撤销由上层工程管理。

## 调用

```python
from arrangement_authoring import AuthoringResources, build_notes, render_part

resources = AuthoringResources(
    root=ROOT,                         # workbench数据根，用于保护原工程
    protected_roots=(source_data_dir,) # 可保护root之外的源工程
)
result = build_notes(
    harmony_segments,
    ordinary_beats_seconds,
    start_seconds,
    end_seconds,
    "piano",                         # 或 "acoustic_guitar"
    vocal_context,
    resources=resources,
)
rendered = render_part(
    result,
    job_directory,
    "light-piano",                    # 简单文件名，不含路径
    sample_rate=44100,
    job_root=job_directory,            # 必填，只允许写入此作业内
    resources=resources,
)
```

`AuthoringResources` 还能显式设置 `soundfont`、`chords_db`、`synth`。和弦数据位于 `services/music/resources/chords-db/guitar.json`。音源与 FluidSynth 沿用 `music-workbench/validation/` 下的[安装位置](../OPTIONAL-ASSETS.md)。`root` 可以是临时测试工作台；改变数据根不会导致默认只读资源跟着指向不存在的临时目录。没有可变的全局配置，同进程不同任务可传各自资源。

输入音符与和声区间是原曲绝对秒；输出WAV和MIDI以选区开始为0秒。MIDI的120 BPM、960 PPQ只是时间序列化时钟，不代表把歌曲改为120 BPM。`rendered.midi_time_encoding`明确记录口径，逐音回读需在1tick内。WAV保持选区的精确帧数。

和声项包含 `start_seconds/end_seconds,label,pitch_classes,root_pc,bass_pc`，可保存 `evidence/uncertainty/roman`。普通拍点必须严格递增。`vocal_context.active_intervals` 是谱面有音符区间，不能冒充原录音绝对静音；缺少上下文时保守减密，不编造句间空档。缺少某段和声时新增声部不跨该空段延音。

返回结构继续为 `notes/voicings/checks/arr_spec/audit`。其中 `arr_spec` 是程序运行计划，不冒称完整mc-workflow规格；隔离目录里的正式ARR-SPEC交接另有逐项豁免。`render_part`新增 `render` 元数据并返回其内容。

## 输出边界与重试

- `job_root`由作业管理器指定，输出必须在其中。拒绝写入workbench的 `data`、`projects`、显式保护目录，以及带 `preparation.json/project.json/additional-tracks.json` 的源工程祖先内。
- 路径解析会检查符号链接逃逸；已有输出文件/符号链接/同名渲染子目录不会被覆盖。失败重试应使用新的作业目录或新的stem，已完成作业应由上层缓存复用。
- 模块只写新的MIDI、声部WAV、逐段渲染文件及结果JSON。原曲基底、整曲长度画布、候选登记、应用/撤销均由上层负责。
- 声部为原试听相同的原始音量，不归一化整曲。调用方沿用冻结策略：同一原曲基底、相同新增part RMS目标、必要时共同降低新层以留余量；不能分别归一化原曲，也不能用限幅器悄悄更改原曲。

## 离线验证

按[扩展回归](../REPRODUCE.md)安装测试依赖，在 `services/music` 运行 `python -m unittest test_arrangement_authoring`。演奏效果需另行准备音源并试听。
