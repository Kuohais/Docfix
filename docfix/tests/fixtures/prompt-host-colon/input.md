user@host 冒号提示符与回显

1、查看容器

user@node-01:~$ docker ps

CONTAINER ID   IMAGE                 STATUS         NAMES
9f2a1c4d5e6f   example/runtime:1.0   Up 2 minutes   demo

2、切到数据目录后查看权限

root@node-01:/data# ls -l

total 8
drwxr-xr-x 2 root root 4096 Jan  1 00:00 models

3、退出登录

user@node-01:~$ exit
