from datetime import datetime, timedelta, timezone

import httpx
import pytest
from sqlalchemy import create_engine
from app.models import User
from fastapi.testclient import TestClient
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool
from app.db import Base, get_db
from app.main import app
from app.security import hash_password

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


@pytest.fixture
def store():
    engine = create_engine('sqlite://', connect_args={'check_same_thread': False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    sessions = sessionmaker(engine, expire_on_commit=False)

    def test_db():
        with sessions() as db:
            yield db

    with sessions() as db:
        db.add(User(username='test', role='admin', password_hash=hash_password('TestPassword123!')))
        db.commit()
    app.dependency_overrides[get_db] = test_db
    client = TestClient(app)
    try:
        login = client.post('/api/v1/auth/login', json={'username': 'test', 'password': 'TestPassword123!'})
        assert login.status_code == 200
        yield sessions, client, {'X-CSRF-Token': client.cookies['loom_csrf']}
    finally:
        client.close()
        app.dependency_overrides.pop(get_db)
        engine.dispose()
