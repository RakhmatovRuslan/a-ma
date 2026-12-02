import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import request from 'supertest';
import { createApp } from '../src/app';
import { prisma } from '../src/lib/prisma';

const app = createApp();
let token = '';
let deviceToken = '';
let pairingCode = '';
let screenId = '';
let imageId = '';
let ytId = '';
let playlistId = '';

const auth = () => ({ Authorization: `Bearer ${token}` });
const dev = () => ({ Authorization: `Bearer ${deviceToken}` });

// 1x1 PNG
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

before(async () => {
  await prisma.$executeRawUnsafe(
    'TRUNCATE "Organization", "User", "Screen", "Media", "Playlist", "PlaylistItem", "Schedule" CASCADE',
  );
});
after(() => prisma.$disconnect());

test('register organization', async () => {
  const res = await request(app)
    .post('/api/auth/register')
    .send({ organization: 'Test Pharmacy', name: 'Ruslan', email: 'owner@test.uz', password: 'password123' })
    .expect(201);
  token = res.body.token;
  assert.equal(res.body.user.role, 'OWNER');
  await request(app).post('/api/auth/login').send({ email: 'owner@test.uz', password: 'wrong-pass' }).expect(401);
});

test('device registers and gets a pairing code', async () => {
  const res = await request(app)
    .post('/api/device/register')
    .send({ deviceModel: 'X96 Max', appVersion: '1.0.0', resolution: '1920x1080' })
    .expect(201);
  deviceToken = res.body.deviceToken;
  pairingCode = res.body.pairingCode;
  screenId = res.body.screenId;
  assert.match(pairingCode, /^\d{6}$/);

  const m = await request(app).get('/api/device/manifest').set(dev()).expect(200);
  assert.equal(m.body.paired, false);
});

test('pair screen by code', async () => {
  await request(app).post('/api/screens/pair').set(auth()).send({ code: '000000', name: 'x' }).expect(400);
  const res = await request(app)
    .post('/api/screens/pair')
    .set(auth())
    .send({ code: pairingCode, name: 'Касса 1', orientation: 'PORTRAIT' })
    .expect(201);
  assert.equal(res.body.id, screenId);
  assert.equal(res.body.deviceToken, undefined);
  // code is single-use
  await request(app).post('/api/screens/pair').set(auth()).send({ code: pairingCode, name: 'x' }).expect(400);
  const pc = await request(app).post('/api/device/pairing-code').set(dev()).expect(200);
  assert.equal(pc.body.paired, true);
});

test('media: upload image, add youtube and web link', async () => {
  const up = await request(app)
    .post('/api/media/upload')
    .set(auth())
    .attach('files', png, { filename: 'promo.png', contentType: 'image/png' })
    .expect(201);
  imageId = up.body[0].id;
  assert.equal(up.body[0].type, 'IMAGE');
  await request(app).get(new URL(up.body[0].url).pathname).expect(200);

  const yt = await request(app)
    .post('/api/media/link')
    .set(auth())
    .send({ type: 'YOUTUBE', url: 'https://youtu.be/dQw4w9WgXcQ', name: 'Клип' })
    .expect(201);
  ytId = yt.body.id;
  assert.equal(yt.body.youtubeId, 'dQw4w9WgXcQ');
  await request(app).post('/api/media/link').set(auth()).send({ type: 'YOUTUBE', url: 'https://example.com' }).expect(400);
  await request(app).post('/api/media/link').set(auth()).send({ type: 'WEB', url: 'https://smartcast.uz' }).expect(201);
});

test('playlist with items, assigned as default', async () => {
  const p = await request(app).post('/api/playlists').set(auth()).send({ name: 'Основной' }).expect(201);
  playlistId = p.body.id;
  const items = await request(app)
    .put(`/api/playlists/${playlistId}/items`)
    .set(auth())
    .send({ items: [{ mediaId: imageId, durationSec: 7 }, { mediaId: ytId }] })
    .expect(200);
  assert.equal(items.body.items.length, 2);
  await request(app).patch(`/api/screens/${screenId}`).set(auth()).send({ defaultPlaylistId: playlistId }).expect(200);
});

test('manifest reflects content, schedule and orientation; ETag polling', async () => {
  const m1 = await request(app).get('/api/device/manifest').set(dev()).expect(200);
  assert.equal(m1.body.paired, true);
  assert.equal(m1.body.screen.orientation, 'PORTRAIT');
  assert.equal(m1.body.defaultPlaylistId, playlistId);
  assert.equal(m1.body.playlists[0].items[0].durationSec, 7);
  assert.equal(m1.body.playlists[0].items[1].youtubeId, 'dQw4w9WgXcQ');

  await request(app).get('/api/device/manifest').set(dev()).set('If-None-Match', m1.headers.etag).expect(304);

  const night = await request(app).post('/api/playlists').set(auth()).send({ name: 'Ночь' }).expect(201);
  await request(app)
    .post('/api/schedules')
    .set(auth())
    .send({ name: 'Ночной', screenId, playlistId: night.body.id, startTime: '22:00', endTime: '06:00', priority: 10 })
    .expect(201);
  await request(app)
    .post('/api/schedules')
    .set(auth())
    .send({ name: 'bad', screenId, playlistId, startDate: '2026-12-10', endDate: '2026-12-01' })
    .expect(400);

  const m2 = await request(app).get('/api/device/manifest').set(dev()).set('If-None-Match', m1.headers.etag).expect(200);
  assert.notEqual(m2.body.version, m1.body.version);
  assert.equal(m2.body.schedules.length, 1);
  assert.equal(m2.body.playlists.length, 2);
});

test('heartbeat marks screen online', async () => {
  await request(app).post('/api/device/heartbeat').set(dev()).send({ currentItem: 'promo.png' }).expect(200);
  const list = await request(app).get('/api/screens').set(auth()).expect(200);
  assert.equal(list.body[0].online, true);
  assert.equal(list.body[0].currentItem, 'promo.png');
});

test('other organizations cannot see the screen', async () => {
  const other = await request(app)
    .post('/api/auth/register')
    .send({ organization: 'Other', name: 'X', email: 'x@test.uz', password: 'password123' })
    .expect(201);
  const h = { Authorization: `Bearer ${other.body.token}` };
  await request(app).get(`/api/screens/${screenId}`).set(h).expect(404);
  await request(app).get(`/api/playlists/${playlistId}`).set(h).expect(404);
});

test('unpair returns device to pairing mode', async () => {
  await request(app).delete(`/api/screens/${screenId}`).set(auth()).expect(204);
  const pc = await request(app).post('/api/device/pairing-code').set(dev()).expect(200);
  assert.equal(pc.body.paired, false);
  assert.match(pc.body.pairingCode, /^\d{6}$/);
});
