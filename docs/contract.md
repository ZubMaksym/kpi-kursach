# Контракт платформи відеоконференцій

Усі запити з браузера проходять через один origin. REST має префікс `/api`, JSON без обгортки, дати ISO 8601 UTC, ідентифікатори є рядками. REST повертає помилки з HTTP 4xx/5xx, стабільним кодом і діагностикою англійською у `{code,message}`. Інтерфейс добирає український текст за кодом. Невідома помилка має загальне повідомлення для користувача. Успіх без даних повертає `{ok:true}`. Для профілю використовується HttpOnly cookie JWT. Клієнт не зберігає токен профілю в JS.

## Обліковий запис

- `POST /auth/register {name,email,password}` і `POST /auth/login {email,password}` встановлюють cookie та повертають User. Пароль від 8 символів з літерою й цифрою, до 72 байтів UTF-8.
- `POST /auth/logout {}`, `POST /auth/forgot-password {email}`, `POST /auth/reset-password {token,password}`. Посилання з листа веде на `/reset-password?token=...`.
- `POST /auth/verify-email {token}` підтверджує адресу після дії користувача. Посилання з листа діє 24 години. `POST /auth/resend-verification {}` повторно надсилає лист для поточного акаунта. Реєстрація одразу відкриває власний кабінет.
- `GET /users/me/calendar` показує стан персонального календаря, `POST /users/me/calendar/connect` починає OAuth, `GET /users/me/calendar/callback` завершує підключення в тій самій сесії. `DELETE /users/me/calendar` від’єднує календар.
- `GET /users/me`, `PATCH /users/me {name}`, `POST /users/me/avatar` (multipart поле file, PNG/JPEG/WebP до 2 MiB) повертають User = `{id,name,email,emailVerified:boolean,avatarUrl:string|null}`. GET без сесії повертає 401. DELETE /users/me з JSON {password} видаляє профіль.

У запитах зміни імені, аватара, видалення профілю, створення чи видалення кімнати, надсилання запрошення й приєднання клієнт передає `X-Expected-User-Id`. Значенням є ID користувача, для якого відкрили форму, або `guest` для гостьового входу. Сервер визначає акаунт за cookie та відхиляє розбіжність з HTTP 409 до виконання дії. На захищених маршрутах за відсутності чинного токена Nginx може відхилити запит з HTTP 401 ще до цієї перевірки. Заголовок не надає прав і залишається необов’язковим для сумісності з попередніми API-клієнтами. Після конфлікту користувач має переглянути актуальні дані й підтвердити дію повторно.

## Кімнати

Room = `{code,title,kind,startsAt:string|null,endsAt:string|null,endedAt:string|null,allowGuests:boolean,hasPassword:boolean,isHost:boolean,isModerator:boolean,locked:boolean,inviteUrl:string}`. Посилання веде на `/rooms/{code}`. Запланована зустріч має початок і кінець вікна. Для швидкої обидва значення дорівнюють null. Поле endedAt містить фактичний час завершення. Організатор одночасно є модератором.

- `GET /rooms` повертає Room[] власних, делегованих і запрошених зустрічей, включно із завершеними. Для поштового запрошення адреса акаунта має бути підтверджена. `GET /rooms/stats` повертає `{attendedSeconds,hostedInterviews}` для поточного акаунта. Перетини часу участі обліковуються один раз. `GET /rooms/:code` доступний гостям, повертає Room.
- `POST /rooms {title,kind?:'meeting'|'interview',startsAt?:string,endsAt?:string,allowGuests:boolean,generatePassword:boolean}` повертає Room з додатковими полями `password:string|null` (лише під час створення), `calendarStatus:'synced'|'disabled'|'failed'`. Назва 1–120 символів. Для планування з налаштованим календарем узгодити запис БД та запит календаря як на рис. 1.2, врахувати часткові збої.
- Для попередніх клієнтів, які передають лише початок, тривалість становить одну годину. Такий самий інтервал отримують уже заплановані зустрічі під час міграції. Інтерфейс перевіряє місцеві дати й надсилає обидві межі в UTC. Календар, запрошення та файл ICS використовують цей самий інтервал.
- Після кінця вікна кімната залишається відкритою, доки у ній є учасники. Сервер автоматично завершує порожні прострочені зустрічі, включно із зустрічами, до яких ніхто не входив. Вони потрапляють до історії.
- `DELETE /rooms/:code` доступний організатору. Після підтвердження в кабінеті зустріч зникає зі списку й історії, а запрошення втрачає чинність. Активні учасники отримують повідомлення про завершення. Локально збережені відеозаписи залишаються у власника.
- `POST /rooms/:code/invite {email,password?:string}` надсилає SMTP запрошення від організатора. Пароль передається лише з результату створення і перевіряється перед включенням у лист. Можна надіслати лише посилання.
- `POST /rooms/:code/join {name?:string,password?:string}` повертає `{room:Room,participant:Participant,roomToken:string,livekitToken:string,livekitUrl:string}`. Ім’я гостя 1–60 символів. Профіль має пріоритет. Організатор входить без пароля. До початку запланованої зустрічі гість або інший учасник отримує 403, після завершення всі отримують 410. Дані доступу зберігати лише у пам'яті. LiveKit identity = Participant.id, назва кімнати LiveKit = code.
- `POST /rooms/:code/files` (multipart file до 10 MiB з Authorization: Bearer roomToken) зберігає вкладення, створює й транслює Message та повертає його. `GET /rooms/:code/files/:id` з тим самим Bearer віддає файл для завантаження.

## Signaling Gateway

Socket.IO на `/socket.io`, namespace за замовчуванням, auth `{token:roomToken}`, автоматична підписка під час підключення. Після перепідключення повторити синхронізацію. Клієнт з'єднується з LiveKit через livekitUrl (ws або wss, шлях /livekit). Для SDP/ICE браузер використовує протокол LiveKit. Nest Signaling Gateway проксіює /livekit/rtc та /livekit/rtc/... до SFU зі зняттям /livekit, включно з upgrade та HTTP перевіркою підключення. Nginx передає /livekit/... в Nest без зміни URL.

- Participant = `{id,name,isHost:boolean,isModerator:boolean,isGuest:boolean,avatarUrl:string|null,mic:boolean,camera:boolean,handRaised:boolean,micLocked:boolean,cameraLocked:boolean,micRequested:boolean,cameraRequested:boolean}`. Початково обидва пристрої вимкнені. Message = `{id,senderId,senderName,createdAt,text:string|null,file:{id,name,size:number}|null}`.
- Сервер → клієнт: `room:state {participants:Participant[],messages:Message[],recording:boolean}` після підключення, `room:participants Participant[]` після зміни складу чи статусів, `chat:message Message`, `room:muted {source:'mic'|'camera'}`, `room:unmute-request {}` (лише пропозиція), `room:kicked {}`, `room:ended {}`, `room:recording {recording:boolean}`. Повідомлення у хронологічному порядку, дедуплікація за id.
- Клієнт → сервер з callback `{ok:boolean,code?:string,message?:string}`: `media:state {mic:boolean,camera:boolean}`, `chat:send {text}` (1–2000 символів), `moderation:mute {id,source:'mic'|'camera'}`, `moderation:mute-all {}`, `moderation:request-unmute {id}`, `moderation:kick {id}`, `moderation:end {}`, `moderation:recording {recording:boolean}`. Організатор може призначити або відкликати роль зареєстрованого учасника командою `moderation:set-moderator {targetId,enabled:boolean}`. Делегований модератор керує мікрофонами й камерами звичайних учасників і може видаляти їх із кімнати. Делегований модератор не може застосувати ці дії до власника чи іншого модератора. Щоб видалити чинного модератора, власник спершу відкликає його роль. Блокування входу, запис і завершення доступні власнику. Запис на пристрої організатора через MediaRecorder з видимим індикатором для всіх. Звичайний вихід закриває обидва з'єднання.

Учасник піднімає або опускає свою руку командою `hand:set {raised:boolean}`. Кімната отримує актуальні стани в `room:participants`, а нове підключення отримує їх у `room:state`.

Після модераторського вимкнення мікрофона або камери учасник може надіслати `media:request-enable {source}`. Організатор або модератор відповідає `moderation:grant-media {id,source,allow:boolean}`. Джерела мають окремі дозволи. Схвалення дає змогу користувачу самому ввімкнути пристрій. Демонстрацію екрана можна поєднувати з камерою й розгортати для перегляду.

Поле `locked:boolean` у Room та room:state відображає блокування входу з рис. 4.6. Команда організатора `moderation:lock {locked:boolean}` транслює `room:locked {locked:boolean}`. Коли вхід заблоковано, нові запити на приєднання від неорганізаторів отримують 403, чинні сесії зберігаються.

Кожне підключення організатора керує власним локальним записом. `room:state.recording` і `room:recording.recording` мають значення `true`, доки хоча б одне активне підключення оголошує запис. Повторна зупинка того самого джерела не впливає на інші. Від’єднання або відкликання доступу прибирає джерело, повторний вхід не продовжує його автоматично. Сервер зберігає цей стан у пам’яті одного екземпляра Signaling Gateway. Стара колонка `Room.recording` залишається для сумісності й не визначає індикатор.

## Змінні сервера

`PORT=3001`, `TRUST_PROXY_HOPS=1`, `APP_URL=https://localhost:8443`, `DATABASE_URL`, `JWT_SECRET`, `LIVEKIT_URL=http://livekit:7880`, `LIVEKIT_PUBLIC_URL=wss://localhost:8443/livekit`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `SMTP_HOST=mailpit`, `SMTP_PORT=1025`, `SMTP_FROM`, `SMTP_USER`, `SMTP_PASS`, `SMTP_SECURE=false`, `SMTP_REQUIRE_TLS=false`, `GOOGLE_CALENDAR_ID`, `GOOGLE_CALENDAR_ACCESS_TOKEN`, `LOG_DIR=/app/logs`. Секрети й адреси задає середовище. У браузері всі REST та Socket.IO URL відносні.
