from datetime import datetime, timedelta, timezone

import httpx
import pytest

from app.collectors.ranked_articles import ITHomeDaily


@pytest.fixture
def daily_board():
    def build(*bodies, title='测试文章'):
        published = datetime.now(timezone(timedelta(hours=8))) - timedelta(hours=1)
        links = ''.join(f'<a href="https://www.ithome.com/1/047/{n}.htm">标题</a>'
                        for n in range(123, 123 + len(bodies)))
        index = f'<ul id="d-1">无关栏目</ul><div id="rank"><ul id="d-1">{links}</ul></div>'

        def request(req):
            if str(req.url) == ITHomeDaily.endpoint:
                return httpx.Response(200, text=index)
            assert req.url.host == 'www.ithome.com'
            body = bodies[int(req.url.path[-7:-4]) - 123]
            if body is None:
                return httpx.Response(404)
            page = f"""<h1>{title}</h1><span id="pubtime_baidu">{published:%Y/%m/%d %H:%M:%S}</span>
                <span id="author_baidu">作者：<strong>测试作者</strong></span>
                <div id="paragraph">{body}</div><img src="//img.ithome.com/outside.jpg"><video></video>"""
            return httpx.Response(200, text=page)

        return ITHomeDaily(httpx.MockTransport(request))
    return build
