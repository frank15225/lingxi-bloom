# 灵犀花境 · Lingxi Bloom

一朵会回应表情和手势的水彩花。可以直接选择心情观看动画，也可以打开摄像头，用微笑、皱眉和手势与花互动。每种心情配有不同的寄语。

## 在电脑上运行

下载并解压整个仓库，在包含 `index.html` 的目录打开终端。使用 Python 3 启动本地静态服务器。

```sh
python -m http.server 8000 --bind 127.0.0.1
```

用近期桌面版 Chrome 或 Edge 访问 [本地花园](http://127.0.0.1:8000/)。Windows 也可以把命令里的 `python` 换成 `py`。直接双击 HTML 会影响识别模型加载。

1. 先点击四种心情中的一种，体验花瓣动画。网页可独立使用，无需实体装置。
2. 自愿开启摄像头后，先放松眉眼与嘴角，等校准完成。换人时点击「换人校准」。光线、角度和个人表情习惯都会影响结果。
3. 在个人训练区按提示采样，可启用个人分类器。配乐请在播放设置里选择自己的本地音频。
4. 实体花联动需要兼容的控制板固件与浏览器串口授权。连接前先关闭其他占用该串口的程序。[查看固件和接线步骤](hardware/README.md)。

## 动手做一朵实体花

[完整制作指南](hardware/README.md) · [外壳模型与建模源码](hardware/cad/) · [UNO 固件](hardware/firmware/bloom_huajian_uno_lcd_fix/bloom_huajian_uno_lcd_fix.ino) · [主控接线图](hardware/images/uno.svg) · [屏幕接线图](hardware/images/tft.svg)

1. **打印外壳**　下载 [下盒 STL](hardware/cad/Base_X30.stl) 和 [上盖 STL](hardware/cad/Lid.stl)，按毫米原尺寸打印。合盖 160 × 110 × 70 mm，正面左侧为屏线竖孔。六瓣开合器需另备。
2. **接线与上传**　UNO R3 的 D9 控制舵机，D6 接单颗 WS2812B，D2 接 TTP223。ST7789 屏幕按七线图接好后，上传固件并分项测试。
3. **体验联动**　关闭串口监视器，在网页连接 USB 控制板。选择心情或用表情触发花瓣和灯光，轻触叶片即可在同一心情下切换「灵犀寄语」。

![灵犀花境外壳装配与正面尺寸](hardware/images/front.png)

## 数据与隐私

网页在浏览器本地处理摄像头画面，模型从本地静态服务器读取。项目不附带真人样本、个人训练记录或音乐。保存个人模型会在浏览器本地写入参数，共用电脑上使用后请清除。主动导出的 JSON 和 CSV 可能含个人特征和备注，请勿提交到公开仓库。

表情分类是交互线索，无法据此确定人的真实情绪。

## 源码与资源

- `index.html`、`style.css` 和 `assets/` 提供页面、花瓣与字体。
- `app.js` 管理交互、个人校准、分类、寄语、音频选择和串口。
- `vision-worker.js` 在后台执行面部、手部和表情推理。
- `vendor/` 包含 [MediaPipe](https://github.com/google-ai-edge/mediapipe) Tasks Vision 0.10.35、面部与手部模型、[ONNX Runtime Web](https://github.com/microsoft/onnxruntime) 1.17.3 和 [EmotiEffLib](https://github.com/sb-ai-lab/EmotiEffLib) 的 enet_b2_7 模型。无需安装 npm 依赖。

原创网页代码采用 [MIT 许可](LICENSE)。第三方库、模型、字体及引用的文字沿用各自条款，见 [NOTICE.txt](NOTICE.txt) 和 `app.js` 的来源字段。MIT 许可不覆盖这些资源或美术素材。
