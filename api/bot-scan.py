import os
import time
import threading
import requests
import feedparser
import ccxt
import psycopg2
import pandas as pd
from dotenv import load_dotenv
from concurrent.futures import ThreadPoolExecutor
from google import genai
from google.genai import types
from pydantic import BaseModel, Field

load_dotenv('.env.local')

GEMINI_API_KEY = os.getenv("GEMINI_API_KEY")
DATABASE_URL   = os.getenv("DATABASE_URL")

MODE_TEST = False  # Ubah ke False setelah tes pertama masuk ke tabel Neon

MIN_VOLUME_24J_USDT = 15_000_000
BATAS_SPREAD_PERSEN = 0.04
DURASI_CACHE_DETIK  = 900
SL_MULTIPLIER_ATR   = 1.2
TP_MULTIPLIER_ATR   = 2.0

SUMBER_RSS_BERITA = {
    "CoinDesk": "https://coindesk.com",
    "Cointelegraph": "https://cointelegraph.com",
    "Decrypt": "https://decrypt.co",
    "The Block": "https://theblock.co",
    "CryptoPanic": "https://cryptopanic.com"
}


exchange_spot = ccxt.bybit({'enableRateLimit': True, 'options': {'defaultType': 'spot'}})
exchange_futures = ccxt.bybit({'enableRateLimit': True, 'options': {'defaultType': 'linear'}})
ai_client = genai.Client(api_key=GEMINI_API_KEY)

cache_berita_koin = {}
berita_sudah_diproses = set()
riwayat_sinyal_terkirim = {}

class AnalisisBeritaAI(BaseModel):
    koin_terdampak: list[str] = Field(description="Ticker koin terdampak (contoh: ['BTC', 'SOL']). Tanpa USDT.")
    skor_sentimen: int = Field(description="Skor dampak -10 (sangat bearish) sampai +10 (sangat bullish). 0 jika netral.")
    judul_berita: str = Field(description="Judul berita utama dalam Bahasa Indonesia.")
    efek_pasar: str = Field(description="Penjelasan 2-3 kalimat mekanisme dampak berita terhadap pergerakan harga.")
    sumber_acuan: str = Field(description="Nama media sumber dan link aslinya.")
    bahaya_lonjakan: bool = Field(description="True jika ada berita besar pemicu lonjakan liar.")

def simpan_sinyal_ke_neon(data):
    try:
        conn = psycopg2.connect(DATABASE_URL)
        cur = conn.cursor()
        query = """
            INSERT INTO sinyal_ai_scalping (
                simbol, jalur, rekomendasi, harga_entry, take_profit, stop_loss,
                rsi, adx, spread_persen, funding_rate, fear_greed,
                skor_berita, judul_berita, efek_pasar, sumber_acuan
            ) VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
        """
        cur.execute(query, (
            data['simbol'], data['jalur'], data['rekomendasi'],
            float(data['entry']), float(data['tp']), float(data['sl']),
            float(data['rsi']), float(data['adx']), float(data['spread']),
            data['funding'], data['fng'], int(data['skor']),
            data['judul'], data['efek'], data['sumber']
        ))
        conn.commit()
        cur.close()
        conn.close()
        print(f"[NEON DB SUKSES] Sinyal {data['simbol']} ({data['rekomendasi']} - {data['jalur']}) tersimpan!")
    except Exception as e:
        print(f"[Error Neon DB] Gagal menyimpan: {e}")

def cek_cooldown_sinyal(symbol, jalur):
    kunci = f"{symbol}_{jalur}"
    sekarang = time.time()
    if kunci in riwayat_sinyal_terkirim and (sekarang - riwayat_sinyal_terkirim[kunci] < 1800):
        return False
    riwayat_sinyal_terkirim[kunci] = sekarang
    return True

def ambil_fear_and_greed():
    try:
        url_fng = "https://alternative.me" + "/fng/?limit=1"
        res = requests.get(url_fng, timeout=5).json()
        data = res['data'][0]
        return f"{data['value']}/100 ({data['value_classification']})"
    except Exception:
        return "N/A"


def ambil_funding_rate(symbol):
    try:
        funding = exchange_futures.fetch_funding_rate(symbol)
        rate = (funding.get('fundingRate', 0) or 0) * 100
        status = "Over-Long" if rate > 0.03 else ("Over-Short" if rate < -0.02 else "Normal")
        return f"{rate:.4f}% ({status})"
    except Exception:
        return "N/A"

def kumpulkan_semua_berita_global():
    kumpulan_berita = []
    for nama_media, url_rss in SUMBER_RSS_BERITA.items():
        try:
            feed = feedparser.parse(url_rss)
            for entry in feed.entries[:4]:
                id_unik = entry.get('link', entry.get('title', ''))
                kumpulan_berita.append({
                    'id': id_unik,
                    'sumber': nama_media,
                    'judul': entry.get('title', ''),
                    'link': entry.get('link', ''),
                    'meta_koin': []
                })
        except Exception:
            pass
    return kumpulan_berita

def cek_spread_dan_likuiditas(symbol):
    ticker = exchange_spot.fetch_ticker(symbol)
    vol_24j = ticker.get('quoteVolume', 0) or 0
    if vol_24j < MIN_VOLUME_24J_USDT:
        return False, 0

    ob = exchange_spot.fetch_order_book(symbol, limit=5)
    if not ob['bids'] or not ob['asks']:
        return False, 0

    bid, ask = ob['bids'][0][0], ob['asks'][0][0]
    spread = ((ask - bid) / ask) * 100
    if spread > BATAS_SPREAD_PERSEN:
        return False, spread
    return True, spread

def hitung_indikator(symbol, timeframe, ema_len=100, limit=150):
    ohlcv = exchange_spot.fetch_ohlcv(symbol, timeframe=timeframe, limit=limit)
    df = pd.DataFrame(ohlcv, columns=['ts', 'open', 'high', 'low', 'close', 'volume'])

    # EMA & Volume MA
    df['EMA_TREN'] = df['close'].ewm(span=ema_len, adjust=False).mean()
    df['EMA_9'] = df['close'].ewm(span=9, adjust=False).mean()
    df['VOL_MA_20'] = df['volume'].rolling(window=20).mean()

    # RSI 14
    delta = df['close'].diff()
    gain = delta.clip(lower=0).ewm(alpha=1/14, adjust=False).mean()
    loss = (-delta.clip(upper=0)).ewm(alpha=1/14, adjust=False).mean()
    rs = gain / loss
    df['RSI_14'] = 100 - (100 / (1 + rs))

    # ATR 14
    prev_close = df['close'].shift(1)
    tr = pd.concat([
        df['high'] - df['low'],
        (df['high'] - prev_close).abs(),
        (df['low'] - prev_close).abs()
    ], axis=1).max(axis=1)
    df['ATR_14'] = tr.ewm(alpha=1/14, adjust=False).mean()

    # ADX 14
    up_move = df['high'].diff()
    down_move = -df['low'].diff()
    plus_dm = up_move.where((up_move > down_move) & (up_move > 0), 0.0)
    minus_dm = down_move.where((down_move > up_move) & (down_move > 0), 0.0)
    atr_smooth = tr.ewm(alpha=1/14, adjust=False).mean()
    plus_di = 100 * (plus_dm.ewm(alpha=1/14, adjust=False).mean() / atr_smooth)
    minus_di = 100 * (minus_dm.ewm(alpha=1/14, adjust=False).mean() / atr_smooth)
    dx = (100 * (plus_di - minus_di).abs() / (plus_di + minus_di)).fillna(0)
    df['ADX_14'] = dx.ewm(alpha=1/14, adjust=False).mean()

    # VWAP Harian
    df['datetime'] = pd.to_datetime(df['ts'], unit='ms')
    df.set_index('datetime', inplace=True)
    tp = (df['high'] + df['low'] + df['close']) / 3
    df['VWAP'] = (tp * df['volume']).groupby(df.index.date).cumsum() / df['volume'].groupby(df.index.date).cumsum()

    return df

def tanya_ai_multi_sumber(konteks_teks):
    system_prompt = """
    Anda adalah analis kuantitatif kripto untuk strategi scalping 5 menit.
    Evaluasi berita (CoinDesk, Cointelegraph, Decrypt, The Block, CryptoPanic), Funding Rate, dan Fear & Greed Index.
    Aturan:
    1. Ekstrak ticker koin terdampak langsung (tanpa 'USDT').
    2. Jika tidak ada berita besar yang membahayakan, beri skor 0 dan bahaya_lonjakan = False.
    3. Jelaskan efek pasar dalam 2-3 kalimat secara objektif.
    """
    response = ai_client.models.generate_content(
        model='gemini-3.5-flash-lite',
        contents=konteks_teks,
        config=types.GenerateContentConfig(
            system_instruction=system_prompt,
            response_mime_type="application/json",
            response_schema=AnalisisBeritaAI,
            temperature=0.1,
        ),
    )
    return AnalisisBeritaAI.model_validate_json(response.text)

def ambil_semua_koin_likuid():
    tickers = exchange_spot.fetch_tickers()
    diabaikan = {'USDC/USDT', 'FDUSD/USDT', 'TUSD/USDT', 'USDP/USDT', 'DAI/USDT', 'EUR/USDT'}
    hasil = []
    for sym, data in tickers.items():
        if not sym.endswith('/USDT') or sym in diabaikan:
            continue
        if any(x in sym for x in ['UP/', 'DOWN/', 'BEAR/', 'BULL/', '3L/', '3S/']):
            continue
        vol = data.get('quoteVolume', 0) or 0
        if vol >= MIN_VOLUME_24J_USDT:
            hasil.append((sym, vol))
    hasil.sort(key=lambda x: x[1], reverse=True)
    return [x[0] for x in hasil]

def evaluasi_teknikal_satu_koin(symbol, paksa_test=False):
    try:
        layak, spread = cek_spread_dan_likuiditas(symbol)
        if not paksa_test and not layak:
            return

        df5 = hitung_indikator(symbol, "5m", ema_len=100)
        df15 = hitung_indikator(symbol, "15m", ema_len=100)
        c5, c15 = df5.iloc[-2], df15.iloc[-2]

        if not paksa_test:
            ukuran_candle = c5['high'] - c5['low']
            if ukuran_candle > (2.2 * c5['ATR_14']) or c5['ADX_14'] < 22:
                return

            tren_naik = c15['close'] > c15['EMA_TREN']
            tren_turun = c15['close'] < c15['EMA_TREN']
            vol_aktif = c5['volume'] >= (1.3 * c5['VOL_MA_20'])

            sinyal = "NETRAL"
            if tren_naik and vol_aktif and (c5['close'] > c5['VWAP']) and (c5['close'] > c5['EMA_9']) and (45 <= c5['RSI_14'] <= 68):
                sinyal = "LONG"
            elif tren_turun and vol_aktif and (c5['close'] < c5['VWAP']) and (c5['close'] < c5['EMA_9']) and (32 <= c5['RSI_14'] <= 55):
                sinyal = "SHORT"

            if sinyal == "NETRAL" or not cek_cooldown_sinyal(symbol, "GRAFIK"):
                return
        else:
            sinyal = "LONG" if c5['close'] >= c5['EMA_9'] else "SHORT"

        koin_kode = symbol.split('/')[0]
        sekarang = time.time()
        fng = ambil_fear_and_greed()
        funding = ambil_funding_rate(symbol)

        if koin_kode in cache_berita_koin and (sekarang - cache_berita_koin[koin_kode]['waktu'] < DURASI_CACHE_DETIK):
            hasil_ai = cache_berita_koin[koin_kode]['data']
        else:
            semua_berita = kumpulkan_semua_berita_global()
            berita_relevan = [
                f"[{b['sumber']}] {b['judul']} ({b['link']})"
                for b in semua_berita if koin_kode.lower() in b['judul'].lower()
            ]
            teks_berita = "\n".join(berita_relevan[:4]) if berita_relevan else f"Pasar tenang, tidak ada berita mendadak untuk {koin_kode}."
            konteks = f"Koin: {symbol}\nSinyal: {sinyal}\nFear & Greed: {fng}\nFunding Rate: {funding}\nBerita:\n{teks_berita}"
            hasil_ai = tanya_ai_multi_sumber(konteks)
            cache_berita_koin[koin_kode] = {'waktu': sekarang, 'data': hasil_ai}
        if not paksa_test and hasil_ai.bahaya_lonjakan:
            return
        if paksa_test or (sinyal == "LONG" and hasil_ai.skor_sentimen >= -2) or (sinyal == "SHORT" and hasil_ai.skor_sentimen <= 2):
            entry = c5['close']
            sl = entry - (SL_MULTIPLIER_ATR * c5['ATR_14']) if sinyal == "LONG" else entry + (SL_MULTIPLIER_ATR * c5['ATR_14'])
            tp = entry + (TP_MULTIPLIER_ATR * c5['ATR_14']) if sinyal == "LONG" else entry - (TP_MULTIPLIER_ATR * c5['ATR_14'])

            simpan_sinyal_ke_neon({
                'simbol': symbol,
                'jalur': 'GRAFIK',
                'rekomendasi': sinyal,
                'entry': entry,
                'tp': tp,
                'sl': sl,
                'rsi': c5['RSI_14'],
                'adx': c5['ADX_14'],
                'spread': spread,
                'funding': funding,
                'fng': fng,
                'skor': hasil_ai.skor_sentimen,
                'judul': hasil_ai.judul_berita,
                'efek': hasil_ai.efek_pasar,
                'sumber': hasil_ai.sumber_acuan
            })
    except Exception as e:
        if paksa_test:
            print(f"[Error Mesin 1] {e}")

def loop_mesin_grafik():
    while True:
        detik = time.time()
        time.sleep(300 - (detik % 300) + 3)
        daftar_koin = ambil_semua_koin_likuid()
        print(f"[{time.strftime('%H:%M:%S')}] [Mesin 1] Memindai {len(daftar_koin)} koin likuid...")
        with ThreadPoolExecutor(max_workers=8) as executor:
            for sym in daftar_koin:
                executor.submit(evaluasi_teknikal_satu_koin, sym, False)

def jalankan_mesin_berita_global(paksa_test=False):
    semua_berita = kumpulkan_semua_berita_global()
    if not semua_berita:
        return

    fng = ambil_fear_and_greed()
    items = semua_berita[:1] if paksa_test else semua_berita

    for item in items:
        if not paksa_test and item['id'] in berita_sudah_diproses:
            continue
        berita_sudah_diproses.add(item['id'])

        konteks = (
            f"Media: {item['sumber']}\n"
            f"Judul: {item['judul']}\nLink: {item['link']}\nFear & Greed: {fng}"
        )
        hasil_ai = tanya_ai_multi_sumber(konteks)

        if not hasil_ai.koin_terdampak:
            if paksa_test:
                hasil_ai.koin_terdampak = ["BTC"]
            else:
                continue

        if not paksa_test and (-3 <= hasil_ai.skor_sentimen <= 3):
            continue

        arah = "LONG" if hasil_ai.skor_sentimen >= 0 else "SHORT"

        for ticker in hasil_ai.koin_terdampak:
            symbol = f"{ticker.upper()}/USDT"
            if symbol not in exchange_spot.markets:
                continue
            if not paksa_test and not cek_cooldown_sinyal(symbol, "BERITA"):
                continue

            layak, spread = cek_spread_dan_likuiditas(symbol)
            if not paksa_test and not layak:
                continue

            df5 = hitung_indikator(symbol, "5m", ema_len=100, limit=120)
            last, prev = df5.iloc[-1], df5.iloc[-2]
            funding = ambil_funding_rate(symbol)

            if not paksa_test:
                if arah == "LONG" and last['RSI_14'] > 75:
                    continue
                if arah == "SHORT" and last['RSI_14'] < 25:
                    continue

            entry = last['close']
            sl = entry - (SL_MULTIPLIER_ATR * prev['ATR_14']) if arah == "LONG" else entry + (SL_MULTIPLIER_ATR * prev['ATR_14'])
            tp = entry + (TP_MULTIPLIER_ATR * prev['ATR_14']) if arah == "LONG" else entry - (TP_MULTIPLIER_ATR * prev['ATR_14'])

            simpan_sinyal_ke_neon({
                'simbol': symbol,
                'jalur': 'BERITA',
                'rekomendasi': arah,
                'entry': entry,
                'tp': tp,
                'sl': sl,
                'rsi': last['RSI_14'],
                'adx': last['ADX_14'],
                'spread': spread,
                'funding': funding,
                'fng': fng,
                'skor': hasil_ai.skor_sentimen,
                'judul': hasil_ai.judul_berita,
                'efek': hasil_ai.efek_pasar,
                'sumber': hasil_ai.sumber_acuan
            })

def loop_mesin_berita():
    while True:
        print(f"[{time.strftime('%H:%M:%S')}] [Mesin 2] Memindai CoinDesk, Cointelegraph, Decrypt, The Block & CryptoPanic...")
        jalankan_mesin_berita_global(paksa_test=False)
        time.sleep(120)

from http.server import BaseHTTPRequestHandler  

class handler(BaseHTTPRequestHandler):
    def do_GET(self):
        log = []
        try:
            log.append(f"1. DB URL terbaca: {'YA' if DATABASE_URL else 'KOSONG'}")
            log.append(f"2. Gemini Key terbaca: {'YA (' + GEMINI_API_KEY[:6] + '...)' if GEMINI_API_KEY else 'KOSONG'}")

            exchange_spot.load_markets()
            exchange_futures.load_markets()
            log.append("3. Koneksi Bybit Spot & Futures: OK")

            # Tes panggil AI langsung
            hasil_ai = tanya_ai_multi_sumber("Koin: BTC/USDT\nSinyal: LONG\nBerita: Bitcoin mengalami lonjakan volume beli.")
            log.append(f"4. Gemini AI merespons: OK (Skor: {hasil_ai.skor_sentimen})")

            # Tes simpan langsung ke Neon
            simpan_sinyal_ke_neon({
                'simbol': 'BTC/USDT',
                'jalur': 'GRAFIK',
                'rekomendasi': 'LONG',
                'entry': 48750.0,
                'tp': 49100.0,
                'sl': 48500.0,
                'rsi': 55.2,
                'adx': 26.4,
                'spread': 0.01,
                'funding': '0.0100% (Normal)',
                'fng': '65/100 (Greed)',
                'skor': hasil_ai.skor_sentimen,
                'judul': hasil_ai.judul_berita,
                'efek': hasil_ai.efek_pasar,
                'sumber': 'Bybit & AI Market Scanner'
            })
            log.append("5. Simpan ke Neon PostgreSQL: SELESAI")

            self.send_response(200)
            self.send_header('Content-type', 'text/plain; charset=utf-8')
            self.end_headers()
            self.wfile.write("\n".join(log).encode('utf-8'))
        except Exception as e:
            log.append(f"GAGAL DI LANGKAH INI: {str(e)}")
            self.send_response(500)
            self.send_header('Content-type', 'text/plain; charset=utf-8')
            self.end_headers()
            self.wfile.write("\n".join(log).encode('utf-8'))
if __name__ == "__main__":
    print("Menjalankan tes lokal ke Neon...")
    exchange_spot.load_markets()
    exchange_futures.load_markets()
    evaluasi_teknikal_satu_koin("BTC/USDT", paksa_test=True)
    jalankan_mesin_berita_global(paksa_test=True)
    print("Selesai! Cek http://localhost:3000")
