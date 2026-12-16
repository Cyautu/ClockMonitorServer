# PULSE / 2310 × 1080 横屏系统监控

面向 **2310 × 1080 横屏** 的 Windows 单屏性能面板。CPU、GPU、内存、温度、存储、网络和进程集中在同一屏，重点数值大字号展示，辅助信息降低层级；无需滚动即可看到全部硬件分类。

![PULSE 2310 × 1080 dashboard](docs/preview.png)

## 一屏布局

| 区域 | 主要参数 |
| --- | --- |
| CPU（左上） | 总占用、封装温度、当前频率、封装功耗、60 秒 CPU/GPU/内存趋势、32 线程活动 |
| GPU（上中） | 占用、核心温度、VRAM、功耗/上限、风扇、核心频率、60 秒趋势 |
| 内存（右上） | 占用率、已用/总量、容量段、可用、速度、模块、提交内存 |
| 温度（左下） | CPU 封装/核心最高、GPU 核心/热点、显存、NVMe、主板、ACPI、温度趋势 |
| 存储（下中左） | 所有固定卷的已用容量/总容量、占用条、实时读写、磁盘活动 |
| 网络（下中右） | 下行/上行、会话流量、网卡、链路速率、60 秒流量趋势 |
| 进程（右下） | Top 8 CPU 进程、CPU 占用、内存、相对占用条 |

顶部固定显示系统状态、主机名、局域网地址和时间；底部显示数据刷新间隔、历史窗口和运行时长。

- 目标分辨率 **2310 × 1080**：完整单屏显示，无横向/纵向滚动。
- 更窄或更矮的窗口会自动切换到两列可滚动布局，字号不缩小到不可读。
- 页面最大宽度没有限制，按视口宽度自适应。

## 访问地址

- 局域网（手机/平板/另一台电脑）：**<http://192.168.1.4:8787>**
- 本机：**<http://127.0.0.1:8787>**

服务默认监听 `0.0.0.0:8787`。Windows 防火墙规则 **PULSE Monitor (TCP 8787)** 已安装，仅允许本地子网访问；如被拦截可重新执行：

```powershell
npm run firewall
```

服务没有登录鉴权，请仅在可信局域网中使用，不要映射到公网。

## 温度传感器已安装

CPU 温度现在来自真实的 WMI 传感器，而不是占位值。本机已配置：

1. **PawnIO 2.2.0**：签名内核驱动，已设为自动启动。
2. **LibreHardwareMonitor WMI Provider 1.1.0**：基于 LibreHardwareMonitor 0.9.6 的 headless WMI 提供器，暴露 `root\OpenHardwareMonitor` 的 `Sensor` / `Hardware` 类。

安装位置：`C:\ProgramData\PULSE\Sensors`。Windows 计划任务 **PULSE Sensor Provider** 以最高权限在登录时隐藏启动。PULSE 后端自动读取，无需配置。

当前可读取的通道示例：CPU Package、Core Max、GPU Core、GPU Hotspot、GPU Memory Junction、NVMe、主板。

维护命令：

```powershell
npm run sensors:install     # 安装/修复 PawnIO + WMI 提供器，并注册启动任务
npm run sensors:uninstall   # 移除 WMI 提供器与启动任务；默认保留 PawnIO
```

如卸载时希望一并移除 PawnIO：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File scripts/uninstall-sensor-provider.ps1 -RemovePawnIO
```

> PawnIO 与 WMI 提供器都是第三方组件，许可文件随安装在 `C:\ProgramData\PULSE\Sensors` 中。PawnIO 默认保留，因为 FanControl 等工具可能也在使用它。

## 快速开始

要求：**Windows 10/11**、**Node.js 20+**、NVIDIA 驱动（GPU 字段使用 `nvidia-smi`）。

```powershell
npm start
```

或后台运行：

```powershell
npm run start:background   # 无窗口进程，日志在 logs/
npm run stop               # 停止
```

`npm run open` 会以 **2310 × 1080** 的 Chromium 应用窗口打开监控面板。

### 开机自启（可选）

```powershell
npm run autostart:install
npm run autostart:uninstall
```

传感器提供器已有独立的登录启动任务；此命令只负责 PULSE 网页服务。

## API

| 路径 | 说明 |
| --- | --- |
| `GET /api/snapshot` | 当前完整快照 |
| `GET /api/history?limit=180` | 最近最多 180 个历史点 |
| `GET /api/stream` | SSE 实时数据流（`telemetry` / `system` / `shutdown`） |
| `GET /api/health` | 服务健康状态与采样信息 |
| `GET /api/system` | 慢变硬件描述 |

默认监听 `0.0.0.0:8787`。只允许本机访问：

```powershell
$env:HOST = '127.0.0.1'; $env:PORT = 8787; npm start
```

## 目录

```text
ClockMonitorServer/
├─ server.js                         # HTTP / SSE / 静态资源
├─ lib/
│  ├─ sampler.js                     # 1s 快速采样、8s 慢采样、历史窗口
│  └─ sensors.ps1                    # PowerShell/CIM 与 WMI 传感器枚举
├─ public/
│  ├─ index.html                     # 单屏横屏仪表盘
│  ├─ styles.css                     # 2310×1080 布局与响应式回退
│  ├─ app.js                         # SSE、图表、状态渲染
│  └─ favicon.svg
├─ scripts/
│  ├─ install-sensor-provider.ps1    # 安装/修复 PawnIO + WMI 提供器
│  ├─ uninstall-sensor-provider.ps1
│  ├─ start-background.js
│  ├─ stop-background.ps1
│  ├─ open-dashboard.ps1
│  ├─ allow-lan-firewall.ps1
│  └─ install-autostart.ps1
└─ docs/preview.png
```

## 配置

| 环境变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `8787` | HTTP 端口 |
| `HOST` | `0.0.0.0` | 监听地址；`127.0.0.1` 仅本机 |

CPU/GPU/内存占用每 1 秒更新；温度、功耗、网络和进程等详情每 8 秒更新。

## 常见问题

- **手机打不开**：确认手机与主机在同一局域网、访问端口 8787，并已启用防火墙规则。
- **CPU 温度显示 `--`**：检查计划任务 **PULSE Sensor Provider** 是否运行，或执行 `npm run sensors:install`。
- **GPU 显示 `--`**：确认 `nvidia-smi` 在 PATH 中；当前没有 AMD/Intel GPU 数据路径。
- **页面没有铺满屏幕**：目标设计分辨率为 2310 × 1080；更小窗口会进入清晰优先的滚动布局。
- **局域网 IP 变化**：顶部 LAN 标签会显示服务端检测到的当前地址。

## License

仅限个人使用；第三方硬件接口和驱动的可用性取决于 Windows、驱动版本及传感器提供器。
