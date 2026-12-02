# Guía de commits técnicos — ReviewIQ-Agent

Repositorio oficial: `https://github.com/Gerstep360/ReviewIQ-Agent.git` (rama principal: `main`).

## Formato obligatorio (Conventional Commits)

```text
tipo(alcance): cambio específico con intención
```

- **Tipos permitidos:** `feat`, `fix`, `refactor`, `perf`, `docs`, `test`, `chore`, `build`.
- **Alcances recomendados:** `agent`, `nlp`, `ml`, `api`, `backend`, `web`, `db`, `deps`, `docs`, `git`, `tests`.
- **Reglas de redacción:**
  - Escribir en imperativo, minúsculas y sin nombres de usuario en el mensaje (la autoría se conserva mediante `git config user.name` / `user.email`).
  - Documentar en el cuerpo del commit: **qué cambió**, **por qué** y **cómo se verificó**.
  - Realizar commits atómicos por área y su respectivo `push` después de verificar cada cambio concreto.

## Plantilla local de commits

Activar la plantilla incluida en el repositorio (`.gitmessage`):

```bash
git config commit.template .gitmessage
```

Ver la [guía completa de responsabilidades y flujo Git](docs/09-GIT-ROLES-COMMITS.md).
