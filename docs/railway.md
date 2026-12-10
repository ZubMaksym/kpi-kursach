# Розгортання на Railway

Проєкт складається із трьох сервісів. Публічний HTTPS-домен має тільки `web`, який запускає Nginx, Next.js і NestJS. PostgreSQL та HTTP API LiveKit доступні через приватну мережу. Для аудіо й відео LiveKit використовує Railway TCP Proxy.

| Сервіс | Джерело | Мережа |
| --- | --- | --- |
| `web` | Корінь репозиторію, `Dockerfile` | Публічний HTTPS, порт застосунку `8080` |
| `livekit` | `infra/railway/livekit` як корінь сервісу | Приватний HTTP `7880`, TCP Proxy на `7881` |
| `Postgres` | `ghcr.io/railwayapp-templates/postgres-ssl:17` із томом | Приватний `DATABASE_URL` |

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

[GitHub Actions](../.github/workflows/ci.yml) перевіряє pull requests і push у `main` та `codex/**`. Під'єднайте репозиторій GitHub до сервісу `web` у Railway, виберіть `main` і ввімкніть Wait for CI. Railway розгортає `web` після успішних перевірок нової версії. Зміни медіасервера розгортайте окремою командою.

## Gmail API

Для запрошень і відновлення пароля на Railway Hobby налаштуйте Gmail API. Для однієї скриньки власник може створити клієнт Desktop app у [персональному режимі Google Auth Platform](https://console.cloud.google.com/auth/overview/personal) і ввімкнути [Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com). Під час одноразової OAuth-авторизації запитайте доступ `https://www.googleapis.com/auth/gmail.send` і отримайте refresh token для офлайн-надсилання.

Для сервісу `web` задайте `GMAIL_FROM` (авторизована Gmail-адреса, за потреби з іменем відправника), `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET` і `GMAIL_REFRESH_TOKEN`. Оновіть усі чотири змінні перед новим деплоєм. Локальна розробка використовує тестовий SMTP, коли змінні Gmail відсутні.

## Google Calendar

Увімкніть [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com) у Google-проєкті. Авторизуйте окремий OAuth refresh token з дозволом `https://www.googleapis.com/auth/calendar.app.created`. Створіть додатковий календар VideoConfPro через [Calendar API](https://developers.google.com/workspace/calendar/api/v3/reference/calendars/insert).

У змінних сервісу `web` задайте `GOOGLE_CALENDAR_ID` створеного календаря та `GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET` і `GOOGLE_CALENDAR_REFRESH_TOKEN`. Заплановані зустрічі додаються до цього календаря на одну годину. Подія містить назву зустрічі, час і посилання на кімнату. Бекенд автоматично оновлює OAuth access token.

Запрошення на заплановану зустріч також містить посилання для додавання події у власний Google Calendar та файл `videoconf.ics` для імпорту в інші календарі.
