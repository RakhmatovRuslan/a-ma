# SmartCast Backend

API для CMS и Android-плееров SmartCast (digital signage).

Система из трёх репозиториев:

| Репозиторий | Что внутри |
|---|---|
| `a-ma` (этот) | Backend: Node.js, Express, PostgreSQL, Prisma |
| `smartcast-web` | CMS: React + Vite, панель управления экранами и контентом |
| `smartcast-android` | Плеер для Android TV / приставок / планшетов (Kotlin) |

## Возможности

- Организации и пользователи (OWNER / ADMIN / EDITOR), JWT-авторизация
- Подключение устройства по 6-значному коду, который показывается на экране
- Медиатека: картинки, видео (загрузка файлов), ссылки на YouTube, веб-страницы
- Плейлисты с порядком и длительностью показа каждого элемента
- Расписания: диапазон дат, время (в том числе через полночь), дни недели, приоритет
- Ориентация экрана: горизонтальная, вертикальная, и обе перевёрнутые
- Манифест для устройства с ETag: плеер опрашивает сервер и скачивает изменения только когда они есть
- Heartbeat: статус онлайн/офлайн и что сейчас играет на экране

## Как это работает

```
Android плеер                      Backend                          CMS
--------------                     -------                          ---
POST /api/device/register   ->  создаёт Screen, выдаёт token + код
показывает код 123456
                                                               <-  POST /api/screens/pair {code}
GET /api/device/manifest    ->  плейлисты + расписания + ориентация
(каждые 15 сек, If-None-Match)  304 если ничего не изменилось
POST /api/device/heartbeat  ->  lastSeenAt, currentItem         ->  статус "онлайн"
```

Расписание вычисляется на самом устройстве по его локальному времени, поэтому плеер продолжает работать без интернета на закешированном контенте.

## Запуск локально

```bash
cp .env.example .env
docker compose up -d db          # или свой PostgreSQL
npm install
npx prisma migrate deploy
npm run db:seed                  # admin@smartcast.local / smartcast123
npm run dev                      # http://localhost:4000
```

Всё в Docker: `docker compose up -d --build`.

На проде обязательно задайте `JWT_SECRET`, `PUBLIC_URL` (адрес, с которого устройства скачивают файлы) и после создания своей организации `ALLOW_REGISTRATION=false`.

## Тесты

```bash
DATABASE_URL=postgresql://.../smartcast_test npx prisma migrate deploy
DATABASE_URL=postgresql://.../smartcast_test npm test
```

## API

Все `/api/*` кроме auth и device требуют `Authorization: Bearer <JWT>`.

| Метод | Путь | Описание |
|---|---|---|
| POST | `/api/auth/register` | Новая организация + владелец |
| POST | `/api/auth/login` | Вход |
| GET | `/api/auth/me` | Текущий пользователь |
| GET/POST/DELETE | `/api/users` | Сотрудники организации |
| GET | `/api/screens` | Экраны со статусом online |
| POST | `/api/screens/pair` | Подключить устройство по коду `{code, name, orientation, location, defaultPlaylistId}` |
| GET/PATCH/DELETE | `/api/screens/:id` | Экран. DELETE отвязывает устройство |
| GET | `/api/screens/:id/now?tz=Asia/Tashkent` | Какой плейлист активен сейчас |
| GET | `/api/media?type=` | Медиатека |
| POST | `/api/media/upload` | multipart, поле `files` (до 20 файлов) |
| POST | `/api/media/link` | `{type: YOUTUBE\|WEB, url, name, durationSec}` |
| PATCH/DELETE | `/api/media/:id` | |
| GET/POST | `/api/playlists` | |
| GET/PATCH/DELETE | `/api/playlists/:id` | |
| PUT | `/api/playlists/:id/items` | `{items: [{mediaId, durationSec}]}`, заменяет содержимое |
| GET/POST | `/api/schedules?screenId=` | |
| PATCH/DELETE | `/api/schedules/:id` | |

API устройства (`Authorization: Bearer <deviceToken>`):

| Метод | Путь | Описание |
|---|---|---|
| POST | `/api/device/register` | Первый запуск: token + код подключения |
| POST | `/api/device/pairing-code` | Статус подключения, новый код если старый истёк |
| GET | `/api/device/manifest` | Контент, расписания, ориентация. Поддерживает ETag |
| POST | `/api/device/heartbeat` | `{currentItem, appVersion}` |

### Правила расписания

- `startTime`/`endTime` в формате `HH:mm` по местному времени устройства, включительно
- если `endTime < startTime`, окно идёт через полночь (22:00 до 06:00) и относится к дню начала
- `daysOfWeek`: 1 = понедельник ... 7 = воскресенье
- при пересечении выигрывает больший `priority`, если ничего не активно играет плейлист по умолчанию экрана
