# 离线安装 Docker

## x86_64

所有离线包通过 SFTP 下载。

```bash
# 下载安装包
get /client_tmp/support/docker-20.10.14.tgz /home
get /client_tmp/support/docker.service /home
get /client_tmp/support/daemon.json /home
```

Docker安装（如果系统已经安装，可以跳过）：

下载安装包：

```bash
get /client_tmp/support/docker-20.10.14.tgz /home
get /client_tmp/support/docker.service /home
get /client_tmp/support/daemon.json /home
```

安装docker：

```bash
cd /home
tar -zxvf docker-20.10.14.tgz
systemctl start docker
```
