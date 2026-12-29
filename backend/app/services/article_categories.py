"""Deterministic editorial routing, independent of model calls and product industries."""
import re

CHANNELS = {
    'cnwomen_home': '家庭情感',
    'gmw_edu': '教育校园', 'gmw_wenyi': '文艺娱乐', 'gmw_travel': '旅行美食',
    'gmw_sports': '体育赛事',
    'cnwomen_family': '家庭情感', 'cnwomen_parenting': '亲子教育', 'cnwomen_education': '亲子教育',
    'worker_rights': '职场权益', 'worker_health': '健康科普', 'worker_society': '社会民生',
}
CHINA_NEWS = {
    'sh': '社会民生', 'gn': '国内时政', 'gj': '国际新闻', 'cj': '财经商业', 'fortune': '财经商业',
    'jk': '健康科普', 'edu': '教育校园', 'cul': '文化阅读', 'ty': '体育赛事', 'yl': '文艺娱乐',
    'it': '科技数码', 'business': '财经商业', 'auto': '汽车出行', 'life': '生活方式',
    'travel': '旅行美食', 'ga': '综合新闻', 'tw': '综合新闻', 'hr': '综合新闻', 'mil': '国际新闻',
}
# Match a relationship and a concrete disagreement, not every story about parents.
FAMILY_DISPUTE = re.compile(
    r'家事纠纷|家庭矛盾|家庭纠纷|家庭争议|家庭暴力|家暴|婆媳矛盾|抚养权|抚养费|赡养费|赡养纠纷|离婚纠纷|遗产纠纷|彩礼纠纷'
    r'|(?=.*(?:夫妻|丈夫|妻子|婆媳|婆婆|儿媳|公婆|父母|子女|兄妹|姐弟|兄弟姐妹|老人|婚后|离婚|彩礼|赡养|遗产))'
    r'(?=.*(?:谁来|该不该|凭什么|要不要|不同意|拒绝|不肯|争吵|争执|矛盾|分歧|纠纷|争议|闹翻|返还|分割|争夺|对簿公堂))'
)

RULES = [
    ('亲子教育', r'亲子|家校|家庭教育|家长|育儿|养育|幼儿|青春期|孩子|儿童|宝宝|早教|托育'),
    ('家庭情感', r'亲密关系|家庭关系|情感|夫妻|婚恋|结婚|离婚|婚姻|婆媳|恋爱|彩礼|伴侣|父母|养老照护'),
    ('职场权益', r'劳动合同|劳动者|劳动争议|职场|加班|工资|求职|招聘|工伤|欠薪|就业|年终奖'),
    ('教育校园', r'高考|中考|校园|高校|大学生|考研|招生|学校|教育部|中小学|教师'),
    ('体育赛事', r'赛事|锦标赛|联赛|世界杯|奥运|决赛|乒乓球|足球|篮球|马拉松|夺冠'),
    ('健康科普', r'健康|医疗|医院|门诊|就医|医生|患者|疾病|疫苗|病毒|肿瘤|糖尿病|用药|中医药|营养|睡眠'),
    ('汽车出行', r'车型|汽车|新车|电动车|高铁|航班|地铁|高速公路|交通|铁路|12306'),
    ('文化阅读', r'读书|书评|阅读|文学|文化遗产|博物馆|非遗|考古|书展|作家'),
    ('文艺娱乐', r'电影|电视剧|票房|首映|开播|演员|演唱会|综艺|音乐会|游戏'),
    ('旅行美食', r'景区|旅游|文旅|旅行|美食|探店|菜谱|烹饪'),
    ('科技数码', r'数码|手机|科技|芯片|人工智能|机器人|大模型|算法|航天|电脑|耳机|智能体|AI\b|iPhone'),
    ('财经商业', r'股市|金融|经济|融资|银行|财报|营收|投资|消费|房价|利率|上市公司|GDP'),
    ('社会民生', r'居民|社区|民生|警方|通报|物业|法院|民警|社保|救助|养老|纠纷'),
    ('生活方式', r'家居|日常|生活|穿搭|收纳|宠物|家务|厨房|气温|寒潮|降雪|天气|寒冷|防寒'),
]


def category(source, title, tags, url='', industry=''):
    if source == 'manual' and industry not in ('', '通用', '自动判断', '3C'):
        return industry
    if FAMILY_DISPUTE.search(title):
        return '家庭争议'
    if source == 'cnwomen_home' and re.search(r'家庭.*教育|孩子|亲子|育儿|未成年人|家长', title):
        return '亲子教育'
    if source in CHANNELS:
        return CHANNELS[source]
    match = re.match(r'https://www\.chinanews\.com\.cn/([a-z]+)/', url or '')
    channel = CHINA_NEWS.get(match[1]) if match else None
    for label, pattern in RULES:
        if re.search(pattern, title, re.I):
            if channel and channel not in ('社会民生', '教育校园', '综合新闻', '财经商业') and label not in ('亲子教育', '家庭情感'):
                return channel
            return label
    if channel:
        return channel
    for label, pattern in RULES:
        if re.search(pattern, ' '.join(tags), re.I):
            return label
    if source == 'gmw_life':
        return '生活方式'
    return '科技数码' if source in ('ithome_daily', 'ifanr_articles') else '综合新闻'
