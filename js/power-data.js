/* RigDeck — power data for the community gear library.
 *
 * V1.72 basis (user decision): published manufacturer figures are used when
 * available AND every device may show a *reference estimate* instead of a
 * blank. Both are editable: typing a value in the inspector (or in the
 * editable equipment list) flips the source to 'user', which always wins.
 *
 *   kind 'datasheet'          -> verified manufacturer spec, url kept
 *   kind 'category_estimate'  -> reference estimate from the same product
 *                                family's published range; NOT an official
 *                                figure for that exact SKU. note says so.
 *   kind 'unknown'            -> passive accessory / no usable signal
 *   kind 'user'               -> typed by the user, highest priority
 *
 * Blackmagic Design figures below were read from the official Tech Specs
 * pages on 2026-11-15; ranges are quoted at the upper bound for power
 * budgeting (e.g. Studio Camera 4K Pro G2 "26-40 W" -> 40 W).
 *
 * V1.77 (user decision: "扩大官方核对 + 分类估算"): added another round of
 * manufacturer cross-checks (ATEM Constellation 8K / control panels, Shure
 * ULXD4Q) and broadened the reference-estimate rules to cover the equipment
 * categories that used to fall through to "unknown". Every added value is
 * still kind='category_estimate' (never an official claim), carries a note
 * saying so, and remains editable in the inspector / equipment list. Passive
 * accessories are still excluded by PASSIVE.
 */
(function (global) {
  'use strict';

  const ATEM_MINI = 'https://www.blackmagicdesign.com/se/products/atemmini/techspecs';
  const ATEM_SDI = 'https://www.blackmagicdesign.com/products/atemsdi/techspecs';
  const ATEM_TV = 'https://www.blackmagicdesign.com/products/atemtelevisionstudio/techspecs';
  const ATEM_CONST = 'https://www.blackmagicdesign.com/products/atemconstellation/techspecs';
  const ATEM_8K = 'https://www.blackmagicdesign.com/products/atemconstellation8k/techspecs';
  const ATEM_PANEL = 'https://www.blackmagicdesign.com/it/products/atemconstellation8k/techspecs/W-ABP-08';
  const HYPERDECK = 'https://www.blackmagicdesign.com/products/hyperdeckstudio/techspecs';
  const STUDIO_CAM = 'https://www.blackmagicdesign.com/products/blackmagicstudiocamera/techspecs';
  const SHURE_ULXD = 'https://pubs.shure.com/file/259380';
  const PANASONIC_PTZ = 'https://ap.connect.panasonic.com/node/1644';

  const VERIFIED = [
    {
      id: 'sony-hdc2500', label: 'Sony HDC-2500', watts: 84,
      re: /hdc[-\s]?2500/i, maker: /sony/i,
      url: 'https://pro.sony/en_GA/pdf/hdc-2500',
      note: 'Sony 官方规格：12 V DC / 7 A (max) = 84 W（机身侧，最大）'
    },
    {
      id: 'sony-hdc2000', label: 'Sony HDC-2000', watts: 120,
      re: /hdc[-\s]?2000/i, maker: /sony/i,
      url: 'https://assets.pro.sony.eu/Web/supportcontent/HDC2000Series.pdf',
      note: 'Sony 官方规格：12 V DC / 10 A (max) = 120 W'
    },
    {
      id: 'atem-mini-pro', label: 'Blackmagic ATEM Mini Pro', watts: 30,
      re: /atem\s*mini\s*pro/i, maker: /blackmagic|atem|bmd/i,
      exact: /^(?:blackmagic\s+)?atem\s*mini\s*pro(?:\s*\(hdmi\))?$/i,
      url: ATEM_MINI, note: 'Blackmagic 官方技术规格：Power Usage 30 W'
    },
    {
      id: 'atem-mini', label: 'Blackmagic ATEM Mini', watts: 36,
      re: /atem\s*mini(?!\s*pro)/i, maker: /blackmagic|atem|bmd/i,
      exact: /^(?:blackmagic\s+)?atem\s*mini$/i,
      url: 'https://www.blackmagicdesign.com/it/products/atemmini/techspecs/W-ABP-12',
      note: 'Blackmagic 官方技术规格：Consumo energetico 36 W'
    },
    {
      id: 'shure-ulxd4d', label: 'Shure ULXD4D', watts: 62,
      re: /ulxd4d|ulx-?d4d/i, maker: /shure/i,
      url: 'https://pubs.shure.com/file/259380',
      note: 'Shure 官方规格：100-240 V AC / 0.26 A max，按 240 V 计约 62 W（最大）'
    },
    {
      id: 'shure-ulxd4', label: 'Shure ULXD4', watts: 9,
      re: /ulxd4(?!d|q)|ulx-?d4(?!d|q)/i, maker: /shure/i,
      url: 'https://pubs.shure.com/file/259380',
      note: 'Shure 官方规格：15 V DC / 0.6 A = 9 W（单通道接收机）'
    },
    {
      id: 'panasonic-awue150', label: 'Panasonic AW-UE150', watts: 48,
      re: /aw[-\s]?ue150/i, maker: /panasonic/i,
      url: 'https://ap.connect.panasonic.com/node/1644',
      note: 'Panasonic 官方规格：12 V DC / 4.0 A = 48 W'
    },
    {
      id: 'sony-pvm-a250', label: 'Sony PVM-A250', watts: 80,
      re: /pvm[-\s]?a250/i, maker: /sony/i,
      url: 'https://pro.sony/s3/cms-static-content/operation-manual/4488667111.pdf',
      note: 'Sony 官方手册：平均功耗约 80 W（最大 115 W）'
    },
    {
      id: 'sony-pvm-a170', label: 'Sony PVM-A170', watts: 60,
      re: /pvm[-\s]?a170/i, maker: /sony/i,
      url: 'https://pro.sony/s3/cms-static-content/operation-manual/4488667111.pdf',
      note: 'Sony 官方手册：平均功耗约 60 W（最大 75 W）'
    },
    {
      id: 'sony-pvm-2541a', label: 'Sony PVM-2541A', watts: 88,
      re: /pvm[-\s]?2541a\b/i, maker: /sony/i,
      url: 'https://pro.sony/en_CZ/pdf/pvm-2541a',
      note: 'Sony 官方规格：平均功耗约 88 W（最大 130 W）'
    },
    {
      id: 'sony-uwp-d21', label: 'Sony UWP-D21 / UTX-B40 / URX-P40', watts: 1,
      re: /uwp[-\s]?d21|utx[-\s]?b40|urx[-\s]?p40/i, maker: /sony/i,
      url: 'https://pro.sony/en_PT/pdf/products/broadcastaudiouwpdseriesmicpackages/uwp-d21',
      note: 'Sony 官方规格：DC 3 V 两节 AA / USB 5 V 供电，约 1 W（电池设备，标称参考值）'
    },

    /* ---------- Blackmagic Design, official Tech Specs (2026-11-15) ------- */

    { id: 'bmd-atem-mini-pro-iso', label: 'Blackmagic ATEM Mini Pro ISO', watts: 36,
      re: /atem\s*mini\s*pro\s*iso/i, maker: /blackmagic|atem|bmd/i,
      exact: /^(?:blackmagic\s+)?atem\s*mini\s*pro\s*iso$/i,
      url: ATEM_MINI, note: 'Blackmagic 官方技术规格：Power Usage 36 W' },
    { id: 'bmd-atem-mini-extreme', label: 'Blackmagic ATEM Mini Extreme', watts: 36,
      re: /atem\s*mini\s*extreme/i, maker: /blackmagic|atem|bmd/i,
      exact: /^(?:blackmagic\s+)?atem\s*mini\s*extreme$/i,
      url: ATEM_MINI, note: 'Blackmagic 官方技术规格：Power Usage 36 W' },
    { id: 'bmd-atem-mini-extreme-iso-g2', label: 'Blackmagic ATEM Mini Extreme ISO G2', watts: 120,
      re: /atem\s*mini\s*extreme\s*iso\s*g2/i, maker: /blackmagic|atem|bmd/i,
      exact: /^(?:blackmagic\s+)?atem\s*mini\s*extreme\s*iso\s*g2$/i,
      url: ATEM_MINI, note: 'Blackmagic 官方技术规格：Power Usage 120 W max' },
    { id: 'bmd-atem-sdi', label: 'Blackmagic ATEM SDI', watts: 18,
      re: /atem\s*sdi$/i, maker: /blackmagic|atem|bmd/i,
      exact: /^(?:blackmagic\s+)?atem\s*sdi$/i,
      url: ATEM_SDI, note: 'Blackmagic 官方技术规格：Power Usage 18 W' },
    { id: 'bmd-atem-sdi-pro-iso', label: 'Blackmagic ATEM SDI Pro ISO', watts: 36,
      re: /atem\s*sdi\s*pro\s*iso/i, maker: /blackmagic|atem|bmd/i,
      exact: /^(?:blackmagic\s+)?atem\s*sdi\s*pro\s*iso$/i,
      url: ATEM_SDI, note: 'Blackmagic 官方技术规格：Power Usage 36 W' },
    { id: 'bmd-atem-sdi-extreme-iso', label: 'Blackmagic ATEM SDI Extreme ISO', watts: 36,
      re: /atem\s*sdi\s*extreme\s*iso/i, maker: /blackmagic|atem|bmd/i,
      exact: /^(?:blackmagic\s+)?atem\s*sdi\s*extreme\s*iso$/i,
      url: ATEM_SDI, note: 'Blackmagic 官方技术规格：Power Usage 36 W' },
    { id: 'bmd-atem-tv-hd8', label: 'Blackmagic ATEM Television Studio HD8', watts: 100,
      re: /atem\s*television\s*studio\s*hd8/i, maker: /blackmagic|atem|bmd/i,
      url: ATEM_TV, note: 'Blackmagic 官方技术规格：HD8 / HD8 ISO Power Usage 100 W max' },
    { id: 'bmd-atem-tv-4k8', label: 'Blackmagic ATEM Television Studio 4K8', watts: 120,
      re: /atem\s*television\s*studio\s*4k8/i, maker: /blackmagic|atem|bmd/i,
      url: ATEM_TV, note: 'Blackmagic 官方技术规格：4K8 Power Usage 120 W' },
    { id: 'bmd-constellation-1me-hd', label: 'Blackmagic ATEM 1 M/E Constellation HD', watts: 36,
      re: /atem\s*1\s*m\/?e\s*constellation\s*hd/i, maker: /blackmagic|atem|bmd/i,
      url: ATEM_CONST, note: 'Blackmagic 官方技术规格：Power Usage 36 W' },
    { id: 'bmd-constellation-2me-4k', label: 'Blackmagic ATEM 2 M/E Constellation 4K', watts: 140,
      re: /atem\s*2\s*m\/?e\s*constellation\s*4k/i, maker: /blackmagic|atem|bmd/i,
      url: ATEM_CONST, note: 'Blackmagic 官方技术规格：Power Usage 140 W' },
    { id: 'bmd-constellation-4me-4k', label: 'Blackmagic ATEM 4 M/E Constellation 4K', watts: 255,
      re: /atem\s*4\s*m\/?e\s*constellation\s*4k/i, maker: /blackmagic|atem|bmd/i,
      url: ATEM_CONST, note: 'Blackmagic 官方技术规格：Power Usage 255 W' },
    { id: 'bmd-hyperdeck-hd-mini', label: 'Blackmagic HyperDeck Studio HD Mini', watts: 50,
      re: /hyperdeck\s*studio\s*hd\s*mini/i, maker: /blackmagic|bmd/i,
      url: HYPERDECK, note: 'Blackmagic 官方技术规格：Power Usage 50 W max' },
    { id: 'bmd-hyperdeck-100w', label: 'Blackmagic HyperDeck Studio HD Plus / Pro / 4K Pro', watts: 100,
      re: /hyperdeck\s*studio\s*(hd\s*(?:plus|pro)|4k\s*pro)/i, maker: /blackmagic|bmd/i,
      url: HYPERDECK, note: 'Blackmagic 官方技术规格：Power Usage 100 W max' },
    { id: 'bmd-studio-camera-4k-plus-g2', label: 'Blackmagic Studio Camera 4K Plus G2', watts: 22,
      re: /studio\s*camera\s*4k\s*plus\s*g2/i, maker: /blackmagic|bmd/i,
      url: STUDIO_CAM, note: 'Blackmagic 官方技术规格：Power Usage 15–22 W（取上限）' },
    { id: 'bmd-studio-camera-4k-pro-g2', label: 'Blackmagic Studio Camera 4K Pro G2', watts: 40,
      re: /studio\s*camera\s*4k\s*pro\s*g2/i, maker: /blackmagic|bmd/i,
      url: STUDIO_CAM, note: 'Blackmagic 官方技术规格：Power Usage 26–40 W DC（取上限）' },
    { id: 'bmd-studio-camera-6k-pro', label: 'Blackmagic Studio Camera 6K Pro', watts: 52,
      re: /studio\s*camera\s*6k\s*pro/i, maker: /blackmagic|bmd/i,
      exact: /^(?:blackmagic\s+)?studio\s*camera\s*6k\s*pro$/i,
      url: STUDIO_CAM, note: 'Blackmagic 官方技术规格：Power Usage 32–52 W DC（取上限）' },
    { id: 'bmd-studio-converter', label: 'Blackmagic Studio Converter', watts: 40,
      re: /^blackmagic\s+studio\s*converter/i, maker: /blackmagic|bmd/i,
      url: STUDIO_CAM, note: 'Blackmagic 官方技术规格：Power Usage 40 W max（不含摄像机）' },
    { id: 'bmd-atem-streaming-bridge', label: 'Blackmagic ATEM Streaming Bridge', watts: 6,
      re: /atem\s*streaming\s*bridge/i, maker: /blackmagic|atem|bmd/i,
      url: STUDIO_CAM, note: 'Blackmagic 官方技术规格：Power Consumption 6 W max' },

    /* ---------- V1.77: additional manufacturer cross-checks (2026-11-18) -- */

    { id: 'bmd-constellation-8k', label: 'Blackmagic ATEM Constellation 8K', watts: 300,
      re: /atem\s*constellation\s*8k/i, maker: /black\s*magic|blackmagic|atem|bmd/i,
      url: ATEM_8K, note: 'Blackmagic 官方技术规格：Power Usage 300 W（2× 内置冗余电源）' },
    { id: 'bmd-atem-camera-control-panel', label: 'Blackmagic ATEM Camera Control Panel', watts: 30,
      re: /atem\s*camera\s*control\s*panel/i, maker: /black\s*magic|blackmagic|atem|bmd/i,
      url: ATEM_PANEL, note: 'Blackmagic 官方技术规格：Consumo energetico 30 W' },
    { id: 'bmd-atem-micro-camera-panel', label: 'Blackmagic ATEM Micro Camera Panel', watts: 4,
      re: /atem\s*micro\s*(?:camera\s*)?panel/i, maker: /black\s*magic|blackmagic|atem|bmd/i,
      url: ATEM_PANEL, note: 'Blackmagic 官方技术规格：Power Usage 4 W max（内置电池 / USB-C 供电）' },
    { id: 'shure-ulxd4q', label: 'Shure ULXD4Q', watts: 77,
      re: /ulxd4q|ulx-?d4q/i, maker: /shure/i,
      url: SHURE_ULXD, note: 'Shure 官方规格：100–240 V AC / 0.32 A max，按 240 V 计约 77 W（最大）' }
  ];

  /* ---------- reference estimates (editable, never labelled as official) --- */

  /* Passive accessories must stay "unknown": guessing 30 W for a tripod or
     an SDI cable would silently corrupt power budgeting. */
  const PASSIVE = /tripod|flexable|cable|wire|connector|adapter|plate\b|mount|bracket|\bstand\b|case\b|bag\b|battery|power supply|\bpsu\b|rack\b|shelf|screw|hinge|filter\b|matte box|hood\b|\bcap\b|lens\b|remote|patch panel|splitter|bulkhead|dda|extender cord/i;

  const ESTIMATES = [
    { id: 'est-atem', label: '切换台参考估算', watts: 36, re: /\batem\b|vision\s*mixer|switcher/i, basis: ATEM_MINI,
      note: '参考估算（非官方标称值）：依据 ATEM Mini 系列官方 18–36 W 区间取 36 W' },
    { id: 'est-hyperdeck', label: '录机参考估算', watts: 60, re: /hyperdeck|recorder/i, basis: HYPERDECK,
      note: '参考估算（非官方标称值）：依据 HyperDeck Studio 官方 50–100 W 区间取 60 W' },
    { id: 'est-studio-camera', label: '演播摄像机参考估算', watts: 30, re: /studio\s*camera|micro\s*studio/i, basis: STUDIO_CAM,
      note: '参考估算（非官方标称值）：依据 Studio Camera 官方 15–40 W 区间取 30 W' },
    { id: 'est-ursa', label: 'URSA 摄影机参考估算', watts: 45, re: /\bursa\b/i, basis: STUDIO_CAM,
      note: '参考估算（非官方标称值）：依据 Blackmagic 摄影机官方功耗区间取 45 W' },
    { id: 'est-pocket', label: '口袋摄影机参考估算', watts: 20, re: /bmpcc|pocket\s*cinema|pyxis|cinema\s*camera/i, basis: STUDIO_CAM,
      note: '参考估算（非官方标称值）：电池供电小型摄影机取 20 W' },
    { id: 'est-video-assist', label: '监视记录仪参考估算', watts: 15, re: /video\s*assist/i, basis: STUDIO_CAM,
      note: '参考估算（非官方标称值）：12 V 外供监视记录仪取 15 W' },
    { id: 'est-smartview', label: '监视器参考估算', watts: 25, re: /smart\s*view|smartview|monitor/i, basis: STUDIO_CAM,
      note: '参考估算（非官方标称值）：SDI 监视器取 25 W' },
    { id: 'est-web-presenter', label: '推流编码器参考估算', watts: 15, re: /web\s*presenter|streaming\s*encoder|streaming\s*bridge/i, basis: STUDIO_CAM,
      note: '参考估算（非官方标称值）：依据 ATEM Streaming Bridge 官方 6 W 取 15 W' },
    { id: 'est-videohub', label: '矩阵参考估算', watts: 60, re: /videohub|video\s*router|matrix/i, basis: ATEM_CONST,
      note: '参考估算（非官方标称值）：SDI 矩阵取 60 W' },
    { id: 'est-teranex', label: '格式转换器参考估算', watts: 40, re: /teranex/i, basis: ATEM_CONST,
      note: '参考估算（非官方标称值）：Teranex 机架式转换器取 40 W' },
    { id: 'est-mini-converter', label: '微型转换器参考估算', watts: 8, re: /mini\s*converter|micro\s*converter/i, basis: ATEM_SDI,
      note: '参考估算（非官方标称值）：USB/12 V 供电微型转换器取 8 W' },
    { id: 'est-converter', label: '转换器参考估算', watts: 12, re: /converter/i, basis: ATEM_SDI,
      note: '参考估算（非官方标称值）：通用信号转换器取 12 W' },
    { id: 'est-projector', label: '投影机参考估算', watts: 200, re: /projector/i, basis: STUDIO_CAM,
      note: '参考估算（非官方标称值）：工程投影机取 200 W' },
    { id: 'est-computer', label: '工作站参考估算', watts: 150, re: /\bpc\b|laptop|computer|server|vmix|workstation/i, basis: ATEM_CONST,
      note: '参考估算（非官方标称值）：导播工作站取 150 W' },
    { id: 'est-lighting', label: '灯具参考估算', watts: 100, re: /\blight(?:ing)?\b|led\s*panel/i, basis: STUDIO_CAM,
      note: '参考估算（非官方标称值）：LED 影视灯取 100 W' },
    { id: 'est-network', label: '网络设备参考估算', watts: 30, re: /network\s*switch|router|\bswitch\b/i, basis: ATEM_CONST,
      note: '参考估算（非官方标称值）：网络交换机取 30 W' },
    { id: 'est-audio', label: '音频设备参考估算', watts: 15, re: /\bmixer\b|receiver|transmitter|amplifier|audio\s*console/i, basis: STUDIO_CAM,
      note: '参考估算（非官方标称值）：调音台 / 无线接收机取 15 W' },
    { id: 'est-camera', label: '摄像机参考估算', watts: 25, re: /\bcamera\b/i, basis: STUDIO_CAM,
      note: '参考估算（非官方标称值）：通用摄像机取 25 W' },

    /* ---------- V1.77: broadened category coverage ----------------------
       These only fire for entries that used to fall through to "unknown".
       None of them is presented as an official figure; PASSIVE still wins. */
    { id: 'est-ptz', label: 'PTZ 摄像机参考估算', watts: 40,
      re: /\bptz\b|aw[-\s]?ue\d|aw[-\s]?he\d|robotic\s*camera/i, basis: PANASONIC_PTZ,
      note: '参考估算（非官方标称值）：依据 Panasonic AW-UE150 官方 48 W 取 40 W' },
    { id: 'est-ccu', label: '摄像机控制单元参考估算', watts: 30,
      re: /\bccu\b|\brcp\b|camera\s*control|ocus|remote\s*control\s*panel/i, basis: PANASONIC_PTZ,
      note: '参考估算（非官方标称值）：摄像机控制单元 / 控制面板取 30 W' },
    { id: 'est-capture', label: '采集设备参考估算', watts: 15,
      re: /capture|grabber|frame\s*grabber|usb\s*video/i, basis: ATEM_MINI,
      note: '参考估算（非官方标称值）：USB / PCIe 采集设备取 15 W' },
    { id: 'est-encoder', label: '编解码器参考估算', watts: 20,
      re: /encoder|decoder|\bndi\b|h\.26[45]|transcod/i, basis: ATEM_MINI,
      note: '参考估算（非官方标称值）：流媒体编解码器取 20 W' },
    { id: 'est-multiview', label: '多画面处理器参考估算', watts: 40,
      re: /multiview|multi\s*view|quad\s*view|\bmvp\b/i, basis: ATEM_CONST,
      note: '参考估算（非官方标称值）：多画面分割处理器取 40 W' },
    { id: 'est-scaler', label: '图像处理器参考估算', watts: 30,
      re: /scaler|cross\s*convert|\bprocessor\b|image\s*process|vision\s*process/i, basis: ATEM_CONST,
      note: '参考估算（非官方标称值）：缩放 / 格式处理器取 30 W' },
    { id: 'est-distributor', label: '分配放大器参考估算', watts: 12,
      re: /distribut|distribution\s*amp/i, basis: ATEM_SDI,
      note: '参考估算（非官方标称值）：有源 SDI / HDMI 分配器取 12 W' },
    { id: 'est-extender', label: '信号延长器参考估算', watts: 12,
      re: /extender|balun|fiber\s*(?:converter|transceiver|optic)|optic(?:al)?\s*(?:converter|transceiver)/i, basis: ATEM_SDI,
      note: '参考估算（非官方标称值）：光纤 / 网线延长器取 12 W' },
    { id: 'est-audio-interface', label: '音频接口参考估算', watts: 10,
      re: /audio\s*interface|sound\s*card|usb\s*audio|audio\s*io/i, basis: SHURE_ULXD,
      note: '参考估算（非官方标称值）：USB 音频接口取 10 W' },
    { id: 'est-wireless-audio', label: '无线音频设备参考估算', watts: 12,
      re: /\bwireless\b|bodypack|\buhf\b|\bvhf\b|in[-\s]?ear\s*monitor/i, basis: SHURE_ULXD,
      note: '参考估算（非官方标称值）：依据 Shure ULX-D 官方 9–77 W 区间，通用无线设备取 12 W' },
    { id: 'est-speaker', label: '有源扬声器参考估算', watts: 60,
      re: /\bspeaker\b|powered\s*monitor|studio\s*monitor|sound\s*bar/i, basis: SHURE_ULXD,
      note: '参考估算（非官方标称值）：有源监听音箱取 60 W' },
    { id: 'est-amplifier', label: '功放参考估算', watts: 100,
      re: /amplifier|\bamp\b|power\s*amp/i, basis: SHURE_ULXD,
      note: '参考估算（非官方标称值）：音频功放取 100 W' },
    { id: 'est-intercom', label: '通话系统参考估算', watts: 15,
      re: /intercom|talkback|\bcomms?\b|beltpack|party\s*line|headset/i, basis: SHURE_ULXD,
      note: '参考估算（非官方标称值）：导播通话 / 腰包取 15 W' },
    { id: 'est-dante', label: '网络音频参考估算', watts: 15,
      re: /\bdante\b|aes67|audio\s*over\s*ip|\bavb\b/i, basis: SHURE_ULXD,
      note: '参考估算（非官方标称值）：Dante / AES67 有源设备取 15 W' },
    { id: 'est-display', label: '显示屏参考估算', watts: 45,
      re: /\bdisplay\b|\bscreen\b|led\s*wall|video\s*wall|led\s*(?:panel|tile)/i, basis: ATEM_TV,
      note: '参考估算（非官方标称值）：现场显示屏取 45 W（LED 大屏请按实际功率复核）' },
    { id: 'est-poe', label: 'PoE 网络设备参考估算', watts: 40,
      re: /\bpoe\b|gigabit|ethernet\s*(?:switch|hub)|\bhub\b|media\s*converter/i, basis: ATEM_CONST,
      note: '参考估算（非官方标称值）：PoE / 千兆网络设备取 40 W' },
    { id: 'est-dmx', label: '灯光控制参考估算', watts: 30,
      re: /\bdmx\b|lighting\s*(?:console|desk)|dimmer/i, basis: ATEM_TV,
      note: '参考估算（非官方标称值）：DMX 灯光控制台取 30 W' },
    { id: 'est-ups', label: '配电设备参考估算', watts: 30,
      re: /\bups\b|\bpdu\b|power\s*distribut|power\s*condition/i, basis: ATEM_CONST,
      note: '参考估算（非官方标称值）：UPS / 配电单元的自身损耗取 30 W（不含负载）' },
    { id: 'est-signal-gen', label: '信号发生器参考估算', watts: 25,
      re: /signal\s*generator|test\s*pattern|\bgenerator\b/i, basis: ATEM_CONST,
      note: '参考估算（非官方标称值）：测试信号发生器取 25 W' },
    { id: 'est-controller', label: '控制面板参考估算', watts: 20,
      re: /controller|control\s*(?:panel|surface)|\bpanel\b/i, basis: ATEM_PANEL,
      note: '参考估算（非官方标称值）：依据 ATEM Camera Control Panel 官方 30 W，通用控制面板取 20 W' },
    { id: 'est-media-player', label: '媒体播放器参考估算', watts: 15,
      re: /media\s*player|\bplayer\b|brightsign/i, basis: HYPERDECK,
      note: '参考估算（非官方标称值）：媒体播放器 / 固态录放机取 15 W' },
    { id: 'est-mac', label: 'Mac 工作站参考估算', watts: 90,
      re: /macbook|\bmac\b|\bimac\b|mac\s*mini|thunderbolt|\bdock\b/i, basis: ATEM_CONST,
      note: '参考估算（非官方标称值）：Mac / 扩展坞工作站取 90 W' },
    { id: 'est-kvm', label: 'KVM 参考估算', watts: 20,
      re: /\bkvm\b/i, basis: ATEM_CONST,
      note: '参考估算（非官方标称值）：KVM 切换设备取 20 W' },
    { id: 'est-generic-audio', label: '通用音频设备参考估算', watts: 15,
      re: /\baudio\b|\bstereo\b|sound\s*system/i, basis: SHURE_ULXD,
      note: '参考估算（非官方标称值）：通用有源音频设备取 15 W' },

    { id: 'est-bmd-generic', label: 'Blackmagic 设备参考估算', watts: 25, re: /./, maker: /blackmagic|\bbmd\b|black magic/i, basis: ATEM_MINI,
      note: '参考估算（非官方标称值）：Blackmagic 有源设备通用值 25 W' }
  ];

  /* V1.77: last-resort reference estimate by library category. Only fires for
     entries that matched neither a published figure nor a named rule. Vague
     categories (other / venue / patch panel / lens / pcie) stay unknown, and
     PASSIVE still wins, so no passive accessory ever gets a fabricated watt. */
  const CATEGORY_FALLBACK = {
    audio: 15, camera: 30, converter: 12, monitor: 45, computer: 120,
    network: 30, mic: 2, wireless: 12, switcher: 60, power: 30,
    distributor: 12, lighting: 100, streaming: 20, comms: 15, laptop: 90,
    'video router': 60, controller: 20, recorder: 40, projector: 200,
    'signal generator': 25
  };

  function lookup(name, maker, category) {
    const hay = String(maker || '') + ' ' + String(name || '');
    const nm = String(name || '').trim().replace(/\s+/g, ' ');

    /* 0) V1.78: figures filled from the user's equipment spreadsheet
       (Archer_EQ.xlsx, 1693 official/verified entries). Exact normalised
       name match only — never a fuzzy guess. These outrank both published
       figures and estimates because they were curated against the actual
       gear list. Still editable everywhere. */
    if (global.RDEqPower) {
      const eq = global.RDEqPower.lookup(nm);
      if (eq) {
        return {
          watts: eq.watts, kind: 'equipment_sheet', url: '',
          note: eq.note, model: nm, sourceId: 'eq-sheet'
        };
      }
    }

    /* 1) published manufacturer figures win, exact-name guard applies. */
    for (let i = 0; i < VERIFIED.length; i++) {
      const v = VERIFIED[i];
      if (v.exact && !v.exact.test(nm)) continue;
      if (!v.re.test(hay)) continue;
      if (v.maker && !v.maker.test(hay)) continue;
      return {
        watts: v.watts, kind: 'datasheet', url: v.url,
        note: v.note, model: v.label, sourceId: v.id
      };
    }

    /* 2) reference estimates. Never applied to passive accessories. */
    if (!PASSIVE.test(nm)) {
      for (let i = 0; i < ESTIMATES.length; i++) {
        const e = ESTIMATES[i];
        if (!e.re.test(hay)) continue;
        if (e.maker && !e.maker.test(hay)) continue;
        return {
          watts: e.watts, kind: 'category_estimate', url: e.basis,
          note: e.note, model: e.label, sourceId: e.id
        };
      }
      /* 3) V1.77: category-level fallback. No official anchor exists for
         these, so url stays empty and the note asks for a model-level check. */
      const cat = String(category || '').toLowerCase().trim();
      if (Object.prototype.hasOwnProperty.call(CATEGORY_FALLBACK, cat)) {
        const w = CATEGORY_FALLBACK[cat];
        return {
          watts: w, kind: 'category_estimate', url: '',
          note: '参考估算（非官方标称值）：按库类别「' + cat + '」取兜底值 ' + w +
                ' W，请按实际型号复核',
          model: '类别兜底 · ' + cat, sourceId: 'est-cat-' + cat
        };
      }
    }
    return null;
  }

  function unknown() { return { watts: null, kind: 'unknown', url: '', note: '' }; }
  function user(watts) {
    return { watts: watts, kind: 'user', url: '', note: '用户手动填写' };
  }
  function sourceLabel(kind) {
    return kind === 'datasheet' ? '官方规格' :
           kind === 'equipment_sheet' ? '设备表实测' :
           kind === 'user' ? '手动填写' :
           kind === 'category_estimate' ? '参考估算' : '未知';
  }

  global.RDPower = {
    VERIFIED: VERIFIED, ESTIMATES: ESTIMATES, PASSIVE: PASSIVE,
    CATEGORY_FALLBACK: CATEGORY_FALLBACK,
    lookup: lookup, unknown: unknown, user: user, sourceLabel: sourceLabel
  };
})(typeof window !== 'undefined' ? window : globalThis);
