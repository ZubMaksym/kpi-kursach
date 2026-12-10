# Розгортання на Railway

Проєкт складається із трьох сервісів. Публічний HTTPS-домен має тільки `web`, який запускає Nginx, Next.js і NestJS. PostgreSQL та HTTP API LiveKit доступні через приватну мережу. Для аудіо й відео LiveKit використовує Railway TCP Proxy.

| Сервіс | Джерело | Мережа |
| --- | --- | --- |
| `web` | Корінь репозиторію, `Dockerfile` | Публічний HTTPS, порт застосунку `8080` |
| `livekit` | `infra/railway/livekit` як корінь сервісу | Приватний HTTP `7880`, TCP Proxy на `7881` |
| `Postgres` | Шаблон Railway PostgreSQL із томом | Приватний `DATABASE_URL` |

Створіть окремий Railway-проєкт із сервісами `web` і `livekit` та PostgreSQL із томом. Для `web` згенеруйте публічний домен на порт `8080`, для `livekit` створіть TCP Proxy з цільовим портом `7881`. PostgreSQL має залишатися приватним.

Встановіть у налаштуваннях Railway health check `/api/health` для `web` з тайм-аутом 120 секунд та `/` для `livekit` з тайм-аутом 60 секунд. У кожному сервісі залиште одну репліку. Стан кімнати та Socket.IO-з'єднання зберігаються в пам'яті одного процесу.

У Railway задайте `JWT_SECRET` для `web` і згенеруйте окрему пару `LIVEKIT_API_KEY` та `LIVEKIT_API_SECRET` як спільні змінні. Обидва секрети повинні мати щонайменше 32 символи. Приклад прив’язок у Railway:

| Сервіс | Змінна | Значення |
| --- | --- | --- |
| `web` | `PORT` | `8080` |
| `web` | `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` |
| `web` | `LIVEKIT_URL` | `http://${{livekit.RAILWAY_PRIVATE_DOMAIN}}:7880` |
| `web` | `LIVEKIT_API_KEY` / `LIVEKIT_API_SECRET` | Відповідні спільні змінні |
| `livekit` | `PORT` | `7880` |
| `livekit` | `LIVEKIT_KEYS` | `${{shared.LIVEKIT_API_KEY}}: ${{shared.LIVEKIT_API_SECRET}}` |

Виконайте початкове розгортання після `railway link`.

~~~sh
railway up infra/railway/livekit --path-as-root --service livekit
railway up --service web
~~~

`web` застосовує міграції PostgreSQL перед стартом. Перевірте `/api/health` через публічний домен, потім відкрийте окремі сесії організатора й гостя та перевірте звук і відео. Наявна локальна база лишається окремою від Railway.

## CI та автоматичний деплой

[GitHub Actions](../.github/workflows/ci.yml) перевіряє pull requests і push у `main` та `codex/**`. У GitHub створіть середовище `railway-production`, додайте туди секрет `RAILWAY_TOKEN` із Railway Project Token для `production`, а в змінні репозиторію додайте `RAILWAY_PROJECT_ID`. Після успішних перевірок на `main` workflow завантажує нову збірку `web` у Railway. Зміни медіасервера розгортайте окремою командою.

На планах Railway без вихідного SMTP електронні запрошення й відновлення пароля потребують окремого поштового рішення. За замовчуванням пошта й зовнішній календар у хмарному середовищі не налаштовані.
