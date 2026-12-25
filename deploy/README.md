# Deployment templates

Start with the [local first run](../docs/FIRST_RUN.md). Files here are generic templates, not a configured hosted service. Replace example domains and paths with your own; keep secrets outside Git. No deployment is performed by cloning or testing this repository.

The app has filesystem and private Blob storage adapters, plus a separate Codex research worker. Hosted setup, billing, authentication and recovery need their own review. The local synthetic test does not certify a hosted deployment. Do not expose a server until its origin, tenant access, backup and recovery settings have been verified.

По-русски: начните с локальной установки. Здесь только шаблоны для собственного сервера, без конфигурации и секретов основателя. Проверка локального сценария не является проверкой удалённого пилота.
