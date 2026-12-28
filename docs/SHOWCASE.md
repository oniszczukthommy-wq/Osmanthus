# 从两句歌词到一个镜头

[返回首页](../README.md)　/　[打开示例说明](../examples/README.md)　/　[下载有声 MP4](https://raw.githubusercontent.com/oniszczukthommy-wq/Osmanthus/main/examples/media/beat-mv.mp4)

这里有两个可以分别复现的练习。先听四小节编曲，再用一首公开样曲对听、剪片。截图来自实际工作台，整条路线不需要模型密钥。

## 01　把歌词交给制作人

> 把耳机分你一半<br>
> 这座城就安静了一半

首页选「创作搭档 → 写词」，把两句歌词交给音乐制作人。先听电钢琴、鼓组和贝斯，再关掉贝斯，听第二遍。点和弦可以单独试听一小节。点「采用编曲」才会修改自定义表单里的速度和配器。

![音乐制作人在 93 BPM 下试听四小节编曲](../examples/media/arrange.png)

这一步在浏览器里合成伴奏。接下来的示例用的是另一首有公开署名的歌。

## 02　对听同一句

双击解压目录下的 `examples/index.html`。在 A 版听到人声时点 B 版，先听音色，再回切确认节奏。B 版多保留了 0.72 秒前奏，试听室会补上这个差值。

[![心跳的声音试听室，原曲和收音机音色对照](media/listen.png)](../examples/README.md)

| 已处理的片段 | 有什么区别 |
| --- | --- |
| [A · 原曲片段](https://raw.githubusercontent.com/oniszczukthommy-wq/Osmanthus/main/examples/media/original.mp3) | 从仓库样曲 2.09 秒处开始，保留原来的频段 |
| [B · 收音机音色](https://raw.githubusercontent.com/oniszczukthommy-wq/Osmanthus/main/examples/media/radio.mp3) | 从 1.37 秒处开始，削弱低频与高频，突出中频 |

试听室只读这两个文件。工作台对真实作品可按同步歌词分别找副歌，时间点不准时允许手动调整；创作者选版后再交接。[听评工作流](ASSISTANTS.md)

## 03　从音乐里找切点

启动本机工作台后，打开 [节拍 MV](http://127.0.0.1:8603/visualizer/beat-mv.html)。导入 [chinese-pop.mp3](../apps/music-studio/assets/style-previews/chinese-pop.mp3)，选「高能片段」、16∶9 和「律动」。

![节拍 MV 中的八个镜头和音乐波形](../examples/media/timeline.png)

这次识别到 **142 BPM**，取了 2.09–15.61 秒，拆成 8 镜。这里显示的是算法对这段音频的估计。若换曲后切点不合适，可调整片段和切镜节奏。

## 04　单独改第 3 镜

点时间线第 3 镜，打开「导演组 → 强化节奏 → 仅这镜」。左边是原画面，右边是提案。选「应用 1 镜」，检查相邻镜头有没有变。还可以直接撤销导演组调整。

![原画面的蓝色行星和提案的霓虹隧道](../examples/media/director.png)

[![应用第 3 镜修改后导出的节拍 MV 片段](../examples/media/preview.gif)](https://raw.githubusercontent.com/oniszczukthommy-wq/Osmanthus/main/examples/media/beat-mv.mp4)

[下载有声版本](https://raw.githubusercontent.com/oniszczukthommy-wq/Osmanthus/main/examples/media/beat-mv.mp4)　·　[查看编排与审片的实现](../agents/README.md)　·　[核对验证范围](../evaluations/README.md)

视频由本地节拍 MV 导出，发布版压缩了分辨率与码率。这次没有调用云端生成或审片。音乐为 Adeline Yeo (HP) 的 [《心跳的声音》](https://freemusicarchive.org/music/adeline-yeo-hp/single/xintiaodeshengyin/)，采用 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)，经节选、淡入淡出、调音、配画与重新编码。
