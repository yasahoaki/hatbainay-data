// Cập nhật songs.json từ kết quả tìm kiếm YouTube. Cần Node 18+ và curl.
//   node crawl.mjs             điền link còn trống, thay link đã chết
//   node crawl.mjs --discover  như trên, và tìm thêm bài theo thể loại × giọng
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import { promisify } from 'node:util';

const run = promisify(execFile);
const FILE = new URL('./songs.json', import.meta.url);
const MIN_VIEWS = 1_000_000; // chỉ tự thêm bài đã phổ biến
const TONES = {
  nam: { query: 'tone nam', label: 'Tone nam', group: 'nam_trung' },
  nu: { query: 'tone nữ', label: 'Tone nữ', group: 'nu_trung' },
  song_ca: { query: 'song ca', label: 'Tone song ca', group: 'song_ca' },
};

const norm = (s) =>
  s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd')
    .replace(/[^a-z0-9]+/g, ' ').trim();
const curl = async (...args) =>
  (await run('curl', ['-s', '--compressed', '--max-time', '10', '-A', 'Mozilla/5.0', ...args],
    { maxBuffer: 2e7 })).stdout;

async function pool(items, fn) {
  const queue = [...items];
  await Promise.all([1, 2, 3, 4].map(async () => {
    while (queue.length) {
      const item = queue.shift();
      await fn(item).catch((e) => console.error('Lỗi:', item.title ?? item.query, e.code ?? e.message));
    }
  }));
}

let searches = 0, failed = 0;
async function search(query) {
  searches++;
  failed++; // trừ lại khi có kết quả
  const html = await curl('-H', 'accept-language: vi',
    `https://www.youtube.com/results?hl=vi&gl=VN&search_query=${encodeURIComponent(query)}`);
  const data = html.match(/var ytInitialData = (\{.*?\});<\/script>/s);
  if (!data) throw new Error('YouTube không trả kết quả');
  const videos = [];
  (function walk(x) {
    if (!x || typeof x !== 'object') return;
    if (x.videoRenderer) videos.push(x.videoRenderer);
    else Object.values(x).forEach(walk);
  })(JSON.parse(data[1]));
  if (videos.length) failed--;
  return videos
    .map((v) => ({
      id: v.videoId,
      title: (v.title?.runs ?? []).map((r) => r.text).join('').normalize('NFC'),
      views: Number((v.viewCountText?.simpleText ?? '').replace(/\D/g, '')),
      minutes: /^\d+:\d\d$/.test(v.lengthText?.simpleText ?? '') ? parseInt(v.lengthText.simpleText) : 0,
    }))
    .filter((v) => v.minutes >= 2 && v.minutes < 10 && /karaoke|beat/i.test(v.title) &&
      !/liên khúc|\blk\b|tân cổ|mashup|thiếu giọng|có giọng/i.test(v.title))
    .sort((a, b) => b.views - a.views);
}

function toneOf(title) {
  const t = ` ${norm(title)} `;
  if (/ song ca /.test(t)) return 'song_ca';
  return t.match(/ (?:tone|tong|giong) (?:goc )?(nam|nu) /)?.[1];
}

// "Karaoke Diễm Xưa Tone Nữ Nhạc Sống | ..." → "Diễm Xưa"
function songTitle(title) {
  const t = title.replace(/^[\s\[「(]*karaoke[\s\])」|:\-]*/i, '');
  return t.split(/\s*(?:[|()\[\]:,_/]|\s-|-\s|karaoke|beat|tone|song ca|nhạc sống|remix|disco|phối)/i)[0].replace(/^[^\p{L}]+|[^\p{L}]+$/gu, '');
}

async function isDead(id) {
  const code = await curl('-o', '/dev/null', '-w', '%{http_code}',
    `https://www.youtube.com/oembed?format=json&url=https://www.youtube.com/watch?v=${id}`);
  return code === '404' || code === '400'; // 401 chỉ là cấm nhúng, vẫn mở được
}

const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
const before = JSON.stringify(data);
const { songs } = data;

function check() {
  const groups = new Set(data.voice_groups.map((g) => g.id));
  const genres = new Set(data.genres.map((g) => g.id));
  const ids = new Set();
  for (const s of songs) {
    const ok = /^s\d+$/.test(s.id) && !ids.has(s.id) && s.title &&
      /^([\w-]{11})?$/.test(s.youtube_id) && s.voice_groups.length && s.genres.length &&
      s.voice_groups.every((g) => groups.has(g)) && s.genres.every((g) => genres.has(g)) &&
      ['', 'easy', 'medium', 'hard'].includes(s.difficulty);
    if (!ok) throw new Error(`Bài không hợp lệ: ${JSON.stringify(s)}`);
    ids.add(s.id);
  }
}
check();

const missing = [];
await pool(songs, async (s) => {
  if (!s.youtube_id || await isDead(s.youtube_id)) missing.push(s);
});
await pool(missing, async (s) => {
  const tone = s.voice_groups[0] === 'song_ca' ? 'song_ca' : s.voice_groups[0].split('_')[0];
  const found = (await search(`karaoke ${s.title} ${s.artist ?? ''} ${TONES[tone].query}`))
    .filter((v) => v.id !== s.youtube_id && norm(songTitle(v.title)) === norm(s.title));
  const best = found.find((v) => toneOf(v.title) === tone) ?? found.find((v) => !toneOf(v.title));
  if (!best) return console.log(`KHÔNG TÌM ĐƯỢC  ${s.id} ${s.title}`);
  s.youtube_id = best.id;
  s.tone_label = toneOf(best.title) ? TONES[tone].label : 'Chưa rõ tone';
  console.log(`LINK MỚI  ${s.id} ${s.title} => ${best.title}`);
});

if (process.argv.includes('--discover')) {
  const known = new Set([...songs.map((s) => s.title), ...data.skip_titles].map(norm));
  // "Vùng Lá Me Bay Như Quỳnh" cũng là bài đã có, chỉ dính thêm tên ca sĩ.
  const isKnown = (key) => [...known].some((t) => key === t || (t.split(' ').length > 2 && key.startsWith(`${t} `)));
  const videoIds = new Set(songs.map((s) => s.youtube_id));
  const found = new Map();
  const jobs = data.genres.flatMap((g) => Object.keys(TONES).map((tone) =>
    ({ genre: g.id, tone, query: `karaoke ${g.label.split(' / ')[0]} ${TONES[tone].query}` })));
  await pool(jobs, async ({ genre, tone, query }) => {
    for (const v of await search(query)) {
      const title = songTitle(v.title);
      const key = norm(title);
      const words = key.split(' ').length;
      if (v.views < MIN_VIEWS || toneOf(v.title) !== tone || words < 2 || words > 8 ||
        /\d|karaoke|nhac|bolero|tuyen|ballad/.test(key) || isKnown(key) || videoIds.has(v.id)) continue;
      const song = found.get(key);
      if (song) {
        if (!song.genres.includes(genre)) song.genres.push(genre);
        continue;
      }
      found.set(key, {
        title: title.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase()), artist: '',
        voice_groups: [TONES[tone].group], genres: [genre], difficulty: '',
        youtube_id: v.id, tone_label: TONES[tone].label, note: '',
      });
    }
  });
  // Id không bao giờ đổi: bài đã lưu ❤️ trên máy người dùng dựa vào id.
  let last = Math.max(...songs.map((s) => Number(s.id.slice(1))));
  for (const song of found.values()) {
    songs.push({ id: `s${String(++last).padStart(3, '0')}`, ...song });
    console.log(`BÀI MỚI  s${last} ${song.title} | ${song.tone_label} | ${song.genres}`);
  }
}

check();
if (JSON.stringify(data) !== before) {
  data.version = new Date().toISOString().slice(0, 10).replaceAll('-', '.');
  fs.writeFileSync(FILE, `${JSON.stringify(data, null, 2)}\n`);
}
console.log(`Tổng ${songs.length} bài, cần kiểm tra link: ${missing.length}`);
if (searches && failed === searches) {
  console.error('Mọi lượt tìm đều thất bại, có thể YouTube đang chặn máy này.');
  process.exitCode = 1;
}
