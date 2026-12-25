# ConvertDuck 部署方式变更

当前后端已改为单机部署。请使用[单机后端部署指南](./backend-deployment.md)。

已有服务器先看[原地迁移](./backend-deployment.md#已有服务器原地迁移)，保留现有 MySQL、Redis、文件卷和公网域名。在同一台机器运行 API 与 Worker，Nginx 将 API 和文件请求分别转发到本机的 3000 和 9000 端口。
