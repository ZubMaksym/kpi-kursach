# Розгортання на Railway

Публічний HTTPS-домен має тільки `web`, який запускає Nginx, Next.js і NestJS. PostgreSQL та HTTP API LiveKit доступні через приватну мережу. Для аудіо й відео LiveKit використовує Railway TCP Proxy.

| Сервіс | Джерело | Мережа |
| --- | --- | --- |
| `web` | Корінь репозиторію, `Dockerfile` | Публічний HTTPS, порт застосунку `8080` |
| `livekit` | `infra/railway/livekit` як корінь сервісу | Приватний HTTP `7880`, TCP Proxy на `7881` |
| `Postgres` | `ghcr.io/railwayapp-templates/postgres-ssl:17` із томом | Приватний `DATABASE_URL` |
| `prisma-studio` | `infra/railway/studio` як корінь сервісу | Лише loopback, порт `5555` |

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

## Prisma Studio

Для `prisma-studio` додайте приватний `DATABASE_URL` на роль `videoconf_studio`. Після міграцій запустіть [reader.sql](../infra/railway/studio/reader.sql) від імені адміністратора PostgreSQL. Під час першого запуску передайте `studio_verifier` зі SCRAM-верифікатором нового пароля. Роль має доступ лише на читання до подань користувачів, кімнат, учасників і чату в схемі `studio`.

~~~sh
railway up infra/railway/studio --path-as-root --service prisma-studio
railway ssh config --service prisma-studio --alias railway-videoconf-studio --identity-file ~/.ssh/railway-videoconf-ed25519
ssh -N -o ExitOnForwardFailure=yes -L 127.0.0.1:5555:127.0.0.1:5555 railway-videoconf-studio
~~~

Зареєструйте свій публічний SSH-ключ у Railway перед підключенням. Поки SSH-тунель відкритий, Studio доступна на [http://localhost:5555](http://localhost:5555). У списку Schema виберіть `studio`, далі відкрийте `User` або інше подання. Сервісу Studio не потрібен публічний домен або TCP Proxy.

## CI та автоматичний деплой

[GitHub Actions](../.github/workflows/ci.yml) перевіряє pull requests і push у `main` та `codex/**`. Під'єднайте репозиторій GitHub до сервісу `web` у Railway, виберіть `main` і ввімкніть Wait for CI. Railway розгортає `web` після успішних перевірок нової версії. Зміни медіасервера розгортайте окремою командою.

На планах Railway без вихідного SMTP електронні запрошення й відновлення пароля потребують окремого поштового рішення. За замовчуванням пошта й зовнішній календар у хмарному середовищі не налаштовані.
