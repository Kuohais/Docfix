# 不应补围栏的情形

## 孤立单行不动手

total 12

上面这行虽然长得像 ls 输出，但只有一行，证据不足。

## 只有 total 没有权限行

total 24
total 48

## 已在围栏内的不重复包

```text
(APIServer pid=1) INFO:     Started server process [1]
(APIServer pid=1) INFO:     Application startup complete.
```

## 中文正文不受影响

INFO:     这一行带中文说明，不当作纯回显
