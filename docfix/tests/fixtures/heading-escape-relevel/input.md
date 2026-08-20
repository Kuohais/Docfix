# Qwen3-8B-GGUF用llama​cpp模型部署

#  一、测试环境

  * SDK版本：4.4.0
  * GPU型号：天数加速卡
  * CPU架构：x86_64
  * **模型所需最低GPU数量：** 1

#  二、创建容器

##  1\. 获取镜像

请联系developers@iluvatar.com获取相关文件

##  2\. 创建容器

使用以下命令创建并启动容器：

docker run -dit \
--name=llamacpp \
llama-cpp:v1.1.1 \
/bin/bash

#  三、模型部署

##  1\. 下载权重

pip install modelscope

##  2\. 启动模型

cd /data/models/Qwen3-8B-GGUF

llama-server -m Qwen3-8B-Q4_K_M.gguf --host 0.0.0.0 --port 8000
