# vLLM 启动

环境变量前缀应与命令一起进入代码框：

```bash
VLLM_ENFORCE_CUDA_GRAPH=1 VLLM_USE_V1=0 vllm serve /home/Qwen3-30B-A3B-w4a8 --port 8000
```

相对路径调用也应包进框：

```bash
./configure --enable-shared --with-ssl
sed -i "1885s/pass/pass/" setup.py
```
