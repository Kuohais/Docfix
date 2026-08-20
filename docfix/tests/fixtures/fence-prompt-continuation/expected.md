# ixstream 容器配置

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

```bash
apt update -y
apt-get install -y glib2.0 \
    libgstreamer1.0 \
    libgstreamer1.0-dev \
    gstreamer1.0-tools \
    flex \
    bison
```
