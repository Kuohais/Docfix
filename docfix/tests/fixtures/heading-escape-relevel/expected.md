# Qwen3-8B-GGUF用llamacpp模型部署

## 测试环境

● SDK 版本：4.4.0
● GPU 型号：天数加速卡
● CPU 架构：x86_64
● 模型所需最低 GPU 数量：** 1

## 创建容器

### 获取镜像

请联系developers@iluvatar.com获取相关文件

### 创建容器

使用以下命令创建并启动容器：

```bash
docker run -dit \
--name=llamacpp \
llama-cpp:v1.1.1 \
/bin/bash
```

## 模型部署

### 下载权重

```bash
pip install modelscope
```

### 启动模型

```bash
cd /data/models/Qwen3-8B-GGUF
llama-server -m Qwen3-8B-Q4_K_M.gguf --host 0.0.0.0 --port 8000
```
