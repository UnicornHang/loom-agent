"""WeChat Official Account draft API. No publication or broadcast calls."""
import http.client
import json
from html import escape
from io import BytesIO
from urllib.parse import urlencode, urlsplit

import httpx
from PIL import Image, ImageOps


class DraftError(Exception):
    def __init__(self, message, *, uncertain=False):
        super().__init__(message)
        self.uncertain = uncertain


def jpeg(data: bytes) -> bytes:
    try:
        with Image.open(BytesIO(data)) as image:
            if image.format not in ('JPEG', 'PNG', 'WEBP') or image.width * image.height > 25_000_000:
                raise ValueError()
            image.thumbnail((1600, 1600))
            rgba = ImageOps.exif_transpose(image).convert('RGBA')
            rgb = Image.new('RGB', rgba.size, 'white')
            rgb.paste(rgba, mask=rgba.getchannel('A'))
            for quality in (88, 75, 60):
                output = BytesIO()
                rgb.save(output, format='JPEG', quality=quality)
                if output.tell() < 1_000_000:
                    return output.getvalue()
    except (OSError, ValueError, Image.DecompressionBombError):
        pass
    raise DraftError('图片无效或过大，请换用较小的 JPG、PNG 或 WebP 图片')


def render(units, urls):
    parts = []
    for unit in units:
        text = '<br/>'.join(escape(line) for line in unit['text'].splitlines())
        parts.append(f'<p style="font-size:16px;line-height:1.85;margin:0 0 18px;color:#262626">{text}</p>')
        if key := unit.get('image_asset_id'):
            parts.append(f'<p><img style="max-width:100%" src="{escape(urls.get(key, ""))}"/></p>')
    html = ''.join(parts)
    if len(html) >= 20000 or len(html.encode()) >= 1_000_000:
        raise DraftError('排版后内容过长，请精简正文或减少配图')
    return html


def _post(path, field, *, token=None, data=None, image=None):
    # Avoid HTTP client request logging: WeChat requires a token in the URL.
    params = {'access_token': token} if token else {}
    if path == 'material/add_material':
        params['type'] = 'image'
    if image is not None:
        upload = httpx.Request('POST', 'https://api.weixin.qq.com', files={'media': ('image.jpg', image, 'image/jpeg')})
        body, mime = upload.read(), upload.headers['Content-Type']
    else:
        body, mime = json.dumps(data, ensure_ascii=False).encode(), 'application/json; charset=utf-8'
    conn = http.client.HTTPSConnection('api.weixin.qq.com', timeout=15)
    try:
        conn.request('POST', '/cgi-bin/' + path + ('?' + urlencode(params) if params else ''),
                     body=body, headers={'Content-Type': mime})
        response = conn.getresponse()
        if response.status != 200:
            raise ValueError()
        result = json.loads(response.read(65536))
        if not isinstance(result, dict):
            raise ValueError()
        code = int(result.get('errcode', 0))
        if code:
            hint = {40001: '请检查 AppSecret 或访问令牌', 40013: '请检查 AppID', 40164: '请配置服务器 IP 白名单',
                    48001: '请检查公众号接口权限', 45009: '调用次数已达上限', 42001: '访问令牌已过期',
                    45003: '请缩短标题', 45004: '请缩短摘要'}.get(code, '请核对公众号配置与图文内容')
            raise DraftError(f'微信接口返回错误 {code}，{hint}')
        value = result.get(field)
        if not isinstance(value, str) or not value.strip() or (field == 'media_id' and len(value) > 512):
            raise ValueError()
        return value
    except (OSError, http.client.HTTPException, ValueError, TypeError, OverflowError):
        if path == 'draft/add':
            raise DraftError('微信未返回明确结果，请先到公众号草稿箱核对，系统不会重复提交', uncertain=True) from None
        raise DraftError('微信连接或素材上传异常，请检查网络和素材后重试') from None
    finally:
        conn.close()


def access_token(app_id, secret):
    return _post('stable_token', 'access_token', data={
        'grant_type': 'client_credential', 'appid': app_id, 'secret': secret, 'force_refresh': False})


def send_draft(app_id, secret, metadata, units, cover, pictures):
    token = access_token(app_id, secret)
    urls = {}
    for key, picture in pictures.items():
        url = _post('media/uploadimg', 'url', token=token, image=picture)
        try:
            parts = urlsplit(url)
            if parts.scheme not in ('https', 'http') or not (parts.hostname or '').endswith(('.qpic.cn', '.qlogo.cn')):
                raise ValueError()
        except ValueError:
            raise DraftError('微信未返回有效配图地址') from None
        urls[key] = url
    content = render(units, urls)
    thumb = _post('material/add_material', 'media_id', token=token, image=cover)
    article = {**metadata, 'content': content, 'thumb_media_id': thumb, 'article_type': 'news'}
    return _post('draft/add', 'media_id', token=token, data={'articles': [article]})
