# 基于官方发布base镜像搭建ixstream环境

## 环境准备(这里以MR卡，x86环境为例)

宿主机确保已经安装好驱动。

```bash
mkdir /root/data
```

## 安装镜像

```bash
bash corex-docker-installer-4.3.8-10.2-ubuntu20.04-py3.10-x86_64.run，默认配置，直接选择install
```

## 启动容器

```bash
docker run -dit -v /usr/src:/usr/src -v /lib/modules:/lib/modules -v /dev:/dev -v /root/data:/root/data -v /home:/home --network=host --name=core4.8-ixstream --pid=host --ipc=host --privileged --cap-add=ALL corex:4.3.8 /bin/bash
```

查看容器id

```bash
docker ps
CONTAINER ID   IMAGE         COMMAND       CREATED      STATUS      PORTS     NAMES
faab025e9616   corex:4.3.8   "/bin/bash"   3 days ago   Up 3 days             core4.8-ixstream
```

## 进入容器进行配置

```bash
docker exec -it faab025e9616 /bin/bash
```

进入容器后
