# 并列章节里的阿拉伯序号

## 环境准备

宿主机需要预先装好容器运行时。

## 安装依赖

```bash
pip install demo-toolkit==2.0
```

## 启动服务

```bash
python -m demo.server --port 8080
```

## 验证

### 健康检查

```bash
curl http://localhost:8080/health
```

### 版本检查

```bash
curl http://localhost:8080/version
```
