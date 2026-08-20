方括号提示符与续行

1、拉起容器

[root@localhost ~]# docker run -d --name demo \
 -v /data/models:/data/models \
 -p 8000:8000 \
 example/runtime:1.0

2、进入容器

[root@localhost ~]# docker exec -it demo /bin/bash

[root@localhost ~]# 进入容器后先确认挂载是否正确

3、退出

[root@localhost /data]# exit
