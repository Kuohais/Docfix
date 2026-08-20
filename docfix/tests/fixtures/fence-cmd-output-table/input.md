# 基于官方发布base镜像搭建ixstream环境

#  1 环境准备(这里以MR卡，x86环境为例)

宿主机确保已经安装好驱动。

#mkdir /root/data

#  2 安装镜像

#bash corex-docker-installer-4.3.8-10.2-ubuntu20.04-py3.10-x86_64.run，默认配置，直接选择install

#  3 启动容器

#docker run -dit -v /usr/src:/usr/src -v /lib/modules:/lib/modules -v /dev:/dev -v /root/data:/root/data -v /home:/home --network=host --name=core4.8-ixstream --pid=host --ipc=host --privileged --cap-add=ALL corex:4.3.8 /bin/bash

查看容器id

#docker ps

CONTAINER ID   IMAGE         COMMAND       CREATED      STATUS      PORTS     NAMES
faab025e9616   corex:4.3.8   "/bin/bash"   3 days ago   Up 3 days             core4.8-ixstream

#  进入容器进行配置

#docker exec -it faab025e9616 /bin/bash

进入容器后
