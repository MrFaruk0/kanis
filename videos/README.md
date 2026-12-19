# Kaniş tanıtım filmi

[Filmi izle](kanis-tanitim.mp4) · 90 saniye · 1920×1080 · 30 fps · Türkçe seslendirme ve gömülü altyazı

Erciyes Tekir kayak paketi üzerinden alıcı havuzunu, ters açık artırmayı, fiyat farkı iadesini ve QR ile tahsilatı gösterir. Ekran görüntüleri Vercel’deki tarayıcı provasından kaydedildi. Pazarlık kaydı kurguda hızlandırıldı. Shard dağılımı aynı kayıttaki 51 alıcının dağılımını gösterir. [Canlı prova](https://kanis-one.vercel.app)

Türkçe seslendirme ElevenLabs’teki **Ugur Kocaoglu – Clear & Engaging** sesiyle üretildi. Altyazılar sesin karakter hizalamasından çıkarıldı. Kültepe tableti temsili bir görseldir ve müzik yerelde sentezlendi. [ElevenLabs ses ve zamanlama dokümanı](https://elevenlabs.io/docs/api-reference/text-to-speech/convert-with-timestamps/)

## Üretim

Node.js 22+, Chrome, FFmpeg, Python ve NumPy gerekir. `.env.local` dosyasına `ELEVENLABS_API_KEY` eklenir. Ara dosyalar `.kanis/video/` altında tutulur.

```powershell
npm ci
npm ci --prefix videos
npm run capture --prefix videos
npm run narrate --prefix videos
py -3 videos/audio.py
npm run render --prefix videos -- kanis-tanitim.mp4
```

`KANIS_DEMO_URL` değişkeniyle tarayıcı provası modunda çalışan başka bir adres kaydedilebilir. Kurgu, araç kataloğundaki Remotion akışını kullanır. [Video araçları kataloğu](https://github.com/zhuyansen/awesome-claude-video-skills/tree/3ff74dbd32f034462703425ff8b359b15770a4eb) · [Remotion becerileri](https://github.com/remotion-dev/skills)
