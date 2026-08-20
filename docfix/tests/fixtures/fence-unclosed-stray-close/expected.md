# 漏收口撞上多余收口

## 解压安装包

```bash
cd /data
tar -zxvf demo.tar.gz
```

## 发起请求

```bash
curl -X POST "http://localhost:8080/v1/chat" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "demo",
    "max_tokens": 512
  }'
```

## 查看状态

```bash
docker ps
```
