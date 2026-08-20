# 并列章节里的阿拉伯序号

#  一、环境准备

宿主机需要预先装好容器运行时。

#  二、安装依赖

pip install demo-toolkit==2.0

#  3. 启动服务

python -m demo.server --port 8080

#  四、验证

##  1）健康检查

curl http://localhost:8080/health

##  2）版本检查

curl http://localhost:8080/version
