"""
AI Scalping 5m - scanner.

Dijalankan dua cara:
  1. GitHub Actions (python api/bot-scan.py): satu kali scan lalu selesai.
  2. Vercel (handler GET): scan ringan untuk top koin, dipanggil dari endpoint.

Mesin:
  - Grafik : EMA100 15m (tren) + EMA9/VWAP/RSI/ADX/volume di 5m.
  - Berita : RSS global -> Gemini -> sinyal arah koin terdampak.
"""
import os
import re
import time
import math
import logging
import threading
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler

import requests
import feedparser
import ccxt
import psycopg2
import pandas as pd
from dotenv import load_dotenv
from google import genai
from google.genai import types
from pydantic import BaseModel, Field

load_dotenv('.env.local')
logging.basicConfig(level=logging.INFO, format="%(asctime)s [%(levelname)s] %(message)s")
log = logging.getLogger("bot-scan")

# ---------- Konfigurasi ----------
GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")
DATABASE_URL = os.getenv("DATABASE_URL")
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite")
SCAN_LIMIT = int(os.getenv("SCAN_LIMIT", "60"))  # jumlah koin teratas yang dipindai per run
RETENSI_JAM = int(os.getenv("RETENSI_JAM", "168"))  # sinyal lebih tua dari ini dihapus
MAX_AI_BERITA_PER_RUN = int(os.getenv("MAX_AI_BERITA_PER_RUN", "5"))  # batas panggilan Gemini per run (free tier 15/menit)

MIN_VOLUME_24J_USDT = 15_000_000
BATAS_SPREAD_PERSEN = 0.04
DURASI_CACHE_BERITA_DETIK = 300     # cache RSS global
DURASI_CACHE_AI_DETIK = 900         # cache hasil AI per koin
COOLDOWN_MENIT = 30                 # per simbol + jalur, dicek lewat database
SL_MULTIPLIER_ATR = 1.2
TP_MULTIPLIER_ATR = 2.0
FEE_ROUNDTRIP_PERSEN = 0.20         # taker 0.1% x 2 sisi (tier dasar Bybit). Sesuaikan dengan akunmu.
MIN_TP_NETTO_PERSEN = 0.10          # jarak TP setelah dikurangi fee harus minimal segini
HTTP_HEADERS = {"User-Agent": "Mozilla/5.0 (crypto-screener-bot)"}

SUMBER_RSS_BERITA = {
    "CoinDesk": "https://www.coindesk.com/arc/outboundfeeds/rss/",
    "Cointelegraph": "https://cointelegraph.com/rss",
    "Decrypt": "https://decrypt.co/feed",
    "The Block": "https://www.theblock.co/rss.xml",
    "CryptoPanic": "https://cryptopanic.com/news/rss/",
}

NAMA_KOIN = {  # untuk mencocokkan judul berita yang memakai nama lengkap
    "BTC": "bitcoin", "ETH": "ethereum", "SOL": "solana", "XRP": "xrp",
    "DOGE": "dogecoin", "BNB": "bnb", "ADA": "cardano", "AVAX": "avalanche",
    "LINK": "chainlink", "NEAR": "near", "HYPE": "hyperliquid", "SUI": "sui",
}
DIABAIKAN = {'USDC/USDT', 'FDUSD/USDT', 'TUSD/USDT', 'USDP/USDT', 'DAI/USDT', 'EUR/USDT'}

# ---------- Klien ----------
exchange_spot = ccxt.bybit({'enableRateLimit': True, 'options': {'defaultType': 'spot'}})
exchange_futures = ccxt.bybit({'enableRateLimit': True, 'options': {'defaultType': 'linear'}})
ai_client = genai.Client(api_key=GEMINI_API_KEY) if GEMINI_API_KEY else None

_lock = threading.Lock()
cache_berita_global = {'waktu': 0.0, 'data': []}
cache_ai_koin = {}


class AnalisisBeritaAI(BaseModel):
    koin_terdampak: list[str] = Field(description="Ticker koin terdampak (contoh: ['BTC', 'SOL']). Tanpa USDT.")
    skor_sentimen: int = Field(description="Skor dampak -10 (sangat bearish) sampai +10 (sangat bullish). 0 jika netral.")
    judul_berita: str = Field(description="Judul berita utama dalam Bahasa Indonesia.")
    efek_pasar: str = Field(description="Penjelasan 2-3 kalimat mekanisme dampak berita terhadap pergerakan harga.")
    sumber_acuan: str = Field(description="Nama media sumber dan link aslinya.")
    bahaya_lonjakan: bool = Field(description="True jika ada berita besar pemicu lonjakan liar.")


# ---------- Database ----------
def cek_cooldown_db(simbol, jalur):
    """True kalau simbol+jalur sudah tersimpan dalam COOLDOWN_MENIT terakhir.
    Dicek lewat database supaya Vercel dan GitHub Actions ikut terbaca."""
    conn = None
    try:
        conn = psycopg2.connect(DATABASE_URL)
        cur = conn.cursor()
        cur.execute(
            """SELECT 1 FROM sinyal_ai_scalping
               WHERE simbol = %s AND jalur = %s
                 AND dibuat_pada > NOW() - make_interval(mins => %s)
               LIMIT 1""",
            (simbol, jalur, COOLDOWN_MENIT),
        )
        return cur.fetchone() is not None
    except Exception as e:
        log.error("Cek cooldown gagal untuk %s: %s", simbol, e)
        return True  # gagal cek -> lewati, jangan spam sinyal
    finally:
        if conn:
            conn.close()


def simpan_sinyal(data):
    conn = None
    try:
        conn = psycopg2.connect(DATABASE_URL)
        cur = conn.cursor()
        cur.execute(
            """INSERT INTO sinyal_ai_scalping (
                   simbol, jalur, rekomendasi, harga_entry, take_profit, stop_loss,
                   rsi, adx, spread_persen, funding_rate, fear_greed,
                   skor_berita, judul_berita, efek_pasar, sumber_acuan
               ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
            (
                data['simbol'], data['jalur'], data['rekomendasi'],
                float(data['entry']), float(data['tp']), float(data['sl']),
                float(data['rsi']), float(data['adx']), float(data['spread']),
                str(data['funding']), str(data['fng']), int(data['skor']),
                data['judul'], data['efek'], data['sumber'],
            ),
        )
        conn.commit()
        log.info("SIMPAN %s %s %s entry=%.6f", data['simbol'], data['jalur'], data['rekomendasi'], data['entry'])
        return True
    except Exception as e:
        log.error("Gagal simpan sinyal %s: %s", data.get('simbol'), e)
        return False
    finally:
        if conn:
            conn.close()


def bersihkan_sinyal_lama():
    """Hapus sinyal yang lebih tua dari RETENSI_JAM. Jurnal (jurnal_trading) tidak disentuh."""
    conn = None
    try:
        conn = psycopg2.connect(DATABASE_URL)
        cur = conn.cursor()
        cur.execute(
            "DELETE FROM sinyal_ai_scalping WHERE dibuat_pada < NOW() - make_interval(hours => %s)",
            (RETENSI_JAM,),
        )
        dihapus = cur.rowcount
        cur.execute(
            "DELETE FROM berita_diproses WHERE dibuat_pada < NOW() - make_interval(hours => %s)",
            (RETENSI_JAM,),
        )
        conn.commit()
        if dihapus:
            log.info("Bersihkan %d sinyal lebih tua dari %d jam", dihapus, RETENSI_JAM)
        return dihapus
    except Exception as e:
        log.error("Gagal membersihkan sinyal lama: %s", e)
        return 0
    finally:
        if conn:
            conn.close()


def pastikan_tabel_berita():
    conn = None
    try:
        conn = psycopg2.connect(DATABASE_URL)
        cur = conn.cursor()
        cur.execute("""CREATE TABLE IF NOT EXISTS berita_diproses (
                           id TEXT PRIMARY KEY,
                           dibuat_pada TIMESTAMP DEFAULT CURRENT_TIMESTAMP)""")
        conn.commit()
    except Exception as e:
        log.error("Gagal membuat tabel berita_diproses: %s", e)
    finally:
        if conn:
            conn.close()


def berita_sudah_diproses(id_berita):
    """Persisten lewat database. Variabel memori tidak cukup karena Vercel membuat proses baru tiap request."""
    conn = None
    try:
        conn = psycopg2.connect(DATABASE_URL)
        cur = conn.cursor()
        cur.execute("SELECT 1 FROM berita_diproses WHERE id = %s LIMIT 1", (id_berita,))
        return cur.fetchone() is not None
    except Exception as e:
        log.error("Cek berita gagal: %s", e)
        return True  # gagal cek -> lewati, jangan panggil AI berulang
    finally:
        if conn:
            conn.close()


def tandai_berita_diproses(id_berita):
    conn = None
    try:
        conn = psycopg2.connect(DATABASE_URL)
        cur = conn.cursor()
        cur.execute("INSERT INTO berita_diproses (id) VALUES (%s) ON CONFLICT (id) DO NOTHING", (id_berita,))
        conn.commit()
    except Exception as e:
        log.error("Gagal menandai berita: %s", e)
    finally:
        if conn:
            conn.close()


# ---------- Data pasar ----------
def ambil_fear_and_greed():
    try:
        r = requests.get("https://api.alternative.me/fng/?limit=1", timeout=5, headers=HTTP_HEADERS)
        r.raise_for_status()
        d = r.json()['data'][0]
        return f"{d['value']}/100 ({d['value_classification']})"
    except Exception as e:
        log.warning("Fear & Greed gagal: %s", e)
        return "N/A"


def ambil_funding_rate(symbol):
    """symbol spot 'BTC/USDT' -> kontrak perpetual 'BTC/USDT:USDT'."""
    try:
        f = exchange_futures.fetch_funding_rate(f"{symbol}:USDT")
        rate = (f.get('fundingRate') or 0) * 100
        status = "Over-Long" if rate > 0.03 else ("Over-Short" if rate < -0.02 else "Normal")
        return f"{rate:.4f}% ({status})"
    except Exception as e:
        log.warning("Funding %s gagal: %s", symbol, e)
        return "N/A"


def cek_spread_dan_likuiditas(symbol):
    ticker = exchange_spot.fetch_ticker(symbol)
    vol_24j = ticker.get('quoteVolume', 0) or 0
    if vol_24j < MIN_VOLUME_24J_USDT:
        return False, 0.0
    ob = exchange_spot.fetch_order_book(symbol, limit=5)
    if not ob['bids'] or not ob['asks']:
        return False, 0.0
    bid, ask = ob['bids'][0][0], ob['asks'][0][0]
    spread = ((ask - bid) / ask) * 100
    return spread <= BATAS_SPREAD_PERSEN, spread


def hitung_indikator(symbol, timeframe, ema_len=100, limit=150):
    ohlcv = exchange_spot.fetch_ohlcv(symbol, timeframe=timeframe, limit=limit)
    df = pd.DataFrame(ohlcv, columns=['ts', 'open', 'high', 'low', 'close', 'volume'])

    df['EMA_TREN'] = df['close'].ewm(span=ema_len, adjust=False).mean()
    df['EMA_9'] = df['close'].ewm(span=9, adjust=False).mean()
    df['VOL_MA_20'] = df['volume'].rolling(window=20).mean()

    delta = df['close'].diff()
    gain = delta.clip(lower=0).ewm(alpha=1/14, adjust=False).mean()
    loss = (-delta.clip(upper=0)).ewm(alpha=1/14, adjust=False).mean()
    df['RSI_14'] = 100 - (100 / (1 + gain / loss))

    prev_close = df['close'].shift(1)
    tr = pd.concat([
        df['high'] - df['low'],
        (df['high'] - prev_close).abs(),
        (df['low'] - prev_close).abs(),
    ], axis=1).max(axis=1)
    df['ATR_14'] = tr.ewm(alpha=1/14, adjust=False).mean()

    up_move = df['high'].diff()
    down_move = -df['low'].diff()
    plus_dm = up_move.where((up_move > down_move) & (up_move > 0), 0.0)
    minus_dm = down_move.where((down_move > up_move) & (down_move > 0), 0.0)
    atr_smooth = tr.ewm(alpha=1/14, adjust=False).mean()
    plus_di = 100 * (plus_dm.ewm(alpha=1/14, adjust=False).mean() / atr_smooth)
    minus_di = 100 * (minus_dm.ewm(alpha=1/14, adjust=False).mean() / atr_smooth)
    dx = (100 * (plus_di - minus_di).abs() / (plus_di + minus_di)).fillna(0)
    df['ADX_14'] = dx.ewm(alpha=1/14, adjust=False).mean()

    df['datetime'] = pd.to_datetime(df['ts'], unit='ms')
    df.set_index('datetime', inplace=True)
    tp_tipikal = (df['high'] + df['low'] + df['close']) / 3
    df['VWAP'] = (tp_tipikal * df['volume']).groupby(df.index.date).cumsum() / \
                 df['volume'].groupby(df.index.date).cumsum()
    return df


def ambil_semua_koin_likuid():
    tickers = exchange_spot.fetch_tickers()
    hasil = []
    for sym, data in tickers.items():
        if not sym.endswith('/USDT') or sym in DIABAIKAN:
            continue
        if any(x in sym for x in ['UP/', 'DOWN/', 'BEAR/', 'BULL/', '3L/', '3S/']):
            continue
        vol = data.get('quoteVolume', 0) or 0
        if vol >= MIN_VOLUME_24J_USDT:
            hasil.append((sym, vol))
    hasil.sort(key=lambda x: x[1], reverse=True)
    return [x[0] for x in hasil]


# ---------- Level harga & filter ----------
def hitung_level(entry, atr, arah):
    jarak_sl = SL_MULTIPLIER_ATR * atr
    jarak_tp = TP_MULTIPLIER_ATR * atr
    if arah == "LONG":
        return entry + jarak_tp, entry - jarak_sl   # (tp, sl)
    return entry - jarak_tp, entry + jarak_sl


def lolos_fee(entry, tp):
    """Jarak TP setelah dikurangi fee harus cukup. Tanpa ini sinyal bisa 'menang' di layar tapi rugi."""
    tp_persen = abs(tp - entry) / entry * 100
    return (tp_persen - FEE_ROUNDTRIP_PERSEN) >= MIN_TP_NETTO_PERSEN


def berita_untuk_koin(semua_berita, koin):
    """Cocokkan ticker sebagai kata utuh (bukan substring), atau nama lengkapnya."""
    pola = [re.compile(rf"\b{re.escape(koin)}\b", re.IGNORECASE)]
    if koin in NAMA_KOIN:
        pola.append(re.compile(rf"\b{re.escape(NAMA_KOIN[koin])}\b", re.IGNORECASE))
    return [b for b in semua_berita if any(p.search(b['judul']) for p in pola)]


# ---------- Berita & AI ----------
def kumpulkan_semua_berita_global():
    kumpulan, judul_terlihat = [], set()
    for media, url in SUMBER_RSS_BERITA.items():
        try:
            feed = feedparser.parse(url, agent=HTTP_HEADERS["User-Agent"])
            if not feed.entries:
                log.warning("RSS %s: 0 entri (bozo=%s)", media, feed.get('bozo'))
                continue
            for e in feed.entries[:6]:
                judul = e.get('title', '')
                if not judul or judul.lower() in judul_terlihat:
                    continue
                judul_terlihat.add(judul.lower())
                link = e.get('link', '')
                kumpulan.append({'id': link or judul, 'sumber': media, 'judul': judul, 'link': link})
        except Exception as e:
            log.warning("RSS %s error: %s", media, e)
    return kumpulan


def ambil_berita_global():
    """Cache RSS supaya satu run tidak mengunduh feed berkali-kali."""
    with _lock:
        if time.time() - cache_berita_global['waktu'] < DURASI_CACHE_BERITA_DETIK and cache_berita_global['data']:
            return cache_berita_global['data']
        data = kumpulkan_semua_berita_global()
        cache_berita_global.update({'waktu': time.time(), 'data': data})
        return data


def tanya_ai(konteks):
    """Return AnalisisBeritaAI, atau None kalau gagal (sinyal lalu jalan tanpa AI, dan ditandai)."""
    if ai_client is None:
        log.error("GEMINI_API_KEY belum diset")
        return None
    system_prompt = (
        "Anda adalah analis kuantitatif kripto untuk strategi scalping 5 menit.\n"
        "Evaluasi berita dan Fear & Greed Index yang diberikan. Jangan mengarang berita.\n"
        "Aturan:\n"
        "1. Ekstrak ticker koin yang terdampak langsung (tanpa 'USDT').\n"
        "2. Jika tidak ada berita yang relevan atau besar, beri skor 0 dan bahaya_lonjakan = False.\n"
        "3. Jelaskan efek pasar dalam 2-3 kalimat secara objektif."
    )
    try:
        response = ai_client.models.generate_content(
            model=GEMINI_MODEL,
            contents=konteks,
            config=types.GenerateContentConfig(
                system_instruction=system_prompt,
                response_mime_type="application/json",
                response_schema=AnalisisBeritaAI,
                temperature=0.1,
            ),
        )
        return AnalisisBeritaAI.model_validate_json(response.text)
    except Exception as e:
        log.error("Gemini gagal (%s): %s", GEMINI_MODEL, e)
        return None


def analisis_ai_koin(koin, fng):
    """Analisis AI untuk satu koin, di-cache DURASI_CACHE_AI_DETIK."""
    with _lock:
        cached = cache_ai_koin.get(koin)
        if cached and time.time() - cached['waktu'] < DURASI_CACHE_AI_DETIK:
            return cached['data']
    berita = berita_untuk_koin(ambil_berita_global(), koin)[:4]
    teks = "\n".join(f"[{b['sumber']}] {b['judul']} ({b['link']})" for b in berita) \
        if berita else f"Tidak ada berita terbaru untuk {koin}."
    hasil = tanya_ai(f"Koin: {koin}\nFear & Greed: {fng}\nBerita:\n{teks}")
    if hasil is not None:  # jangan cache kegagalan
        with _lock:
            cache_ai_koin[koin] = {'waktu': time.time(), 'data': hasil}
    return hasil


def bangun_sinyal(symbol, jalur, arah, entry, tp, sl, teknikal, spread, funding, fng, ai):
    if ai is not None:
        judul, efek, sumber, skor = ai.judul_berita, ai.efek_pasar, ai.sumber_acuan, ai.skor_sentimen
    else:
        judul = "AI tidak tersedia, sinyal teknikal saja"
        efek = "Analisis Gemini gagal untuk run ini. Sinyal hanya berdasarkan EMA, RSI, ADX, VWAP dan volume."
        sumber, skor = "-", 0
    return {
        'simbol': symbol, 'jalur': jalur, 'rekomendasi': arah,
        'entry': entry, 'tp': tp, 'sl': sl,
        'rsi': float(teknikal['RSI_14']), 'adx': float(teknikal['ADX_14']), 'spread': float(spread),
        'funding': funding, 'fng': fng, 'skor': skor,
        'judul': judul, 'efek': efek, 'sumber': sumber,
    }


# ---------- Mesin 1: grafik ----------
def proses_grafik(symbol, fng):
    layak, spread = cek_spread_dan_likuiditas(symbol)
    if not layak:
        return False

    df5 = hitung_indikator(symbol, "5m", ema_len=100)
    df15 = hitung_indikator(symbol, "15m", ema_len=100)
    c5, c15 = df5.iloc[-2], df15.iloc[-2]  # candle yang sudah tutup

    if (c5['high'] - c5['low']) > 2.2 * c5['ATR_14'] or c5['ADX_14'] < 22:
        return False

    tren_naik = c15['close'] > c15['EMA_TREN']
    tren_turun = c15['close'] < c15['EMA_TREN']
    vol_aktif = c5['volume'] >= 1.3 * c5['VOL_MA_20']

    if tren_naik and vol_aktif and c5['close'] > c5['VWAP'] and c5['close'] > c5['EMA_9'] and 45 <= c5['RSI_14'] <= 68:
        arah = "LONG"
    elif tren_turun and vol_aktif and c5['close'] < c5['VWAP'] and c5['close'] < c5['EMA_9'] and 32 <= c5['RSI_14'] <= 55:
        arah = "SHORT"
    else:
        return False

    entry = float(c5['close'])
    tp, sl = hitung_level(entry, float(c5['ATR_14']), arah)
    if not lolos_fee(entry, tp):
        return False
    if cek_cooldown_db(symbol, "GRAFIK"):
        return False

    koin = symbol.split('/')[0]
    ai = analisis_ai_koin(koin, fng)
    if ai is not None:
        if ai.bahaya_lonjakan:
            return False
        if (arah == "LONG" and ai.skor_sentimen < -2) or (arah == "SHORT" and ai.skor_sentimen > 2):
            return False

    data = bangun_sinyal(symbol, "GRAFIK", arah, entry, tp, sl, c5, spread,
                         ambil_funding_rate(symbol), fng, ai)
    return simpan_sinyal(data)


def proses_grafik_aman(symbol, fng):
    try:
        return proses_grafik(symbol, fng)
    except Exception:
        log.exception("Error grafik %s", symbol)
        return False


def scan_grafik(limit=SCAN_LIMIT):
    daftar = ambil_semua_koin_likuid()[:limit]
    log.info("Memindai %d koin likuid teratas", len(daftar))
    fng = ambil_fear_and_greed()
    with ThreadPoolExecutor(max_workers=6) as ex:
        hasil = list(ex.map(lambda s: proses_grafik_aman(s, fng), daftar))
    return sum(1 for h in hasil if h)


# ---------- Mesin 2: berita ----------
def proses_berita_global():
    berita = ambil_berita_global()
    if not berita:
        log.warning("Tidak ada berita dari RSS, mesin berita dilewati")
        return 0
    pastikan_tabel_berita()

    # Hanya berita yang menyebut koin dari daftar, dan belum pernah diproses.
    kandidat = [b for b in berita
                if any(berita_untuk_koin([b], k) for k in NAMA_KOIN)
                and not berita_sudah_diproses(b['id'])]
    log.info("Berita baru terkumpul: %d, relevan & belum diproses: %d", len(berita), len(kandidat))
    if not kandidat:
        return 0

    fng = ambil_fear_and_greed()
    jumlah = 0
    ai_dipakai = 0

    for item in kandidat[:MAX_AI_BERITA_PER_RUN]:
        # Tandai sebelum AI dipanggil: kalau Gemini gagal, berita tidak dicoba ulang terus-menerus.
        tandai_berita_diproses(item['id'])
        ai_dipakai += 1

        konteks = (f"Media: {item['sumber']}\nJudul: {item['judul']}\n"
                   f"Link: {item['link']}\nFear & Greed: {fng}")
        ai = tanya_ai(konteks)
        if ai is None or not ai.koin_terdampak:
            continue
        if -3 <= ai.skor_sentimen <= 3:
            continue

        arah = "LONG" if ai.skor_sentimen > 0 else "SHORT"
        for ticker in ai.koin_terdampak:
            symbol = f"{ticker.upper()}/USDT"
            if symbol not in exchange_spot.markets:
                continue
            try:
                if cek_cooldown_db(symbol, "BERITA"):
                    continue
                layak, spread = cek_spread_dan_likuiditas(symbol)
                if not layak:
                    continue

                df5 = hitung_indikator(symbol, "5m", ema_len=100, limit=120)
                last, prev = df5.iloc[-1], df5.iloc[-2]
                if arah == "LONG" and last['RSI_14'] > 75:
                    continue
                if arah == "SHORT" and last['RSI_14'] < 25:
                    continue

                entry = float(last['close'])
                tp, sl = hitung_level(entry, float(prev['ATR_14']), arah)
                if not lolos_fee(entry, tp):
                    continue

                data = {
                    'simbol': symbol, 'jalur': 'BERITA', 'rekomendasi': arah,
                    'entry': entry, 'tp': tp, 'sl': sl,
                    'rsi': last['RSI_14'], 'adx': last['ADX_14'], 'spread': spread,
                    'funding': ambil_funding_rate(symbol), 'fng': fng,
                    'skor': ai.skor_sentimen, 'judul': ai.judul_berita,
                    'efek': ai.efek_pasar, 'sumber': ai.sumber_acuan,
                }
                if simpan_sinyal(data):
                    jumlah += 1
            except Exception:
                log.exception("Error berita %s", symbol)
    return jumlah


# ---------- Entry point ----------
def jalankan_scan(limit=SCAN_LIMIT):
    bersihkan_sinyal_lama()
    exchange_spot.load_markets()
    exchange_futures.load_markets()
    grafik = scan_grafik(limit)
    berita = proses_berita_global()
    return grafik, berita


class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        try:
            # Vercel punya batas waktu pendek: pindai 6 koin teratas saja.
            grafik, berita = jalankan_scan(limit=6)
            self.send_response(200)
            self.send_header('Content-type', 'text/plain; charset=utf-8')
            self.end_headers()
            self.wfile.write(f"Scan selesai. Grafik: {grafik}, Berita: {berita}".encode('utf-8'))
        except Exception as e:
            log.exception("Scan gagal")
            self.send_response(500)
            self.send_header('Content-type', 'text/plain; charset=utf-8')
            self.end_headers()
            self.wfile.write(f"Error: {e}".encode('utf-8'))


if __name__ == "__main__":
    mulai = time.time()
    log.info("Mulai scan AI Scalping 5m (limit=%d)", SCAN_LIMIT)
    grafik, berita = jalankan_scan(SCAN_LIMIT)
    log.info("Selesai dalam %.1fs. Sinyal grafik: %d, berita: %d", time.time() - mulai, grafik, berita)