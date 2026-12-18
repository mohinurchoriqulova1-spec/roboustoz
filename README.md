# RoboUstoz — robototexnika ustozi (Gemini + Vercel)

Robototexnika asoslarini oddiy tilda tushuntiradigan, odamdek erkin suhbat quradigan chat-bot sayti.
Javoblarni Google **Gemini** yozadi. Sayt **GitHub** orqali **Vercel**’ga joylanadi, API kalit esa Vercel sozlamalarida yashirin saqlanadi.

## Loyiha tuzilishi

```
roboustoz/
├── index.html      ← sayt (chat, mavzular, «Materiallar» boʻlimi)
├── api/
│   ├── chat.js     ← Vercel funksiyasi: Gemini’ga soʻrov yuboradi (API kalit shu yerda ishlatiladi)
│   └── health.js   ← kalit sozlanganini tekshiradi
├── vercel.json     ← Vercel sozlamasi (javob kutish vaqti 60 soniya)
├── server.js       ← faqat kompyuterda sinash uchun
├── package.json
├── .env.example
└── .gitignore      ← .env faylini GitHub’ga yuklamaydi
```

**Nega kalit `index.html` ichida emas?** Sahifadagi kodni har kim brauzerda koʻra oladi. Agar kalit u yerda boʻlsa, uni oʻgʻirlab ishlatishlari mumkin. Shuning uchun sahifa `/api/chat` ga murojaat qiladi, Vercel funksiyasi esa kalitni maxfiy oʻzgaruvchidan olib, Gemini bilan gaplashadi.

```
Brauzer (index.html)  →  Vercel: /api/chat (GEMINI_API_KEY)  →  Google Gemini
```

## 1-qadam. Gemini API kalitini oling

1. https://aistudio.google.com/apikey sahifasiga Google akkaunt bilan kiring.
2. **Create API key** tugmasini bosing va kalitni nusxalab oling (u `AIza...` bilan boshlanadi).
3. Kalitni hech kimga bermang va kodga yozmang.

## 2-qadam. GitHub’ga yuklang

1. https://github.com da roʻyxatdan oʻting (yoki kiring).
2. Yuqori oʻngdagi **+** → **New repository**. Nomi: masalan `roboustoz`. **Create repository** tugmasini bosing.
3. Yangi repozitoriyada **uploading an existing file** havolasini bosing.
4. ZIP’dan chiqarilgan papkadagi **hamma fayl va `api` papkasini** sudrab tashlang. Agar `.env` faylingiz boʻlsa, uni **yuklamang**.
5. **Commit changes** tugmasini bosing.

> Git buyruqlarini bilsangiz:
> ```
> git init
> git add .
> git commit -m "RoboUstoz chat-bot"
> git branch -M main
> git remote add origin https://github.com/SIZNING_LOGIN/roboustoz.git
> git push -u origin main
> ```

## 3-qadam. Vercel’ga joylang

1. https://vercel.com ga kiring va **Continue with GitHub** orqali roʻyxatdan oʻting.
2. **Add New… → Project** ni tanlang va roʻyxatdan `roboustoz` repozitoriyasini **Import** qiling.
3. **Framework Preset:** `Other`. Qolgan sozlamalarga tegmang.
4. **Environment Variables** boʻlimini oching va quyidagini qoʻshing:
   - Key: `GEMINI_API_KEY`
   - Value: `AIza...` (sizning kalitingiz)
5. **Deploy** tugmasini bosing. Bir daqiqadan soʻng Vercel sizga `https://roboustoz-....vercel.app` havolasini beradi. Saytingiz tayyor!

Agar kalitni deploydan keyin qoʻshgan yoki oʻzgartirgan boʻlsangiz: **Settings → Environment Variables** da oʻzgartiring, keyin **Deployments → … → Redeploy** qiling.

Bundan keyin GitHub’dagi fayllarni oʻzgartirsangiz, Vercel saytni oʻzi avtomatik yangilaydi.

## Kompyuterda sinash (ixtiyoriy)

1. Node.js 18+ oʻrnating: https://nodejs.org
2. `.env.example` faylining nomini `.env` ga oʻzgartiring va ichiga `GEMINI_API_KEY=...` deb kalitni yozing.
3. Terminalda: `node server.js` → brauzerda http://localhost:3000

## Sozlamalar (Vercel Environment Variables)

| Oʻzgaruvchi | Nima qiladi | Standart qiymati |
|---|---|---|
| `GEMINI_API_KEY` | Gemini API kaliti (majburiy) | — |
| `GEMINI_MODEL` | Gemini modeli | `gemini-3.8-flash` |
| `GEMINI_THINKING` | `low` qilsangiz, javoblar tezroq keladi | model standarti |
| `RATE_LIMIT_PER_10_MIN` | Bitta foydalanuvchi 10 daqiqada nechta xabar yubora oladi | `40` |

## Botni oʻzgartirish

- **Botning xarakteri va gaplashish uslubi:** `api/chat.js` → `systemPrompt` funksiyasi
- **Darslar va foydali manbalar:** `index.html` → `LESSONS` va `RES` roʻyxatlari
- **Chap paneldagi mavzular:** `index.html` → `T` roʻyxati
- **Ranglar:** `index.html` boshidagi `:root{...}` qatori (`--pink`, `--green`, `--rose`)

## Muammolar

- **«API kaliti sozlanmagan» yozuvi chiqsa:** Vercel’da `GEMINI_API_KEY` qoʻshilmagan yoki qoʻshilgandan keyin Redeploy qilinmagan.
- **«Javob olishda xatolik» chiqsa:** Vercel → loyihangiz → **Logs** boʻlimida `[gemini]` bilan boshlanadigan qatorni koʻring. U yerda Google qaytargan xato yozilgan boʻladi.
- **«Soʻrovlar juda koʻp» chiqsa:** Gemini’ning bepul tarifidagi limit tugagan. Biroz kuting yoki Google AI Studio’da tarifni oshiring.

## Eslatmalar

- Gemini’ning bepul tarifida Google yuborilgan matnlardan oʻz mahsulotlarini yaxshilash uchun foydalanishi mumkin. Shartlari: https://ai.google.dev/gemini-api/terms. Foydalanuvchilarga shaxsiy maʼlumot yozmaslikni eslating.
- AI xato qilishi mumkin, shuning uchun muhim formula va texnik qiymatlarni darslik yoki hujjatlardan tekshiring.
