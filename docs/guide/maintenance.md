# 逐款审核与维护

[使用指南](../README.md) · [站立位模型与公式](../standing-model.md) · [组织研究依据](../tissue-evidence.md) · [目录数据核对](../catalog-sources.md)

## 查看结果

- [站立位逐款审核](https://xuuhaoo.github.io/breastSurgeryPreview/review/)支持按型号、系列、形状、底宽和状态筛选，最多同时比较四款。点型号进入三维核对页。标准方案使用曲线体型、双侧同款、覆盖 20 mm、支撑和预张力各 50%，腔隙随底盘。切换型号不改个人方案。
- [原受限 68 款复核](https://xuuhaoo.github.io/breastSurgeryPreview/review/recheck.html)保留原图、修正后结果和[分侧 CSV](../recheck.csv)。其中 63 款受旧迭代限制，4 款与原固定区冲突，1 款仅与外缘检查带冲突。默认体型 508 款和附加宽体型 68 款均通过复核。检查条件和算法边界见[自动审核与回归](../standing-model.md#自动审核与回归)。
- 离线时分别打开 `review/index.html` 和 `review/recheck.html`。可直接查阅[术前轮廓](../contours.png)、[受载轮廓](../diffusion.png)、[分侧条件](../tissue-extremes.png)、[同容量](../review.png)和[同底宽](../review-115.png)对照图。

**自动审核与人工确认分别记录。** 原六款已解除锁定，[历史记录](../previous-review.json)仅供对照。全目录页可导出筛选结果。三维核对页将人工决定、意见和网格快照保存在本机 IndexedDB。清理浏览器数据前先导出核对记录。记录包含型号、决定、意见和版本校验值，不含网格或个人方案。

## 复算与验证

日常使用无需开发环境。复算请在仓库根目录使用 Node.js 22 或以上版本和本机 Chrome。先运行 `npm ci --ignore-scripts`，然后按需运行 `npm run 脚本名`。

| npm 脚本 | 检查范围 |
| --- | --- |
| `test:contours` | 组织扩散、下缘、弧顶、轮廓反例与指定视角 |
| `test:watch` | 开发时监听文件，保存后重跑轮廓检查，按 Ctrl+C 退出 |
| `test:rim` | 508 款各查 0、2、5、10 mm 底宽差，另查较深隆起体型的全目录和 5 个邻近尺寸 |
| `test:commit` | 控制网格、分侧输入、单侧隔离、声明确认与变更、浏览器交互、原 68 款复核 |
| `test:surfaces` | 508 组双侧、68 组宽体型和 1,016 组单侧的显示网格 |
| `test:variations` | 5,080 组左右交换的覆盖与支撑、张力、腔隙、分散程度和组织类型 |

`npm test` 依次运行 `test:commit` 和 `test:surfaces`。显示网格每组按 648 个方向取样，另核对 13 个特定机位。测试不会写入审核基准。分侧输入先与相同条件的无假体网格比较，避免将支撑或厚度引起的术前变化算作植入变化。

**本机钩子按需启用。** 先用 `git config --get core.hooksPath` 查看现有配置。`npm run hooks` 会把本仓库配置指向 [`.githooks`](../../.githooks)。提交前检查暂存树，向 `main` 推送前检查待推送树。若同一棵树已通过提交检查，推送时只运行 `test:surfaces`。

**GitHub 回测需手动启动。** 在 [Actions → Preview regression](https://github.com/xuuhaoo/breastSurgeryPreview/actions/workflows/check.yml) 点 **Run workflow**。[工作流](../../.github/workflows/check.yml) 只配置了 `workflow_dispatch`。推送和拉取请求都不会触发该回测，Pages 独立发布。

### 重画与更新基准

下面的命令只把结果写入临时工作目录。更改渲染算法或审核判据后，请使用新的工作目录全量复测。

```sh
work=$(mktemp -d)
node tests/contours.cjs "$work/before.png"
node tests/loaded.cjs "$work/loaded.png"
node tests/preview.cjs "$work/views"
node tools/review-sheet.cjs "$work/300.png"
node tools/review-sheet.cjs "$work/115.png" ERSM-245Q ERSD-300Q ERSF-355Q ERSC-440Q
JOBS=3 node tools/audit-surfaces.cjs "$work/audit"
```

仅复测单个型号时，可在 `audit-surfaces.cjs` 的目录参数后追加完整型号。更新基准时，工作目录必须包含其余型号的完整记录。

1. 核对网格、图片与变化原因。运行 `node tools/publish-audit.cjs "$work/audit"` 会重写 [自动审核记录](../../assets/review/audit.js) 和 [预览图](../previews)。已有型号发生变化时，在命令后逐一追加复核过的型号。工具会拒绝更新未指定的变更和仍锁定的型号。
2. 运行 `node tools/recheck.cjs --check`。若确认需要更新原 68 款记录，用 `node tools/recheck.cjs --write` 写入 [复核数据](../../assets/review/recheck.js)，从复核页重新导出 CSV，再运行测试。
3. 只在明确需要发布人工确认时，运行 `node tools/lock-review.cjs 核对记录.json`。工具按型号复算并核对版本，只写入已确认且匹配的 [锁定快照](../../assets/review/confirmed.js)。它不会替换旧锁或把待调整记录转成确认。

### 代码入口

| 任务 | 文件 |
| --- | --- |
| 免责声明和本机确认记录 | [consent.js](../../consent/consent.js)、[consent.css](../../consent/consent.css)、[跨页面回归](../../tests/consent.cjs) |
| 编辑面板、相机、三维渲染和 OBJ | [index.html](../../index.html)、[style.css](../../editor/style.css)、[app.js](../../editor/app.js) |
| 型号和图册、PNG | [catalog.js](../../assets/catalog/catalog.js)、[size-chart.js](../../catalog/size-chart.js)、[png-export.js](../../export/png-export.js) |
| 围度拟合、胸壁、组织、腔隙和轮廓 | [geometry.js](../../model/geometry.js)、[mechanics.js](../../model/mechanics.js)、[tissue.js](../../model/tissue.js)、[contact.js](../../model/contact.js)、[型号参数](../../assets/model/implant-tuning.js) |
| 核对记录、筛选和历史复核 | [review.js](../../review/review.js)、[audit.js](../../review/audit.js)、[recheck.js](../../review/recheck.js) |
| 网格、截面和包覆测试 | [tests](../../tests)、[复核工具](../../tools) |

围度和 OBJ 使用控制网格。浏览器绘制实体时还会细分胸部网格、平滑法线和计算阴影。显示细节不回写围度。逐款数据的 `sizes` 每行依次保存完整型号、容量、底宽、高度、凸度、UDI 详情键和产品标识。

### 重建离线数据

**形态权重。** [训练脚本](../../tools/train-shape.py)使用合成曲面，参考 [RBSM](https://arxiv.org/abs/2107.13463) 和 [iRBSM](https://arxiv.org/abs/2412.13244)，未使用两者的扫描或权重。脚本对 2,048 个曲面各采样 768 个方向，提取四个主成分，训练隐式曲面修正，并另取 32,768 个点验证半径误差。可在 Python 3.11 与 PyTorch 2.9.1 环境运行 `python3 tools/train-shape.py`，通过检查后覆盖 [shape.js](../../assets/model/shape.js)。合成样本误差不能换算为临床精度。

**形变数据。** [生成脚本](../../tools/build-febio.cjs)使用 FEBio 4.13。将 `febio4` 加入 PATH，或以 `FEBIO_BIN` 指定绝对路径。自定义线性求解器时用 `FEBIO_CONFIG` 指向配置文件。单独指定型号时只写工作目录，全目录通过后会覆盖 [febio.js](../../assets/model/febio.js)。

```sh
work=$(mktemp -d)
JOBS=4 node tools/build-febio.cjs "$work/sample" ERSF-500Q 334-1203
JOBS=6 node tools/build-febio.cjs "$work/full"
node --test tests/*.test.cjs
```

对称半模型先施加重力，再维持重力并加载接触面。每个工况含 392 个八节点组织单元。三种体积材料弹性模量取 6、11、18 kPa，外层厚 1.5 mm、弹性模量 38 kPa，初始厚度取 8、20、48、74、100 mm。它们用于离线取样，不能从个人围度推断。

508 款对应 406 组形状，另有一组单独加载重力，合计 6,105 次求解。检查收敛、积分点方向、体积变化、间隙和压缩响应后，脚本写出 `report.json`。网页按厚度和支撑插值，读取 120 个表面节点相对重力解的增量。0.05 mm 仅表示位移存储步长。
