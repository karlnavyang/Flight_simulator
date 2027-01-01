import { FT_TO_M, headingToDirXZ, dirXZToHeading, normalizeHeadingDeg } from './geo.js';

const PROVINCE_BY_REGION = {
  'CN-11': '北京',
  'CN-12': '天津',
  'CN-13': '河北',
  'CN-14': '山西',
  'CN-37': '山东',
  'CN-44': '广东',
  'CN-51': '四川',
  'CN-53': '云南',
  'CN-54': '西藏',
  'PF-U-A': '法属波利尼西亚',
  'PF-LI': '法属波利尼西亚',
  'PF-WI': '法属波利尼西亚',
  'PF-MI': '法属波利尼西亚',
  'PF-TG': '法属波利尼西亚',
  'AE-DU': '迪拜',
  'HK-NT': '香港',
  'JP-13': '东京',
  'JP-27': '大阪',
  'SG-02': '新加坡',
  'MV-MLE': '马累',
  'MV-01': '阿杜环礁',
  'US-CA': '加利福尼亚州',
  'FR-IDF': '巴黎',
  'EG-GZ': '吉萨',
  'EG-C': '开罗',
};

/** Canonical display order for continents as the global airport database grows. */
export const CONTINENT_ORDER = ['亚洲', '欧洲', '北美洲', '南美洲', '大洋洲', '非洲', '南极洲'];

/** Canonical display order for domestic Chinese provinces/municipalities. */
export const CHINA_STATE_ORDER = [
  '北京', '天津', '河北', '山西', '山东',
  '上海', '江苏', '浙江', '安徽', '福建', '江西',
  '河南', '湖北', '湖南', '广东', '广西', '海南',
  '重庆', '四川', '贵州', '云南', '西藏',
  '陕西', '甘肃', '青海', '宁夏', '新疆',
  '辽宁', '吉林', '黑龙江', '内蒙古',
  '香港', '澳门', '台湾',
];

const COUNTRY_SEARCH_ALIASES = {
  中国: 'china cn zhongguo',
  奥地利: 'austria at osterreich alps 阿尔卑斯',
  瑞士: 'switzerland ch schweiz alps matterhorn 阿尔卑斯 马特洪峰',
  尼泊尔: 'nepal np himalaya everest 喜马拉雅 珠峰 珠穆朗玛峰',
  法属波利尼西亚: 'french polynesia pf tahiti bora bora moorea 大溪地 塔希提 波拉波拉 茉莉雅 南太平洋',
  阿联酋: 'uae united arab emirates dubai dxb omdb 中东 迪拜 阿拉伯联合酋长国 阿联酋航空',
  日本: 'japan jp tokyo haneda hnd rjtt osaka kansai kix rjbb 东京 羽田 大阪 关西 关空 日本航空 全日空 jal ana',
  新加坡: 'singapore sg changi sin wsss jewel 新加坡 樟宜 星耀樟宜 新加坡航空 新航 sia',
  马尔代夫: 'maldives mv male velana mle vrmm gan vrmg addu atoll 马尔代夫 马累 维拉纳 甘岛 环礁 水飞 印度洋 度假 海岛',
  美国: 'usa us united states california san francisco los angeles sfo ksfo lax klax 美国 加州 加利福尼亚 旧金山 洛杉矶 美联航 达美 美航 ual dal aal',
  法国: 'france fr paris roissy cdg lfpg air france 法国 巴黎 戴高乐 鲁瓦西 法航 欧洲',
  埃及: 'egypt eg cairo giza pyramids sphinx khufu khafre menkaure hesx spx heca cai 埃及 开罗 吉萨 金字塔 大金字塔 狮身人面像 斯芬克斯 胡夫 哈夫拉 孟卡拉 非洲',
};

const CONTINENT_SEARCH_ALIASES = {
  亚洲: 'asia yazhou',
  欧洲: 'europe ouzhou',
  北美洲: 'north america beimeizhou',
  南美洲: 'south america nanmeizhou',
  大洋洲: 'oceania dayangzhou',
  非洲: 'africa feizhou',
};

const STATE_SEARCH_ALIASES = {
  北京: 'beijing bj peking',
  天津: 'tianjin tj',
  河北: 'hebei hb',
  山西: 'shanxi sx',
  山东: 'shandong sd',
  四川: 'sichuan sc chuan shu chengdu jiuzhai daocheng kangding tianfu tfu zutf 成都 天府 太阳神鸟 九寨 稻城 康定',
  云南: 'yunnan yn dian kunming lijiang dali shangrila xishuangbanna 昆明 丽江 大理 香格里拉 版纳',
  西藏: 'tibet xizang xz lhasa nyingchi shigatse qamdo ngari everest 拉萨 林芝 日喀则 昌都 阿里 珠峰',
  蒂罗尔州: 'tyrol tirol',
  瓦莱州: 'valais wallis',
  科西省: 'koshi province 1',
  社会群岛: 'society islands tahiti bora bora moorea papeete 大溪地 塔希提 帕皮提 波拉波拉 茉莉雅',
  迪拜: 'dubai dxb omdb emirates burj khalifa 迪拜国际机场 阿联酋 哈利法塔',
  香港: 'hong kong hk hkg vhhh chek lap kok 赤鱲角 香港国际机场 国泰 cathay 维多利亚港',
  东京: 'tokyo tokyo bay haneda hnd rjtt 东京湾 羽田机场 东京羽田国际机场 东京国际机场 jal ana',
  大阪: 'osaka kansai bay kix rjbb 大阪 关西 关西国际机场 关空 人工岛 联络桥',
  广东: 'guangdong gd shenzhen baoan szx zgsz 广东 深圳 宝安 深圳宝安国际机场 大飞鱼 珠江口 深航',
  新加坡: 'singapore changi sin wsss jewel 新加坡樟宜国际机场 樟宜机场 星耀樟宜 新航 sia',
  马累: 'male hulhule velana mle vrmm maldives 马累 维拉纳国际机场 瑚湖尔岛 中马友谊大桥 水上飞机',
  阿杜环礁: 'addu atoll gan vrmg maldives equator 阿杜环礁 甘岛 甘岛国际机场 赤道',
  加利福尼亚州: 'california ca san francisco bay area los angeles sfo ksfo lax klax 加州 加利福尼亚 旧金山 湾区 洛杉矶 太平洋西海岸',
  巴黎: 'paris roissy charles de gaulle cdg lfpg air france 巴黎 戴高乐机场 夏尔戴高乐国际机场 章鱼航站楼 法航 埃菲尔铁塔',
  吉萨: 'giza pyramids sphinx khufu khafre menkaure hesx spx 吉萨 大金字塔 狮身人面像 斯芬克斯 胡夫 哈夫拉 孟卡拉',
  开罗: 'cairo heca cai nile 开罗 开罗国际机场 尼罗河 埃及',
};

function buildAirportSearchText(ap) {
  return [
    ap.icao,
    ap.iata,
    ap.cnName,
    ap.name,
    ap.continent,
    CONTINENT_SEARCH_ALIASES[ap.continent] || '',
    ap.country,
    COUNTRY_SEARCH_ALIASES[ap.country] || '',
    ap.state,
    STATE_SEARCH_ALIASES[ap.state] || '',
    ap.city,
    ap.province,
    ap.wonderName || '',
    ap.wonderTag || '',
    ap.isWorldWonder ? '世界奇观 wonder scenic landmark' : '',
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
}

/**
 * Bilingual Chinese names, priority ordering, real-world terminal side/style,
 * and verified real-world runway fallbacks/corrections for Beijing, Tianjin, Hebei, Shanxi & Shandong airports.
 *
 * terminalSide: +1 = right of primary runway (looking LE->HE), -1 = left of primary runway.
 * archStyle: 'zbaa_hub' | 'zbad_hub' | 'regional_modern' | 'regional_coastal' | 'vip_classic' | 'ga_airfield'
 */
const AIRPORT_CN_META = {
  ZBAA: {
    cnName: '北京首都国际机场',
    province: '北京',
    city: '北京',
    priority: 1,
    featured: true,
    archStyle: 'zbaa_hub',
    terminalSide: -1, // T3 sits WEST (left) of runway 01/19; T1/T2 sit between 18R and 18L
  },
  ZBAD: {
    cnName: '北京大兴国际机场',
    province: '北京',
    city: '北京',
    priority: 2,
    featured: true,
    archStyle: 'zbad_hub',
    terminalSide: -1, // Starfish terminal sits WEST-NORTHWEST (center of 4 runways) of 01L/19R
  },
  ZBTJ: {
    cnName: '天津滨海国际机场',
    province: '天津',
    city: '天津',
    priority: 3,
    featured: true,
    archStyle: 'regional_modern',
    terminalSide: 1,
  },
  ZBSJ: {
    cnName: '石家庄正定国际机场',
    province: '河北',
    city: '石家庄',
    priority: 4,
    featured: true,
    archStyle: 'regional_modern',
    terminalSide: -1, // T1/T2 sit NORTHEAST (left) of runway 15/33 (heading 147°)
  },
  ZBYN: {
    cnName: '太原武宿国际机场',
    province: '山西',
    city: '太原',
    priority: 5,
    featured: true,
    archStyle: 'regional_modern',
    terminalSide: -1,
  },
  ZSJN: {
    cnName: '济南遥墙国际机场',
    province: '山东',
    city: '济南',
    priority: 6,
    featured: true,
    archStyle: 'regional_modern',
    terminalSide: -1,
  },
  ZSQD: {
    cnName: '青岛胶东国际机场',
    province: '山东',
    city: '青岛',
    priority: 7,
    featured: true,
    archStyle: 'regional_coastal',
    terminalSide: 1,
  },
  ZSYT: {
    cnName: '烟台蓬莱国际机场',
    province: '山东',
    city: '烟台',
    priority: 8,
    featured: true,
    archStyle: 'regional_coastal',
    terminalSide: 1,
  },
  ZBDT: {
    cnName: '大同云冈国际机场',
    province: '山西',
    city: '大同',
    priority: 9,
    featured: true,
    archStyle: 'regional_modern',
    terminalSide: 1,
  },
  ZBYC: {
    cnName: '运城盐湖国际机场',
    province: '山西',
    city: '运城',
    priority: 10,
    featured: true,
    archStyle: 'regional_modern',
    terminalSide: 1,
  },
  ZBZJ: {
    cnName: '张家口宁远机场',
    province: '河北',
    city: '张家口',
    priority: 11,
    featured: true,
    archStyle: 'regional_modern',
    terminalSide: 1, // Terminal sits SOUTHWEST (right) of runway 12/30
    runwayOverride: { leIdent: '12', heIdent: '30', headingDeg: 114, lengthM: 2500, widthM: 45, surface: 'CON' },
  },
  ZBDH: {
    cnName: '秦皇岛北戴河机场',
    province: '河北',
    city: '秦皇岛',
    priority: 12,
    featured: true,
    archStyle: 'regional_coastal',
    terminalSide: 1, // Terminal sits SOUTH (right) of runway 08/26
    runwayOverride: { leIdent: '08', heIdent: '26', headingDeg: 75, lengthM: 2600, widthM: 45, surface: 'CON' },
  },
  ZBHD: {
    cnName: '邯郸机场',
    province: '河北',
    city: '邯郸',
    priority: 13,
    featured: true,
    archStyle: 'regional_modern',
    terminalSide: 1, // Terminal sits SOUTHEAST (right) of runway 05/23
    runwayOverride: { leIdent: '05', heIdent: '23', headingDeg: 48, lengthM: 2600, widthM: 45, surface: 'CON' },
  },
  ZBCD: {
    cnName: '承德普宁机场',
    province: '河北',
    city: '承德',
    priority: 14,
    featured: true,
    archStyle: 'regional_modern',
    terminalSide: 1, // Terminal sits SOUTHWEST (right) of runway 12/30
    runwayOverride: { leIdent: '12', heIdent: '30', headingDeg: 114, lengthM: 2800, widthM: 45, surface: 'CON' },
  },
  ZBSN: {
    cnName: '唐山三女河机场',
    province: '河北',
    city: '唐山',
    priority: 15,
    featured: true,
    typeOverride: 'medium_airport',
    archStyle: 'regional_modern',
    terminalSide: 1, // Civil terminal sits SOUTH (right) of runway 10/28
    runwayOverride: { leIdent: '10', heIdent: '28', headingDeg: 94, lengthM: 2700, widthM: 45, surface: 'CON' },
  },
  ZSWH: { cnName: '威海大水泊机场', province: '山东', city: '威海', priority: 16, featured: true, archStyle: 'regional_coastal', terminalSide: 1 },
  ZSLY: { cnName: '临沂启阳机场', province: '山东', city: '临沂', priority: 17, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZSJG: { cnName: '济宁大安机场', province: '山东', city: '济宁', priority: 18, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZSDY: { cnName: '东营胜利机场', province: '山东', city: '东营', priority: 19, featured: true, archStyle: 'regional_coastal', terminalSide: 1 },
  ZSWF: { cnName: '潍坊南苑机场', province: '山东', city: '潍坊', priority: 20, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZSRZ: { cnName: '日照山字河机场', province: '山东', city: '日照', priority: 21, featured: true, archStyle: 'regional_coastal', terminalSide: 1 },
  ZSHZ: { cnName: '菏泽牡丹机场', province: '山东', city: '菏泽', priority: 22, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZSZF: { cnName: '枣庄翼云机场', province: '山东', city: '枣庄', priority: 23, featured: true, typeOverride: 'medium_airport', archStyle: 'regional_modern', terminalSide: 1 },
  ZBLF: { cnName: '临汾尧都机场', province: '山西', city: '临汾', priority: 24, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZBLL: { cnName: '吕梁大武机场', province: '山西', city: '吕梁', priority: 25, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZBCZ: { cnName: '长治王村机场', province: '山西', city: '长治', priority: 26, featured: true, typeOverride: 'medium_airport', archStyle: 'regional_modern', terminalSide: 1 },
  ZBXZ: { cnName: '忻州五台山机场', province: '山西', city: '忻州', priority: 27, featured: true, typeOverride: 'medium_airport', archStyle: 'regional_modern', terminalSide: 1 },
  ZBSG: { cnName: '朔州滋润机场', province: '山西', city: '朔州', priority: 28, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  // === 四川 (CN-51, 17 座商业航班机场) ===
  ZUTF: { cnName: '成都天府国际机场', province: '四川', city: '成都', priority: 29, featured: true, archStyle: 'zutf_hub', terminalSide: 1 },
  ZUUU: { cnName: '成都双流国际机场', province: '四川', city: '成都', priority: 30, featured: true, archStyle: 'zbaa_hub', terminalSide: -1 },
  ZUMY: { cnName: '绵阳南郊机场', province: '四川', city: '绵阳', priority: 35, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZUYB: { cnName: '宜宾五粮液机场', province: '四川', city: '宜宾', priority: 36, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZULZ: { cnName: '泸州云龙机场', province: '四川', city: '泸州', priority: 37, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZUNC: { cnName: '南充高坪机场', province: '四川', city: '南充', priority: 38, featured: true, typeOverride: 'medium_airport', archStyle: 'regional_modern', terminalSide: 1 },
  ZUXC: { cnName: '西昌青山机场', province: '四川', city: '凉山', priority: 39, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZUZH: { cnName: '攀枝花保安营机场', province: '四川', city: '攀枝花', priority: 40, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZUGU: { cnName: '广元盘龙机场', province: '四川', city: '广元', priority: 41, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZUDA: { cnName: '达州金垭机场', province: '四川', city: '达州', priority: 42, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZUBZ: { cnName: '巴中恩阳机场', province: '四川', city: '巴中', priority: 43, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZULA: { cnName: '阆中古城机场', province: '四川', city: '南充', priority: 44, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZUJZ: { cnName: '九寨黄龙机场', province: '四川', city: '阿坝', priority: 32, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZUKD: { cnName: '康定机场', province: '四川', city: '甘孜', priority: 33, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZUDC: { cnName: '稻城亚丁机场', province: '四川', city: '甘孜', priority: 31, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZUGZ: { cnName: '甘孜格萨尔机场', province: '四川', city: '甘孜', priority: 45, featured: true, typeOverride: 'medium_airport', archStyle: 'regional_modern', terminalSide: 1 },
  ZUHY: { cnName: '阿坝红原机场', province: '四川', city: '阿坝', priority: 46, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  // === 云南 (CN-53, 15 座商业航班机场) ===
  ZPPP: { cnName: '昆明长水国际机场', province: '云南', city: '昆明', priority: 47, featured: true, archStyle: 'zppp_hub', terminalSide: -1 },
  ZPLJ: { cnName: '丽江三义国际机场', province: '云南', city: '丽江', priority: 48, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZPJH: { cnName: '西双版纳嘎洒国际机场', province: '云南', city: '西双版纳', priority: 49, featured: true, archStyle: 'regional_coastal', terminalSide: 1 },
  ZPDL: { cnName: '大理凤仪机场', province: '云南', city: '大理', priority: 50, featured: true, archStyle: 'regional_coastal', terminalSide: 1 },
  ZPDQ: { cnName: '迪庆香格里拉机场', province: '云南', city: '迪庆', priority: 51, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZPMS: { cnName: '德宏芒市国际机场', province: '云南', city: '德宏', priority: 52, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZPTC: { cnName: '腾冲驼峰机场', province: '云南', city: '保山', priority: 53, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZPBS: { cnName: '保山云瑞机场', province: '云南', city: '保山', priority: 54, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZPSM: { cnName: '普洱思茅机场', province: '云南', city: '普洱', priority: 55, featured: true, typeOverride: 'medium_airport', archStyle: 'regional_modern', terminalSide: 1 },
  ZPLC: { cnName: '临沧博尚机场', province: '云南', city: '临沧', priority: 56, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZPWS: { cnName: '文山砚山机场', province: '云南', city: '文山', priority: 57, featured: true, typeOverride: 'medium_airport', archStyle: 'regional_modern', terminalSide: 1 },
  ZPNL: { cnName: '宁蒗泸沽湖机场', province: '云南', city: '丽江', priority: 58, featured: true, archStyle: 'regional_coastal', terminalSide: 1 },
  ZPCW: { cnName: '沧源佤山机场', province: '云南', city: '临沧', priority: 59, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZPJM: { cnName: '澜沧景迈机场', province: '云南', city: '普洱', priority: 60, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZPZT: {
    cnName: '昭通昭阳机场',
    province: '云南',
    city: '昭通',
    priority: 61,
    featured: true,
    archStyle: 'regional_modern',
    terminalSide: 1,
    runwayOverride: { leIdent: '04', heIdent: '22', headingDeg: 40, lengthM: 2600, widthM: 45, surface: 'CON' },
  },
  // === 西藏 (CN-54, 8 座商业航班机场) ===
  ZULS: { cnName: '拉萨贡嘎国际机场', province: '西藏', city: '拉萨', priority: 62, featured: true, archStyle: 'regional_modern', terminalSide: -1 },
  ZUNZ: { cnName: '林芝米林机场', province: '西藏', city: '林芝', priority: 63, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZURK: { cnName: '日喀则和平机场', province: '西藏', city: '日喀则', priority: 64, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZUDR: { cnName: '日喀则定日机场', province: '西藏', city: '日喀则', priority: 65, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZUBD: { cnName: '昌都邦达机场', province: '西藏', city: '昌都', priority: 66, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZUAL: { cnName: '阿里昆莎机场', province: '西藏', city: '阿里', priority: 67, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZUPL: { cnName: '阿里普兰机场', province: '西藏', city: '阿里', priority: 68, featured: true, archStyle: 'regional_modern', terminalSide: 1 },
  ZUSH: {
    cnName: '山南隆子机场',
    province: '西藏',
    city: '山南',
    priority: 69,
    featured: true,
    typeOverride: 'medium_airport',
    archStyle: 'regional_modern',
    terminalSide: 1,
    runwayOverride: { leIdent: '08', heIdent: '26', headingDeg: 80, lengthM: 4500, widthM: 45, surface: 'CON' },
  },
  // === 法属波利尼西亚 / 大溪地 (PF, 国际枢纽 NTAA + 波拉波拉观景机场 NTTB) ===
  NTAA: { cnName: '大溪地法阿国际机场', continent: '大洋洲', country: '法属波利尼西亚', state: '社会群岛', province: '法属波利尼西亚', city: '大溪地·帕皮提', priority: 104, featured: true, isWorldWonder: true, wonderName: '大溪地', wonderTag: '南太平洋 · 塔希提泻湖', archStyle: 'regional_coastal', terminalSide: 1 },
  NTTB: { cnName: '波拉波拉机场', continent: '大洋洲', country: '法属波利尼西亚', state: '社会群岛', province: '法属波利尼西亚', city: '波拉波拉', priority: 105, featured: true, isWorldWonder: true, wonderName: '波拉波拉岛', wonderTag: '珊瑚环礁 · 翡翠泻湖', archStyle: 'regional_coastal', terminalSide: 1 },
  // === 阿联酋 / 迪拜 (AE-DU, 全球超级国际枢纽 OMDB / DXB) ===
  OMDB: {
    cnName: '迪拜国际机场',
    continent: '亚洲',
    country: '阿联酋',
    state: '迪拜',
    province: '迪拜',
    city: '迪拜',
    priority: 95,
    featured: true,
    isWorldWonder: true,
    wonderName: '迪拜 · 哈利法塔',
    wonderTag: '世界第一高楼 · 波斯湾',
    wonderFocus: { lat: 25.1972, lon: 55.2744, headingDeg: 235, obstacleHeightM: 828 },
    archStyle: 'omdb_hub',
    terminalSide: 1, // Concourses A/B/C/D & Terminals 1/3 sit SSW (right of 12L->30R)
    onlineScenic: true,
  },
  // === 中国香港 (HK-NT, 亚洲超级国际枢纽 VHHH / HKG 赤鱲角三跑道海岛机场) ===
  VHHH: {
    cnName: '香港国际机场',
    continent: '亚洲',
    country: '中国',
    state: '香港',
    province: '香港',
    city: '香港',
    priority: 3,
    featured: true,
    archStyle: 'vhhh_hub',
    terminalSide: 1, // T1/T2/Midfield sit SSE (right of Centre Runway 07C->25C)
    onlineScenic: true,
  },
  // === 日本 / 东京 (JP-13, 东京湾四跑道超级国际枢纽 RJTT / HND) ===
  RJTT: {
    cnName: '东京羽田国际机场',
    continent: '亚洲',
    country: '日本',
    state: '东京',
    province: '东京',
    city: '东京',
    priority: 94,
    featured: true,
    archStyle: 'rjtt_hub',
    terminalSide: 1,
    onlineScenic: true,
  },
  // === 日本 / 大阪 (JP-27, 大阪湾双人工岛枢纽 RJBB / KIX 伦佐·皮亚诺 1.7km 银翼航站楼) ===
  RJBB: {
    cnName: '大阪关西国际机场',
    continent: '亚洲',
    country: '日本',
    state: '大阪',
    province: '大阪',
    city: '大阪',
    priority: 92,
    featured: true,
    archStyle: 'rjbb_hub',
    terminalSide: -1,
    onlineScenic: true,
  },
  // === 中国广东 / 深圳 (CN-44, 珠江口三跑道超级枢纽 ZGSZ / SZX 蜂巢大飞鱼 T3 + X形卫星厅) ===
  ZGSZ: {
    cnName: '深圳宝安国际机场',
    continent: '亚洲',
    country: '中国',
    state: '广东',
    province: '广东',
    city: '深圳',
    priority: 4,
    featured: true,
    archStyle: 'zgsz_hub',
    terminalSide: -1,
    onlineScenic: true,
  },
  // === 新加坡 (SG-02, 亚洲超级门户枢纽 WSSS / SIN 星耀樟宜三跑道机场) ===
  WSSS: {
    cnName: '新加坡樟宜国际机场',
    continent: '亚洲',
    country: '新加坡',
    state: '新加坡',
    province: '新加坡',
    city: '新加坡',
    priority: 93,
    featured: true,
    archStyle: 'wsss_hub',
    terminalSide: 1,
    onlineScenic: true,
  },
  // === 马尔代夫 (MV, 印度洋珊瑚环礁门户枢纽 VRMM 马累维拉纳 + VRMG 赤道甘岛) ===
  VRMM: {
    cnName: '马尔代夫马累维拉纳国际机场',
    continent: '亚洲',
    country: '马尔代夫',
    state: '马累',
    province: '马尔代夫',
    city: '马累',
    priority: 96,
    featured: true,
    isWorldWonder: true,
    wonderName: '马尔代夫 · 马累环礁',
    wonderTag: '印度洋珊瑚环礁',
    archStyle: 'vrmm_hub',
    terminalSide: 1, // Main international terminals & aprons sit WEST (right of 18->36)
    onlineScenic: true,
  },
  VRMG: {
    cnName: '马尔代夫甘岛国际机场',
    continent: '亚洲',
    country: '马尔代夫',
    state: '阿杜环礁',
    province: '马尔代夫',
    city: '阿杜市',
    priority: 97,
    featured: true,
    isWorldWonder: true,
    wonderName: '马尔代夫 · 赤道阿杜环礁',
    wonderTag: '印度洋赤道环礁',
    archStyle: 'regional_coastal',
    terminalSide: -1, // Terminal & apron sit NORTH (left of 10->28)
    onlineScenic: true,
  },
  // === 美国 / 加利福尼亚州 (US-CA, 太平洋西海岸两大门户枢纽 KSFO 旧金山 + KLAX 洛杉矶) ===
  KSFO: {
    cnName: '旧金山国际机场',
    continent: '北美洲',
    country: '美国',
    state: '加利福尼亚州',
    province: '加州',
    city: '旧金山',
    priority: 91,
    featured: true,
    archStyle: 'ksfo_hub',
    terminalSide: -1,
    onlineScenic: true,
  },
  KLAX: {
    cnName: '洛杉矶国际机场',
    continent: '北美洲',
    country: '美国',
    state: '加利福尼亚州',
    province: '加州',
    city: '洛杉矶',
    priority: 90,
    featured: true,
    archStyle: 'klax_hub',
    terminalSide: 1,
    onlineScenic: true,
  },
  // === 法国 / 巴黎 (FR-IDF, 欧洲超级门户枢纽 LFPG / CDG 戴高乐国际机场 T1章鱼+T2A-2G+四跑道) ===
  LFPG: {
    cnName: '巴黎戴高乐国际机场',
    continent: '欧洲',
    country: '法国',
    state: '巴黎',
    province: '巴黎',
    city: '巴黎',
    priority: 89,
    featured: true,
    archStyle: 'lfpg_hub',
    terminalSide: -1,
    onlineScenic: true,
  },
  // === 埃及 / 吉萨 & 开罗 (EG, 斯芬克斯国际机场 HESX 紧邻吉萨大金字塔群与狮身人面像 + 开罗国际机场 HECA) ===
  HESX: {
    cnName: '斯芬克斯国际机场',
    continent: '非洲',
    country: '埃及',
    state: '吉萨',
    province: '吉萨',
    city: '吉萨',
    priority: 98,
    featured: true,
    isWorldWonder: true,
    wonderName: '吉萨大金字塔与狮身人面像',
    wonderTag: '古埃及文明 · 世界七大奇迹',
    wonderFocus: { lat: 29.9762, lon: 31.1335, headingDeg: 295, obstacleHeightM: 145 },
    archStyle: 'regional_modern',
    terminalSide: 1,
    onlineScenic: true,
  },
  HECA: {
    cnName: '开罗国际机场',
    continent: '非洲',
    country: '埃及',
    state: '开罗',
    province: '开罗',
    city: '开罗',
    priority: 99,
    featured: true,
    archStyle: 'regional_modern',
    terminalSide: 1,
    onlineScenic: true,
  },
};

function normalizeSurface(surfStr, fallback = 'CON') {
  const s = String(surfStr || '').toUpperCase();
  if (!s) return fallback;
  if (s.includes('CON') || s.includes('CEM')) return 'CON';
  if (s.includes('ASP') || s.includes('BIT') || s.includes('PEM') || s.includes('TAR')) return 'ASP';
  return fallback;
}

function parseHeadingFromIdent(ident) {
  if (!ident) return null;
  const m = String(ident).match(/^(\d{1,2})/);
  if (!m) return null;
  const num = parseInt(m[1], 10);
  if (Number.isNaN(num) || num < 1 || num > 36) return null;
  return normalizeHeadingDeg(num * 10);
}

/**
 * Strict commercial airline airport policy:
 * Only keep airports capable of operating scheduled commercial airline flights
 * (large/medium/regional commercial airports with scheduled_service === true).
 * Excludes small GA airfields, military air bases, non-commercial VIP strips,
 * heliports, seaplane bases, closed airfields, and duplicates.
 */
export function isCommercialAirlineAirport(a) {
  if (!a) return false;
  if (a.type === 'closed' || a.type === 'heliport' || a.type === 'seaplane_base') return false;
  if (a.scheduled_service !== true) return false;
  const name = String(a.name || '');
  if (name.startsWith('[Duplicate]')) return false;
  if (/\bair\s*base\b/i.test(name)) return false;
  return true;
}

/**
 * Loads regional commercial airline airports from:
 *  - terrain/airports/north_china_shandong_airports.json (北京/天津/河北/山西/山东: 28 airports)
 *  - terrain/airports/southwest_china_airports.json (四川/云南/西藏: 40 airports)
 *  - terrain/airports/french_polynesia_airports.json (大溪地 / 法属波利尼西亚: 2 airports, NTAA + scenic NTTB)
 * Strictly commercial scheduled flights only (small GA airfields & non-commercial air bases excluded),
 * guaranteeing every selectable airport has clean normalized runway geometry.
 */
export async function loadBeijingHebeiAirports() {
  const [resNorth, resSw, resPf, resUae, resHk, resJp, resSg, resMv, resUs, resGd, resFr, resEg] = await Promise.all([
    fetch('./terrain/airports/north_china_shandong_airports.json'),
    fetch('./terrain/airports/southwest_china_airports.json'),
    fetch('./terrain/airports/french_polynesia_airports.json'),
    fetch('./terrain/airports/uae_airports.json'),
    fetch('./terrain/airports/hong_kong_airports.json'),
    fetch('./terrain/airports/japan_airports.json'),
    fetch('./terrain/airports/singapore_airports.json'),
    fetch('./terrain/airports/maldives_airports.json'),
    fetch('./terrain/airports/usa_airports.json'),
    fetch('./terrain/airports/guangdong_airports.json'),
    fetch('./terrain/airports/france_airports.json'),
    fetch('./terrain/airports/egypt_airports.json'),
  ]);
  if (!resNorth.ok) throw new Error(`Failed to load north airport database: ${resNorth.status}`);
  const rawNorth = await resNorth.json();
  const rawSw = resSw.ok ? await resSw.json() : [];
  const rawPf = resPf.ok ? await resPf.json() : [];
  const rawUae = resUae.ok ? await resUae.json() : [];
  const rawHk = resHk.ok ? await resHk.json() : [];
  const rawJp = resJp.ok ? await resJp.json() : [];
  const rawSg = resSg.ok ? await resSg.json() : [];
  const rawMv = resMv.ok ? await resMv.json() : [];
  const rawUs = resUs.ok ? await resUs.json() : [];
  const rawGd = resGd.ok ? await resGd.json() : [];
  const rawFr = resFr.ok ? await resFr.json() : [];
  const rawEg = resEg.ok ? await resEg.json() : [];
  const raw = [...rawNorth, ...rawSw, ...rawPf, ...rawUae, ...rawHk, ...rawJp, ...rawSg, ...rawMv, ...rawUs, ...rawGd, ...rawFr, ...rawEg];

  const seenIcao = new Set();
  const filtered = raw.filter((a) => {
    if (!PROVINCE_BY_REGION[a.iso_region]) return false;
    if (!isCommercialAirlineAirport(a)) return false;
    const code = a.icao || a.ident;
    if (seenIcao.has(code)) return false;
    seenIcao.add(code);
    return true;
  });

  const airports = filtered.map((a) => {
    const code = a.icao || a.ident;
    const meta = AIRPORT_CN_META[code] || {};
    const province = meta.province || PROVINCE_BY_REGION[a.iso_region] || '华北';
    const cnName = meta.cnName || a.name;
    const airportType = meta.typeOverride || a.type;
    const archStyle =
      meta.archStyle ||
      (airportType === 'large_airport'
        ? 'regional_modern'
        : airportType === 'small_airport'
          ? 'ga_airfield'
          : 'regional_modern');
    const terminalSide = meta.terminalSide ?? 1;
    const elevationM = a.elevation_ft != null ? a.elevation_ft * FT_TO_M : null;

    // Normalize runways (apply verified real-world overrides when database lacks endpoints/dimensions)
    let runways = (a.runways || []).filter((r) => r && (r.length_ft || 0) >= 2000);
    if (meta.runwayOverride && runways.length <= 1) {
      const ov = meta.runwayOverride;
      runways = [
        {
          id: runways[0]?.id || `${code}-RWY1`,
          length_ft: ov.lengthM / FT_TO_M,
          width_ft: ov.widthM / FT_TO_M,
          surface: ov.surface,
          lighted: true,
          closed: false,
          le_ident: ov.leIdent,
          he_ident: ov.heIdent,
          le_heading_deg: ov.headingDeg,
          he_heading_deg: normalizeHeadingDeg(ov.headingDeg + 180),
          le_lat: null,
          le_lon: null,
          he_lat: null,
          he_lon: null,
        },
      ];
    } else if (runways.length === 0) {
      runways = [
        {
          id: `${code}-SYN1`,
          length_ft: airportType === 'large_airport' ? 10500 : airportType === 'small_airport' ? 3200 : 7800,
          width_ft: airportType === 'small_airport' ? 100 : 148,
          surface: airportType === 'small_airport' ? 'ASP' : 'CON',
          lighted: true,
          closed: false,
          le_ident: '18',
          he_ident: '36',
          le_heading_deg: 175,
          he_heading_deg: 355,
          le_lat: null,
          le_lon: null,
          he_lat: null,
          he_lon: null,
        },
      ];
    }

    const normalizedRunways = runways.map((r, idx) => {
      const isGa = archStyle === 'ga_airfield';
      const lengthM = Math.max(isGa ? 750 : 1400, (r.length_ft || (isGa ? 2800 : 8500)) * FT_TO_M);
      const widthM = Math.max(isGa ? 28 : 42, (r.width_ft || (isGa ? 100 : 148)) * FT_TO_M);
      const leIdent = r.le_ident || '18';
      const heIdent = r.he_ident || '36';
      const surface = normalizeSurface(r.surface, isGa ? 'ASP' : 'CON');

      let headingDeg =
        r.le_heading_deg != null
          ? normalizeHeadingDeg(r.le_heading_deg)
          : parseHeadingFromIdent(leIdent) ?? 180;

      const hasEndpoints =
        r.le_lat != null && r.le_lon != null && r.he_lat != null && r.he_lon != null;

      return {
        id: r.id || `${code}-R${idx}`,
        leIdent,
        heIdent,
        label: `${leIdent} / ${heIdent}`,
        lengthM,
        widthM,
        surface,
        headingDeg,
        lighted: r.lighted !== false,
        hasEndpoints,
        leLat: hasEndpoints ? r.le_lat : null,
        leLon: hasEndpoints ? r.le_lon : null,
        heLat: hasEndpoints ? r.he_lat : null,
        heLon: hasEndpoints ? r.he_lon : null,
      };
    });

    return {
      icao: code,
      iata: a.iata || '',
      name: a.name,
      cnName,
      continent: meta.continent || '亚洲',
      country: meta.country || '中国',
      state: meta.state || province,
      city: meta.city || a.municipality || province,
      province,
      region: a.iso_region,
      isWorldWonder: Boolean(meta.isWorldWonder),
      wonderName: meta.wonderName || '',
      wonderTag: meta.wonderTag || '',
      wonderFocus: meta.wonderFocus || null,
      type: airportType,
      archStyle,
      terminalSide,
      lat: a.lat,
      lon: a.lon,
      elevationM,
      priority: meta.priority ?? (airportType === 'large_airport' ? 25 : airportType === 'medium_airport' ? 50 : 80),
      featured: Boolean(meta.featured),
      onlineScenic: Boolean(meta.onlineScenic),
      runways: normalizedRunways,
    };
  });

  // Layer 2 Global Scenic Alpine & Himalayan Airports (streamed on demand via AWS Terrarium + Esri + IndexedDB cache)
  const GLOBAL_SCENIC_AIRPORTS = [
    {
      icao: 'LOWI',
      iata: 'INN',
      name: 'Innsbruck Kranebitten Airport (Alps)',
      cnName: '阿尔卑斯 · 因斯布鲁克机场',
      continent: '欧洲',
      country: '奥地利',
      state: '蒂罗尔州',
      city: '因斯布鲁克',
      province: '世界奇观',
      region: 'AT-7',
      isWorldWonder: true,
      wonderName: '阿尔卑斯山谷',
      wonderTag: '奥地利蒂罗尔 · 雪峰河谷',
      wonderFocus: null,
      type: 'medium_airport',
      archStyle: 'regional_modern',
      terminalSide: 1,
      lat: 47.2602,
      lon: 11.3440,
      elevationM: 581,
      priority: 101,
      featured: true,
      onlineScenic: true,
      runways: [
        {
          id: 'LOWI-08-26',
          leIdent: '08',
          heIdent: '26',
          label: '08 / 26',
          lengthM: 2000,
          widthM: 45,
          surface: 'ASP',
          headingDeg: 79,
          lighted: true,
          hasEndpoints: true,
          leLat: 47.2585,
          leLon: 11.3310,
          heLat: 47.2619,
          heLon: 11.3569,
        },
      ],
    },
    {
      icao: 'LSGS',
      iata: 'SIR',
      name: 'Sion Airport (Matterhorn / Valais Alps)',
      cnName: '阿尔卑斯 · 马特洪峰锡永峡谷',
      continent: '欧洲',
      country: '瑞士',
      state: '瓦莱州',
      city: '锡永',
      province: '世界奇观',
      region: 'CH-VS',
      isWorldWonder: true,
      wonderName: '马特洪峰',
      wonderTag: '瑞士瓦莱 · 阿尔卑斯',
      wonderFocus: null,
      type: 'medium_airport',
      archStyle: 'regional_modern',
      terminalSide: -1,
      lat: 46.2196,
      lon: 7.3268,
      elevationM: 483,
      priority: 102,
      featured: true,
      onlineScenic: true,
      runways: [
        {
          id: 'LSGS-07-25',
          leIdent: '07',
          heIdent: '25',
          label: '07 / 25',
          lengthM: 2000,
          widthM: 42,
          surface: 'ASP',
          headingDeg: 71,
          lighted: true,
          hasEndpoints: true,
          leLat: 46.2166,
          leLon: 7.3145,
          heLat: 46.2225,
          heLon: 7.3390,
        },
      ],
    },
    {
      icao: 'VNLK',
      iata: 'LUA',
      name: 'Lukla Tenzing-Hillary Airport (Mt. Everest)',
      cnName: '喜马拉雅 · 珠峰卢卡拉机场',
      continent: '亚洲',
      country: '尼泊尔',
      state: '科西省',
      city: '卢卡拉',
      province: '世界奇观',
      region: 'NP-P1',
      isWorldWonder: true,
      wonderName: '珠穆朗玛峰',
      wonderTag: '世界之巅 · 喜马拉雅',
      wonderFocus: null,
      type: 'medium_airport',
      archStyle: 'vip_classic',
      terminalSide: -1,
      lat: 27.6878,
      lon: 86.7314,
      elevationM: 2846,
      priority: 103,
      featured: true,
      onlineScenic: true,
      runways: [
        {
          id: 'VNLK-06-24',
          leIdent: '06',
          heIdent: '24',
          label: '06 / 24',
          lengthM: 1650,
          widthM: 40,
          surface: 'ASP',
          headingDeg: 60,
          lighted: true,
          hasEndpoints: false,
          leLat: null,
          leLon: null,
          heLat: null,
          heLon: null,
        },
      ],
    },
  ];

  airports.push(...GLOBAL_SCENIC_AIRPORTS);
  for (const ap of airports) {
    ap.searchText = buildAirportSearchText(ap);
  }
  airports.sort((a, b) => a.priority - b.priority || a.icao.localeCompare(b.icao));
  return airports;
}

/**
 * Projects an airport's runways into Three.js local XZ meters using the active LocalProjection.
 */
export function resolveAirportRunwaysLocal(airport, projection) {
  const apCenter = projection.latLonToXZ(airport.lat, airport.lon);
  return airport.runways.map((r) => {
    let leX, leZ, heX, heZ, headingDeg, lengthM;
    if (r.hasEndpoints) {
      const le = projection.latLonToXZ(r.leLat, r.leLon);
      const he = projection.latLonToXZ(r.heLat, r.heLon);
      leX = le.x;
      leZ = le.z;
      heX = he.x;
      heZ = he.z;
      const dx = heX - leX;
      const dz = heZ - leZ;
      lengthM = Math.hypot(dx, dz);
      headingDeg = dirXZToHeading(dx, dz);
    } else {
      lengthM = r.lengthM;
      headingDeg = r.headingDeg;
      const dir = headingToDirXZ(headingDeg);
      const half = lengthM / 2;
      leX = apCenter.x - dir.x * half;
      leZ = apCenter.z - dir.z * half;
      heX = apCenter.x + dir.x * half;
      heZ = apCenter.z + dir.z * half;
    }

    const centerX = (leX + heX) / 2;
    const centerZ = (leZ + heZ) / 2;
    const dir = headingToDirXZ(headingDeg);
    const right = { x: -dir.z, z: dir.x }; // right-hand perpendicular in XZ

    return {
      ...r,
      leX,
      leZ,
      heX,
      heZ,
      centerX,
      centerZ,
      lengthM,
      headingDeg,
      reverseHeadingDeg: normalizeHeadingDeg(headingDeg + 180),
      dir,
      right,
    };
  });
}
