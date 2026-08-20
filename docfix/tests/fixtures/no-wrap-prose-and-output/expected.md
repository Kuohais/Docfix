# 不应误包

解压文件：

下载安装包：

进入容器后

下面是命令输出，不要当成可执行命令包进 bash 框：

```bash
docker ps
CONTAINER ID   IMAGE         COMMAND       CREATED      STATUS      PORTS     NAMES
faab025e9616   corex:4.3.8   "/bin/bash"   3 days ago   Up 3 days             core4.8-ixstream
```

单独一行路径不是命令：

/data/models

真正的标题不要当成提示符命令：

## 进入容器进行配置

## 测试环境
