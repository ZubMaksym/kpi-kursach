# Розгортання на Railway

## Окремі сервіси

Створіть у спільному середовищі Railway п’ять сервісів. Браузер відкриває один HTTPS-домен шлюзу. Nginx спрямовує сторінки й ресурси до Next.js, а `/api/`, `/socket.io/` і `/livekit/` до NestJS. Сигналізація використовує WSS на тому самому домені. Медіа WebRTC йдуть до LiveKit через окремий публічний TCP Proxy.

| Сервіс | Налаштування джерела | Порт і доступ | Healthcheck |
| --- | --- | --- | --- |
| `gateway` | Корінь сервісу `/infra/gateway`, локальний `Dockerfile` | `8080`, публічний HTTPS-домен | `/api/health` |
| `frontend` | Корінь сервісу `/frontend`, локальний `Dockerfile` | `3000`, приватна мережа | `/` |
| `core` | Корінь сервісу `/backend`, локальний `Dockerfile` | `3001`, приватна мережа | `/api/health` |
| `livekit` | Корінь сервісу `/infra/railway/livekit`, локальний `Dockerfile` | `7880` у приватній мережі, TCP Proxy з цільовим портом `7881` | `/` |
| `Postgres` | Шаблон Railway PostgreSQL 17 із постійним томом | Приватний `DATABASE_URL` | За шаблоном |

Залиште одну репліку `core`: стан активних кімнат і з’єднань Socket.IO належить одному процесу. Задайте корені сервісів у налаштуваннях джерела. Dockerfile в кожному корені Railway виявить автоматично. Приватні домени стають доступні після запуску сервісів. [Корені сервісів](https://docs.railway.com/builds/build-configuration), [приватна мережа](https://docs.railway.com/networking/private-networking), [перевірки готовності](https://docs.railway.com/deployments/healthchecks).

Додайте спільні змінні `JWT_SECRET`, `LIVEKIT_API_KEY` і `LIVEKIT_API_SECRET`. Для кожного секрету використайте окреме випадкове значення від 32 символів. Надайте JWT-секрет лише шлюзу і ядру, а пару LiveKit лише ядру й медіасерверу. Нижче вказані прив’язки для назв сервісів із таблиці.

| Сервіс | Змінна | Значення |
| --- | --- | --- |
| `gateway` | `GATEWAY_MODE` | `railway` |
| `gateway` | `PORT` | `8080` |
| `gateway` | `APP_URL` | `https://${{RAILWAY_PUBLIC_DOMAIN}}` |
| `gateway` | `CORE_UPSTREAM` | `${{core.RAILWAY_PRIVATE_DOMAIN}}:3001` |
| `gateway` | `FRONTEND_UPSTREAM` | `${{frontend.RAILWAY_PRIVATE_DOMAIN}}:3000` |
| `gateway`, `core` | `JWT_SECRET` | `${{shared.JWT_SECRET}}` |
| `frontend` | `PORT` | `3000` |
| `frontend` | `HOSTNAME` | `::` |
| `core` | `PORT` | `3001` |
| `core` | `TRUST_PROXY_HOPS` | `1` |
| `core` | `APP_URL` | `https://${{gateway.RAILWAY_PUBLIC_DOMAIN}}` |
| `core` | `LIVEKIT_PUBLIC_URL` | `wss://${{gateway.RAILWAY_PUBLIC_DOMAIN}}/livekit` |
| `core` | `DATABASE_URL` | `${{Postgres.DATABASE_URL}}` |
| `core` | `LIVEKIT_URL` | `http://${{livekit.RAILWAY_PRIVATE_DOMAIN}}:7880` |
| `core` | `LIVEKIT_API_KEY` | `${{shared.LIVEKIT_API_KEY}}` |
| `core` | `LIVEKIT_API_SECRET` | `${{shared.LIVEKIT_API_SECRET}}` |
| `livekit` | `PORT` | `7880` |
| `livekit` | `LIVEKIT_KEYS` | `${{shared.LIVEKIT_API_KEY}}: ${{shared.LIVEKIT_API_SECRET}}` |

Якщо користуєтеся власним доменом, вкажіть цей самий HTTPS origin у `APP_URL` ядра і шлюзу без кінцевого слеша. Значення `LIVEKIT_PUBLIC_URL` має містити цей домен і шлях `/livekit`. Railway завершує TLS на публічному HTTPS-домені. Приватний HTTP-порт шлюзу приймає запити від Railway; початкова IP-адреса клієнта передається ядру для обмеження частоти запитів. Railway автоматично додає параметри публічного TCP Proxy, за якими LiveKit оголошує ICE-адресу. [Заголовки Railway Edge](https://docs.railway.com/networking/public-networking/specs-and-limits), [TCP Proxy](https://docs.railway.com/networking/tcp-proxy), [змінні Railway](https://docs.railway.com/variables/reference).

Після налаштування джерел розгорніть спочатку PostgreSQL, LiveKit і фронтенд, потім ядро і шлюз. Ядро застосовує Prisma-міграції перед запуском. Конфігурація нижче задає 120 секунд для перевірки готовності ядра, щоб початкова міграція могла завершитися. Під’єднайте [GitHub Actions](../.github/workflows/ci.yml) до розгортань, виберіть робочу гілку й увімкніть **Wait for CI** у кожному GitHub-сервісі.

Шлюз перевіряє підпис HMAC-SHA256, видавця, призначення і час дії JWT на захищених HTTP-маршрутах. Ядро перевіряє стан сесії, доступ до кімнати та дозволи учасника за даними PostgreSQL. Негайне відкликання сесій і закриття активних з’єднань виконує ядро. Шлюз звіряє Origin браузера для всіх змінювальних API-запитів і сигналізації. Ядро перевіряє кімнатний токен із кадру Socket.IO та окремий токен LiveKit.

### Конфігурація збірки й перевірок готовності

Файл [`.railway/railway.ts`](../.railway/railway.ts) задає корені збірки, Dockerfile builder і healthcheck для `gateway`, `frontend` і `core`. Він використовує `main` у репозиторії проєкту. Для форка або іншої гілки змініть `repository` і `branch` у файлі. Шляхи `rootDirectory` рахуються від кореня GitHub-репозиторію. Railway бере `Dockerfile` з кожного такого каталогу. Для нових сервісів застосовуйте Infrastructure as Code через CLI. Підтримка `railway.toml` та `railway.json` завершується 1 січня 2027 року. [Infrastructure as Code](https://docs.railway.com/infrastructure-as-code), [параметри збірки](https://docs.railway.com/builds/build-configuration).

У новому середовищі підключіть Railway CLI до потрібного проєкту й середовища командою `railway link`. Встановіть пакет і перегляньте план із кореня репозиторію.

~~~sh
npm install --prefix .railway --no-package-lock
railway config plan --file .railway/railway.ts
~~~

Звірте середовище, три назви сервісів та їхні корені. Застосовуйте зміни за окремою командою `railway config apply --file .railway/railway.ts` після перевірки плану. Конфігурація керує трьома застосунковими сервісами через іменований partial `videoconf-app`. Змінні, публічний домен, PostgreSQL і LiveKit задайте окремо за таблицями вище. Перед першою перевіркою готовності переконайтеся, що потрібні змінні доступні. [Правила власності partial](https://docs.railway.com/infrastructure-as-code#ownership-rules).

### Redis для перевірки сесій

Ядро підтримує PostgreSQL як джерело перевірки активних сесій і відкликання. Для оптимізованого режиму розгорніть один приватний Redis 7.4 на порті `6379` без тому. Запускайте Redis командою `redis-server --save "" --appendonly no`, щоб після перезапуску PostgreSQL перевіряв сесії, для яких зникли короткоживучі дозволи. Задайте `AUTH_REDIS_URL=redis://${{auth-cache.RAILWAY_PRIVATE_DOMAIN}}:6379`, якщо назвали цей сервіс `auth-cache`. Під час міграції використовуйте той самий Redis у всіх екземплярах `core` та `web`, які працюють з однією базою і змінюють сесії. Використовуйте окремий Redis без реплік і відновлення зі знімків. Перед відключенням кешу або поверненням до старої версії зупиніть усі процеси, що записують сесії, і перезапустіть цей Redis порожнім. Далі запустіть узгоджену версію ядра. Якщо Redis не налаштовано, залиште `AUTH_REDIS_URL` порожнім в усіх екземплярах.

### Перевірка розгортання

1. Через HTTPS-домен шлюзу відкрийте `/` і `/api/health`. Запит до `/api/users/me` без cookie має повертати 401.
2. Зареєструйте тестовий обліковий запис, підтвердьте email і ввійдіть. Перевірте профіль, вихід та відхилення попередньої сесії.
3. Створіть кімнату й зайдіть до неї як організатор і гість у двох окремих сеансах. Перевірте WSS для Socket.IO та LiveKit, двосторонні звук і відео, чат і дозволений обмін файлами. Перевірку аудіо та відео через Railway виконайте з клієнтів поза серверною мережею.
4. Перевірте підключення персонального Google Calendar і заплануйте зустріч із запрошенням, якщо налаштовані обидві інтеграції.

## Сумісне розгортання одним сервісом `web`

Для чинного розгортання можна залишити `web` з кореневим [Dockerfile](../Dockerfile) і тими самими окремими `livekit` і `Postgres`. `web` слухає порт `8080` і перед запуском Next.js, NestJS і Nginx застосовує міграції. Збережіть публічний домен і healthcheck `/api/health`. Перенесіть до `web` змінні з рядків `core`, крім `PORT` і `TRUST_PROXY_HOPS`. Використайте домен `web` для `APP_URL` і `LIVEKIT_PUBLIC_URL`; образ також може вивести їх із власного `RAILWAY_PUBLIC_DOMAIN`.

Для переходу на окремі сервіси спершу перевірте їх у тестовому середовищі з окремою базою та SFU. Перед зміною робочої схеми збережіть резервну копію PostgreSQL. Виберіть час, коли немає активних зустрічей, і збережіть чинні секрет JWT та домен застосунку. Перемкніть трафік після перевірки готовності нових сервісів. У разі проблем домен можна повернути до `web`, якщо його версія сумісна з уже застосованими змінами БД. Для повернення тримайте образ `web`, зібраний з того самого коміту, що й `core`.

## Gmail API

Для підтвердження адреси, запрошень і відновлення пароля налаштуйте Gmail API. Власник службової скриньки може створити клієнт Desktop app у [персональному режимі Google Auth Platform](https://console.cloud.google.com/auth/overview/personal) і ввімкнути [Gmail API](https://console.cloud.google.com/apis/library/gmail.googleapis.com). Під час одноразової OAuth-авторизації запитайте доступ `https://www.googleapis.com/auth/gmail.send` і отримайте refresh token для офлайн-надсилання.

Задайте у `core` (або `web` для сумісного розгортання) `GMAIL_FROM`, `GMAIL_CLIENT_ID`, `GMAIL_CLIENT_SECRET` і `GMAIL_REFRESH_TOKEN`. Локальна розробка використовує тестовий SMTP за відсутності змінних Gmail.

## Google Calendar

Увімкніть [Google Calendar API](https://console.cloud.google.com/apis/library/calendar-json.googleapis.com). Для персональних календарів створіть окремий OAuth-клієнт типу **Web application**. Зареєструйте HTTPS URI перенаправлення `https://<домен>/api/users/me/calendar/callback` і вкажіть його у `GOOGLE_CALENDAR_OAUTH_REDIRECT_URI` ядра. Задайте також `GOOGLE_CALENDAR_OAUTH_CLIENT_ID`, `GOOGLE_CALENDAR_OAUTH_CLIENT_SECRET` та `GOOGLE_CALENDAR_TOKEN_KEY`. Ключ має містити 32 випадкові байти у Base64, наприклад з `openssl rand -base64 32`. Зберігайте його між розгортаннями для читання вже зашифрованих токенів. Користувач під’єднує власний календар через профіль.

Для спільного службового календаря задайте `GOOGLE_CALENDAR_ID`, `GOOGLE_CALENDAR_CLIENT_ID`, `GOOGLE_CALENDAR_CLIENT_SECRET` і `GOOGLE_CALENDAR_REFRESH_TOKEN`. Створіть цей календар через [Calendar API](https://developers.google.com/workspace/calendar/api/v3/reference/calendars/insert), а під час OAuth-авторизації запитайте `https://www.googleapis.com/auth/calendar.app.created`. У сумісному розгортанні обидва набори змінних належать сервісу `web`.

Запрошення на заплановану зустріч містить посилання для додавання події у власний Google Calendar та файл `videoconf.ics` для імпорту в інші календарі.
