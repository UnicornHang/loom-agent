"""Bounded OpenAI-compatible text calls with DNS-pinned public TLS destinations."""
import http.client
import ipaddress
import json
import socket
import ssl
from urllib.parse import urlsplit, quote

class ModelCallError(Exception):
    pass

def endpoint(value):
    try:
        parsed = urlsplit(value)
        if (parsed.scheme != 'https' or not parsed.hostname or parsed.username is not None
                or parsed.port == 0 or any(c in value for c in '?#\\{}')
                or not value.isascii() or any(ord(c) <= 32 or ord(c) == 127 for c in value)
                or parsed.path.rstrip('/').lower().endswith(('/chat/completions', '/embeddings', '/responses'))):
            raise ValueError
    except ValueError:
        raise ModelCallError('请填写 HTTPS 基础地址，不含凭据、查询参数或具体调用路径') from None
    return parsed


def check_status(status):
    if status == 200:
        return
    reason = {400: '模型名称或参数不兼容', 401: '请检查 API Key', 402: '供应商余额不足',
              403: '请检查模型权限和地区限制', 404: '请检查基础地址和模型 ID',
              429: '供应商限流或额度不足'}.get(status, '供应商请求失败')
    raise ModelCallError(f'{reason}（HTTP {status}）')


def chat_payload(host, model, messages, max_tokens, temperature):
    body = {'model': model, 'messages': messages}
    if host == 'api.openai.com':
        body['max_completion_tokens'] = max_tokens
        if model.startswith(('gpt-5', 'o1', 'o3', 'o4')):
            return body
    else:
        body['max_tokens'] = max_tokens
    if host == 'api.deepseek.com' and model.startswith(('deepseek-v4', 'deepseek-flash')):
        body['thinking'] = {'type': 'disabled'}
    if (host == 'dashscope.aliyuncs.com' or host.endswith('.maas.aliyuncs.com')) and model.startswith(('qwen3', 'qwen4-max', 'qwen-plus', 'qwen-flash')):
        body['enable_thinking'] = False
    body['temperature'] = temperature
    return body

def public_addresses(host: str, port: int):
    try:
        addresses = list(dict.fromkeys(info[4][0] for info in socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)))
    except (OSError, UnicodeError):
        raise ModelCallError('模型地址无法解析') from None
    if not addresses or any(not ip.is_global or ip.is_multicast for ip in map(ipaddress.ip_address, addresses)):
        raise ModelCallError('模型地址必须解析为公网地址')
    return addresses

class PinnedHTTPS(http.client.HTTPSConnection):
    def __init__(self, host, address, port, timeout):
        super().__init__(host, port=port, timeout=timeout, context=ssl.create_default_context())
        self.address = address

    def connect(self):
        raw = socket.create_connection((self.address, self.port), self.timeout)
        try: self.sock = self._context.wrap_socket(raw, server_hostname=self.host)
        except Exception:
            raw.close()
            raise

def complete(base_url: str, api_key: str, model: str, messages: list, max_tokens: int, temperature: float, timeout: int):
    parsed = endpoint(base_url)
    port = parsed.port or 443
    address = public_addresses(parsed.hostname, port)[0]
    connection = PinnedHTTPS(parsed.hostname, address, port, min(timeout, 120))
    payload = json.dumps(chat_payload(parsed.hostname, model, messages, max_tokens, temperature)).encode()
    path = quote(parsed.path.rstrip('/') + '/chat/completions', safe='/%:@')
    try:
        connection.request('POST', path, body=payload, headers={'Authorization': f'Bearer {api_key}', 'Content-Type': 'application/json', 'Accept-Encoding': 'identity'})
        response = connection.getresponse()
        check_status(response.status)
        raw = response.read(2_000_001)
        if len(raw) > 2_000_000: raise ModelCallError('模型响应超过大小限制')
        result = json.loads(raw)
        choice = result['choices'][0]
        if choice.get('finish_reason') == 'length':
            raise ModelCallError('输出被截断，请提高输出 Token 上限或选择非推理模型')
        text = choice['message']['content']
        if not isinstance(text, str) or not text.strip(): raise ModelCallError('模型未返回有效文本')
        return {'text': text, 'usage': result.get('usage')}
    except ModelCallError: raise
    except Exception: raise ModelCallError('模型请求超时或响应格式不兼容，请检查连接配置') from None
    finally: connection.close()


def embed(base_url, api_key, model, text, timeout=30):
    import math
    parsed = endpoint(base_url)
    port = parsed.port or 443
    connection = PinnedHTTPS(parsed.hostname, public_addresses(parsed.hostname, port)[0], port, timeout)
    try:
        connection.request('POST', quote(parsed.path.rstrip('/') + '/embeddings', safe='/%:@'), body=json.dumps({'model': model, 'input': text}).encode(), headers={'Authorization': 'Bearer ' + api_key, 'Content-Type': 'application/json', 'Accept-Encoding': 'identity'})
        response = connection.getresponse()
        check_status(response.status)
        raw = response.read(1_000_001)
        if len(raw) > 1_000_000: raise ModelCallError('嵌入响应过大')
        value = json.loads(raw)
        vector = value['data'][0]['embedding']
        if not isinstance(vector, list) or not 1 <= len(vector) <= 4096 or not all(isinstance(v, (float, int)) and math.isfinite(v) for v in vector): raise ModelCallError('嵌入向量格式不支持')
        norm = math.sqrt(sum(v * v for v in vector))
        if norm == 0 or not math.isfinite(norm): raise ModelCallError('嵌入向量无效')
        usage = value.get('usage')
        return {'embedding': [v / norm for v in vector], 'usage': {**usage, 'completion_tokens': 0} if isinstance(usage, dict) else None}
    except ModelCallError: raise
    except Exception: raise ModelCallError('嵌入请求超时或格式不兼容') from None
    finally: connection.close()
