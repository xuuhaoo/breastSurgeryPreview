# 隆乳效果预估

**[打开 BreastEnhanceStudio](https://xuuhaoo.github.io/breastSurgeryPreview/)** · [使用指南与限制](docs/README.md) · [PNG 示例](docs/guide/saved.png) · [反馈问题](https://github.com/xuuhaoo/breastSurgeryPreview/issues/new?template=problem.yml)

拖动模型，从同一角度对比术前和植入后的轮廓。打开 **假体透视**，青色区域显示假体的位置和外形。

[![双侧使用 Motiva ERSD-300Q 的示例。左图为术前，右图开启假体透视，侧栏显示围度变化和剖面。](docs/guide/compare.webp)](https://xuuhaoo.github.io/breastSurgeryPreview/)

## 三步试用

1. **术前调整**　选「曲线」，试填上胸围 88 cm、下胸围 75 cm。
2. **选择假体**　选「双侧联动」，输入 `ERSD-300Q` 并按回车。
3. **效果呈现**　调整视角，点「保存 PNG」，按需勾选假体参数、围度变化和贴肤标注。

<a href="docs/guide/measure.webp"><img width="34%" alt="上胸围和下胸围测量线" src="docs/guide/measure.webp"></a>
<a href="docs/guide/choose.webp"><img width="34%" alt="品牌、系列和型号选择" src="docs/guide/choose.webp"></a>
<a href="docs/guide/export.png"><img width="29%" alt="保存 PNG 选项" src="docs/guide/export.png"></a>

点顶部 **方案 → 保存方案** 保存 JSON，下次用 **打开方案** 继续编辑。[报告问题](docs/README.md#反馈问题)时请附上可公开的示例 JSON，说明操作和异常，截图可选。

## 假体尺寸表

点图放大 **Motiva 第一代 Qid** 或 **Mentor CPG 331–333**。在 **选择假体 → 假体图册** 可切换系列、查看产品图和登记。

<a href="docs/guide/motiva-qid.png"><img width="42%" alt="Motiva 第一代 Ergonomix Qid 四种凸度，共 77 款" src="docs/guide/motiva-qid.png"></a>
<a href="docs/guide/mentor-cpg33.png"><img width="55%" alt="Mentor 水滴形 CPG 331、332、333，共 32 款" src="docs/guide/mentor-cpg33.png"></a>

[全部 11 张尺寸表 · 508 款](docs/README.md#全部尺寸表) · [核对数据来源](docs/catalog-sources.md) · [测试与维护](docs/guide/maintenance.md) · [来源与许可](docs/README.md#来源与许可)

## 免责声明

本工具仅用于预览隆乳后可能呈现的外观。预览图、围度变化及其他预估数据均由算法根据输入参数计算得出。

预估结果不代表医学上可以实现，也不保证实际术后效果。手术可行性、假体选择及预期效果，均以医生的专业评估为准。

GitHub Issues 公开可见。请只上传虚拟示例方案和截图，勿提交真实身体数据、个人照片或身份信息。
