# JSON 单引号中途收口

## 发送请求

```bash
curl -s -X POST "http://localhost:8000/v1/chat/completions" \
  -H "Content-Type: application/json" \
  -d '{
```
    "model": "/data/models/demo",
    "messages": [{"role": "user", "content": "hi"}],
    "max_tokens": 16
  }'

## 下一步

继续其它测试。