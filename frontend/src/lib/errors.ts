const messages: Record<string, string> = {
  NETWORK_FAILURE: 'Немає зв’язку із сервером. Перевірте підключення й повторіть спробу.',
  UNEXPECTED_RESPONSE: 'Не вдалося отримати дані. Спробуйте ще раз.',
  SESSION_CHANGED: 'Обліковий запис змінився. Оновіть сторінку та перевірте дані.',
  ACCOUNT_CHANGED: 'Обліковий запис змінився. Оновіть сторінку та перевірте дані.',
  SESSION_REQUIRED: 'Увійдіть до облікового запису та повторіть дію.',
  SESSION_REVOCATION_UNAVAILABLE: 'Не вдалося завершити сеанс. Зачекайте трохи й повторіть дію.',
  ACCOUNT_DELETE_BUSY: 'Зараз не вдалося видалити профіль. Зачекайте трохи й повторіть спробу.',
  AUTH_REQUIRED: 'Увійдіть до облікового запису та повторіть дію.',
  UNAUTHORIZED: 'Увійдіть до облікового запису та повторіть дію.',
  INVALID_CREDENTIALS: 'Неправильна електронна пошта або пароль.',
  INVALID_EMAIL: 'Введіть дійсну електронну адресу.',
  EMAIL_ALREADY_REGISTERED: 'Цю електронну адресу вже зареєстровано.',
  INVALID_NAME: 'Введіть ім’я довжиною до 60 символів.',
  INVALID_PASSWORD: 'Виберіть пароль із принаймні 8 символів, зокрема літерою й цифрою. Якщо він дуже довгий, скоротіть його.',
  INCORRECT_PASSWORD: 'Пароль неправильний. Спробуйте ще раз.',
  INVALID_RESET_TOKEN: 'Посилання для відновлення недійсне або термін його дії минув. Запитайте нове посилання.',
  INVALID_VERIFICATION_TOKEN: 'Посилання для підтвердження недійсне або прострочене. Надішліть новий лист із профілю.',
  VERIFICATION_RATE_LIMITED: 'Зачекайте хвилину перед повторним надсиланням листа.',
  CALENDAR_UNAVAILABLE: 'Підключення Google Calendar зараз недоступне.',
  ROOM_NOT_FOUND: 'Кімнату не знайдено. Перевірте код або посилання.',
  ROOM_ENDED: 'Цю зустріч завершено.',
  ROOM_LOCKED: 'Організатор заблокував вхід до зустрічі.',
  ROOM_NOT_STARTED: 'Зустріч ще не почалася. Перевірте час початку.',
  ROOM_FULL: 'У кімнаті вже максимальна кількість учасників.',
  GUESTS_DISABLED: 'Для участі в цій зустрічі потрібен обліковий запис.',
  GUEST_NAME_REQUIRED: 'Введіть ім’я, яке бачитимуть інші учасники.',
  INVALID_ROOM_PASSWORD: 'Введіть правильний пароль кімнати.',
  INVALID_INVITE_PASSWORD: 'Пароль у запрошенні має збігатися з паролем кімнати.',
  ROOM_ACCESS_REVOKED: 'Ваш доступ до цієї кімнати відкликано.',
  INVALID_ROOM_TOKEN: 'Повторно приєднайтеся до кімнати.',
  INVALID_LIVEKIT_TOKEN: 'Доступ до відеозв’язку завершився. Повторно приєднайтеся до кімнати.',
  WRONG_ROOM_TOKEN: 'Повторно приєднайтеся до потрібної кімнати.',
  INVALID_START_TIME: 'Виберіть дату й час початку в майбутньому.',
  INVALID_END_TIME: 'Завершення має бути пізніше за початок.',
  INVALID_TITLE: 'Введіть назву зустрічі довжиною до 120 символів.',
  INVALID_ROOM_TIME: 'Перевірте дати й час початку та завершення.',
  HOST_REQUIRED: 'Ця дія доступна організатору зустрічі.',
  MODERATOR_REQUIRED: 'Ця дія доступна організатору або модератору.',
  PROTECTED_PARTICIPANT: 'Змінювати стан організатора чи іншого модератора з вашою роллю неможливо.',
  INVALID_MODERATOR_TARGET: 'Модератором можна призначити лише учасника з акаунтом.',
  CANNOT_REMOVE_HOST: 'Організатор залишається в кімнаті, доки сам її не покине.',
  PARTICIPANT_NOT_FOUND: 'Учасник уже вийшов або недоступний.',
  MEDIA_LOCKED: 'Модератор вимкнув цей пристрій. Надішліть запит на ввімкнення.',
  MEDIA_REQUEST_NOT_FOUND: 'Цей запит уже розглянуто або учасник вийшов.',
  INVALID_MESSAGE: 'Повідомлення має містити від 1 до 2000 символів.',
  FILE_TOO_LARGE: 'Файл перевищує допустимий розмір.',
  INVALID_AVATAR: 'Виберіть зображення PNG, JPEG або WebP розміром до 2 МБ.',
  AVATAR_REQUIRED: 'Виберіть зображення для аватара.',
  AVATAR_NOT_FOUND: 'Аватар недоступний.',
  INVALID_FILE: 'Перевірте файл і повторіть завантаження.',
  INVALID_FILE_UPLOAD: 'Виберіть один файл і повторіть завантаження.',
  FILE_REQUIRED: 'Виберіть файл для завантаження.',
  FILE_NOT_FOUND: 'Цей файл більше недоступний.',
  PAYLOAD_TOO_LARGE: 'Файл перевищує допустимий розмір.',
  MAIL_SEND_FAILED: 'Не вдалося надіслати лист. Спробуйте ще раз пізніше.',
  MAIL_UNAVAILABLE: 'Надсилання листів тимчасово недоступне.',
  MEDIA_UNAVAILABLE: 'Відеозв’язок тимчасово недоступний. Спробуйте ще раз.',
  SERVICE_UNAVAILABLE: 'Сервіс тимчасово недоступний. Спробуйте пізніше.',
  UPSTREAM_UNAVAILABLE: 'Сервіс тимчасово недоступний. Спробуйте пізніше.',
  DATABASE_UNAVAILABLE: 'Сервіс тимчасово недоступний. Спробуйте пізніше.',
  VALIDATION_FAILED: 'Перевірте введені дані й повторіть спробу.',
  INVALID_REQUEST: 'Перевірте введені дані й повторіть спробу.',
  INVALID_JSON: 'Не вдалося надіслати дані. Спробуйте ще раз.',
  FORBIDDEN: 'Ви не маєте доступу до цієї дії.',
  ORIGIN_FORBIDDEN: 'Відкрийте застосунок і повторіть дію.',
  NOT_FOUND: 'Запитаний ресурс не знайдено.',
  CONFLICT: 'Дані змінилися. Оновіть сторінку й повторіть спробу.',
  GONE: 'Ця дія більше недоступна.',
  METHOD_NOT_ALLOWED: 'Ця дія наразі недоступна.',
  INTERNAL_ERROR: 'Не вдалося виконати дію. Спробуйте ще раз.',
  RATE_LIMITED: 'Забагато спроб. Зачекайте трохи й повторіть дію.',
  SIGNAL_UNAVAILABLE: 'Зв’язок із кімнатою перервався. Повторіть дію після підключення.',
  SIGNAL_TIMEOUT: 'Дію не підтверджено. Перевірте стан кімнати перед повторною спробою.',
  RECORDING_UNSUPPORTED: 'Цей браузер не підтримує локальний запис конференції.',
  RECORDING_PREPARATION_FAILED: 'Не вдалося підготувати локальний запис.',
  RECORDING_INTERRUPTED: 'Запис перервано. Перевірте доступність відеозв’язку.',
  RECORDING_AUDIO_UNAVAILABLE: 'Не вдалося підготувати звук для запису.',
  RECORDING_INDICATOR_UNAVAILABLE: 'Не вдалося підтвердити індикатор запису. Спробуйте ще раз.',
  RECORDING_NOT_FOUND: 'Цей запис недоступний у вашому профілі.',
  HTTP_BAD_REQUEST: 'Перевірте введені дані й повторіть спробу.',
  HTTP_FORBIDDEN: 'Ви не маєте доступу до цієї дії.',
  HTTP_NOT_FOUND: 'Запитаний ресурс не знайдено.',
  HTTP_CONFLICT: 'Дані змінилися. Оновіть сторінку й повторіть спробу.',
  HTTP_GONE: 'Ця дія більше недоступна.',
};

export function localizeError(code: string | undefined): string | undefined {
  return code && Object.hasOwn(messages, code) ? messages[code] : undefined;
}

export class UiError extends Error {
  readonly code: string | undefined;

  constructor(code: string | undefined, diagnostic: string) {
    super(diagnostic);
    this.code = code;
  }
}

export function errorMessage(error: unknown, fallback = 'Не вдалося виконати дію. Спробуйте ще раз.') {
  return (error instanceof UiError ? localizeError(error.code) : undefined) ?? fallback;
}

export function httpFallbackCode(status: number) {
  switch (status) {
    case 400: return 'HTTP_BAD_REQUEST';
    case 401: return 'SESSION_REQUIRED';
    case 403: return 'HTTP_FORBIDDEN';
    case 404: return 'HTTP_NOT_FOUND';
    case 409: return 'HTTP_CONFLICT';
    case 410: return 'HTTP_GONE';
    case 413: return 'FILE_TOO_LARGE';
    case 429: return 'RATE_LIMITED';
  }
}
