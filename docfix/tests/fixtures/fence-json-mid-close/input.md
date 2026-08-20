# DeepSeek-OCR 图片识别

##  2\. 图片识别测试（本地图片，注意修改图片路径）

```bash
    curl -s -X POST "http://localhost:8000/v1/chat/completions" \
      -H "Content-Type: application/json" \
      -d "{
```
        \"model\": \"/data/models/DeepSeek-OCR\",
        \"messages\": [
          {
            \"role\": \"user\",
            \"content\": [
              {\"type\": \"text\", \"text\": \"Please extract all text from this image\"},
              {\"type\": \"image_url\", \"image_url\": {\"url\": \"data:image/png;base64,$(base64 -w0 /data/test.png)\"}}
            ]
          }
        ],
        \"max_tokens\": 1024,
        \"temperature\": 0.0
      }"

#  五、性能基准测试

##  执行基准测试

进入容器执行性能测试。
